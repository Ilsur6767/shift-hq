"""Verify a real one-minute timer through reload, another participant and a server restart."""

from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from smoke import add_board_task, start_server


PORT = 4197
URL = f"http://127.0.0.1:{PORT}"
TITLE = "Минутный таймер · общий тест"


def task_page(page, task):
    row = page.locator(f'[data-board-task="{task}"]')
    row.wait_for(state="attached")
    if row.get_attribute("aria-pressed") != "true":
        row.click()
    return page.locator('[data-board-clock]')


def verify():
    with TemporaryDirectory() as working, sync_playwright() as playwright:
        database = str(Path(working) / "minute.sqlite")
        server = start_server(database, port=PORT)
        try:
            browser = playwright.chromium.launch()
            first = browser.new_page(viewport={"width": 1366, "height": 900})
            second = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            second.add_init_script("if (!localStorage.getItem('shift-name')) localStorage.setItem('shift-name', 'Лина')")
            first.goto(URL + "/office?view=board")
            first.get_by_role("button", name="Создать комнату").click()
            invite = first.get_by_label("Ссылка на комнату").input_value()
            first.keyboard.press("Escape")
            second.goto(invite)
            second.get_by_text("Общая смена").wait_for()
            second.locator('[data-office-view="board"]').click()
            add_board_task(first, TITLE, "Дождаться настоящего истечения минуты и поставить таймер на паузу.")
            task_id = first.locator('[data-board-task]').filter(has_text=TITLE).get_attribute("data-board-task")
            first.locator('[data-board-control=owner]').select_option(label="Лина")
            first.locator('[data-board-control=minutes]').fill("1")
            first.locator('[data-board-action=start]').click()
            first.locator('[data-board-action=pause]').wait_for()
            clock = task_page(second, task_id)
            sample = clock.inner_text()
            expect(clock).not_to_have_text(sample, timeout=3500)
            second.reload()
            clock = task_page(second, task_id)
            expect(clock).not_to_have_text("01:00")
            first.locator('[data-board-action=pause]').wait_for()
            server.terminate()
            server.wait(timeout=10)
            server = start_server(database, port=PORT)
            first.reload()
            clock = task_page(first, task_id)
            first.locator('[data-board-action=pause]').wait_for()
            expect(clock).not_to_have_text("01:00")
            print("Timer survived reload and SQLite restart; waiting for its actual wall-clock limit now.", flush=True)
            expect(first.locator('[data-board-detail] .board-timer-state')).to_have_text("Лимит достигнут · учёт идёт", timeout=72_000)
            expect(clock).to_have_text("00:00")
            first.locator('[data-board-action=pause]').click()
            second.reload()
            task_page(second, task_id)
            second.locator('[data-board-action=start]').wait_for()
            expect(second.locator('[data-board-history]')).to_contain_text("Пауза таймера")
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    verify()
    print("PASS: real one-minute timer, two participants, reload, SQLite restart, actual expiry and approved pause")
