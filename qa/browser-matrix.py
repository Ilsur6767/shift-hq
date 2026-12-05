"""Use the browser engines already installed on this machine, without installing packages."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import Error, expect, sync_playwright

from smoke import start_server, wait_for_value


PORT = 4201
URL = f"http://127.0.0.1:{PORT}"
QA = Path(__file__).parent


def verify(browser, name):
    profile = browser.new_context(viewport={"width": 360, "height": 800}, reduced_motion="reduce")
    page = profile.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(URL)
    wait_for_value(page, """() => {
        const facade = document.querySelector('#facade');
        return facade?.naturalWidth > 0 && facade.naturalWidth === Number(facade.getAttribute('width'));
    }""")
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    assert page.evaluate("document.querySelector('#title').getBoundingClientRect().bottom < document.querySelector('#facade').getBoundingClientRect().top")
    expect(page.locator('footer')).to_have_count(0)
    page.get_by_role("link", name="AI Workflow", exact=True).click()
    expect(page.get_by_role("heading", name="Мой вклад")).to_be_visible()
    page.set_viewport_size({"width": 320, "height": 800})
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    if name == "chromium":
        page.screenshot(path=QA / "workflow-matrix-320.png", full_page=True, animations="disabled")
    page.get_by_role("navigation", name="Оглавление").get_by_role("link", name="Стек", exact=True).click()
    expect(page.get_by_role("heading", name="Стек", exact=True)).to_be_visible()
    expect(page.get_by_role("heading", name="AI Workflow", exact=True)).to_be_hidden()
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    page.set_viewport_size({"width": 360, "height": 800})
    page.goto(URL)
    page.locator("#entry-door").focus()
    page.keyboard.press("Enter")
    page.get_by_role("heading", name="Этаж 01").wait_for()
    assert page.locator("#arrival-layer").count() == 0
    for label, heading in (("AI Workflow", "Мой вклад"), ("Стек", "Разработка и выпуск")):
        page.get_by_role("link", name=label, exact=True).click()
        expect(page.get_by_role("heading", name=heading)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        page.go_back()
        expect(page.get_by_role("heading", name="Этаж 01")).to_be_visible()
    page.locator('[data-office-view=board]').click()
    page.locator('[data-board-task=review]').click()
    page.locator('[data-board-action=pause]').click()
    expect(page.locator('[data-board-history]')).to_contain_text("Пауза таймера")
    assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
    page.get_by_role("link", name="Выйти на главную").click()
    expect(page.locator("#report-timers")).to_have_text("0")
    page.screenshot(path=QA / f"matrix-{name}-360.png", full_page=True, animations="disabled")
    assert not errors, errors
    profile.close()


def main():
    with TemporaryDirectory() as working, sync_playwright() as playwright:
        server = start_server(str(Path(working) / "matrix.sqlite"), port=PORT)
        try:
            results = {}
            for name in ("chromium", "firefox", "webkit"):
                engine = getattr(playwright, name)
                if not Path(engine.executable_path).exists():
                    results[name] = "not installed"
                    continue
                try:
                    browser = engine.launch()
                except Error:
                    results[name] = "local binary could not launch"
                    continue
                try:
                    verify(browser, name)
                    results[name] = "PASS"
                finally:
                    browser.close()
            assert results.get("chromium") == "PASS", results
            (QA / "browser-matrix.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
            print(json.dumps(results))
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    main()
