"""Verify the entry choreography using pinned time and a local image fixture."""

import argparse
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageChops, ImageDraw
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = "http://shift-arrival.test/"
PATH = "/office?view=board#room=mock_room_cinematic"
HTML = """<!doctype html>
<meta charset="utf-8">
<style>
body{margin:0}#street{position:relative;width:640px;height:384px}
canvas{position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated}
</style>
<section id="street">
  <canvas id="facade" width="640" height="384"></canvas>
  <canvas id="overlay" width="640" height="384" hidden></canvas>
</section>
<button id="trigger">Entry fixture</button><button id="skip" hidden>Skip</button><p role="status">Ready</p>
<script type="module">
import { createArrival } from '/arrival.js';
import { drawStreet } from '/street.js';
import { artReady } from '/art.js';
import { drawWindowLife, livingFacadeWindows, meetingCycle } from '/window-life.js';
const canvas = document.getElementById('overlay');
const facade = document.getElementById('facade');
const stage = document.getElementById('street');
const config = CONFIG;
if (config.generated) {
  const image = new Image();
  image.src = '/facade-fixture.png';
  await image.decode();
  facade.width = image.naturalWidth;
  facade.height = image.naturalHeight;
  const ctx = facade.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0);
} else drawStreet(facade);
window.destination = [];
window.phases = [];
window.exitCaptures = 0;
const drawWindows = config.windows ? (ctx, time) => drawWindowLife(ctx, time, facade) : undefined;
if (drawWindows) await artReady;
window.litRooms = livingFacadeWindows;
window.meetingCycle = meetingCycle;
window.windowFrame = (time) => {
  const scene = document.createElement('canvas');
  scene.width = 640;
  scene.height = 384;
  const ctx = scene.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(facade, 0, 0, scene.width, scene.height);
  if (time !== null) drawWindows?.(ctx, time);
  return scene.toDataURL();
};
window.arrive = createArrival({
  stage, canvas, facade, status: document.querySelector('[role=status]'),
  skipButton: document.getElementById('skip'),
  door: config.door,
  park: config.park,
  carUrl: '/car-fixture.png',
  carScale: config.carScale,
  openCarUrl: config.openCar ? '/open-car-fixture.png' : undefined,
  drawWindowOverlay: drawWindows,
  navigate: (href) => destination.push(href),
  onPhase: (phase) => phases.push(phase),
  getExitFrame: () => {
    exitCaptures++;
    if (config.invalidExit) throw new Error('test fixture failure');
    const result = document.createElement('canvas');
    result.width = 640;
    result.height = 384;
    const ctx = result.getContext('2d');
    ctx.fillStyle = '#345e53';
    ctx.fillRect(0, 0, 640, 384);
    return result;
  },
});
</script>
"""


def fixture_car():
    image = Image.new("RGBA", (112, 42))
    draw = ImageDraw.Draw(image)
    draw.polygon([(3, 35), (3, 23), (22, 20), (37, 5), (72, 5), (91, 24), (109, 26), (109, 35)], fill="#263346")
    draw.polygon([(6, 32), (6, 25), (24, 23), (38, 8), (71, 8), (89, 26), (106, 28), (106, 32)], fill="#85a6b0")
    draw.polygon([(28, 22), (40, 10), (67, 10), (80, 22)], fill="#3c5965")
    draw.rectangle((7, 27, 11, 30), fill="#a75251")
    draw.rectangle((101, 28, 106, 31), fill="#e2bb8a")
    for x in (24, 88):
        draw.ellipse((x - 6, 30, x + 6, 41), fill="#212431")
        draw.rectangle((x - 2, 34, x + 2, 38), fill="#879ca0")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def open_arrival(browser, car, open_car, facade, config, *, reduced=False, missing=False):
    page = browser.new_page(viewport={"width": 640, "height": 440}, reduced_motion="reduce" if reduced else "no-preference")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def route(request):
        path = urlparse(request.request.url).path
        if path == "/":
            request.fulfill(body=HTML.replace("CONFIG", json.dumps(config)), content_type="text/html")
        elif path == "/car-fixture.png" and not missing:
            request.fulfill(body=car, content_type="image/png")
        elif path == "/open-car-fixture.png" and open_car:
            request.fulfill(body=open_car, content_type="image/png")
        elif path == "/facade-fixture.png" and facade:
            request.fulfill(body=facade, content_type="image/png")
        elif path in {"/arrival.js", "/street.js", "/world.js", "/window-life.js", "/art.js"}:
            request.fulfill(path=ROOT / "public" / path.lstrip("/"), content_type="text/javascript")
        elif path.startswith("/pixels/") and (ROOT / "public" / path.lstrip("/")).is_file():
            request.fulfill(path=ROOT / "public" / path.lstrip("/"), content_type="image/png")
        else:
            request.fulfill(status=404)

    page.route("**/*", route)
    start = datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc)
    page.clock.install(time=start)
    page.clock.pause_at(start + timedelta(seconds=2))
    page.goto(URL, timeout=10000)
    page.wait_for_function("() => typeof window.arrive === 'function'", timeout=5000)
    return page, errors


def snapshot(page):
    return Image.open(BytesIO(page.screenshot(clip={"x": 0, "y": 0, "width": 640, "height": 384}))).convert("RGB")


def check_windows(page, contact_sheet):
    from base64 import b64decode

    def frame(ms):
        data_url = page.evaluate("(ms) => window.windowFrame(ms)", ms)
        return Image.open(BytesIO(b64decode(data_url.split(",", maxsplit=1)[1]))).convert("RGB")

    base = frame(None)
    frames = [frame(ms) for ms in (0, 980, 2450, 4500)]
    glass = []
    for pane in page.evaluate("window.litRooms"):
        x, y, width, height = (pane[name] for name in ("x", "y", "width", "height"))
        glass.append((x, y, x + width, y + height))
    for left, right in zip(frames, frames[1:]):
        assert ImageChops.difference(left, right).getbbox(), "Window contents must move."
    for image in frames:
        props = ((535, 117), (540, 126), (340, 295), (379, 302), (380, 308))
        assert all(image.getpixel(point) == base.getpixel(point) for point in props)
        sill = (398, 186, 467, 188)
        assert not ImageChops.difference(image.crop(sill), base.crop(sill)).getbbox()
        dx0, dy0, dx1, dy1 = ImageChops.difference(image, base).getbbox()
        for y in range(dy0, dy1):
            for x in range(dx0, dx1):
                if image.getpixel((x, y)) != base.getpixel((x, y)):
                    assert any(x0 <= x < x1 and y0 <= y < y1 for x0, y0, x1, y1 in glass), (x, y)
        # A native sprite can cover pixels. A painted room-sized backdrop may not.
        for box in glass:
            original = base.crop(box)
            updated = image.crop(box)
            changed = sum(first != second for first, second in zip(original.getdata(), updated.getdata()))
            assert 60 < changed < original.width * original.height * .30, (box, changed)
    path = glass[1]
    original = base.crop(path)
    first = ImageChops.difference(original, frames[0].crop(path)).getbbox()
    last = ImageChops.difference(original, frames[2].crop(path)).getbbox()
    assert first and last and last[0] - first[0] >= 18, (first, last)
    desk = glass[0]
    assert ImageChops.difference(frames[0].crop(desk), frame(440).crop(desk)).getbbox(), "Desk idle breathing must be visible."
    seated = (("limezu-seated", 0, 1, 513, 132, 1), ("limezu-relaxed", 8, 0, 363, 310, -1))
    for name, column, avatar, x, y, shift in seated:
        with Image.open(ROOT / "public" / "pixels" / f"{name}.png") as atlas:
            sprite = atlas.crop((column * 32, avatar * 32, (column + 1) * 32, (avatar + 1) * 32)).convert("RGBA")
            bottom = sprite.getbbox()[3]
            feet = [(x + shift - 16 + sx, y - 36 + sy) for sy in range(bottom - 4, bottom) for sx in range(32)
                    if sprite.getpixel((sx, sy))[3]]
            assert feet and all(frames[0].getpixel(point) != base.getpixel(point) for point in feet), (avatar, feet)
    assert frames[0].getpixel((443, 178)) == base.getpixel((443, 178))
    assert frames[2].getpixel((443, 178)) == base.getpixel((448, 178)), "The table must clear the lifted mug."
    if not contact_sheet:
        return
    sheet = Image.new("RGB", (1404, 470), "#171821")
    labels = ImageDraw.Draw(sheet)
    for index, (title, image) in enumerate(zip(("Idle and approach", "Walking, 0.98 s", "Cup in hand, 2.45 s"), frames[:3])):
        section = image.crop((329, 94, 559, 317)).resize((460, 446), Image.Resampling.NEAREST)
        x = index * 468
        labels.text((x + 8, 6), title, fill="#f3ecd9")
        sheet.paste(section, (x, 24))
    sheet.save(ROOT / "qa" / "arrival-window-life.png")
    crop = (325, 92, 559, 317)
    duration = page.evaluate("window.meetingCycle")
    gif = [frame(ms).crop(crop).resize((702, 675), Image.Resampling.NEAREST) for ms in range(0, duration, 138)]
    gif[0].save(ROOT / "qa" / "facade-gamepeople.gif", save_all=True, append_images=gif[1:], duration=138, loop=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--car", type=Path, help="Override the synthetic test car with a native transparent PNG.")
    parser.add_argument("--open-car", type=Path, help="Render the matching native taxi with its passenger door open.")
    parser.add_argument("--facade", type=Path, help="Override the older reference illustration with a native facade PNG.")
    parser.add_argument("--door", type=int, nargs=4, metavar=("X", "Y", "WIDTH", "HEIGHT"), help="Exact door bounds for an alternate composition.")
    parser.add_argument("--windows", action="store_true", help="Verify and capture living windows on the current living facade.")
    parser.add_argument("--contact-sheet", action="store_true", help="Save a labeled intermediate storyboard under qa/.")
    options = parser.parse_args()
    car = options.car.read_bytes() if options.car else fixture_car()
    open_car = options.open_car.read_bytes() if options.open_car else None
    facade = options.facade.read_bytes() if options.facade else None
    composed = options.facade is not None and options.facade.stem == "shift-facade-rooms"
    if options.windows and not composed:
        parser.error("--windows requires shift-facade-rooms.png")
    door = (dict(zip(("x", "y", "width", "height"), options.door)) if options.door else
            {"x": 468, "y": 266, "width": 58, "height": 52} if composed else
            {"x": 464, "y": 248, "width": 62, "height": 55} if facade else
            {"x": 466, "y": 261, "width": 51, "height": 44})
    park = {"x": 368, "y": 374} if facade else {"x": 367, "y": 339}
    car_scale = 1
    if options.car is not None and options.car.stem == "shift-car":
        car_scale = 108 / Image.open(BytesIO(car)).width
    config = {"door": door, "park": park, "generated": bool(facade), "windows": options.windows,
              "openCar": bool(open_car), "carScale": car_scale}

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(timeout=15000)
        print("Chromium launched; opening entry fixture.", flush=True)
        page, errors = open_arrival(browser, car, open_car, facade, config)
        if options.windows:
            check_windows(page, options.contact_sheet)
        page.locator("#trigger").focus()
        assert page.evaluate("window.arrive('https://outside.test/office')") is False
        assert page.evaluate("window.arrive('/elsewhere')") is False
        assert page.evaluate("(path) => window.arrive(path)", PATH) is True
        page.locator("#street[data-arrival=active]").wait_for(timeout=5000)
        assert page.evaluate("""() => {
            const [source, overlay] = document.querySelectorAll('canvas');
            return source.width === overlay.width && source.height === overlay.height;
        }""")
        base = page.evaluate("document.querySelector('#facade').toDataURL()")
        captures = []
        prior = 0
        # Freezable phase samples assert that the scene changes and the facade source stays intact.
        for label, now in (("Arrival", 1050), ("Parked", 2210), ("Exit", 2930), ("Walk", 4180), ("Door", 5680), ("Push", 7090)):
            page.clock.run_for(now - prior)
            prior = now
            captures.append((label, snapshot(page)))
            if label == "Door":
                assert page.evaluate("window.exitCaptures") == 0
        assert all(previous.tobytes() != current.tobytes() for (_, previous), (_, current) in zip(captures, captures[1:]))
        door_center = (door["x"] + door["width"] // 2, door["y"] + door["height"] // 2)
        assert captures[4][1].getpixel(door_center) != captures[3][1].getpixel(door_center)
        if open_car and facade:
            panel = (park["x"] - 30, park["y"] - 35, park["x"] + 1, park["y"] - 26)
            assert captures[1][1].crop(panel).tobytes() != captures[2][1].crop(panel).tobytes()
            hub = (park["x"] + 28, park["y"] - 10, park["x"] + 38, park["y"] - 3)
            assert captures[1][1].crop(hub).tobytes() == captures[2][1].crop(hub).tobytes()
        assert page.evaluate("document.querySelector('#facade').toDataURL()") == base
        assert page.evaluate("window.destination") == []
        assert page.evaluate("window.exitCaptures") == 1
        assert captures[-1][1].getpixel((320, 192)) == (52, 94, 83), "The push should reveal the actual floor through the door."
        assert page.evaluate("window.arrive('/office#different')") is True
        page.clock.run_for(760)
        assert page.evaluate("window.destination") == [PATH]
        assert page.evaluate("window.phases") == ["park", "stepOut", "glass", "inside"]
        assert page.evaluate("window.exitCaptures") == 1
        assert page.locator("#overlay").evaluate("canvas => [...canvas.getContext('2d').getImageData(2, 2, 1, 1).data]") == [52, 94, 83, 255]
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
        assert page.get_by_role("status").inner_text() == "Ready"
        assert page.locator("#trigger").evaluate("button => document.activeElement === button")
        assert page.locator("#overlay").is_hidden()
        assert not errors, errors

        for kind in ("reduced", "missing", "skip"):
            page, errors = open_arrival(browser, car, open_car, facade, config, reduced=kind == "reduced", missing=kind == "missing")
            page.evaluate("(path) => window.arrive(path)", PATH)
            if kind == "skip":
                assert page.get_by_role("button", name="Skip").evaluate("button => document.activeElement === button")
                page.evaluate("document.getElementById('skip').click()")
            page.locator("#street[data-arrival=done]").wait_for(timeout=5000)
            assert page.evaluate("window.destination") == [PATH]
            assert page.evaluate("window.phases") == []
            assert page.evaluate("window.exitCaptures") == 0
            if kind != "skip":
                assert page.locator("#overlay").is_hidden()
            assert not errors, errors

        page, errors = open_arrival(browser, car, open_car, facade, {**config, "invalidExit": True})
        page.evaluate("(path) => window.arrive(path)", PATH)
        page.locator("#street[data-arrival=active]").wait_for(timeout=5000)
        page.clock.run_for(7730)
        assert page.evaluate("window.destination") == [PATH]
        assert page.evaluate("window.exitCaptures") == 1
        assert page.locator("#overlay").evaluate("canvas => [...canvas.getContext('2d').getImageData(2, 2, 1, 1).data]") == [19, 21, 30, 255]
        assert not errors, errors
        browser.close()

    if options.contact_sheet:
        sheet = Image.new("RGB", (1280, 3 * 407), "#161821")
        labels = ImageDraw.Draw(sheet)
        for i, (label, image) in enumerate(captures):
            x, y = (i % 2) * 640, (i // 2) * 407
            labels.text((x + 8, y + 6), label, fill="#f3ecd9")
            sheet.paste(image, (x, y + 23))
        sheet.save(ROOT / "qa" / "arrival-storyboard.png")
    summary = "PASS: 7.65-second entry, static taxi anchors, phase ordering, exit crossfade, black fallback, exact URL, skip, reduced motion, missing sprite, restored focus"
    print(summary + (", window motion stays in glass" if options.windows else ""))


if __name__ == "__main__":
    main()
