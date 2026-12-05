"""Exercise a board conversation, task approval, report attachments and Telegram alerts."""

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
from time import monotonic, sleep

from playwright.sync_api import expect, sync_playwright

from smoke import MODEL_ENV, start_server


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
model_qa = run_path(str(QA / "model-console.py"))
register, save_key, send = (model_qa[name] for name in ("register", "save_key", "send"))
PORT = 4211
BOT = "123456789:only_example_token_for_unit-tests"


def verify(base, log):
    with sync_playwright() as playwright, playwright.chromium.launch() as browser:
        context = browser.new_context(viewport={"width": 1280, "height": 900}, reduced_motion="reduce")
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base + "/office?view=agents")
        model_qa["create_room"](page)
        save_key(page, "anthropic")
        register(page, "Координатор Claude", "anthropic", "claude-haiku-5-5")
        office = page.url
        room_id = office.rsplit("#room=", 1)[1]
        token = page.evaluate("(id) => localStorage.getItem('shift-manager-' + id)", room_id)
        path = f"{base}/api/rooms/{room_id}"

        def post(actor, endpoint, data, status=200, browser_page=page):
            response = browser_page.request.post(path + endpoint, data=data, headers={"Authorization": f"Bearer {actor}"})
            assert response.status == status, response.text()
            return response.json()

        def state():
            return post(token, "/sync", {"action": "observe"})

        guest = browser.new_page(reduced_motion="reduce")
        guest.add_init_script("localStorage.setItem('shift-name', 'Антон')")
        guest.goto(office)
        expect(guest.locator("[data-api-agent]").filter(has_text="Координатор Claude")).to_be_visible()
        guest_token = guest.evaluate("(id) => sessionStorage.getItem('shift-member-' + id)", room_id)
        expect(page.get_by_role("button", name="Команды Claude")).to_have_count(0)
        discussion = send(page, "Координатор Claude", "Обновить работу отдела",
                          "Создай задачу «Проверить приёмку» для Антона на 45 минут чистой работы.", from_composer=True)
        preview = discussion.locator('[data-proposal-status="pending"]')
        expect(preview).to_contain_text("Создать задачу «Проверить приёмку»")
        expect(preview).to_contain_text("Лимит таймера — 45 мин")
        before = state()
        task = next(item for item in before["tasks"] if item["title"] == "Обновить работу отдела")
        task_id = task["id"]
        proposal = task["agentChat"][-1]["proposal"]
        assert all(item["title"] != "Проверить приёмку" for item in before["tasks"])
        confirm = {"action": "agent-confirm", "taskId": task_id, "proposalId": proposal["id"]}
        post(guest_token, "/sync", confirm, 403, browser_page=guest)
        guest_state = post(guest_token, "/sync", {"action": "observe"}, browser_page=guest)
        same = next(item for item in guest_state["tasks"] if item["id"] == task_id)
        assert "agentChat" not in same and not same["apiResult"]["text"]

        if os.environ.get("SHIFT_QA_CAPTURE") == "1":
            page.screenshot(path=QA / "agent-chat-desktop.png", full_page=True)
        page.set_viewport_size({"width": 390, "height": 844})
        page.locator(f'[data-board-task="{task_id}"]').click()
        expect(preview).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        if os.environ.get("SHIFT_QA_CAPTURE") == "1":
            page.screenshot(path=QA / "agent-chat-mobile.png", full_page=True)
        page.reload()
        expect(preview).to_contain_text("Исполнитель — Антон")
        preview.get_by_role("button", name="Подтвердить изменения").click()
        completions = discussion.locator("[data-board-chat-completion]")
        expect(completions).to_have_count(1)
        expect(completions.first).to_contain_text("Создана задача «Проверить приёмку». Исполнитель — Антон.")
        expect(completions.first).to_contain_text("Лимит таймера — 45 мин")
        post(token, "/sync", confirm)
        page.reload()
        expect(completions).to_have_count(1)
        expect(completions.first).to_contain_text("Создана задача «Проверить приёмку».")
        if os.environ.get("SHIFT_QA_CAPTURE") == "1":
            completions.first.screenshot(path=QA / "agent-chat-completion-mobile.png")
        after = state()
        added = [item for item in after["tasks"] if item["title"] == "Проверить приёмку"]
        assert len(added) == 1 and added[0]["owner"] == "Антон"
        assert added[0]["timer"]["limitMs"] == 45 * 60_000 and added[0]["timer"]["startedAt"] is None
        guest.goto(office.replace("view=agents", "view=board&task=" + added[0]["id"]))
        expect(guest.get_by_label("Лимит, мин")).to_have_value("45")

        def explain(text):
            discussion.get_by_label("Сообщение агенту").fill(text)
            discussion.get_by_role("button", name="Отправить сообщение").click()

        explain("Теперь поручи Антону на должности Сотрудник открыть смену и проверить таймер. Назначь ему и эту задачу с лимитом полтора часа чистой работы.")
        expect(preview).to_contain_text("Открыть смену")
        expect(preview).to_contain_text("Исполнитель — Антон")
        preview.get_by_role("button", name="Подтвердить изменения").click()
        expect(completions).to_have_count(2)
        expect(completions.last).to_contain_text("Создана задача «Открыть смену». Исполнитель — Антон.")
        expect(completions.last).to_contain_text("Назначена задача «Обновить работу отдела». Исполнитель — Антон.")
        expect(completions.last).to_contain_text("Лимит таймера задачи «Обновить работу отдела» — 90 мин.")
        after = state()
        tasks = [item for item in after["tasks"] if item["title"] in ("Открыть смену", "Проверить таймер")]
        done = next(item for item in tasks if item["title"] == "Открыть смену")
        timed = next(item for item in tasks if item["title"] == "Проверить таймер")
        assert done["owner"] == timed["owner"] == "Антон"
        assert next(item for item in after["tasks"] if item["id"] == task_id)["owner"] == "Антон"

        explain("Добавь Тех.Лид и измени оргструктуру.")
        expect(preview).to_contain_text("Создать должность «Тех.Лид»")
        expect(preview).to_contain_text("Изменить должность «Сотрудник»")
        assert state()["positions"] == before["positions"]
        preview.get_by_role("button", name="Подтвердить изменения").click()
        expect(completions).to_have_count(3)
        positions = state()["positions"]
        lead = next(item for item in positions if item["title"] == "Тех.Лид")
        assert lead["parentId"] == "head"
        assert next(item for item in positions if item["id"] == "employee")["parentId"] == lead["id"]

        post(token, "/sync", {"action": "task-status", "id": task_id, "status": "done"})
        expect(page.get_by_label("Статус", exact=True)).to_have_value("done")
        explain("Подготовь отчёт по задачам файлом.")
        with page.expect_download() as downloaded:
            discussion.get_by_role("button", name="Скачать отчёт (.md)").click()
        report = downloaded.value.path().read_text(encoding="utf-8")
        assert "## К выполнению" in report and "Открыть смену — Антон" in report and "## Готово" in report
        assert "Обновить работу отдела — Антон" in report.split("## Готово", 1)[1]
        guest_view = post(guest_token, "/sync", {"action": "observe"}, browser_page=guest)
        assert all(not item.get("agentChat") for item in guest_view["tasks"])
        assert not next(item for item in guest_view["tasks"] if item["id"] == task_id)["apiResult"]["text"]
        guest.close()

        explain("удали чужую задачу")
        expect(discussion.get_by_text("Агент вернул неполный ответ.", exact=False).last).to_be_visible()
        assert len(state()["tasks"]) == len(after["tasks"])

        explain("Создай Антону задачу «Сверить план» до следующей недели.")
        expect(preview).to_contain_text("Срок —")
        requested = next(item for item in state()["tasks"] if item["id"] == task_id)["apiJob"]["queuedAt"]
        preview.get_by_role("button", name="Подтвердить изменения").click()
        expect(completions.last).to_contain_text("Создана задача «Сверить план».")
        week_task = next(item for item in state()["tasks"] if item["title"] == "Сверить план")
        assert week_task["deadline"]["at"] == requested + 7 * 86_400_000
        page.get_by_role("button", name="К списку задач").click()
        page.locator(f'[data-board-task="{week_task["id"]}"]').click()
        week_clock = page.locator("[data-board-deadline] output")
        expect(week_clock).to_have_text(re.compile(r"[67] д \d\d:\d\d:\d\d"))
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        week_url = page.url
        page.close()
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(week_url)
        expect(page.locator("[data-board-deadline] output")).to_have_text(re.compile(r"[67] д \d\d:\d\d:\d\d"))

        page.locator('[data-office-view="dashboard"]').click()
        page.locator('[data-team-tab="report"]').click()
        form = page.locator("#dashboard-report form")
        form.get_by_label("Токен бота").fill(BOT)
        form.get_by_label("Chat ID").fill("123456789")
        zone = timezone(timedelta(hours=4))
        form.get_by_label("Время отправки").fill((datetime.now(zone) + timedelta(hours=8)).strftime("%H:%M"))
        form.get_by_role("button", name="Сохранить настройки").click()
        expect(page.get_by_text("Настройки Telegram сохранены.")).to_be_visible()
        expect(page.get_by_text(re.compile("когда истекает лимит таймера"))).to_be_visible()

        post(token, "/sync", {"action": "task-status", "id": done["id"], "status": "done"})
        post(token, "/sync", {"action": "task-status", "id": done["id"], "status": "done"})
        post(token, "/sync", {"action": "task-timer", "id": timed["id"], "operation": "start", "minutes": 1})
        assert not errors, errors
        page.close()
        browser.close()

    def messages():
        return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    deadline = monotonic() + 8
    while not any("Задача выполнена" in message for message in messages()):
        assert monotonic() < deadline, "Completion did not arrive promptly"
        sleep(0.1)
    if "--skip-deadline" not in sys.argv:
        deadline = monotonic() + 68
        while not any("Время по таймеру истекло" in message for message in messages()):
            assert monotonic() < deadline, "Timer alert did not arrive after the browser closed"
            sleep(0.15)
        assert sum("Проверить таймер" in message for message in messages()) == 1
    assert sum("Открыть смену" in message for message in messages()) == 1


if __name__ == "__main__":
    if "--cloud" in sys.argv:
        verify("http://127.0.0.1:4215", Path(os.environ["SHIFT_QA_TELEGRAM_LOG"]))
    else:
        with TemporaryDirectory() as workdir:
            log = Path(workdir) / "telegram.jsonl"
            env = {**MODEL_ENV, "SHIFT_QA_TELEGRAM_LOG": str(log)}
            server = start_server(str(Path(workdir) / "office.sqlite"), port=PORT, extra_env=env, preload="./qa/provider-fixture.mjs")
            try:
                verify(f"http://127.0.0.1:{PORT}", log)
            finally:
                server.terminate()
                server.wait(timeout=10)
    print("PASS: board chat context, task approval and assignment, confirmed organization changes, report download, role guards and Telegram")
