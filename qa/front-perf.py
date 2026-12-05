"""Cold local Chromium samples for the entrance artwork, layout shifts and route."""

import json
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

from smoke import start_server


PORT = 4198
URL = f"http://127.0.0.1:{PORT}"
REPORT = Path(__file__).with_name("front-perf.json")
OBSERVE = """
window.shiftLoad = {largest: [], shifts: []};
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    window.shiftLoad.largest.push({
      at: Math.round(entry.startTime), size: entry.size, node: entry.element?.id ?? '',
    });
  }
}).observe({ type: 'largest-contentful-paint', buffered: true });
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    if (!entry.hadRecentInput) window.shiftLoad.shifts.push(entry.value);
  }
}).observe({ type: 'layout-shift', buffered: true });
"""


def sample(browser, mobile):
    profile = browser.new_context(
        viewport={"width": 390 if mobile else 1440, "height": 844 if mobile else 900},
        device_scale_factor=1, is_mobile=mobile, has_touch=mobile,
    )
    page = profile.new_page()
    page.add_init_script(OBSERVE)
    session = profile.new_cdp_session(page)
    session.send("Network.enable")
    # Each context starts empty; keep the HTTP cache enabled for the second page.
    if mobile:
        session.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        session.send("Network.emulateNetworkConditions", {
            "offline": False, "latency": 100, "downloadThroughput": 220_000, "uploadThroughput": 100_000,
        })
    errors = []
    requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(request.url))
    page.goto(URL, wait_until="load")
    page.wait_for_function("document.querySelector('#facade')?.naturalWidth === 1280")
    page.evaluate("document.querySelector('#facade').decode()")
    values = page.evaluate("""
        () => {
          const nav = performance.getEntriesByType('navigation')[0];
          const facade = performance.getEntriesByType('resource').find(({name}) => name.endsWith('/shift-facade-rooms.png'));
          return {
            lcpMs: window.shiftLoad.largest.at(-1)?.at,
            fcpMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime) || null,
            layoutShift: +window.shiftLoad.shifts.reduce((sum, value) => sum + value, 0).toFixed(4),
            facadeBytes: facade?.transferSize,
            facadeEndMs: Math.round(facade?.responseEnd),
            bytesBeforeEntry: [nav, ...performance.getEntriesByType('resource')].reduce((sum, item) => sum + item.transferSize, 0),
            domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
          };
        }
    """)
    start = perf_counter()
    page.locator("#entry-door").click()
    page.locator('#street[data-arrival=active]').wait_for()
    values["entryMotionStartedMs"] = round((perf_counter() - start) * 1000)
    page.wait_for_url("**/office")
    page.get_by_role("heading", name="Этаж 01").wait_for()
    values["entryToOfficeMs"] = round((perf_counter() - start) * 1000)
    assert not errors, errors
    assert all(urlparse(url).hostname in (None, "127.0.0.1") for url in requests), requests
    profile.close()
    return values


def run():
    with TemporaryDirectory() as working, sync_playwright() as playwright:
        server = start_server(str(Path(working) / "performance.sqlite"), port=PORT)
        try:
            browser = playwright.chromium.launch(args=["--mute-audio"])
            report = {"scope": "Cold isolated localhost Chromium; mobile simulated at 4× CPU and 220 kB/s downstream"}
            for name, mobile in (("desktop", False), ("mobile_sim", True)):
                samples = [sample(browser, mobile) for _ in range(3)]
                columns = {key: [row.get(key) for row in samples if isinstance(row.get(key), (int, float))]
                           for key in set().union(*(row.keys() for row in samples))}
                report[name] = {"samples": samples, "median": {key: median(values) for key, values in columns.items() if values}}
            browser.close()
            REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(json.dumps({key: value["median"] for key, value in report.items() if isinstance(value, dict)}, ensure_ascii=False))
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    run()
