"""Run desktop/mobile room scenarios and restart the SQLite-backed test server."""

import json
import os
from pathlib import Path
from time import monotonic
import secrets
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:4187"
QA = ROOT / "qa"
MODEL_ENV = {"SHIFT_QA_PRELOAD_MODELS": "1", "SHIFT_TELEGRAM_KEY": "07" * 32}
MODEL_PRELOAD = "./qa/provider-fixture.mjs"
MODEL_KEY = "fixture-only-never-a-real-key-43210"


def api(address, key, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {key}"}
    with urlopen(Request(address, data, headers), timeout=5) as reply:
        return json.load(reply)


def start_server(database, report_room="", report_key="", port=4187, extra_env=None, preload=None):
    process = subprocess.Popen(
        ["node", *(["--import", preload] if preload else []), "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE, encoding="utf-8",
        env={**os.environ, "HOST": "127.0.0.1", "PORT": str(port), "SHIFT_DB_PATH": database,
             "SHIFT_REPORT_ROOM": report_room, "SHIFT_REPORT_KEY": report_key, **(extra_env or {})},
    )
    assert f"http://127.0.0.1:{port}" in process.stdout.readline()
    return process


def open_station(page, name, touch=False):
    controls = {
        "Доска задач": '[data-office-view="board"]',
        "Команда": '[data-zone="team"]',
        "Пульт агента": '[data-zone="agent"]',
    }
    button = page.locator(controls[name])
    if button.get_attribute("aria-pressed") != "true":
        (button.tap if touch else button.click)()
    page.get_by_role("heading", name=name, exact=True).wait_for()


def add_board_task(page, title, brief):
    page.locator('[data-board-action=compose]').click()
    board = page.locator("#office-board")
    board.locator('[name=title]').fill(title)
    board.locator('[name=brief]').fill(brief)
    board.get_by_role("button", name="Добавить на доску").click()
    row = board.locator('[data-board-task]').filter(has_text=title)
    row.wait_for()
    if row.get_attribute("aria-pressed") != "true":
        row.click()
    return row


def wait_for_value(page, script, check=bool):
    deadline = monotonic() + 10
    while monotonic() < deadline:
        value = page.evaluate(script)
        if check(value):
            return
        page.wait_for_timeout(25)
    raise AssertionError("Browser did not reach the expected state")


def dispatch(page, title, agent, update_queue=None):
    if page.locator('[data-office-view="board"]').get_attribute("aria-pressed") != "true":
        page.locator('[data-office-view="board"]').click()
    page.locator('[data-board-task]').filter(has_text=title).click()
    work = page.locator("[data-board-dispatch]")
    executor = page.locator('[data-board-control="owner"]')
    if update_queue:
        selected = executor.input_value()
        update_queue()
        expect(executor).to_have_value(selected)
    expect(work.get_by_role("button", name="Передать паре")).to_have_count(0)
    with page.expect_response(lambda response: "/sync" in response.url and "agent-send-task" in (response.request.post_data or "")) as call:
        executor.select_option(label=agent)
    assert call.value.ok, call.value.text()


def smoke():
    with TemporaryDirectory() as workdir, sync_playwright() as playwright:
        database = str(Path(workdir) / "office.sqlite")
        server = start_server(database, extra_env=MODEL_ENV, preload=MODEL_PRELOAD)
        try:
            browser = playwright.chromium.launch()
            errors = []
            desktop = browser.new_page(viewport={"width": 1440, "height": 900})
            desktop.on("pageerror", lambda error: errors.append(str(error)))
            desktop.goto(URL)
            desktop.locator("#title").wait_for()
            desktop.evaluate("Promise.all(Array.from(document.images, img => img.decode()))")
            wait_for_value(desktop, "() => document.querySelector('#facade')?.naturalWidth === 1280")
            assert desktop.evaluate("document.querySelector('#title').getBoundingClientRect().bottom < document.querySelector('#facade').getBoundingClientRect().top")
            desktop.screenshot(path=QA / "street-desktop.png", full_page=True, animations="disabled")
            desktop.get_by_role("link", name="Разрез", exact=True).click()
            desktop.locator('[data-lens=tasks]').click()
            assert desktop.locator('[data-lens=tasks]').get_attribute("aria-pressed") == "true"
            assert desktop.locator("#preview").is_visible()
            desktop.screenshot(path=QA / "street-cutaway.png", full_page=True, animations="disabled")
            desktop.locator("#entry-door").click()
            desktop.locator('#street[data-arrival=active]').wait_for()
            desktop.locator("#skip-arrival").wait_for()
            desktop.get_by_role("heading", name="Этаж 01").wait_for()
            assert not desktop.locator("#office-console").is_visible()
            assert desktop.locator("#scene").get_attribute("width") == "640"
            assert desktop.locator("#scene").get_attribute("height") == "384"
            desktop.evaluate("import('/art.js').then(art => art.artReady)")
            expect(desktop.locator("#scene")).to_be_visible()
            desktop.screenshot(path=QA / "night-floor.png", full_page=True, animations="disabled")
            open_station(desktop, "Доска задач")
            desktop.locator('[data-board-task=review]').click()
            expect(desktop.get_by_text("Отчёт по доске", exact=True)).to_have_count(0)
            desktop.locator('[data-board-action=pause]').click()
            expect(desktop.locator('[data-board-history]')).to_contain_text("Пауза таймера")
            desktop.get_by_role("button", name="План этажа", exact=True).click()

            cursor_point = r"""() => {
                const canvas = document.querySelector('canvas');
                const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
                for (let off = 0; off < pixels.length; off += 4) {
                    if (pixels[off] === 243 && pixels[off + 1] === 236 && pixels[off + 2] === 163) {
                        return { x: (off / 4) % canvas.width + 3, y: Math.floor(off / 4 / canvas.width) + 29 };
                    }
                }
            }"""
            cursor_x = f"() => ({cursor_point})()?.x"
            initial_x = desktop.evaluate(cursor_x)

            desktop.keyboard.down("d")
            try:
                wait_for_value(desktop, cursor_point, lambda point: point and point["x"] > initial_x + 12)
            finally:
                desktop.keyboard.up("d")
            canvas = desktop.locator("#scene")
            bounds = canvas.bounding_box()
            canvas.click(position={"x": 185 * bounds["width"] / 640, "y": 145 * bounds["height"] / 384})
            wait_for_value(desktop, cursor_point, lambda point: point == {"x": 185, "y": 145})
            desktop.keyboard.down("d")
            try:
                wait_for_value(desktop, cursor_point, lambda point: point and point["x"] > 187)
                desktop.evaluate("""() => new Promise(resolve => {
                    const start = performance.now();
                    const tick = () => performance.now() - start > 240 ? resolve() : requestAnimationFrame(tick);
                    requestAnimationFrame(tick);
                })""")
                assert desktop.evaluate(cursor_x) <= 193, "Avatar crossed the wall with the keyboard"
            finally:
                desktop.keyboard.up("d")
            click = desktop.evaluate("""async () => {
                const { chairs, world } = await import('/world.js');
                const seat = chairs.find(({ id }) => id === 'meeting-left');
                const bounds = document.querySelector('#scene').getBoundingClientRect();
                return { x: seat.x * bounds.width / world.width, y: (seat.y - 6) * bounds.height / world.height };
            }""")
            canvas.click(position=click)
            desktop.get_by_role("button", name="Встать: Кресло слева").wait_for()
            desktop.get_by_role("button", name="Кресло справа", exact=True).click()
            desktop.get_by_role("button", name="Встать: Кресло справа").wait_for()
            desktop.keyboard.press("e")
            desktop.get_by_role("button", name="Кресло справа", exact=True).wait_for()
            desktop.get_by_role("button", name="Кресло у компьютера слева", exact=True).click()
            desktop.get_by_role("button", name="Встать: Кресло у компьютера слева").wait_for()
            desktop.get_by_role("status").get_by_text("Ты сел за компьютер.", exact=False).wait_for()
            desktop.screenshot(path=QA / "computer-desk.png", full_page=True, animations="disabled")
            desktop.get_by_role("button", name="Задачи за ПК", exact=True).click()
            desktop.get_by_role("heading", name="Доска задач", exact=True).wait_for()
            desktop.get_by_role("button", name="План этажа", exact=True).click()
            desktop.get_by_role("button", name="Встать: Кресло у компьютера слева").wait_for()
            desktop.get_by_role("button", name="Взять кофе").click()
            desktop.get_by_role("button", name="Поставить чашку").wait_for()
            desktop.get_by_role("button", name="Поставить чашку").click()
            desktop.get_by_role("button", name="Взять кофе").wait_for()
            open_station(desktop, "Команда")
            desktop.get_by_role("button", name="Закрыть журнал").click()
            assert not desktop.locator("#office-console").is_visible()
            open_station(desktop, "Команда")
            for name in ("Адам", "Алекс", "Амелия", "Боб"):
                desktop.get_by_role("button", name=name, exact=True).wait_for()
            assert desktop.locator(".cast button").count() == 4
            desktop.get_by_role("button", name="Боб", exact=True).click()
            assert desktop.get_by_role("button", name="Боб", exact=True).get_attribute("aria-pressed") == "true"
            assert desktop.get_by_role("button", name="Боб", exact=True).locator(".face").evaluate(
                "(face) => getComputedStyle(face).backgroundPosition"
            ) == "-16px -208px"
            desktop.get_by_label("Твоё имя").fill("Олег")
            desktop.get_by_role("button", name="Сохранить").click()
            for title in ("AI Workflow", "Стек"):
                desktop.get_by_role("link", name=title, exact=True).click()
                desktop.get_by_role("heading", name=title, exact=True).wait_for()
                desktop.go_back()
                desktop.get_by_role("heading", name="Этаж 01").wait_for()

            desktop.get_by_role("button", name="Создать комнату").click()
            link = desktop.get_by_label("Ссылка на комнату").input_value()
            desktop.keyboard.press("Escape")
            mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=1)
            mobile.on("pageerror", lambda error: errors.append(str(error)))
            mobile.goto(URL)
            mobile.locator("#title").wait_for()
            wait_for_value(mobile, "() => document.querySelector('#facade')?.naturalWidth === 1280")
            assert mobile.locator("#entry-door").is_visible()
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            mobile.screenshot(path=QA / "street-mobile.png", full_page=True, animations="disabled")
            mobile.locator("#entry-door").tap()
            mobile.get_by_role("heading", name="Этаж 01").wait_for()
            mobile.goto(link)
            mobile.get_by_text("Общая смена").wait_for()
            desktop.get_by_text("Онлайн: 2").wait_for()
            mobile.get_by_role("button", name="Приблизить", exact=True).tap()
            assert mobile.locator("#map-window").evaluate("(viewport) => viewport.scrollWidth > viewport.clientWidth")
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            mobile.get_by_role("button", name="Весь этаж", exact=True).tap()
            desktop.get_by_role("button", name="Кресло слева", exact=True).click()
            desktop.get_by_role("button", name="Встать: Кресло слева").wait_for()
            occupied = mobile.get_by_role("button", name="Кресло слева", exact=True)
            mobile.locator('[data-furniture=meeting-left][data-state=occupied]').wait_for()
            occupied.tap()
            mobile.get_by_text("Кресло занято.", exact=True).wait_for()
            mobile.get_by_role("button", name="Кресло справа", exact=True).tap()
            mobile.get_by_role("button", name="Встать: Кресло справа").wait_for()
            desktop.locator('[data-furniture=meeting-right][data-state=occupied]').wait_for()
            desktop.screenshot(path=QA / "limezu-chairs-desktop.png", full_page=True, animations="disabled")
            mobile.screenshot(path=QA / "limezu-chairs-mobile.png", full_page=True, animations="disabled")
            desktop.keyboard.press("d")
            mobile.locator('[data-furniture=meeting-left][data-state=free]').wait_for()
            mobile.get_by_role("button", name="Встать: Кресло справа").tap()
            open_station(mobile, "Команда", touch=True)
            mobile.set_viewport_size({"width": 320, "height": 844})
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            mobile.set_viewport_size({"width": 390, "height": 844})
            mobile.screenshot(path=QA / "cast-mobile.png", full_page=True, animations="disabled")
            mobile.get_by_label("Твоё имя").fill("Лина")
            mobile.get_by_role("button", name="Сохранить").tap()
            desktop.get_by_text("Лина", exact=True).wait_for()
            open_station(desktop, "Доска задач")
            row = add_board_task(desktop, "Сводка общей смены", "Собрать факты по текущей доске команды.")
            task_id = row.get_attribute("data-board-task")
            desktop.locator('[data-board-control=owner]').select_option(label="Лина")
            desktop.locator('[data-board-control=minutes]').fill("12")
            desktop.locator('[data-board-action=start]').click()
            desktop.locator('[data-board-action=pause]').wait_for()
            clock = desktop.locator('[data-board-clock]')
            expect(clock).not_to_have_text(clock.text_content(), timeout=3500)
            desktop.locator('[data-board-action=pause]').click()
            desktop.locator('[data-board-action=start]').wait_for()
            expect(desktop.get_by_text("Отчёт по доске", exact=True)).to_have_count(0)
            desktop.screenshot(path=QA / "board-live-desktop.png", full_page=True, animations="disabled")
            mobile.locator('[data-office-view=board]').tap()
            mobile.locator(f'[data-board-task="{task_id}"]').tap()
            expect(mobile.locator('.board-metadata')).to_contain_text("Лина")
            expect(mobile.locator('[data-board-history]')).to_contain_text("Пауза таймера")
            mobile.set_viewport_size({"width": 320, "height": 844})
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            mobile.screenshot(path=QA / "board-live-mobile.png", full_page=True, animations="disabled")
            mobile.set_viewport_size({"width": 390, "height": 844})
            for page in (desktop, mobile):
                page.get_by_role("button", name="Сводка команды", exact=True).click()
                expect(page.locator('[data-metric="online"]')).to_have_text("2")
                page.locator("#office-dashboard .ledger-people").get_by_text("Сводка общей смены", exact=True).wait_for()
            desktop.screenshot(path=QA / "dashboard-desktop.png", full_page=True, animations="disabled")
            mobile.set_viewport_size({"width": 320, "height": 844})
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            mobile.screenshot(path=QA / "dashboard-mobile.png", full_page=True, animations="disabled")
            mobile.set_viewport_size({"width": 390, "height": 844})
            for page in (desktop, mobile):
                page.get_by_role("button", name="План этажа", exact=True).click()

            agent_name = "Дежурный проверки"
            mobile.locator('[data-office-view="agents"]').tap()
            room_id = link.split("#room=")[-1]
            member_key = desktop.evaluate("(id) => localStorage.getItem('shift-manager-' + id)", room_id)
            office_path = f"{URL}/api/rooms/{room_id}"
            api(office_path + "/model-keys", member_key, {"action": "save", "provider": "anthropic", "key": MODEL_KEY})
            api(office_path + "/sync", member_key,
                {"action": "agent-add-model", "provider": "anthropic", "name": agent_name, "model": "qa-claude"})
            expect(mobile.locator("[data-api-agent]").filter(has_text=agent_name)).to_be_visible()
            expect(mobile.locator('[data-api-form="model-key"]')).to_be_hidden()

            def update_shared_queue():
                title = "Задача от коллеги"
                api(office_path + "/sync", member_key,
                    {"action": "task-add", "title": title, "brief": "Проверка обновления общего списка."})
                expect(desktop.locator('[data-board-task]').filter(has_text=title)).to_have_count(1)

            dispatch(desktop, "Сводка общей смены", agent_name, update_queue=update_shared_queue)
            expect(desktop.locator("[data-board-dispatch] .api-status")).to_contain_text("Ответ получен")
            mobile.locator('[data-api-tab="history"]').click()
            expect(mobile.locator(".api-history-entry").filter(has_text="Сводка общей смены")).to_contain_text("Ответ получен")

            review = desktop.locator("[data-board-task]").filter(has_text="Проверить сборку").get_attribute("data-board-task")
            brief = "Пройти к доске и проверить итог сборки."
            api(office_path + "/sync", member_key,
                {"action": "task-edit", "id": review, "title": "Проверить сборку", "brief": brief})
            expect(desktop.locator('[data-board-task]').filter(has_text="Проверить сборку")).to_be_visible()
            desktop.locator(f'[data-board-task="{review}"]').click()
            expect(desktop.locator(".board-brief")).to_have_text(brief)
            dispatch(desktop, "Проверить сборку", agent_name)
            desktop.get_by_role("button", name="API-агенты", exact=True).click()
            assert desktop.locator('[data-api-form="send"], [data-api-form="write"]').count() == 0
            desktop.locator('[data-api-tab="history"]').click()
            for page in (desktop, mobile):
                entry = page.locator(".api-history-entry").filter(has_text="Проверить сборку").filter(has_text="Ответ получен")
                expect(entry).to_be_visible()
            entry = desktop.locator(".api-history-entry").filter(has_text="Проверить сборку").filter(has_text="Ответ получен")
            entry.get_by_text("Прочитать ответ", exact=True).click()
            expect(entry).to_contain_text("Пройти к доске и проверить итог сборки")
            mobile.screenshot(path=QA / "mobile.png", full_page=True, animations="disabled")
            desktop.screenshot(path=QA / "handoff-desktop.png", full_page=True, animations="disabled")

            for width in (320, 390, 740):
                mobile.set_viewport_size({"width": width, "height": 844})
                assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth"), f"Overflow at {width}px"
            mobile.close()
            desktop.get_by_role("link", name="Выйти на главную").click()
            desktop.get_by_text("Текущая сводка твоей комнаты").wait_for()
            expect(desktop.locator(".shift-readings > div")).to_have_count(3)

            report_url = f"{URL}/api/rooms/{room_id}/report"
            report_key = secrets.token_urlsafe(24)
            try:
                api(report_url, report_key)
            except HTTPError as error:
                assert error.code == 404
            else:
                raise AssertionError("Summary unexpectedly enabled without configuration.")
            server.terminate()
            server.wait(timeout=10)
            server = start_server(database, room_id, report_key, extra_env=MODEL_ENV, preload=MODEL_PRELOAD)
            desktop.locator("#entry-door").click()
            desktop.get_by_text("Общая смена").wait_for()
            open_station(desktop, "Доска задач")
            desktop.locator(f'[data-board-task="{task_id}"]').click()
            expect(desktop.locator('[data-board-control=owner] option:checked')).to_have_text("Лина · не в сети")
            expect(desktop.locator('[data-board-history]')).to_contain_text("Пауза таймера")
            desktop.locator('[data-office-view="agents"]').click()
            desktop.locator('[data-api-tab="history"]').click()
            history = desktop.locator(".api-history-entry").filter(has_text="Проверить сборку").filter(has_text="Ответ получен")
            history.get_by_text("Прочитать ответ", exact=True).click()
            expect(history).to_contain_text("Пройти к доске и проверить итог сборки")
            assert next(item for item in api(office_path + "/sync", member_key, {"action": "observe"})["agents"]
                        if item["name"] == agent_name)["mode"] == "active"
            assert api(report_url, report_key)["done"] == 1
            preview = subprocess.check_output(
                ["node", "connectors/telegram-shift.mjs"], cwd=ROOT, timeout=15, encoding="utf-8",
                env={**os.environ, "SHIFT_REPORT_URL": report_url, "SHIFT_REPORT_KEY": report_key},
            )
            assert "Сводка команды" in preview and "1 готово" in preview
            assert not errors, errors
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    smoke()
    print("PASS: arrival, live cutaway, office, assignment, timers, mobile, dashboard, agent handoff, SQLite")
