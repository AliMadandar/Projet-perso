"""EXP-006 Chromium. Toutes les données et le profil sont jetables."""
import csv
import json
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]).resolve()
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else None
FIXTURE = json.loads((ROOT / "datasets/DS-06.json").read_text(encoding="utf-8"))


def login(page, owner):
    form = page.locator("#login")
    form.locator("[name=account]").select_option(owner)
    form.locator("[name=pin]").fill(f"test-{owner}")
    with page.expect_response(lambda response: response.url.endswith("/api/login") and response.status == 200) as response:
        form.locator("button").click()
    expect(page.locator("#signed-in")).to_have_text(f"Compte {owner}")
    return response.value.json()


def independent_db(page):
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


def cache_inventory(page):
    return page.evaluate(r"""
      async () => {
        const inventories = [];
        for (const name of await caches.keys()) {
          const cache = await caches.open(name);
          const entries = [];
          for (const request of await cache.keys()) {
            const response = await cache.match(request);
            const text = await response.text();
            if (/4200|visite-essai|\u0022version\u0022\s*:\s*3/.test(text)) throw Error('private data in the static cache');
            entries.push({ path: new URL(request.url).pathname, type: response.headers.get('Content-Type') });
          }
          inventories.push({ name, entries });
        }
        return inventories;
      }
    """)


def room_values(state):
    return {room["id"]: (room["mm"], room["calculation"], room["localRevision"]) for room in state["rooms"]}


def expect_local_three(page):
    expect(page.locator("#pending")).to_have_text("3 modifications à synchroniser")
    expect(page.locator("#room-P1 input")).to_have_value("3000")
    expect(page.locator("#room-P2 input")).to_have_value("2500")
    expect(page.locator("#calc-P1 input")).to_have_value("894")


def save(page, form, value):
    page.locator(f"#{form} input").fill(str(value))
    page.locator(f"#{form} button").click()


def faults(page, actions):
    # Injection au niveau du journal, après que l'instantané a été mis en attente dans la vraie transaction.
    page.evaluate("""
      () => {
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (...args) {
          if (this.name !== 'journal') return add.apply(this, args);
          if (window.failure === 'quota') throw new DOMException('injected', 'QuotaExceededError');
          if (window.failure === 'abort-before-journal') {
            this.transaction.abort();
            return;
          }
          const request = add.apply(this, args);
          if (window.failure === 'abort-after-journal') this.transaction.abort();
          return request;
        };
      }
    """)
    page.evaluate("""
      () => {
        window.localMessages = [];
        const status = document.querySelector('#local-state');
        new MutationObserver(() => window.localMessages.push(status.textContent))
          .observe(status, {childList:true});
      }
    """)
    for run in range(30):
        failure = ["quota", "abort-before-journal", "abort-after-journal"][run % 3]
        page.evaluate("failure => { window.failure = failure; }", failure)
        save(page, "room-P1", 5001 + run)
        message = "Non enregistré. Stockage local insuffisant." if failure == "quota" else "Non enregistré."
        expect(page.locator("#local-state")).to_contain_text(message)
        expect(page.locator("#pending")).to_have_text("3 modifications à synchroniser")
        state = independent_db(page)
        assert len(state["journal"]) == 3 and room_values(state)["P1"] == (3000, 894, 2)
        actions.append(("injection", failure, "annulé sans badge ni mutation"))
    assert not any("Enregistré sur cet appareil" in msg for msg in page.evaluate("window.localMessages"))
    page.evaluate("window.failure = null")


def worker_update(page, worker):
    source = worker.read_text(encoding="utf-8")
    assert "shellPrefix + 'v2'" in source
    worker.write_text(source.replace("shellPrefix + 'v2'", "shellPrefix + 'v3'"), encoding="utf-8")
    page.evaluate("async () => { const reg = await navigator.serviceWorker.getRegistration(); await reg.update(); }")
    page.evaluate("""
      async () => {
        const deadline = performance.now() + 10000;
        while (performance.now() < deadline) {
          const keys = await caches.keys();
          if (keys.some(name => name.endsWith('v3')) && !keys.some(name => name.endsWith('v2'))) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error('activation du worker non observée');
      }
    """)
    expect_local_three(page)
    assert len(independent_db(page)["journal"]) == 3


def run(browser, url, worker):
    actions = []
    context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    context.add_init_script("""
      Object.defineProperties(navigator.storage, {
        persisted: {value: async () => false},
        persist: {value: async () => false}
      });
    """)
    requests = []
    context.on("request", lambda req: requests.append((req.method, req.url.split("/offline/")[-1])))
    page = context.new_page()
    page.goto(url)
    a = login(page, "A")
    expect(page.locator("#prepare")).to_be_enabled()
    page.locator("#prepare").click()
    expect(page.locator("#local-state")).to_contain_text("disponibles sur cet appareil")
    expect(page.locator("#storage")).to_contain_text("ne garantit pas")
    storage = page.evaluate("navigator.storage.estimate()")
    prepared = independent_db(page)
    assert sorted(room_values(prepared)) == FIXTURE["cases"][0]["prepared"]
    assert prepared["journal"] == []
    page.locator("#p3").click()
    expect(page.locator("#p3-state")).to_contain_text("4200 mm")

    context.set_offline(True)
    expect(page.locator("#network")).to_have_text("Hors connexion")
    expect(page.locator("#p3")).to_be_disabled()
    expect(page.locator("#p3-state")).not_to_contain_text("4200")
    expect(page.locator("#p4")).to_be_disabled()
    start = len(requests)
    # Une saisie non validée dans un autre champ ne doit pas être effacée par le commit de P1.
    page.locator("#room-P2 input").fill("2500")
    save(page, "room-P1", 3000)
    expect(page.locator("#local-state")).to_contain_text("Enregistré sur cet appareil")
    expect(page.locator("#room-P2 input")).to_have_value("2500")
    page.locator("#room-P2 button").click()
    expect(page.locator("#pending")).to_have_text("2 modifications à synchroniser")
    save(page, "calc-P1", 894)
    expect_local_three(page)
    assert not any("api/" in path for _, path in requests[start:])
    actual = independent_db(page)
    assert room_values(actual) == {"P1": (3000, 894, 2), "P2": (2500, None, 1)}
    assert len({row["requestId"] for row in actual["journal"]}) == 3
    assert all(row["owner"] == "A" and row["baseVersion"] == 3 for row in actual["journal"])
    actions.append(("hors ligne", "P1, P2, calcul, P3 et P4", "3 commits, 2 actions indisponibles"))
    page.screenshot(path=str(OUT / "visite-hors-ligne.png"), full_page=True)
    faults(page, actions)

    for i in range(10):
        page.close()
        page = context.new_page()
        page.goto(url)
        expect(page.locator("#login")).to_be_visible()
        expect(page.locator("#visit")).to_be_hidden()
        expect(page.locator("#room-P1 input")).to_have_value("")
        expect(page.locator("#login button")).to_be_disabled()
        if i == 0:
            page.screenshot(path=str(OUT / "reprise-verrouillee.png"), full_page=True)
        context.set_offline(False)
        if i == 0:
            first = len(requests)
            b = login(page, "B")
            expect(page.locator("#visit")).to_be_hidden()
            expect(page.locator("#room-P1 input")).to_have_value("")
            expect(page.locator("#status")).to_contain_text("aucune visite")
            seen = requests[first:]
            assert not any("api/" in path and "api/login" not in path for _, path in seen), seen
            denied = context.request.get(url + "api/prepared", headers={"X-Visit-Session": b["proof"]})
            assert denied.status == 403 and denied.json() == {"code": "visit"}
            page.locator("#logout").click()
            expect(page.locator("#login")).to_be_visible()
            actions.append(("compte B", "lecture et journal de A", "interface vide, serveur 403"))
        a = login(page, "A")
        expect_local_three(page)
        context.set_offline(True)
        actions.append(("reprise", f"cycle {i + 1}", "brouillons repris avec A"))

    context.set_offline(False)
    worker_update(page, worker)
    inventory = cache_inventory(page)
    assert len(inventory) == 1, inventory
    assert {row["path"] for row in inventory[0]["entries"]} == {
        "/offline/", "/offline/offline.mjs", "/offline/offline.css", "/sketch/sketch.css", "/src/local-session.mjs",
        "/src/replay.mjs", "/src/sync-contract.mjs"
    }
    actions.append(("cache", "mise à jour v2 → v3", "coque statique seule, 3 intentions préservées"))

    # Nouvelle session B dans un deuxième onglet. Le premier se verrouille via BroadcastChannel.
    second = context.new_page()
    second.goto(url)
    login(second, "B")
    expect(page.locator("#visit")).to_be_hidden()
    expect(page.locator("#room-P1 input")).to_have_value("")
    expect(page.locator("#status")).to_contain_text("autre onglet")
    second.close()
    a = login(page, "A")
    expect_local_three(page)
    page.locator("#logout").click()
    expect(page.locator("#logout-dialog")).to_be_visible()
    page.locator("#logout-dialog button[value=cancel]").click()
    expect_local_three(page)
    context.set_offline(True)
    page.locator("#logout").click()
    page.locator("#logout-dialog button[value=leave]").click()
    expect(page.locator("#visit")).to_be_hidden()
    context.set_offline(False)
    a = login(page, "A")
    expect_local_three(page)
    expired = context.request.post(url + "api/logout", headers={"X-Visit-Session": a["proof"]})
    assert expired.status == 200
    page.locator("#verify").click()
    expect(page.locator("#status")).to_contain_text("Session interrompue")
    expect(page.locator("#visit")).to_be_hidden()
    actions.append(("session", "2 onglets, verrou hors ligne et révocation", "aucune reprise sous B"))

    redacted = {"rooms": len(actual["rooms"]), "journalCount": len(actual["journal"]),
                "uniqueRequestIds": len({row["requestId"] for row in actual["journal"]}),
                "originOwnerScopes": len({row["owner"] for row in actual["journal"]})}
    assert not any(method == "POST" and path.startswith("api/") and path not in {"api/login", "api/logout"}
                   for method, path in requests), requests
    # Démontrer la limite de purge dans ce profil jetable uniquement.
    page.goto(url.replace("/offline/", "/sketch/"))
    page.evaluate("""
      () => new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('rivqo-poc-offline-v1');
        request.onsuccess = resolve;
        request.onerror = reject;
        request.onblocked = () => reject(Error('test database was not closed'));
      })
    """)
    page.goto(url)
    login(page, "A")
    expect(page.locator("#pending")).to_have_text("0 modifications à synchroniser")
    expect(page.locator("#room-P1")).to_be_hidden()
    actions.append(("purge simulée", "effacement IndexedDB du profil jetable", "brouillons locaux perdus"))

    summary = {"browser": f"Chromium {browser.version}", "mode": "headless Linux, coupure émulée",
               "preparedRooms": 2, "atomicWrites": 3, "recoveries": 10, "interruptions": 30,
               "injectedQuotaFailures": 10, "falseSavedBadges": 0, "privateCacheEntries": 0,
               "writesSent": 0, "otherAccountBlocked": True, "otherTabLocked": True,
               "offlineReopenLocked": True, "purgeSimulated": True, "serviceWorkerUpgrade": True,
               "storageEstimateBytes": {key: storage[key] for key in ("usage", "quota") if key in storage},
               "status": "PARTIAL PASS"}
    for name, value in [("browser-summary.json", summary), ("idb-state-redacted.json", redacted),
                        ("cache-inventory.json", inventory)]:
        (OUT / name).write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    with (OUT / "actions.csv").open("w", newline="", encoding="utf-8") as file:
        csv.writer(file, lineterminator="\n").writerows([("série", "action", "observation"), *actions])
    print(json.dumps(summary, ensure_ascii=False))
    context.close()


if __name__ == "__main__":
    OUT.mkdir()
    with tempfile.TemporaryDirectory(prefix="offline-poc-", dir=OUT.parent) as temp:
        clone = Path(temp)
        for folder in ("scripts", "src", "offline", "sketch"):
            shutil.copytree(ROOT / folder, clone / folder)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        with subprocess.Popen(["node", str(clone / "scripts/serve-poc.mjs"), "--port", str(port), "--local-only"],
                              stdout=subprocess.PIPE, text=True, encoding="utf-8") as server:
            try:
                assert server.stdout.readline().strip().endswith("/sketch/")
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=CHROMIUM)
                    run(browser, f"http://127.0.0.1:{port}/offline/", clone / "src/poc-sw.js")
                    browser.close()
            finally:
                server.terminate()
