"""Verify that two room members share board mutations, and that results persist."""

import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:4192"
QA = ROOT / "qa"


def server(database):
    child = subprocess.Popen(
        ["node", "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE, encoding="utf-8",
        env={**os.environ, "HOST": "127.0.0.1", "PORT": "4192", "SHIFT_DB_PATH": database},
    )
    assert URL in child.stdout.readline()
    return child


def stop(child):
    child.terminate()
    child.wait(timeout=10)


def verify():
    with TemporaryDirectory() as workdir, sync_playwright() as playwright:
        database = str(Path(workdir) / "board.sqlite")
        child = server(database)
        try:
            browser = playwright.chromium.launch()
            team_name = "Проверка общей доски"
            errors = []
            host = browser.new_page(viewport={"width": 1440, "height": 900}, permissions=["clipboard-read", "clipboard-write"],
                                    accept_downloads=True)
            host.on("pageerror", lambda error: errors.append(str(error)))
            host.add_init_script("if (!localStorage.getItem('shift-name')) localStorage.setItem('shift-name', 'Ильсур')")
            host.goto(f"{URL}/office?view=board")
            expect(host.get_by_role("heading", name="Доска задач", exact=True)).to_be_visible()
            host.get_by_role("button", name="Создать комнату").click()
            link = host.get_by_label("Ссылка на комнату").input_value()
            host.keyboard.press("Escape")

            guest = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=1)
            guest.on("pageerror", lambda error: errors.append(str(error)))
            guest.add_init_script("if (!localStorage.getItem('shift-name')) localStorage.setItem('shift-name', 'Лина')")
            guest.goto(link)
            expect(guest.locator("#office-mode")).to_have_text("Общая смена")
            guest.locator('[data-office-view="board"]').click()
            expect(guest.get_by_role("button", name="Новая задача")).to_be_hidden()

            host.get_by_role("button", name="Новая задача").click()
            host.get_by_label("Название", exact=True).fill(team_name)
            host.locator("[data-board-composer]").get_by_label("Что нужно сделать").fill("Проверь, что у гостя есть доступ к своему поручению.")
            host.get_by_role("button", name="Добавить на доску").click()
            expect(host.locator("[data-board-detail-title]")).to_have_text(team_name)
            assigned = guest.locator("[data-board-task]").filter(has_text=team_name)
            assignee = host.locator("#office-board").get_by_label("Исполнитель", exact=True)
            host.get_by_role("button", name="Взять себе", exact=True).focus()
            host.keyboard.press("Enter")
            expect(assignee).to_be_focused()
            expect(host.get_by_label("Статус", exact=True)).to_have_value("doing")
            expect(assigned).to_have_count(0)
            assignee.select_option(label="Лина")
            expect(assigned).to_contain_text("Лина")
            assigned.tap()
            expect(guest.locator("[data-board-detail-title]")).to_have_text(team_name)
            expect(guest.locator("[data-board-detail]")).to_contain_text("Проверь, что у гостя есть доступ")
            host.get_by_role("button", name="Редактировать", exact=True).click()
            team_name = "Проверка общей доски после правки"
            host.get_by_label("Название задачи", exact=True).fill(team_name)
            host.get_by_role("button", name="Сохранить задачу").click()
            expect(guest.locator("[data-board-detail-title]")).to_have_text(team_name)
            expect(guest.locator("[data-board-history]")).to_contain_text("Правка · Ильсур")
            host.locator(".board-actions-menu summary").click()
            host.get_by_role("button", name="Скопировать ссылку на задачу").click()
            expect(host.get_by_role("status").filter(has_text="Ссылка на задачу скопирована")).to_be_visible()
            task_link = host.evaluate("navigator.clipboard.readText()")
            target = urlparse(task_link)
            assert parse_qs(target.query).get("task") and target.fragment.startswith("room=")
            guest.goto(task_link)
            expect(guest.locator("[data-board-detail-title]")).to_have_text(team_name)
            expect(guest.locator(".board-list")).to_be_hidden()

            host.get_by_label("Лимит, мин").fill("2")
            host.get_by_role("button", name="Запустить", exact=True).click()
            expect(guest.get_by_role("button", name="Пауза")).to_be_visible()
            expect(guest.get_by_label("Статус", exact=True)).to_have_value("doing")
            expect(guest.locator("[data-board-clock]")).not_to_have_text("02:00")
            guest.get_by_role("button", name="Пауза").tap()
            expect(host.get_by_role("button", name="Продолжить")).to_be_visible()
            expect(host.get_by_role("status").filter(has_text="Таймер запущен.")).to_have_count(0)
            expect(guest.get_by_text("Отчёт по доске", exact=True)).to_have_count(0)
            expect(host.locator("[data-board-history]")).to_contain_text("Пауза таймера · Лина")

            host.screenshot(path=QA / "board-app-desktop.png", full_page=True)
            guest.screenshot(path=QA / "board-app-mobile.png", full_page=True)

            stop(child)
            child = server(database)
            host.reload()
            expect(host.locator("#office-mode")).to_have_text("Общая смена")
            expect(host.locator("[data-board-detail-title]")).to_have_text(team_name)
            expect(host.get_by_role("button", name="Продолжить")).to_be_visible()

            visitor = browser.new_page(viewport={"width": 320, "height": 760}, is_mobile=True, has_touch=True, device_scale_factor=1)
            visitor.on("pageerror", lambda error: errors.append(str(error)))
            visitor.goto(task_link)
            expect(visitor.locator("#office-mode")).to_have_text("Общая смена")
            expect(visitor.locator("[data-board-detail-title]")).to_have_text(team_name)
            expect(visitor.locator(".board-list")).to_be_hidden()
            assert visitor.evaluate("document.documentElement.scrollWidth === innerWidth")
            visitor.get_by_role("button", name="К списку задач").tap()
            expect(visitor.locator(".board-list")).to_be_visible()
            assert "task=" not in urlparse(visitor.url).query

            visitor.locator("[data-board-task]").filter(has_text=team_name).tap()
            visitor.locator(".board-actions-menu summary").tap()
            expect(visitor.get_by_role("button", name="Удалить задачу", exact=True)).to_have_count(0)
            host.locator(".board-actions-menu summary").click()
            host.get_by_role("button", name="Удалить задачу", exact=True).click()
            removal = host.get_by_role("dialog", name="Удалить задачу?")
            expect(removal).to_contain_text(team_name)
            expect(removal.get_by_role("button", name="Отмена")).to_be_focused()
            removal.get_by_role("button", name="Отмена").click()
            expect(host.locator("[data-board-detail-title]")).to_have_text(team_name)
            host.get_by_role("button", name="Удалить задачу", exact=True).click()
            removal.get_by_role("button", name="Удалить", exact=True).click()
            expect(visitor.locator(".board-list")).to_be_visible()
            expect(visitor.locator("[data-board-task]").filter(has_text=team_name)).to_have_count(0)
            expect(host.locator("[data-board-task]").filter(has_text=team_name)).to_have_count(0)
            assert "task=" not in urlparse(host.url).query
            visitor.goto(task_link)
            expect(visitor.get_by_role("status").filter(has_text="Задача по этой ссылке больше недоступна.")).to_be_visible()

            host.get_by_role("button", name="План этажа").click()
            expect(host.locator("#office-floor")).to_be_visible()
            host.locator('[data-zone="tasks"]').click()
            expect(host.get_by_role("heading", name="Доска задач", exact=True)).to_be_visible()
            assert not errors, errors
            browser.close()
        finally:
            stop(child)


if __name__ == "__main__":
    verify()
    print("PASS: shared board, assigned/edited task, URL, history, cross-device timer, without a task report, SQLite, map return")
