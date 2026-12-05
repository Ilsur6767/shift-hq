"""Exercise an office-sized room against an isolated file-backed SQLite instance."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import median, quantiles
from tempfile import TemporaryDirectory
from time import perf_counter, sleep
from urllib.request import Request, urlopen

from smoke import start_server


PORT = 4199
URL = f"http://127.0.0.1:{PORT}"
TEAM = 16
PRESENCE_ROUNDS = 20
REPORT = Path(__file__).with_name("scale-check.json")


def post(path, body, token=""):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = Request(URL + path, json.dumps(body).encode(), headers, method="POST")
    started = perf_counter()
    with urlopen(request, timeout=8) as response:
        raw = response.read()
    return json.loads(raw), len(raw), (perf_counter() - started) * 1000


def run(sustain, evolve):
    with TemporaryDirectory() as working, ThreadPoolExecutor(max_workers=TEAM) as workers:
        database = str(Path(working) / "scale.sqlite")
        server = start_server(database, port=PORT)
        try:
            created, _, _ = post("/api/rooms", {})
            path = f"/api/rooms/{created['id']}"
            members = list(workers.map(lambda seat: post(path + "/join", {"name": f"Участник {seat + 1}"})[0], range(TEAM)))
            manager = next(member for member in members if any(
                person["id"] == member["player"]["id"] and person["role"] == "manager" for person in member["state"]["team"]))

            def sync(member, action, **data):
                return post(path + "/sync", {"action": action, **data}, member["token"])

            def add_one(pair):
                index, member = pair
                result, _, _ = sync(manager, "task-add", title=f"Рабочее задание {index + 1}", brief="Проверить живую смену.",
                                    ownerId=member["player"]["id"])
                task_id = result["task"]["id"]
                sync(member, "task-timer", id=task_id, operation="start", minutes=12)
                return task_id

            identifiers = list(workers.map(add_one, enumerate(members)))
            full, size, _ = sync(members[0], "observe")
            expected = 3 + TEAM
            assert len(full["people"]) == TEAM
            assert len(full["tasks"]) == expected
            assert len(set(identifiers)) == TEAM
            assert sum(task.get("timer", {}).get("startedAt") is not None for task in full["tasks"]) == TEAM
            samples = []
            bytes_per_reply = []
            begin = perf_counter()
            rounds = 0
            edits = 0
            restarted = False
            while rounds < PRESENCE_ROUNDS or perf_counter() - begin < sustain:
                if evolve and rounds and rounds % 22 == 0:
                    slot = edits % TEAM
                    member = members[slot]
                    task_id = identifiers[slot]
                    sync(manager, "task-edit", id=task_id, title=f"Рабочее задание {slot + 1}", brief=f"Уточнение на раунде {rounds}.")
                    sync(member, "task-timer", id=task_id, operation="pause")
                    sync(member, "task-timer", id=task_id, operation="start")
                    full, _, _ = sync(member, "observe")
                    assert full["tasks"][0]["id"] == "brief"
                    assert next(task for task in full["tasks"] if task["id"] == task_id)["history"][-1]["type"] == "timer-start"
                    edits += 1
                if evolve and not restarted and sustain and perf_counter() - begin >= sustain / 2:
                    before, _, _ = sync(members[0], "observe")
                    server.terminate()
                    server.wait(timeout=10)
                    server = start_server(database, port=PORT)
                    renewed = list(workers.map(lambda member: post(path + "/join", {}, member["token"])[0], members))
                    assert [member["player"]["id"] for member in renewed] == [member["player"]["id"] for member in members]
                    assert all(new["lease"] != old["lease"] for new, old in zip(renewed, members))
                    members = renewed
                    full, _, _ = sync(members[0], "observe")
                    assert full["tasks"] == before["tasks"]
                    restarted = True
                    print("SQLite restart preserved identities, tasks and timer state.", flush=True)
                rows = list(workers.map(lambda member: sync(member, "presence", revision=full["revision"]), members))
                for result, payload, elapsed in rows:
                    assert result["presenceOnly"] is True
                    assert "tasks" not in result
                    assert len(result["people"]) == TEAM
                    samples.append(elapsed)
                    bytes_per_reply.append(payload)
                rounds += 1
                if sustain:
                    sleep(.65)

            summary, _, _ = post(path + "/telegram", {"action": "preview"}, manager["token"])
            assert f"Открыто — {expected - 1}" in summary["preview"]
            report = {"scope": "Isolated localhost HTTP, file-backed SQLite, Python request clients",
                      "people": TEAM, "tasks": expected, "activeTimers": TEAM,
                      "parallelPresenceReplies": len(samples),
                      "elapsedSeconds": round(perf_counter() - begin, 2),
                      "taskEditCycles": edits, "sqliteRestart": restarted,
                      "medianMs": round(median(samples), 2), "p95Ms": round(quantiles(samples, n=20)[18], 2),
                      "fullSnapshotBytes": size, "medianPresenceBytes": median(bytes_per_reply)}
            REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(json.dumps(report, ensure_ascii=False))
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sustain", type=int, default=0, help="Keep the simulated office online this many seconds.")
    parser.add_argument("--evolve", action="store_true", help="Edit live tasks and restart SQLite midway through a sustained run.")
    args = parser.parse_args()
    run(args.sustain, args.evolve)
