"""Contrôles EXP-007 dans Chromium, avec API SQLite et fautes locales injectées."""
import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]).resolve()
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else None


def login(page, owner):
    form = page.locator("#login")
    form.locator("[name=account]").select_option(owner)
    form.locator("[name=pin]").fill(f"test-{owner}")
    with page.expect_response(lambda response: response.url.endswith("/api/login") and response.status == 200) as response:
        form.locator("button").click()
    expect(page.locator("#signed-in")).to_have_text(f"Compte {owner}")
    return response.value.json()


def save(page, room, value):
    form = page.locator("#room-" + room)
    form.locator("input").fill(str(value))
    form.locator("button").click()
    expect(page.locator("#local-state")).to_contain_text("Enregistré sur cet appareil", timeout=2500)


def wait_until(page, predicate, timeout=8000):
    deadline = time.monotonic() + timeout / 1000
    while not predicate() and time.monotonic() < deadline:
        page.wait_for_timeout(30)
    assert predicate()


def api_command(context, url, identity, request, base, mm, room="P1"):
    return context.request.post(url + "api/rooms", headers={"X-Visit-Session": identity["proof"]},
                                data={"requestId": request, "installation": identity["installation"],
                                      "visitId": identity["visitId"], "roomId": room,
                                      "baseVersion": base, "changes": {"mm": mm}})


def local_rows(page):
    return page.evaluate("""
      async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('rivqo-poc-offline-v1');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          const tx = db.transaction(['rooms', 'journal'], 'readonly');
          const all = store => new Promise((resolve, reject) => {
            const request = tx.objectStore(store).getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          return { rooms: await all('rooms'), journal: await all('journal') };
        } finally { db.close(); }
      }
    """)


def clean(page):
    expect(page.locator("#pending")).to_have_text("0 modifications à synchroniser", timeout=12000)


def resume(page, context):
    context.set_offline(False)
    expect(page.locator("#network")).to_have_text("Réseau disponible")


def lease_checks(page, context, url, identity):
    # Le temps est avancé uniquement dans le test. Le magasin et le verrou sont ceux d'IndexedDB.
    command = page.evaluate("""
      async identity => {
        const { openLocalVisit } = await import('/src/local-session.mjs');
        const a = await openLocalVisit(identity), b = await openLocalVisit(identity);
        await a.save('P1', 'mm', 3900);
        const first = await a.acquireLease();
        const blocked = await b.acquireLease();
        if (blocked.token || !blocked.retryAt) throw new Error('lease exclusion');
        const {command} = await a.nextCommand(first.token);
        window.queueTest = {a, b, first, command};
        return command;
      }
    """, identity)
    receipt = context.request.post(url + "api/rooms", headers={"X-Visit-Session": identity["proof"]}, data=command)
    assert receipt.status == 200
    return page.evaluate("""
      async receipt => {
        const {a, b, first, command} = window.queueTest;
        const now = Date.now;
        let displaced;
        try {
          Date.now = () => now() + 16000;
          displaced = await b.acquireLease();
          const resumed = await b.nextCommand(displaced.token);
          if (JSON.stringify(resumed.command) !== JSON.stringify(command)) throw Error('replay changed');
          let oldBlocked = false;
          try { await a.acknowledge(first.token, command, receipt); }
          catch (error) { oldBlocked = error.code === 'lease-lost'; }
          if (!oldBlocked) throw Error('old lease accepted');
          await a.releaseLease(first.token);
          await b.acknowledge(displaced.token, command, receipt);
        } finally {
          if (displaced?.token) await b.releaseLease(displaced.token);
          Date.now = now;
        }
        try {
          let offset = 0;
          Date.now = () => now() + offset;
          await a.save('P2', 'mm', 2990);
          const delays = [];
          let frozen;
          for (let i = 0; i < 6; i++) {
            const {token} = await a.acquireLease();
            const {command} = await a.nextCommand(token);
            frozen ||= JSON.stringify(command);
            if (JSON.stringify(command) !== frozen) throw Error('command changed');
            const earlier = Date.now();
            const nextAt = await a.defer(token, command);
            await a.releaseLease(token);
            if (nextAt) {
              delays.push(Math.round((nextAt - earlier) / 100) * 100);
              offset += nextAt - Date.now() + 10;
            }
          }
          const snapshot = await a.snapshot();
          if (!snapshot.blocked.some(issue => issue.code === 'RETRY_LIMIT')) throw Error('unbounded');
          await a.restartRetries();
          const {token} = await a.acquireLease();
          const retried = await a.nextCommand(token);
          if (JSON.stringify(retried.command) !== frozen) throw Error('manual retry changed');
          await a.releaseLease(token);
          return { skippedBySecondTab: true, expiredLeaseRecovered: true, oldAckRejected: true,
            backoffMs: delays, manualRetrySameCommand: true };
        } finally {
          Date.now = now;
          a.close();
          b.close();
          delete window.queueTest;
        }
      }
    """, receipt.json())


def check_legacy_queue(browser, url):
    context = browser.new_context()
    page = context.new_page()
    page.goto(url.replace("/offline/", "/sketch/"))
    result = page.evaluate("""
      async () => {
        const {openLocalVisit, localDatabase} = await import('/src/local-session.mjs');
        const scope = { owner: 'A', installation: 'rivqo-poc-fiction', visitId: 'visite-essai' };
        const key = ['owner', 'installation', 'visitId'];
        await new Promise((resolve, reject) => {
          const request = indexedDB.open(localDatabase, 1);
          request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore('rooms', {keyPath: [...key, 'id']}).createIndex('byVisit', key).objectStore
              .add({...scope, id: 'P1', mm: 1234, calculation: null, version: 3, localRevision: 1});
            db.createObjectStore('journal', {keyPath: [...key, 'requestId']}).createIndex('byVisit', key).objectStore
              .add({...scope, requestId: 'legacy-entry', roomId: 'P1', field: 'mm', value: 1234,
                baseVersion: 3, localRevision: 1});
          };
          request.onsuccess = () => { request.result.close(); resolve(); };
          request.onerror = () => reject(request.error);
        });
        const store = await openLocalVisit(scope);
        try {
          const before = await store.snapshot();
          const lease = await store.acquireLease();
          const {command} = await store.nextCommand(lease.token);
          return before.journalCount === 1 && before.rooms[0].mm === 1234 &&
            command.changes.mm === 1234 && command.baseVersion === 3;
        } finally { store.close(); }
      }
    """)
    assert result
    context.close()
    return result


def run(browser, url):
    legacy_preserved = check_legacy_queue(browser, url)
    context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    identity = login(page, "A")
    expect(page.locator("#prepare")).to_be_enabled()
    page.locator("#prepare").click()
    expect(page.locator("#local-state")).to_contain_text("disponibles sur cet appareil")
    context.set_offline(True)
    expect(page.locator("#network")).to_have_text("Hors connexion")
    save(page, "P1", 3000)
    save(page, "P2", 2500)
    during = []
    sent = []

    def delayed(route):
        command = route.request.post_data_json
        sent.append(command)
        if command["roomId"] == "P1" and not during:
            response = route.fetch()
            assert response.status == 200
            during.append((route, response))
        else:
            route.continue_()

    path = "**/offline/api/rooms"
    page.route(path, delayed)
    resume(page, context)
    wait_until(page, lambda: bool(during))
    save(page, "P1", 3200)
    assert local_rows(page)["rooms"][0]["mm"] == 3200
    first = sent[0].copy()
    during[0][0].fulfill(response=during[0][1])
    clean(page)
    assert first["changes"] == {"mm": 3000}
    assert [row["baseVersion"] for row in sent if row["roomId"] == "P1"] == [3, 4]
    assert local_rows(page)["rooms"][0]["mm"] == 3200
    page.unroute(path)

    context.set_offline(True)
    expect(page.locator("#network")).to_have_text("Hors connexion")
    save(page, "P1", 3300)
    # Le client HTTP du scénario représente un autre poste en ligne.
    competing = api_command(context, url, identity, "competing-edit", 5, 3400)
    assert competing.status == 200
    resume(page, context)
    expect(page.get_by_role("button", name="Comparer P1")).to_be_visible()
    pending_state = local_rows(page)
    assert pending_state["rooms"][0]["mm"] == 3300 and len(pending_state["journal"]) == 1
    page.get_by_role("button", name="Comparer P1").click()
    expect(page.locator("#conflict-local")).to_contain_text("3300 mm")
    expect(page.locator("#conflict-remote")).to_contain_text("3400 mm")
    page.screenshot(path=str(OUT / "comparaison-conflit.png"), full_page=True)
    with page.expect_download() as downloaded:
        page.locator("#download-local").click()
    local_copy = json.loads(downloaded.value.path().read_text())
    assert local_copy["mm"] == 3300
    page.get_by_role("button", name="Appliquer mes saisies sur la version serveur").click()
    clean(page)
    assert context.request.get(url + "api/rooms/P1",
                               headers={"X-Visit-Session": identity["proof"]}).json()["room"]["mm"] == 3300

    attempts = []

    def transient(route):
        attempts.append((time.monotonic(), route.request.post_data))
        if len(attempts) == 1:
            route.fulfill(status=503, json={"code": "INJECTED_UNAVAILABLE"})
        elif len(attempts) == 2:
            assert route.fetch().status == 200
            route.abort()
        else:
            route.continue_()

    page.route(path, transient)
    save(page, "P1", 3500)
    clean(page)
    assert len(attempts) == 3 and len({body for _, body in attempts}) == 1
    elapsed = [round(attempts[i + 1][0] - attempts[i][0], 3) for i in range(2)]
    assert elapsed[0] >= 1.9 and elapsed[1] >= 4.9, elapsed
    page.unroute(path)

    corrected_attempts = []

    def invalid(route):
        corrected_attempts.append(route.request.post_data_json["requestId"])
        if len(corrected_attempts) == 1:
            route.fulfill(status=422, json={"code": "INVALID_COMMAND"})
        else:
            route.continue_()

    page.route(path, invalid)
    save(page, "P2", 2600)
    expect(page.get_by_text("P2 · Saisie à corriger")).to_be_visible()
    save(page, "P2", 2700)
    page.get_by_role("button", name="Renvoyer la saisie corrigée").click()
    clean(page)
    assert len(corrected_attempts) == 2 and corrected_attempts[0] != corrected_attempts[1]
    page.unroute(path)

    # Une révocation avant l'envoi est constatée lors de la revalidation de session.
    context.set_offline(True)
    expect(page.locator("#network")).to_have_text("Hors connexion")
    save(page, "P1", 3700)
    traffic = []
    page.on("request", lambda request: traffic.append(request.url) if request.method == "POST" else None)
    revoked = context.request.post(url + "api/logout", headers={"X-Visit-Session": identity["proof"]})
    assert revoked.status == 200
    resume(page, context)
    expect(page.locator("#login")).to_be_visible()
    assert not any(item.endswith("/api/rooms") for item in traffic)
    login(page, "B")
    expect(page.locator("#visit")).to_be_hidden()
    assert not any(item.endswith("/api/rooms") for item in traffic)
    page.locator("#logout").click()
    identity = login(page, "A")
    clean(page)

    # Un 403 lors de l'envoi verrouille aussi la file, que A seul reprendra.
    page.route(path, lambda route: route.fulfill(status=403, json={"code": "ROOM_SCOPE"}), times=1)
    save(page, "P1", 3800)
    expect(page.locator("#login")).to_be_visible()
    identity = login(page, "A")
    clean(page)
    lease = lease_checks(page, context, url, identity)
    assert lease["backoffMs"] == [2000, 5000, 15000, 30000, 60000], lease
    assert errors == [], errors
    summary = {"browser": f"Chromium {browser.version}", "mode": "headless Linux, fautes injectées",
               "lateAckPreservedRecentEdit": True, "conflictKeptDraft": True, "downloadedDraft": True,
               "retryRequestIdentical": True, "retryMeasuredSeconds": elapsed,
               "401BlockedTransmission": True, "403Locked": True, "422RequiresCorrection": True,
               "otherAccountDidNotSend": True, "exp006JournalMigrated": legacy_preserved, **lease}
    (OUT / "browser-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    (OUT / "retry-timings.csv").write_text("fault,seconds\n503," + str(elapsed[0]) + "\nresponse-lost," + str(elapsed[1]) + "\n")
    print(json.dumps(summary))
    context.close()


if __name__ == "__main__":
    OUT.mkdir()
    with tempfile.TemporaryDirectory(prefix="replay-poc-", dir=OUT.parent) as temp:
        clone = Path(temp)
        for folder in ("scripts", "src", "offline", "sketch"):
            shutil.copytree(ROOT / folder, clone / folder)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        with subprocess.Popen(["node", str(clone / "scripts/serve-poc.mjs"), "--port", str(port)],
                              stdout=subprocess.PIPE, text=True, encoding="utf-8") as server:
            try:
                assert server.stdout.readline().strip().endswith("/sketch/")
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=CHROMIUM)
                    run(browser, f"http://127.0.0.1:{port}/offline/")
                    browser.close()
            finally:
                server.terminate()
