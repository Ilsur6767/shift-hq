"""Capture the real training workflow on an isolated local server."""

import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from imageio_ffmpeg import get_ffmpeg_exe
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
URL = "http://127.0.0.1:4198"
VIEW = {"width": 1280, "height": 860}


def start_server():
    process = subprocess.Popen(
        ["node", "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, encoding="utf-8",
        env={**os.environ, "HOST": "127.0.0.1", "PORT": "4198", "SHIFT_DB_PATH": ":memory:"},
    )
    ready = process.stdout.readline()
    if URL not in ready:
        process.terminate()
        raise RuntimeError(f"Isolated server did not start: {ready}")
    return process


def pointer(page):
    """Video capture omits native cursor; draw it over actual Playwright mouse events."""
    page.evaluate("""() => {
        const pointer = document.createElement('span');
        pointer.setAttribute('aria-hidden', 'true');
        pointer.style.cssText = 'position:fixed;z-index:10000;pointer-events:none;left:-30px;top:-30px;'
          + 'width:14px;height:14px;border:2px solid #fff0d3;border-radius:50%;'
          + 'transform:translate(-50%,-50%);box-shadow:0 0 0 2px #20242e;background:#f4c18c40;';
        document.body.append(pointer);
        document.addEventListener('pointermove', ({ clientX, clientY }) => {
          pointer.style.left = clientX + 'px';
          pointer.style.top = clientY + 'px';
        }, { passive: true });
    }""")


def target(page, locator):
    locator.scroll_into_view_if_needed()
    box = locator.bounding_box()
    assert box, "Action target left the viewport"
    x = box["x"] + box["width"] / 2
    y = box["y"] + box["height"] / 2
    page.mouse.move(x, y, steps=9)
    return x, y


def click(page, locator):
    x, y = target(page, locator)
    page.wait_for_timeout(175)
    page.mouse.click(x, y)


def scroll_to(page, locator, offset=160):
    locator.evaluate("""(item, offset) => window.scrollTo({
      top: Math.max(0, window.scrollY + item.getBoundingClientRect().top - offset),
      behavior: 'smooth',
    })""", offset)
    page.wait_for_timeout(530)


def record(browser, folder):
    context = browser.new_context(viewport=VIEW, device_scale_factor=1, reduced_motion="no-preference",
                                  record_video_dir=folder, record_video_size=VIEW)
    page = context.new_page()
    video = page.video
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(f"{URL}/office?view=board", wait_until="load")
    expect(page.get_by_role("heading", name="Доска задач", exact=True)).to_be_visible()
    pointer(page)
    page.wait_for_timeout(1250)

    click(page, page.locator('[data-board-task="digest"]'))
    expect(page.locator("[data-board-detail-title]")).to_have_text("Подготовить сводку смены")
    page.wait_for_timeout(1100)

    click(page, page.get_by_role("button", name="Взять себе", exact=True))
    expect(page.locator('[data-board-control="owner"] option:checked')).to_have_text("Гость (я)")
    page.wait_for_timeout(750)

    minutes = page.get_by_label("Лимит, мин")
    click(page, minutes)
    minutes.fill("5")
    click(page, page.get_by_role("button", name="Запустить", exact=True))
    expect(page.get_by_role("button", name="Пауза")).to_be_visible()
    page.wait_for_timeout(1500)

    click(page, page.get_by_role("button", name="Пауза", exact=True))
    expect(page.get_by_role("button", name="Продолжить")).to_be_visible()
    page.wait_for_timeout(1450)
    history = page.locator("[data-board-history]")
    expect(history).to_contain_text("Пауза таймера")
    scroll_to(page, history, offset=588)
    page.mouse.move(1054, 832, steps=7)
    page.screenshot(path=QA / "board-walkthrough-still.png")
    page.wait_for_timeout(2850)
    assert not errors, errors
    context.close()
    assert video
    return Path(video.path())


def convert(video):
    ffmpeg = get_ffmpeg_exe()
    mp4 = QA / "board-walkthrough.mp4"
    subprocess.run(
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(video), "-t", "19.5", "-an",
         "-vf", "fps=25", "-c:v", "libx264", "-crf", "19", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", str(mp4)],
        check=True,
    )
    decoded = subprocess.run([ffmpeg, "-hide_banner", "-i", str(mp4), "-f", "null", "-"],
                             check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE).stderr.decode("utf-8", errors="replace")
    match = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", decoded)
    assert match, "Missing MP4 duration"
    duration = int(match[1]) * 3600 + int(match[2]) * 60 + float(match[3])
    assert 12 <= duration <= 20, duration
    print(f"PASS: {duration:.2f} seconds, {mp4.stat().st_size:,} bytes, H.264 MP4")


if __name__ == "__main__":
    server = start_server()
    try:
        with TemporaryDirectory() as folder, sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            convert(record(browser, folder))
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
