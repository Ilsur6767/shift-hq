"""Verify LimeZu material composition and existing seat flow in isolated Chromium."""

import base64
import os
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
PORT = 4206
ADDRESS = f"http://127.0.0.1:{PORT}"


def verify(browser):
    desktop = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
    mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
    errors = []
    for page in [desktop, mobile]:
        page.on("pageerror", lambda error: errors.append(str(error)))
    desktop.goto(ADDRESS + "/office")
    desktop.get_by_role("heading", name="Этаж 01").wait_for()
    desktop.evaluate("import('/art.js').then(art => art.artReady)")
    data = desktop.evaluate("""
      async () => {
        const {artReady, createRenderer} = await import('/art.js');
        const {chairs, world, agentActors} = await import('/world.js');
        await artReady;
        const duplicate = { id: 'one-robot', reported: 'idle' };
        const second = { id: 'another-robot', reported: 'working' };
        if (agentActors([duplicate, duplicate, second]).length !== 2) throw new Error('Duplicate robot');
        const canvas = document.createElement('canvas');
        const draw = createRenderer(canvas);
        draw({
          player: { ...world.spawn, avatar: 3, direction: 0 },
          people: chairs.map((chair, avatar) => ({...chair, id: 'person-' + avatar, avatar, chair: chair.id})),
          agents: [duplicate, duplicate, second],
          seatedFrame: 0,
        });
        return canvas.toDataURL();
      }
    """)
    scene = QA / "native-interior.png"
    scene.write_bytes(base64.b64decode(data.split(",", 1)[1]))
    with Image.open(scene) as image:
        assert image.size == (640, 384)
        for y in range(218, 234):
            for x in range(220, 420):
                assert image.getpixel((x, y)) == image.getpixel((x + 16, y)), (x, y)
        image.resize((1280, 768), Image.Resampling.NEAREST).save(QA / "occupied-interior.png")
        proof = Image.new("RGB", (880, 230), "#1a1b29")
        labels = ImageDraw.Draw(proof)
        crops = [("Meeting · side", (41, 118, 93, 168)), ("Meeting · side", (124, 118, 176, 168)),
                 ("Computer · rear", (249, 112, 301, 162)), ("Computer · front", (338, 112, 390, 162))]
        for index, (caption, box) in enumerate(crops):
            x = index * 220 + 6
            labels.text((x, 6), caption, fill="#ffffff")
            proof.paste(image.crop(box).resize((208, 200), Image.Resampling.NEAREST), (x, 24))
        proof.save(QA / "chair-angles-checked.png")
    for angle in ("left", "right", "front", "back"):
        with Image.open(ROOT / "public" / "pixels" / f"limezu-chair-{angle}.png") as sprite:
            assert set(sprite.getchannel("A").getdata()) == {0, 255}
            assert (167, 151, 150, 255) not in sprite.getdata(), angle
            assert any(sprite.getchannel("A").crop((0, sprite.height - 1, sprite.width, sprite.height)).getdata()), angle
    desktop.get_by_role("button", name="Создать комнату").click()
    invite = desktop.get_by_label("Ссылка на комнату").input_value()
    desktop.keyboard.press("Escape")
    mobile.goto(invite)
    mobile.get_by_text("Общая смена").wait_for()
    desktop.get_by_role("button", name="Кресло слева", exact=True).click()
    desktop.get_by_role("button", name="Встать: Кресло слева").wait_for()
    mobile.locator('[data-furniture=meeting-left][data-state=occupied]').wait_for()
    mobile.get_by_role("button", name="Кресло слева", exact=True).tap()
    mobile.get_by_text("Кресло занято.", exact=True).wait_for()
    mobile.get_by_role("button", name="Кресло справа", exact=True).tap()
    mobile.get_by_role("button", name="Встать: Кресло справа").wait_for()
    desktop.locator('[data-furniture=meeting-right][data-state=occupied]').wait_for()
    desktop.screenshot(path=QA / "shared-desktop-interior.png", full_page=True)
    mobile.screenshot(path=QA / "shared-mobile-interior.png", full_page=True)
    desktop.get_by_role("button", name="Встать: Кресло слева").click()
    mobile.locator('[data-furniture=meeting-left][data-state=free]').wait_for()
    desktop.get_by_role("button", name="Кресло у компьютера слева", exact=True).click()
    desktop.get_by_role("button", name="Встать: Кресло у компьютера слева").wait_for()
    mobile.get_by_role("button", name="Кресло у компьютера справа", exact=True).tap()
    mobile.get_by_role("button", name="Встать: Кресло у компьютера справа").wait_for()
    desktop.locator('[data-furniture=computer-east][data-state=occupied]').wait_for()
    assert not errors, errors


with subprocess.Popen(
    ["node", "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE, encoding="utf-8",
    env={**os.environ, "HOST": "127.0.0.1", "PORT": str(PORT), "SHIFT_DB_PATH": ":memory:"},
) as server:
    try:
        assert ADDRESS in server.stdout.readline()
        with sync_playwright() as playwright:
            with playwright.chromium.launch() as browser:
                verify(browser)
        print("PASS: native corridor tiles, one actor per robot ID, shared seats on desktop and mobile")
    finally:
        server.terminate()
