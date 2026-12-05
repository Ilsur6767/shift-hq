"""Record the actual SHIFT HQ arrival in a fresh Chromium and an isolated local server."""

from base64 import b64decode
from io import BytesIO
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter

from imageio_ffmpeg import get_ffmpeg_exe
from PIL import Image, ImageChops, ImageDraw, ImageStat
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
URL = "http://127.0.0.1:4193"
VIEW = {"width": 1080, "height": 810}
THUMB = (240, 180)
SAMPLE_FPS = 12


def start_server():
    process = subprocess.Popen(
        ["node", "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8",
        env={**os.environ, "HOST": "127.0.0.1", "PORT": "4193", "SHIFT_DB_PATH": ":memory:"},
    )
    ready = process.stdout.readline()
    if URL not in ready:
        process.terminate()
        raise RuntimeError(f"Isolated server did not start: {ready}")
    return process


def record(browser, folder):
    context = browser.new_context(
        viewport=VIEW, device_scale_factor=1, reduced_motion="no-preference",
        record_video_dir=folder, record_video_size=VIEW,
    )
    page = context.new_page()
    assert page.video
    video = page.video
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    begin = perf_counter()
    page.goto(URL, wait_until="load")
    page.locator("#entry-door").wait_for()
    page.locator("#facade").evaluate("image => image.decode()")
    door_label = page.locator("#entry-door .door-label").bounding_box()
    assert door_label
    before = Path(folder) / "street.png"
    page.screenshot(path=before)
    page.wait_for_timeout(620)
    entry_at = perf_counter() - begin
    page.locator("#entry-door").click()
    page.locator("#arrival-layer").wait_for(state="visible")
    page.wait_for_url(f"{URL}/office")
    page.wait_for_function(
        """() => {
            const canvas = document.querySelector('#map canvas');
            return canvas && canvas.getContext('2d').getImageData(320, 192, 1, 1).data[3] === 255;
        }"""
    )
    page.wait_for_timeout(450)
    after = Path(folder) / "office.png"
    page.screenshot(path=after)
    page.wait_for_timeout(700)
    assert not errors, errors
    context.close()
    return Path(video.path()), before, after, entry_at, door_label


def test_slow_mobile(browser):
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True,
        reduced_motion="no-preference",
    )
    page = context.new_page()
    # Delay only the final document handoff, at the same point where a slow response
    # leaves the finished scene on screen. The actual renderer and office page are unchanged.
    landing = (ROOT / "public" / "landing.js").read_text(encoding="utf-8")
    navigation = "location.assign(href);"
    assert landing.count(navigation) == 1
    delayed = landing.replace(navigation, "setTimeout(() => location.assign(href), 1600);")
    page.route(f"{URL}/landing.js", lambda route: route.fulfill(body=delayed, content_type="text/javascript"))

    def screenshot_canvas(selector):
        locator = page.locator(selector)
        value = locator.evaluate("canvas => canvas.toDataURL()")
        return Image.open(BytesIO(b64decode(value.split(",", maxsplit=1)[1]))).convert("RGB")
    page.goto(URL, wait_until="load")
    page.locator("#facade").evaluate("image => image.decode()")
    page.locator("#entry-door").tap(no_wait_after=True)
    page.locator("#street[data-arrival=active]").wait_for()
    page.wait_for_timeout(3050)
    page.screenshot(path=QA / "arrival-passenger-mobile.png")
    page.locator("#street[data-arrival=done]").wait_for(timeout=11000)
    old = screenshot_canvas("#arrival-layer")
    assert old.size == (1280, 768) and len(old.getcolors(4096) or []) > 25
    page.wait_for_timeout(750)
    assert screenshot_canvas("#arrival-layer").tobytes() == old.tobytes()
    page.screenshot(path=QA / "arrival-slow-mobile.png")
    page.wait_for_url(f"{URL}/office")
    page.wait_for_function(
        """() => {
            const canvas = document.querySelector('#map canvas');
            return canvas && canvas.getContext('2d').getImageData(320, 192, 1, 1).data[3] === 255;
        }"""
    )
    live = screenshot_canvas("#map canvas")
    held = old.resize(live.size, Image.Resampling.NEAREST)
    deviation = sum(ImageStat.Stat(ImageChops.difference(held, live)).mean) / 3
    assert deviation < 4.0, f"Visual discontinuity between queued and loaded floor: {deviation:.2f}"
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    context.close()
    print(f"PASS: mobile held 750 ms on the actual floor; mean RGB jump {deviation:.2f}/255.")


def ffmpeg(*args):
    return subprocess.run([get_ffmpeg_exe(), "-hide_banner", *args], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def small(image):
    return image.convert("RGB").resize(THUMB, Image.Resampling.BILINEAR)


def match_times(video, before, after, entry_at, door_label):
    raw = ffmpeg("-i", str(video), "-vf", f"fps={SAMPLE_FPS},scale={THUMB[0]}:{THUMB[1]}",
                 "-pix_fmt", "rgb24", "-f", "rawvideo", "-").stdout
    length = THUMB[0] * THUMB[1] * 3
    frames = [Image.frombytes("RGB", THUMB, raw[i:i + length]) for i in range(0, len(raw), length)]
    references = [small(Image.open(before)), small(Image.open(after))]

    def distance(frame, reference):
        return sum(ImageStat.Stat(ImageChops.difference(frame, reference)).mean) / 3

    before_scores = [distance(frame, references[0]) for frame in frames]
    after_scores = [distance(frame, references[1]) for frame in frames]
    starts = [i for i, score in enumerate(before_scores) if score < 12]
    ends = [i for i, score in enumerate(after_scores) if score < 12]
    if not starts or not ends:
        raise RuntimeError("The clip did not contain both visually verified endpoints.")
    sx, sy = THUMB[0] / VIEW["width"], THUMB[1] / VIEW["height"]
    label_rect = (
        round(door_label["x"] * sx), round(door_label["y"] * sy),
        round((door_label["x"] + door_label["width"]) * sx),
        round((door_label["y"] + door_label["height"]) * sy),
    )
    label_reference = references[0].crop(label_rect)
    cue = next(
        (i / SAMPLE_FPS for i in range(starts[0] + 3, ends[0]) if distance(frames[i].crop(label_rect), label_reference) > 25),
        None,
    )
    if cue is None:
        raise RuntimeError("The door label never disappeared before office arrival.")
    beginning = max(starts[0] / SAMPLE_FPS, cue - .56)
    office = ends[0] / SAMPLE_FPS
    stop = min(ends[-1] / SAMPLE_FPS, office + 1.0)
    duration = stop - beginning
    assert 8.35 < duration < 11.5, (beginning, office, stop, entry_at)
    assert office - beginning > 7.6, (beginning, office)
    return beginning, duration, cue - beginning, office - beginning


def write_artifacts(video, beginning, duration):
    trim = ("-y", "-ss", f"{beginning:.3f}", "-i", str(video), "-t", f"{duration:.3f}")
    mp4 = QA / "arrival-preview.mp4"
    gif = QA / "arrival-preview.gif"
    ffmpeg(*trim, "-vf", "fps=25,scale=920:-2:flags=neighbor", "-an", "-c:v", "libx264", "-preset", "medium",
           "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(mp4))
    ffmpeg(*trim, "-filter_complex",
           "[0:v]fps=12,scale=600:-1:flags=neighbor,split[a][b];"
           "[a]palettegen=stats_mode=diff:max_colors=176[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
           "-loop", "0", str(gif))
    return mp4, gif


def write_contact(video, beginning, cue, office):
    # Representative frames are read back from the actual recording, not the mock harness.
    frames = [
        ("Street / before entry", 0.12),
        ("Taxi / approach", cue + 1.05),
        ("Passenger / leaves the taxi", cue + 2.88),
        ("Walk / to the threshold", cue + 4.30),
        ("Camera / in the doorway", cue + 6.85),
        ("Office / live floor after navigation", office + .68),
    ]
    sheet = Image.new("RGB", (1080, 3 * 426), "#171821")
    draw = ImageDraw.Draw(sheet)
    for i, (name, time) in enumerate(frames):
        payload = ffmpeg("-ss", f"{beginning + time:.3f}", "-i", str(video), "-frames:v", "1",
                         "-vf", "scale=540:405:flags=neighbor", "-f", "image2pipe", "-vcodec", "png", "-").stdout
        image = Image.open(BytesIO(payload)).convert("RGB")
        x, y = (i % 2) * 540, (i // 2) * 426
        draw.text((x + 8, y + 4), name, fill="#f3ecd9")
        sheet.paste(image, (x, y + 21))
    sheet.save(QA / "arrival-preview-check.png")


def verify(mp4, gif, duration):
    # ffmpeg parses the encoded MP4, and Pillow decodes the first and final GIF frames.
    output = ffmpeg("-i", str(mp4), "-f", "null", "-").stderr.decode("utf-8", errors="replace")
    assert "Video: h264" in output, output[:400]
    with Image.open(gif) as animation:
        assert animation.n_frames >= 100
        first = animation.convert("RGB")
        ticks = 0
        for i in range(animation.n_frames):
            animation.seek(i)
            ticks += animation.info["duration"]
        end = animation.convert("RGB")
        assert abs(ticks / 1000 - duration) < .3
        assert ImageChops.difference(first, end).getbbox()
    print(f"PASS: actual street to office, {duration:.2f} seconds; {mp4.stat().st_size} bytes MP4, {gif.stat().st_size} bytes GIF")


def main():
    process = start_server()
    try:
        with TemporaryDirectory() as folder, sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            video, before, after, entry_at, door_label = record(browser, folder)
            beginning, duration, cue, office = match_times(video, before, after, entry_at, door_label)
            mp4, gif = write_artifacts(video, beginning, duration)
            write_contact(video, beginning, cue, office)
            verify(mp4, gif, duration)
            test_slow_mobile(browser)
            browser.close()
    finally:
        process.terminate()
        process.wait(timeout=10)


if __name__ == "__main__":
    main()
