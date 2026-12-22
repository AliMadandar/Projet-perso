"""Contrôle du portail, de l'impression, du téléchargement CSV et des caches."""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def capture(browser, url, public_path, secret_cookie, output, private):
    out = Path(output)
    context = browser.new_context(accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    with page.expect_response(lambda response: response.url == url + "/api/portal") as response:
        page.goto(url + public_path)
    quote = response.value.json()["document"]
    expect(page.locator("#client-response")).to_be_visible()
    expect(page.get_by_text("Client fictif", exact=True)).to_be_visible()
    assert page.locator('img[src="/exp009-injection"]').count() == 0
    assert page.evaluate("window.__exp009") is None
    (out / "portal.html").write_text(page.content(), encoding="utf-8")
    (out / "public-export.html").write_text(page.locator(".sheet").evaluate("node => node.outerHTML"), encoding="utf-8")
    page.evaluate("window.print = () => { window.printRequested = true; }")
    page.get_by_role("button", name="Imprimer / PDF").click()
    assert page.evaluate("window.printRequested") is True
    pdf = out / "public-print.pdf"
    page.evaluate("document.fonts.ready.then(() => true)")
    page.pdf(path=pdf, prefer_css_page_size=True, print_background=True)
    subprocess.run(["pdftotext", "-layout", str(pdf), str(out / "public-print.txt")], check=True)
    assert "Client fictif" in (out / "public-print.txt").read_text(encoding="utf-8")

    key, token = secret_cookie.split("=", 1)
    context.add_cookies([{"name": key, "value": token, "url": url}])
    page.goto(url + "/atelier")
    page.get_by_role("button", name="Devis", exact=True).first.click()
    page.locator('[name="query"]').fill(quote["number"])
    with page.expect_download() as downloaded:
        page.get_by_role("button", name="Exporter en CSV").click()
    downloaded.value.save_as(out / "quote.csv")
    csv = (out / "quote.csv").read_text(encoding="utf-8-sig")
    assert "Montant TTC" in csv and quote["number"] in csv and "Client fictif" in csv
    assert len(csv.splitlines()) == 2

    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.reload()
    assert page.evaluate("Boolean(navigator.serviceWorker.controller)")
    private_route = "/api/document-measures/" + quote["id"] + "/" + str(quote["version"])
    if private:
        online = page.evaluate("""async route => {
          const response = await fetch(route);
          return [response.status, response.headers.get('cache-control'), (await response.json()).links.length];
        }""", private_route)
        assert online == [200, "no-store", 1]
    caches = page.evaluate("""async () => {
      const storage = {};
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        storage[name] = {};
        for (const request of await cache.keys()) {
          storage[name][new URL(request.url).pathname] = await (await cache.match(request)).text();
        }
      }
      return storage;
    }""")
    assert set(caches) == {"rivqo-offline-v2"}
    assert set(caches["rivqo-offline-v2"]) == {"/offline.html"}
    (out / "cache.json").write_text(json.dumps(caches, ensure_ascii=False), encoding="utf-8")
    if private:
        context.set_offline(True)
        offline = page.evaluate("""async ([route, token]) => {
          const result = async (...args) => fetch(...args).then(r => r.status, () => 'offline');
          return [await result(route), await result('/api/portal', {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({token})
          })];
        }""", [private_route, public_path.split("#")[1]])
        assert offline == ["offline", "offline"]
        (out / "private-cache.json").write_text(json.dumps({"http": online, "offline": offline}), encoding="utf-8")
    assert not errors, errors
    context.close()
    subprocess.run(["pdftoppm", "-r", "120", "-png", str(pdf), str(out / "proof-page")], check=True)
    return [hashlib.sha256(image.read_bytes()).hexdigest() for image in sorted(out.glob("proof-page-*.png"))]


linked, control = json.load(sys.stdin)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("RIVQO_CHROMIUM"))
    try:
        pages = capture(browser, *linked, private=True)
        reference = capture(browser, *control, private=False)
        assert pages and pages == reference
        print(json.dumps({"chromium": browser.version, "publicPdf": True, "publicPdfPageHashes": pages, "csvDownload": True,
                          "htmlEscaped": True, "privateApiOfflineUnavailable": True,
                          "cacheEntries": ["/offline.html"]}))
    finally:
        browser.close()
