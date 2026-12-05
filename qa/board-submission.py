"""Play the solo submission flow from a clean Chromium context."""

import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:4196"
QA = ROOT / "qa"


def key_to(page, target, key="Tab"):
    for _ in range(60):
        if target.evaluate("(item) => item === document.activeElement"):
            return
        page.keyboard.press(key)
    raise AssertionError(f"Tab order did not reach {target}")


def page_error_list(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("response", lambda response:
            errors.append(f"{response.status} {urlparse(response.url).path}")
            if response.status >= 400 and response.url.startswith(URL) else None)
    return errors


def verify():
    with TemporaryDirectory() as workdir, sync_playwright() as playwright:
        child = subprocess.Popen(
            ["node", "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE, encoding="utf-8",
            env={**os.environ, "HOST": "127.0.0.1", "PORT": "4196", "SHIFT_DB_PATH": str(Path(workdir) / "room.sqlite")},
        )
        try:
            assert URL in child.stdout.readline()
            browser = playwright.chromium.launch()

            desktop = browser.new_page(viewport={"width": 1440, "height": 900})
            errors = page_error_list(desktop)
            desktop.goto(URL)
            desktop.wait_for_function("document.querySelector('#facade').complete && document.querySelector('#facade').naturalWidth > 0")
            expect(desktop.get_by_role("heading", name="Поздняя смена.")).to_be_visible()
            desktop.locator("#entry-door").click()
            expect(desktop.locator("#arrival-layer")).to_be_visible()
            expect(desktop.locator("#skip-arrival")).to_be_visible()
            desktop.wait_for_url(f"{URL}/office", timeout=12_000)
            expect(desktop.get_by_role("heading", name="Этаж 01")).to_be_visible()
            desktop.close()

            mobile = browser.new_page(viewport={"width": 320, "height": 760}, is_mobile=True, has_touch=True,
                                      device_scale_factor=1, reduced_motion="reduce",
                                      permissions=["clipboard-read", "clipboard-write"])
            mobile_errors = page_error_list(mobile)
            mobile.goto(URL)
            key_to(mobile, mobile.locator("#entry-door"))
            mobile.keyboard.press("Enter")
            expect(mobile.get_by_role("heading", name="Этаж 01")).to_be_visible()
            board_link = mobile.get_by_role("button", name="Доска задач", exact=True).and_(mobile.locator("[data-office-view]"))
            key_to(mobile, board_link)
            mobile.keyboard.press("Enter")
            heading = mobile.get_by_role("heading", name="Доска задач", exact=True)
            expect(heading).to_be_focused()
            expect(mobile.locator(".board-list")).to_be_visible()
            expect(mobile.get_by_role("button", name="Проверить сборку Без исполнителя Лимит исчерпан: 00:00")).to_be_visible()
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            mobile.screenshot(path=QA / "board-submission-list.png", full_page=True)

            digest = mobile.locator('[data-board-task="digest"]')
            key_to(mobile, digest)
            mobile.keyboard.press("Enter")
            title = mobile.locator("[data-board-detail-title]")
            expect(title).to_have_text("Подготовить сводку смены")
            expect(title).to_be_focused()
            expect(mobile.locator(".board-list")).to_be_hidden()
            claim = mobile.get_by_role("button", name="Взять себе", exact=True)
            key_to(mobile, claim)
            mobile.keyboard.press("Enter")
            expect(claim).to_have_count(0)
            expect(mobile.locator("#office-board").get_by_label("Исполнитель", exact=True)).to_be_focused()
            expect(mobile.locator('[data-board-control="owner"] option:checked')).to_have_text("Гость (я)")
            expect(mobile.get_by_label("Статус", exact=True)).to_have_value("doing")
            expect(mobile.get_by_text("Отчёт по доске", exact=True)).to_have_count(0)
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")

            key_to(mobile, mobile.locator(".board-actions-menu summary"), "Shift+Tab")
            mobile.keyboard.press("Enter")
            link = mobile.get_by_role("button", name="Скопировать ссылку на задачу", exact=True)
            key_to(mobile, link)
            mobile.keyboard.press("Enter")
            expect(mobile.locator("[data-board-feedback]")).to_have_text("Ссылка на задачу скопирована.")
            deep_link = mobile.evaluate("navigator.clipboard.readText()")
            parsed = urlparse(deep_link)
            assert parsed.path == "/office"
            assert parse_qs(parsed.query) == {"view": ["board"], "task": ["digest"]}

            exit_link = mobile.get_by_role("link", name="Выйти на главную", exact=True)
            key_to(mobile, exit_link, "Shift+Tab")
            mobile.keyboard.press("Enter")
            expect(mobile.get_by_role("heading", name="Поздняя смена.")).to_be_visible()
            expect(mobile.locator("#report-timers")).to_have_text("1")
            lens = mobile.locator('[data-lens="tasks"]')
            key_to(mobile, lens)
            mobile.keyboard.press("Enter")
            expect(mobile.locator("#preview-detail")).to_contain_text("Проверить сборку")
            expect(mobile.locator("#preview-detail")).to_contain_text("Таймер идёт")
            mobile.locator("#floor-preview").scroll_into_view_if_needed()
            mobile.screenshot(path=QA / "board-submission-landing-return.png", full_page=True)
            mobile.goto(deep_link)
            expect(title).to_have_text("Подготовить сводку смены")
            expect(mobile.locator(".board-list")).to_be_hidden()
            status = mobile.get_by_label("Статус", exact=True)
            key_to(mobile, status)
            mobile.keyboard.press("End")
            expect(status).to_have_value("done")
            expect(status).to_be_focused()
            expect(mobile.locator("[data-board-count]")).to_have_text("2 из 3 готово")
            expect(mobile.locator("[data-board-history]")).to_contain_text("Статус · Гость")
            expect(mobile.get_by_role("button", name="Запустить", exact=True)).to_have_count(0)
            mobile.screenshot(path=QA / "board-submission-complete-320.png", full_page=True)
            accessible = mobile.accessibility.snapshot(root=mobile.locator("#office-board").element_handle(), interesting_only=False)
            assert accessible, "Expected a Chromium accessibility subtree for the board"
            (QA / "board-submission-aria.txt").write_text(json.dumps(accessible, ensure_ascii=False, indent=2), encoding="utf-8")
            assert not errors and not mobile_errors, errors + mobile_errors
            browser.close()
        finally:
            child.terminate()
            child.wait(timeout=10)


if __name__ == "__main__":
    verify()
    print("PASS: animated entrance, clean keyboard route at 320px, agent confirmation, focus, history, copied deep link and persisted reopen")
