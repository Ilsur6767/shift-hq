"""Verify the board in Chromium with the live window/theme and controlled room state."""

import functools
import http.server
from pathlib import Path
import threading

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
FIXTURE = r"""<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/board.css">
</head><body><main class="shell"><div style="padding-block:20px">
<section id="office-board"></section>
</div></main><script type="module">
import { renderBoard } from '/board.js';
const root = document.querySelector('#office-board');
const people = [
  {id:'me',name:'Ильсур',online:true},
  {id:'bob',name:'Боб',online:true},
  {id:'adam',name:'Адам',online:false},
];
let next = 0;
const tasks = [
  {id:'a',title:'Проверить сборку', status:'doing', ownerId:'me', owner:'Ильсур',
   brief:'Сверить экран входа и убедиться, что приглашение открывает рабочий этаж.',
   timer:{startedAt:Date.now()-41200,elapsedMs:0,limitMs:1500000},
   result:{kind:'board-audit',completedAt:Date.now(),
    text:'Разбор доски\n\n• 2 задачи в работе\n• 1 задача без исполнителя\n• У 1 задачи запущен таймер'}},
  {id:'b',title:'Собрать сводку смены',status:'todo'},
  {id:'c',title:'Обновить ссылки для команды',status:'doing',ownerId:'adam',owner:'Адам'},
  {id:'d',title:'Согласовать бриф команды',status:'done',ownerId:'bob',owner:'Боб'},
];
window.calls = [];
const paint = () => renderBoard(root, {tasks, people, playerId:'me', now:Date.now(), demo:false}, action);
window.refresh = paint;
window.state = tasks;
function action(name, data) {
  window.calls.push({name,data});
  return new Promise((resolve) => setTimeout(() => {
    const task = tasks.find(({id}) => id === data.id);
    if (name === 'task-add') tasks.push({id:'new'+(++next),title:data.title,brief:data.brief,status:'todo'});
    if (name === 'task-edit') {
      task.title = data.title;
      task.brief = data.brief;
      task.history = [{type:'edit',at:Date.now(),actor:'Ильсур',detail:'Описание обновлено'}];
    }
    if (name === 'task-assign') {
      task.ownerId = data.ownerId;
      task.owner = people.find(({id}) => id === task.ownerId)?.name;
    }
    if (name === 'task-status') {
      task.status = data.status;
      if (data.status === 'done' && task.timer?.startedAt) {
        task.timer.elapsedMs += Date.now() - task.timer.startedAt;
        task.timer.startedAt = null;
      }
    }
    if (name === 'task-timer') {
      task.timer ??= {startedAt:null,elapsedMs:0,limitMs:0};
      const current = task.timer;
      if (data.operation === 'pause') {
        current.elapsedMs += current.startedAt ? Date.now()-current.startedAt : 0;
        current.startedAt = null;
      }
      if (data.operation === 'start') {
        current.startedAt = Date.now();
        if (data.minutes !== undefined) current.limitMs = data.minutes*60000;
      }
      if (data.operation === 'reset') Object.assign(current, {startedAt:null,elapsedMs:0});
    }
    paint();
    resolve(true);
  }, 50));
}
paint();
</script></body></html>"""


class FixtureHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?", 1)[0] == "/fixture":
            payload = FIXTURE.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        else:
            super().do_GET()

    def log_message(self, *_):
        return


def verify():
    static = functools.partial(FixtureHandler, directory=ROOT / "public")
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), static) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                page = browser.new_page(viewport={"width": 1440, "height": 900}, accept_downloads=True)
                base = f"http://127.0.0.1:{server.server_port}/fixture"
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(base)
                assert not errors, errors
                expect(page.get_by_role("heading", name="Доска задач")).to_be_visible()
                expect(page.locator('[data-board-task="c"]')).to_contain_text("не в сети")
                expect(page.locator('[data-board-count]')).to_have_text("1 из 4 готово")
                page.screenshot(path=QA / "board-desktop.png", full_page=True)
                page.locator('[data-board-task="a"]').focus()
                page.keyboard.press("ArrowDown")
                expect(page.locator('[data-board-task="c"]')).to_be_focused()
                expect(page.locator("[data-board-detail-title]")).to_have_text("Обновить ссылки для команды")
                page.keyboard.press("ArrowUp")
                before = page.locator("[data-board-clock]").text_content()
                page.wait_for_function("(old) => document.querySelector('[data-board-clock]').textContent !== old", arg=before)
                page.get_by_role("button", name="Пауза").click()
                expect(page.get_by_role("button", name="Продолжить")).to_be_focused()
                page.get_by_role("button", name="Сбросить").click()
                expect(page.get_by_role("button", name="Обнулить")).to_be_focused()
                page.get_by_role("button", name="Обнулить").click()
                expect(page.locator("[data-board-clock]")).to_have_text("25:00")
                minutes = page.get_by_label("Лимит, мин")
                minutes.fill("18")
                page.evaluate("window.state[0].brief = 'Бриф обновлён в другой вкладке'; window.refresh()")
                expect(minutes).to_be_focused()
                expect(minutes).to_have_value("18")
                page.get_by_role("button", name="Запустить", exact=True).click()
                expect(page.get_by_role("button", name="Пауза")).to_be_visible()
                assert page.evaluate("window.calls.at(-1).data.minutes") == 18

                page.get_by_label("Исполнитель", exact=True).select_option("adam")
                expect(page.locator('[data-board-task="a"]')).to_contain_text("не в сети")
                page.get_by_label("Статус", exact=True).select_option("done")
                expect(page.locator('[data-board-count]')).to_have_text("2 из 4 готово")
                expect(page.get_by_role("button", name="Пауза")).to_have_count(0)
                page.locator(".board-queue-filters summary").click()
                page.get_by_role("button", name="Без исполнителя", exact=True).click()
                expect(page.locator("[data-board-task]")).to_have_count(1)
                page.get_by_role("button", name="Новая задача").click()
                page.get_by_label("Название").fill("Проверить рассадку")
                page.locator("[data-board-composer]").get_by_label("Что нужно сделать").fill("Сверить места на плане")
                page.get_by_label("Название").press("Enter")
                expect(page.locator("[data-board-detail-title]")).to_have_text("Проверить рассадку")
                expect(page.locator("[data-board-detail]")).to_contain_text("Сверить места на плане")
                assert "task=new1" in page.url
                page.get_by_role("button", name="Редактировать").click()
                page.get_by_label("Название задачи", exact=True).fill("Сверить рабочие места")
                page.locator("[data-board-edit]").get_by_label("Что нужно сделать").fill("Открыть карту и сравнить отметки")
                page.evaluate("window.state.at(-1).status = 'doing'; window.refresh()")
                expect(page.locator("[data-board-edit]").get_by_label("Что нужно сделать")).to_have_value("Открыть карту и сравнить отметки")
                page.get_by_role("button", name="Сохранить задачу").click()
                expect(page.locator("[data-board-detail-title]")).to_have_text("Сверить рабочие места")
                expect(page.locator("[data-board-history]")).to_contain_text("Описание обновлено")
                expect(page.get_by_text("Отчёт по доске", exact=True)).to_have_count(0)
                page.goto(f"{base}?view=board&task=c")
                expect(page.locator("[data-board-detail-title]")).to_have_text("Обновить ссылки для команды")

                mobile = browser.new_page(viewport={"width": 320, "height": 760}, is_mobile=True, has_touch=True, device_scale_factor=1)
                mobile.on("pageerror", lambda error: errors.append(str(error)))
                mobile.goto(base)
                expect(mobile.get_by_role("heading", name="Доска задач")).to_be_visible()
                for width in (320, 390, 760):
                    mobile.set_viewport_size({"width": width, "height": 760})
                    assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth"), f"Overflow at {width}px"
                    if width == 320:
                        mobile.screenshot(path=QA / "board-mobile-320.png", full_page=True)
                mobile.set_viewport_size({"width": 390, "height": 844})
                mobile.screenshot(path=QA / "board-mobile.png", full_page=True)
                mobile.locator('[data-board-task="a"]').tap()
                expect(mobile.locator(".board-list")).to_be_hidden()
                mobile.screenshot(path=QA / "board-mobile-detail.png", full_page=True)
                mobile.get_by_role("button", name="К списку задач").tap()
                mobile.locator('[data-board-task="b"]').tap()
                expect(mobile.locator("[data-board-detail-title]")).to_be_focused()
                mobile.get_by_role("button", name="К списку задач").tap()
                expect(mobile.locator('[data-board-task="b"]')).to_be_focused()
                assert not errors, errors
                browser.close()
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    verify()
    print("PASS: keyboard, live clock, reset, remote form refresh, assignment, filtering, creation/edit, history, deep link, no task report, mobile")
