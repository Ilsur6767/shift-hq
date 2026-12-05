"""Verify that sound is elective, Escape works and back navigation resets the scene."""

from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from smoke import start_server


PORT = 4202
URL = f"http://127.0.0.1:{PORT}"


def verify():
    with TemporaryDirectory() as working, sync_playwright() as playwright:
        server = start_server(str(Path(working) / "scene.sqlite"), port=PORT)
        try:
            browser = playwright.chromium.launch(args=["--mute-audio"])
            page = browser.new_page(viewport={"width": 320, "height": 780})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(URL)
            control = page.locator("#arrival-sound")
            expect(control).to_have_attribute("aria-pressed", "false")
            control.focus()
            page.keyboard.press("Enter")
            expect(control).to_have_attribute("aria-pressed", "true")
            page.reload()
            expect(control).to_have_attribute("aria-pressed", "true")
            page.wait_for_function("""() => {
                const facade = document.querySelector('#facade');
                return facade?.naturalWidth > 0 && facade.naturalWidth === Number(facade.getAttribute('width'));
            }""")
            door = page.locator("#entry-door")
            door.focus()
            page.keyboard.press("Enter")
            page.locator('#street[data-arrival=active]').wait_for()
            expect(page.locator("#skip-arrival")).to_be_focused()
            page.keyboard.press("Escape")
            page.get_by_role("heading", name="Этаж 01").wait_for()
            page.go_back()
            expect(page.locator("#arrival-status")).to_have_text("Вход на игровой этаж")
            expect(door).to_be_visible()
            expect(page.locator("#skip-arrival")).to_be_hidden()
            assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
            assert not errors, errors
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    verify()
    print("PASS: voluntary sound, preference after reload, keyboard Skip/Escape, Back, 320px")
