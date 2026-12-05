"""Check hosted models and room ownership in a local Cloudflare Worker."""

from runpy import run_path
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = "http://127.0.0.1:4215"
model_qa = run_path(str(ROOT / "qa" / "model-console.py"))
register, send, save_key = (model_qa[name] for name in ("register", "send", "save_key"))


def verify():
    tag = uuid4().hex[:5]
    agent, title = f"Сервер Claude {tag}", f"Сводка кандидата {tag}"
    with sync_playwright() as playwright, playwright.chromium.launch() as browser:
        owner_context = browser.new_context(reduced_motion="reduce")
        owner = owner_context.new_page()
        guest = browser.new_page(reduced_motion="reduce")
        guest.add_init_script("if (!localStorage.getItem('shift-name')) localStorage.setItem('shift-name', 'Тестовый сотрудник')")
        errors = []
        owner_context.on("page", lambda page: page.on("pageerror", lambda error: errors.append(str(error))))
        owner.on("pageerror", lambda error: errors.append(str(error)))
        guest.on("pageerror", lambda error: errors.append(str(error)))

        owner.goto(URL + "/")
        expect(owner.locator("#facade")).to_have_attribute("src", "/pixels/shift-facade-rooms.png")
        denied = guest.request.post(URL + "/api/rooms/shifthq-test-room-000001/join", data={"name": "Аноним"})
        assert denied.status in (403, 404)
        owner.get_by_role("link", name="Открыть игровой этаж на всю вкладку", exact=True).click()
        expect(owner.locator("#office-mode")).to_have_text("Общая смена")
        owner.locator('[data-office-view="dashboard"]').click()
        expect(owner.locator("#team-role")).to_have_text("Начальник отдела")
        room_id = owner.url.rsplit("#room=", 1)[1]
        owner.goto(URL + "/office?view=agents")
        expect(owner.locator("[data-api-form=model-key]")).to_be_visible()
        assert owner.url.rsplit("#room=", 1)[1] == room_id
        save_key(owner, "anthropic")
        register(owner, agent, "anthropic", "claude-haiku-5-5")
        address = owner.url
        room_id = address.rsplit("#room=", 1)[1]
        api = f"{URL}/api/rooms/{room_id}"
        assert room_id != "shifthq-test-room-000001"
        assert owner.evaluate("(key) => !JSON.stringify([localStorage, sessionStorage]).includes(key)", model_qa["KEY"])
        owner.get_by_role("button", name="Пригласить", exact=True).click()
        invitation = owner.get_by_label("Ссылка на комнату").input_value()
        assert invitation == URL + "/office#room=" + room_id
        owner.keyboard.press("Escape")
        guest.goto(invitation)
        expect(guest.locator("#office-mode")).to_have_text("Общая смена")
        guest.locator('[data-office-view="dashboard"]').click()
        expect(guest.locator("#team-role")).to_have_text("Сотрудник")
        guest.locator('[data-office-view="agents"]').click()
        expect(guest.locator("[data-api-agent]").filter(has_text=agent)).to_be_visible()
        expect(guest.locator('[data-api-form="model-key"]')).to_be_hidden()
        assert guest.url == address
        expect(guest.locator('[data-api-form="write"], [data-api-form="send"]')).to_have_count(0)
        expect(owner.get_by_text("Подключить отдельный процесс", exact=True)).to_have_count(0)

        agent_id = guest.locator("[data-api-agent]").filter(has_text=agent).get_attribute("data-api-agent")
        guest_token = guest.evaluate("(id) => sessionStorage.getItem('shift-member-' + id)", room_id)
        headers = {"Authorization": f"Bearer {guest_token}"}
        for data in [
            {"action": "agent-config-api", "id": agent_id, "mode": "paused"},
            {"action": "agent-config-model", "id": agent_id, "model": "qa-claude"},
            {"action": "agent-add-model", "provider": "anthropic", "model": "qa-claude", "name": "Не авторизовано"},
        ]:
            denied = guest.request.post(f"{api}/sync", headers=headers, data=data)
            assert denied.status == 403
        for suffix in ["/agent", f"/agents/{agent_id}", f"/agents/{agent_id}/board", f"/agents/{agent_id}/guide.md"]:
            assert guest.request.get(api + suffix, headers=headers).status == 404

        second = guest.request.post(URL + "/api/rooms", data={"name": "Другой отдел"})
        assert second.status == 201
        second_room = second.json()
        assert second_room["id"] != room_id and second_room["state"]["agents"] == []
        assert second_room["state"]["modelProviders"] == {"anthropic": False, "openai": False}
        assert second_room["state"]["team"][0]["role"] == "manager"
        assert guest.request.post(f"{api}/sync", headers={"Authorization": f"Bearer {second_room['token']}"},
                                  data={"action": "observe"}).status == 401

        send(owner, agent, title, "Назови два события смены.")
        task_url = owner.url
        owner.close()
        guest.close()
        owner = owner_context.new_page()
        owner.goto(task_url)
        result = owner.locator("[data-board-dispatch]")
        expect(result).to_contain_text("Ответ получен")
        expect(result).to_contain_text("144 ток.")
        expect(result.locator("[data-board-chat-reply]")).to_contain_text("Проверочный ответ Claude")

        owner.locator('[data-office-view="agents"]').click()
        owner.get_by_label("Провайдер", exact=True).select_option("anthropic")
        expect(owner.get_by_label("API-ключ провайдера")).to_have_value("")
        owner.get_by_role("button", name="Удалить ключ").click()
        owner.get_by_role("button", name="Подтвердить удаление").click()
        expect(owner.locator("[data-api-agent]").filter(has_text=agent)).to_contain_text("Требуется API-ключ Claude")
        # Successful claims are capped without exposing the room owner's session to anyone else.
        for _ in range(13):
            request = Request(URL + "/api/rooms", b'{}', {"Content-Type": "application/json", "Connection": "close"})
            try:
                with urlopen(request, timeout=5) as response:
                    assert response.status == 201
                    response.read()
            except HTTPError as error:
                assert error.code == 429
                break
        else:
            raise AssertionError("Expected the room creation limiter to return HTTP 429")
        assert not errors, errors


if __name__ == "__main__":
    verify()
    print("PASS: public owner entry and resume, room invitations, room isolation, encrypted model keys, model routing and rate limit")
