"""Verify the organization editor, staff restrictions and manager report access in Chromium."""

from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from smoke import start_server


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
PORT = 4217


def verify():
    with TemporaryDirectory() as isolated, sync_playwright() as pw:
        server = start_server(str(Path(isolated) / "org.sqlite"), port=PORT)
        try:
            browser = pw.chromium.launch(timeout=15000)
            manager = browser.new_page(viewport={"width": 1440, "height": 960}, reduced_motion="reduce")
            staff = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
            manager.add_init_script("if (!localStorage.getItem('shift-name')) localStorage.setItem('shift-name','Антон')")
            staff.add_init_script("if (!localStorage.getItem('shift-name')) localStorage.setItem('shift-name','Лина')")
            errors = []
            for page in (manager, staff):
                page.on("pageerror", lambda error: errors.append(str(error)))
            manager.goto(f"http://127.0.0.1:{PORT}/office?view=dashboard")
            manager.get_by_role("button", name="Пригласить сотрудника").click()
            invite = manager.get_by_label("Ссылка на комнату").input_value().replace("#", "?view=dashboard#", 1)
            manager.keyboard.press("Escape")
            staff.goto(invite)
            expect(staff.locator("#team-role")).to_have_text("Сотрудник")
            manager.get_by_role("button", name="Должности", exact=True).click()
            org = manager.locator("#dashboard-org")
            new_role = org.locator("form").first

            def card(title):
                return org.locator(".org-node").filter(has=manager.get_by_role("button", name=title, exact=True))

            def position(title, parent="Начальник отдела"):
                new_role.get_by_label("Новая должность").fill(title)
                new_role.get_by_label("Подчиняется").select_option(label=parent)
                new_role.get_by_role("button", name="Добавить должность").click()
                expect(card(title)).to_be_visible()
                return card(title).get_attribute("data-position-id")

            lead = position("Руководитель продукта")
            position("Руководитель дизайна")
            position("Разработка")
            position("Тестирование", "Руководитель продукта")
            position("Интерфейс", "Руководитель дизайна")
            position("Иллюстрация", "Руководитель дизайна")
            junior = position("Frontend")
            position("Контроль релизов", "Тестирование")
            position("Прототипы", "Интерфейс")
            position("Пиксель-арт", "Иллюстрация")
            handle = card("Руководитель продукта").get_by_role("button", name="Провести стрелку от должности «Руководитель продукта»")
            destination = card("Разработка").get_by_role("button", name="Разработка", exact=True)
            handle.scroll_into_view_if_needed()
            destination.scroll_into_view_if_needed()
            start = handle.bounding_box()
            finish = destination.bounding_box()
            manager.mouse.move(start["x"] + start["width"] / 2, start["y"] + start["height"] / 2)
            manager.mouse.down()
            manager.mouse.move(finish["x"] + finish["width"] / 2, finish["y"] + finish["height"] / 2, steps=10)
            manager.mouse.up()
            expect(org.get_by_role("status")).to_have_text("Стрелка сохранена.")
            expect(org.locator(".org-edit").get_by_label("Подчиняется")).to_have_value(lead)
            card("Разработка").get_by_role("button", name="Провести стрелку от должности «Разработка»").press("Enter")
            card("Frontend").get_by_role("button", name="Frontend", exact=True).click()
            expect(org.get_by_role("status")).to_have_text("Стрелка сохранена.")
            expect(org.locator(".org-edit").get_by_label("Подчиняется")).to_have_value(card("Разработка").get_attribute("data-position-id"))
            expect(org.locator("svg path[data-org-edge]")).to_have_count(11)
            org.locator(".org-edit").get_by_label("Название должности").fill("Frontend-разработка")
            org.locator(".org-edit").get_by_role("button", name="Сохранить", exact=True).click()
            expect(card("Frontend-разработка")).to_be_visible()
            manager.screenshot(path=QA / "org-chart-desktop.png", full_page=True)

            manager.get_by_role("button", name="Сотрудники", exact=True).click()
            manager.get_by_label("Должность: Лина", exact=True).select_option(junior)
            expect(staff.locator("#team-role")).to_have_text("Frontend-разработка")
            staff.get_by_role("button", name="Должности", exact=True).tap()
            expect(staff.get_by_role("button", name="Добавить должность")).to_be_hidden()
            expect(staff.locator(".org-handle")).to_have_count(0)
            assert staff.evaluate("document.documentElement.scrollWidth === innerWidth")
            staff.screenshot(path=QA / "org-chart-mobile.png", full_page=True)
            manager.get_by_role("button", name="Должности", exact=True).click()
            card("Разработка").get_by_role("button", name="Разработка", exact=True).click()
            org.locator(".org-remove summary").click()
            org.get_by_role("button", name="Подтвердить удаление").click()
            expect(card("Разработка")).to_have_count(0)
            card("Frontend-разработка").get_by_role("button", name="Frontend-разработка", exact=True).click()
            expect(org.locator(".org-edit").get_by_label("Подчиняется")).to_have_value(lead)

            expect(staff.locator('[data-team-tab="report"]')).to_be_hidden()
            manager.get_by_role("button", name="Telegram-отчёт", exact=True).click()
            report = manager.locator("#dashboard-report")
            report.get_by_role("button", name="Посмотреть отчёт").click()
            expect(report.locator("pre")).to_contain_text("Ежедневный отчёт")
            assert not errors, errors
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    verify()
    print("PASS: 4-level org chart, arrow drag, keyboard link, title edit, staff restrictions and manager report access")
