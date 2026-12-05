"""Exercise background model requests after closing the dispatcher's tab."""

import os
import sqlite3
import json
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep

from playwright.sync_api import expect, sync_playwright

from smoke import MODEL_ENV, MODEL_KEY, add_board_task, start_server


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
PORT = 4211
URL = f"http://127.0.0.1:{PORT}/office?view=agents"
KEY = MODEL_KEY
ROTATED = "fixture-only-rotated-never-a-real-key-54321"
ENV = MODEL_ENV


def create_room(page):
    if page.locator("html[data-public-office]").count():
        expect(page.locator("#office-mode")).to_have_text("Общая смена")
    else:
        page.get_by_role("button", name="Создать комнату для API").click()


def save_key(page, provider, key=KEY):
    page.get_by_label("Провайдер", exact=True).select_option(provider)
    form = page.locator('[data-api-form="model-key"]')
    form.get_by_label("API-ключ провайдера").fill(key)
    with page.expect_response(lambda response: response.url.endswith("/model-keys")) as call:
        form.locator("[type=submit]").click()
    assert call.value.ok
    assert key not in call.value.text() and "modelKeys" not in call.value.json()
    expect(form.get_by_label("API-ключ провайдера")).to_have_value("")
    expect(page.locator(".api-key-state")).to_contain_text("Ключ сохранён зашифрованным")


def register(page, title, provider, model):
    form = page.locator('[data-api-form="model"]')
    form.get_by_label("Имя облачного агента").fill(title)
    page.get_by_label("Провайдер", exact=True).select_option(provider)
    form.get_by_label("Модель").fill(model)
    expect(form.locator('input[type="password"]')).to_have_count(0)
    with page.expect_response(lambda response: "/sync" in response.url and "agent-add-model" in (response.request.post_data or "")) as call:
        form.get_by_role("button", name="Подключить модель").click()
    assert call.value.ok
    assert KEY not in (call.value.request.post_data or "") and KEY not in call.value.text()
    expect(page.locator("[data-api-agent]").filter(has_text=title)).to_be_visible()


def send(page, name, title, brief, from_composer=False):
    if page.locator('[data-office-view="board"]').get_attribute("aria-pressed") != "true":
        page.locator('[data-office-view="board"]').click()
    if from_composer:
        page.get_by_role("button", name="Новая задача").click()
        composer = page.locator("[data-board-composer]")
        composer.get_by_label("Название", exact=True).fill(title)
        composer.get_by_label("Что нужно сделать", exact=True).fill(brief)
        composer.get_by_label("Исполнитель новой задачи").select_option(label=name)
        composer.get_by_role("button", name="Создать и передать агенту").click()
    else:
        add_board_task(page, title, brief)
        page.locator('[data-board-control="owner"]').select_option(label=name)
    expect(page.locator("[data-board-detail-title]")).to_have_text(title)
    receipt = page.locator("[data-board-dispatch]")
    expect(receipt).to_be_visible()
    return receipt


def verify():
    with TemporaryDirectory() as workdir, sync_playwright() as playwright:
        filename = str(Path(workdir) / "models.sqlite")
        server = start_server(filename, port=PORT, extra_env=ENV, preload="./qa/provider-fixture.mjs")
        try:
            browser = playwright.chromium.launch()
            owner = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
            errors = []
            room_payloads = []
            provider_calls = []
            owner.on("request", lambda request: room_payloads.append(request.post_data or "") if "/sync" in request.url else None)
            def no_browser_provider(route):
                provider_calls.append(route.request.url)
                route.abort()

            def persisted_room():
                with closing(sqlite3.connect(filename)) as connection:
                    payload = connection.execute("SELECT payload FROM rooms").fetchone()[0]
                assert KEY not in payload and ROTATED not in payload
                return json.loads(payload)

            owner.route("https://api.{openai,anthropic}.com/**", no_browser_provider)
            owner.on("page", lambda new_page: new_page.on("pageerror", lambda error: errors.append(str(error))))
            page = owner.new_page()
            page.goto(URL)
            create_room(page)
            expect(page.get_by_text("Подключить отдельный процесс", exact=True)).to_have_count(0)
            expect(page.get_by_role("button", name="Ссылка для подключения", exact=True)).to_have_count(0)
            expect(page.get_by_role("button", name="Подключить модель")).to_be_disabled()
            save_key(page, "openai")
            register(page, "Редактор OpenAI", "openai", "gpt-5.4-mini")
            save_key(page, "anthropic")
            register(page, "Читатель Claude", "anthropic", "claude-haiku-5-5")
            assert set(persisted_room()["modelKeys"]) == {"anthropic", "openai"}
            if os.environ.get("SHIFT_QA_CAPTURE") == "1":
                page.screenshot(path=QA / "model-console-desktop.png", full_page=True)
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
            if os.environ.get("SHIFT_QA_CAPTURE") == "1":
                page.screenshot(path=QA / "model-console-mobile.png", full_page=True)
            page.set_viewport_size({"width": 1440, "height": 900})
            address = page.url
            receipt = send(page, "Редактор OpenAI", "Текст сводки", "Собери первые два шага смены.", from_composer=True)
            expect(page.get_by_text("Задача создана и передана агенту.", exact=True)).to_have_count(0)
            expect(receipt).to_contain_text("Ответ получен")
            expect(receipt.locator("[data-board-chat-reply]")).to_contain_text("Проверочный ответ OpenAI")
            second = send(page, "Читатель Claude", "Текст отчёта", "Дай короткое резюме.")
            board_url = page.url
            page.close()
            deadline = monotonic() + 8
            while True:
                task = next(item for item in persisted_room()["tasks"] if item["title"] == "Текст отчёта")
                if task["apiJob"]["status"] == "complete":
                    break
                assert task["apiJob"]["status"] in ("queued", "running") and monotonic() < deadline, task["apiJob"]
                sleep(0.08)
            assert task["apiResult"]["text"] == "Проверочный ответ Claude"
            page = owner.new_page()
            page.goto(board_url)
            second = page.locator("[data-board-dispatch]")
            expect(second).to_contain_text("Ответ получен")
            expect(second).to_contain_text("144 ток. на входе")
            expect(second.locator("[data-board-chat-reply]")).to_contain_text("Проверочный ответ Claude")
            page.locator('[data-office-view="agents"]').click()
            page.locator('[data-api-tab="history"]').click()
            history = page.locator(".api-history-entry").filter(has_text="Текст отчёта")
            history.get_by_text("Прочитать ответ", exact=True).click()
            expect(history).to_contain_text("144 ток. на входе")
            page.locator('[data-api-tab="settings"]').click()

            guest = browser.new_page(reduced_motion="reduce")
            guest.goto(address)
            expect(guest.locator("[data-api-agent]").filter(has_text="Редактор OpenAI")).to_be_visible()
            expect(guest.locator('[data-api-form="model"]')).to_be_hidden()
            expect(guest.locator('[data-api-form="model-key"]')).to_be_hidden()
            expect(guest.get_by_role("button", name="Подключения", exact=True)).to_be_visible()
            expect(guest.get_by_role("button", name="Настройки", exact=True)).to_have_count(0)
            expect(guest.get_by_text("Подключить отдельный процесс", exact=True)).to_be_hidden()
            expect(guest.locator("[data-api-agent] button")).to_have_count(0)
            guest.set_viewport_size({"width": 390, "height": 844})
            if os.environ.get("SHIFT_QA_CAPTURE") == "1":
                guest.screenshot(path=QA / "api-agents-employee-mobile.png", full_page=True)
            room_id = address.rsplit("#room=", 1)[1]
            guest_token = guest.evaluate("(id) => sessionStorage.getItem('shift-member-' + id)", room_id)
            model_id = guest.locator("[data-api-agent]").filter(has_text="Редактор OpenAI").get_attribute("data-api-agent")
            api = f"{URL.split('/office', 1)[0]}/api/rooms/{room_id}"
            guest_headers = {"Authorization": f"Bearer {guest_token}"}
            denied = guest.request.post(api + "/sync",
                                        headers={"Authorization": f"Bearer {guest_token}"},
                                        data={"action": "agent-write-task", "agentId": model_id,
                                              "title": "Чужой агент", "brief": "Не должно попасть на доску."})
            assert denied.status == 403
            for action in ("save", "remove"):
                denied = guest.request.post(api + "/model-keys", headers=guest_headers,
                                            data={"action": action, "provider": "anthropic", "key": ROTATED})
                assert denied.status == 403 and ROTATED not in denied.text()

            page.set_viewport_size({"width": 1440, "height": 900})
            register(page, "Проверка ошибки", "openai", "qa-reject")
            failed = send(page, "Проверка ошибки", "Тест ответа", "Запрос с неверным ключом.")
            expect(failed).to_contain_text("Провайдер отклонил API-ключ или доступ к модели.")
            assert KEY not in page.locator("#office-agents").inner_text()
            assert all(KEY not in body for body in room_payloads)
            assert page.evaluate("(key) => !JSON.stringify([localStorage, sessionStorage]).includes(key)", KEY)
            assert not provider_calls
            persisted_room()
            assert not errors, errors

            page.reload()
            page.locator('[data-office-view="agents"]').click()
            page.locator('[data-api-tab="settings"]').click()
            expect(page.locator("[data-api-agent]").filter(has_text="Редактор OpenAI")).to_contain_text("Принимает задачи")
            page.locator('[data-office-view="board"]').click()
            page.locator("[data-board-task]").filter(has_text="Текст сводки").click()
            expect(page.locator("[data-board-dispatch]")).to_contain_text("Ответ получен")
            server.terminate()
            server.wait(timeout=10)
            server = start_server(filename, port=PORT, extra_env=ENV, preload="./qa/provider-fixture.mjs")
            page.reload()
            expect(page.locator("[data-board-dispatch]")).to_contain_text("Ответ получен")
            page.locator('[data-office-view="agents"]').click()
            page.locator('[data-api-tab="settings"]').click()
            expect(page.locator("[data-api-agent]").filter(has_text="Редактор OpenAI")).to_contain_text("Принимает задачи")
            expect(page.locator("[data-api-agent]").filter(has_text="Читатель Claude")).to_contain_text("Принимает задачи")
            expect(page.locator('[data-api-form="write"], [data-api-form="send"]')).to_have_count(0)
            previous = persisted_room()["modelKeys"]
            assert set(previous) == {"anthropic", "openai"}

            save_key(page, "anthropic", ROTATED)
            assert persisted_room()["modelKeys"]["anthropic"] != previous["anthropic"]
            assert persisted_room()["modelKeys"]["openai"] == previous["openai"]
            register(page, "Агент команды", "anthropic", "qa-rotated")
            row = guest.locator("[data-api-agent]").filter(has_text="Агент команды")
            expect(row).to_contain_text("Принимает задачи")
            token = page.evaluate("(id) => localStorage.getItem('shift-manager-' + id)", room_id)
            owner_headers = {"Authorization": f"Bearer {token}"}
            state = guest.request.post(api + "/sync", headers=guest_headers, data={"action": "observe"}).json()
            assert state["modelProviders"]["anthropic"] and "modelKeys" not in state
            guest_id = next(item["id"] for item in state["team"] if item["role"] == "employee")
            created = page.request.post(api + "/sync", headers=owner_headers,
                                        data={"action": "task-add", "ownerId": guest_id, "title": "Задача сотрудника",
                                              "brief": "Сделай краткую сводку."})
            assert created.ok, created.text()
            task_id = created.json()["task"]["id"]
            guest.locator('[data-office-view="board"]').click()
            guest.locator(f'[data-board-task="{task_id}"]').click()
            job = guest.locator("[data-board-dispatch]")
            job.locator("summary").first.click()
            job.get_by_label("Агент").select_option(label="Агент команды")
            job.get_by_role("button", name="Отправить задачу").click()
            expect(job).to_contain_text("Ответ получен")

            # Deleting one provider key leaves the other provider and previous replies intact.
            page.get_by_label("Провайдер", exact=True).select_option("anthropic")
            page.get_by_role("button", name="Удалить ключ").click()
            page.get_by_role("button", name="Подтвердить удаление").click()
            expect(page.locator(".api-key-state")).to_contain_text("Введи и сохрани API-ключ")
            expect(page.locator("[data-api-agent]").filter(has_text="Агент команды")).to_contain_text("Требуется API-ключ Claude")
            expect(page.locator("[data-api-agent]").filter(has_text="Редактор OpenAI")).to_contain_text("Принимает задачи")
            expect(job).to_contain_text("Ответ получен")
            stopped = guest.request.post(api + "/sync", headers=guest_headers,
                                         data={"action": "agent-send-task", "taskId": task_id, "agentId": row.get_attribute("data-api-agent")})
            assert stopped.status == 503
            assert set(persisted_room()["modelKeys"]) == {"openai"}
            independent = page.request.post(f"{URL.split('/office', 1)[0]}/api/rooms", data={}).json()["id"]
            new_team = page.request.post(f"{URL.split('/office', 1)[0]}/api/rooms/{independent}/join", data={"name": "Другая команда"}).json()
            assert new_team["state"]["modelProviders"] == {"anthropic": False, "openai": False}
            assert all(KEY not in body and ROTATED not in body for body in room_payloads)
            guest.close()
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    verify()
    print("PASS: encrypted room keys, rotation and deletion, staff dispatch, isolation and persistence after restart")
