"""Verify manager-only Telegram settings with an isolated server and a fake Telegram response."""

import os
import json
from contextlib import closing
from pathlib import Path
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
import time

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
URL = "http://127.0.0.1:4223"
TOKEN = "123456789:only_example_token_for_ui-tests"


def verify():
    with TemporaryDirectory() as workdir, sync_playwright() as pw:
        temp = Path(workdir)
        database = temp / "report.sqlite"
        shim = temp / "fake-telegram.mjs"
        shim.write_text("""
        const nativeFetch = fetch;
        globalThis.fetch = async (input, options) => {
          if (new URL(String(input)).hostname !== 'api.telegram.org') return nativeFetch(input, options);
          const data = JSON.parse(options.body);
          const heading = data.entities?.find(({ type }) => type === 'bold');
          if (data.chat_id !== '-1001234567890' || !data.text.includes('Открытые задачи') ||
              !heading || !data.text.slice(heading.offset, heading.offset + heading.length).includes('Ежедневный отчёт')) {
            return new Response(null, { status: 400 });
          }
          return Response.json({ ok: true, result: { message_id: 1 } });
        };
        """, encoding="utf-8")
        def start():
            return subprocess.Popen(
                ["node", "--import", shim.as_uri(), "server.mjs"], cwd=ROOT, stdout=subprocess.PIPE, encoding="utf-8",
                env={**os.environ, "HOST": "127.0.0.1", "PORT": "4223", "SHIFT_DB_PATH": str(database),
                     "SHIFT_TELEGRAM_KEY": "ab" * 32},
            )

        server = start()
        try:
            assert URL in server.stdout.readline()
            browser = pw.chromium.launch(timeout=15000)
            manager = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
            employee = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
            errors = []
            manager.on("pageerror", lambda error: errors.append(str(error)))
            employee.on("pageerror", lambda error: errors.append(str(error)))
            manager.goto(URL + "/office?view=dashboard")
            manager.get_by_role("button", name="Пригласить сотрудника").click()
            invite = manager.get_by_label("Ссылка на комнату").input_value().replace("#", "?view=dashboard#", 1)
            manager.keyboard.press("Escape")
            employee.goto(invite)
            expect(employee.locator("#team-role")).to_have_text("Сотрудник")
            expect(employee.locator('[data-team-tab="report"]')).to_be_hidden()
            manager.get_by_role("button", name="Telegram-отчёт").click()
            report = manager.locator("#dashboard-report")
            expect(report.locator("[data-report-delivery]")).to_contain_text("выключена")
            report.get_by_label("Токен бота").fill(TOKEN)
            report.get_by_label("Chat ID").fill("-1001234567890")
            report.get_by_label("Время отправки").fill("20:30")
            report.get_by_role("button", name="Сохранить настройки").click()
            expect(report.get_by_role("status")).to_have_text("Настройки Telegram сохранены.")
            expect(report.locator("[data-report-delivery]")).to_contain_text("20:30")
            expect(report.get_by_label("Токен бота")).to_have_value("")
            with closing(sqlite3.connect(database)) as db:
                payload = db.execute("SELECT payload FROM rooms").fetchone()[0]
            assert TOKEN not in payload
            report.get_by_role("button", name="Посмотреть отчёт").click()
            expect(report.locator("pre")).to_contain_text("Выполнено за 24 часа — 0")
            expect(report.locator("pre")).not_to_contain_text("После срока — 0")
            expect(report.locator("pre strong").filter(has_text="API-агенты — 0")).to_be_visible()
            report.get_by_role("button", name="Пробная отправка").click()
            expect(report.get_by_role("status")).to_have_text("Отчёт отправлен в Telegram.")
            manager.screenshot(path=QA / "telegram-settings.png")
            manager.set_viewport_size({"width": 390, "height": 844})
            assert manager.evaluate("document.documentElement.scrollWidth === innerWidth")
            manager.screenshot(path=QA / "telegram-settings-mobile.png", full_page=True)
            manager.locator('[data-office-view="board"]').click()
            expect(manager.get_by_text("Отчёт по доске", exact=True)).to_have_count(0)
            manager.locator('[data-office-view="agents"]').click()
            expect(manager.get_by_text("Здесь появятся подключённые модели.", exact=True)).to_be_visible()
            expect(manager.get_by_role("button", name="Ссылка для подключения", exact=True)).to_have_count(0)
            manager.locator('[data-office-view="dashboard"]').click()
            assert not errors, errors
            browser.close()
            server.terminate()
            server.wait(timeout=10)
            # Move only the isolated fixture's deadline into the past and restart with no open browser.
            with closing(sqlite3.connect(database)) as db:
                stored = json.loads(db.execute("SELECT payload FROM rooms").fetchone()[0])
                stored["telegramReport"]["nextAt"] = int(time.time() * 1000) - 1
                db.execute("UPDATE rooms SET payload = ?", (json.dumps(stored),))
                db.commit()
            server = start()
            assert URL in server.stdout.readline()
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                with closing(sqlite3.connect(database)) as db:
                    stored = json.loads(db.execute("SELECT payload FROM rooms").fetchone()[0])
                if (stored["telegramReport"].get("lastDelivery") or {}).get("status") == "sent":
                    break
                time.sleep(.15)
            else:
                raise AssertionError("The scheduled report was not sent after restart")
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    verify()
    print("PASS: Telegram settings, role access, preview, mock send, encryption, mobile and disabled schedule")
