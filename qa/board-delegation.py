"""Verify branch delegation through the board and through the room API."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from smoke import start_server


PORT = 4241
URL = f"http://127.0.0.1:{PORT}"
QA = Path(__file__).parent


def verify(browser, request):
    room_id = request.post(f"{URL}/api/rooms", data={}).json()["id"]
    route = f"{URL}/api/rooms/{room_id}"
    manager, lead, child, grandchild, peer = [
        request.post(f"{route}/join", data={"name": name}).json()
        for name in ("Начальник", "Руководитель ветки", "Младший", "Стажёр", "Коллега")
    ]

    def sync(actor, action, expected=200, **values):
        response = request.post(f"{route}/sync", headers={"Authorization": f"Bearer {actor['token']}"},
                                data={"action": action, **values})
        assert response.status == expected, response.text()
        return response.json()

    def board(actor):
        page = browser.new_page(reduced_motion="reduce")
        key = json.dumps(f"shift-member-{room_id}")
        token = json.dumps(actor["token"])
        page.add_init_script(f"sessionStorage.setItem({key}, {token})")
        page.goto(f"{URL}/office?view=board#room={room_id}")
        expect(page.locator("#office-mode")).to_have_text("Общая смена")
        return page

    def position(title, parent):
        return sync(manager, "position-create", title=title, parentId=parent)["positions"][-1]["id"]

    lead_position = position("Техлид", "head")
    child_position = position("Разработчик", lead_position)
    grandchild_position = position("Стажёр", child_position)
    lead_id, child_id, grandchild_id, peer_id = (actor["player"]["id"] for actor in (lead, child, grandchild, peer))
    sync(manager, "member-position", id=lead_id, positionId=lead_position)
    leader, junior = board(lead), board(child)
    add = leader.get_by_role("button", name="Новая задача")
    expect(add).to_be_hidden()
    expect(junior.get_by_role("button", name="Новая задача")).to_be_hidden()
    sync(manager, "member-position", id=child_id, positionId=child_position)
    sync(manager, "member-position", id=grandchild_id, positionId=grandchild_position)
    expect(add).to_be_visible()
    expect(leader.locator('[data-board-filter="branch"]')).to_have_attribute("aria-pressed", "true")
    task = sync(manager, "task-add", title="Задача руководителя", ownerId=lead_id)["task"]
    downstream = sync(manager, "task-add", title="Задача стажёра", ownerId=grandchild_id)["task"]
    expect(leader.locator(f'[data-board-task="{downstream["id"]}"]')).to_be_visible()

    add.click()
    form = leader.locator("[data-board-composer]")
    recipients = form.get_by_label("Исполнитель новой задачи")
    expect(recipients.locator("option")).to_have_count(3)
    assert set(recipients.locator("option").evaluate_all("(options) => options.map(option => option.value)")) == {"", child_id, grandchild_id}
    form.get_by_label("Название", exact=True).fill("Поручение младшему")
    recipients.select_option(value=child_id)
    form.get_by_role("button", name="Добавить на доску").click()
    expect(leader.locator("[data-board-detail-title]")).to_have_text("Поручение младшему")
    expect(leader.locator('[data-board-filter="branch"]')).to_have_attribute("aria-pressed", "true")
    leader.reload()
    expect(leader.locator("[data-board-detail-title]")).to_have_text("Поручение младшему")
    expect(leader.locator('[data-board-filter="branch"]')).to_have_attribute("aria-pressed", "true")

    own_task = leader.locator(f'[data-board-task="{task["id"]}"]')
    own_task.click()
    operator = leader.get_by_label("Исполнитель", exact=True)
    expect(operator).to_have_value(lead_id)
    expect(operator.locator("option:checked")).to_have_text("Руководитель ветки (я)")
    operator.select_option(value=child_id)
    expect(operator).to_have_value(child_id)
    expect(junior.locator(f'[data-board-task="{task["id"]}"]')).to_be_visible()
    assert next(item for item in sync(lead, "observe")["tasks"] if item["id"] == task["id"])["ownerId"] == child_id
    leader.locator(".board-detail").screenshot(path=QA / "board-delegation-desktop.png")
    sync(lead, "task-assign", 403, id=task["id"], ownerId=peer_id)
    sync(grandchild, "task-add", 403, title="Проверка запрета", ownerId=lead_id)

    sync(manager, "member-position", id=child_id, positionId="employee")
    sync(manager, "member-position", id=grandchild_id, positionId="employee")
    expect(add).to_be_hidden()
    expect(leader.locator('[data-board-filter="mine"]')).to_have_attribute("aria-pressed", "true")


if __name__ == "__main__":
    with TemporaryDirectory() as workdir, sync_playwright() as playwright, playwright.chromium.launch() as browser:
        server = start_server(str(Path(workdir) / "room.sqlite"), port=PORT)
        try:
            verify(browser, playwright.request.new_context())
        finally:
            server.terminate()
            server.wait(timeout=10)
    print("PASS: live branch permissions, scoped creation, self-delegation, reload and revocation")
