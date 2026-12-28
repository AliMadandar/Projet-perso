"""Parcours EXP-015 sous Playwright et Chromium (viewport mobile)."""
import json
import re
import subprocess
import sys
import uuid
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1])
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else None


def login(page, account):
    page.get_by_label("Compte", exact=True).select_option(account)
    page.get_by_label("Code d’essai").fill("test-" + account)
    page.get_by_role("button", name="Se connecter", exact=True).click()


def sync(page, count=0):
    page.locator("#sync").click()
    expect(page.locator("#pending")).to_have_text(f"{count} modification{'s' if count != 1 else ''} à synchroniser")


def drawn_l(page, context):
    frame = page.frame_locator("#sketch")
    shape = frame.locator("#surface")
    shape.scroll_into_view_if_needed()
    box = shape.bounding_box()
    coords = [(70, 40), (255, 40), (255, 185), (26, 185), (26, 101), (70, 101), (72, 43)]
    cdp = context.new_cdp_session(page)
    for i, (x, y) in enumerate(coords):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove" if i else "touchStart", "touchPoints": [
            {"x": box["x"] + x, "y": box["y"] + y, "id": 0}
        ]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    expect(frame.locator("#walls button")).to_have_count(6)
    if frame.locator("#review").is_visible():
        frame.locator("#review").check()
    frame.locator("#accept").click()
    frame.locator("#walls button").first.click()
    frame.locator("#edit").click()
    horizontal = frame.locator("#corner-form [name=x]")
    horizontal.fill(str(float(horizontal.input_value()) + 2))
    frame.get_by_role("button", name="Prévisualiser le sommet").click()
    if frame.locator("#review").is_visible():
        frame.locator("#review").check()
    frame.locator("#accept").click()
    expect(frame.locator("#status")).to_contain_text("Contour")
    fixture = json.loads((ROOT / "datasets/DS-02.json").read_text())
    lengths = next(c["lengths_mm"] for c in fixture["cases"] if c["id"] == "G-L")
    for number, value in enumerate(lengths):
        frame.locator("#walls button").nth(number).click()
        frame.get_by_label("Distance", exact=True).fill(str(value))
        frame.locator("#manual-capture").click()
    expect(frame.locator("#measured-overview")).to_contain_text("11 m² · périmètre 14 m")
    frame.locator("#walls button").first.click()
    frame.locator("#add-opening").click()
    frame.locator("#opening-form [name=kind]").select_option("Porte")
    frame.get_by_label("Largeur (mm)", exact=True).fill("830")
    frame.get_by_label("Hauteur (mm)", exact=True).fill("2040")
    frame.get_by_role("button", name="Appliquer", exact=True).click()
    expect(frame.locator("#opening-dialog")).to_be_hidden()
    frame.get_by_role("button", name="Porte", exact=True).click()
    expect(frame.get_by_label("Largeur (mm)", exact=True)).to_have_value("830")
    frame.get_by_role("button", name="Fermer", exact=True).click()
    expect(frame.locator("#opening-dialog")).to_be_hidden()
    expect(frame.locator("#arm-capture")).to_be_hidden()
    page.locator("#calculate").click()
    expect(page.locator("#quantities")).to_contain_text("11,00 m²")
    expect(page.locator("#quantities")).to_contain_text("33,31 m²")
    expect(page.locator("#quantities")).to_contain_text("12,10 m²")
    shape.scroll_into_view_if_needed()
    page.screenshot(path=OUT / "01-piece-en-l.png")
    page.locator("#save").click()
    expect(page.locator("#pending")).to_have_text("1 modification à synchroniser")
    sync(page)


def editor(playwright, origin, account):
    bureau = playwright.request.new_context(base_url=origin)
    logged = bureau.post("/offline/api/login", data={"account": account, "pin": "test-" + account})
    assert logged.ok
    header = {"X-Visit-Session": logged.json()["proof"]}
    return bureau, header


def concurrent_edit(playwright, origin):
    bureau, header = editor(playwright, origin, "A")
    room = bureau.get("/offline/api/rooms/P2", headers=header).json()["room"]
    plan = json.loads(room["plan"])
    plan["poseMm"] = 2000
    response = bureau.post("/offline/api/rooms", headers=header, data={"requestId": str(uuid.uuid4()),
        "installation": "rivqo-exp015", "visitId": "visite-essai", "roomId": "P2",
        "baseVersion": room["version"], "changes": {"plan": json.dumps(plan, separators=(",", ":"))}})
    assert response.status == 200
    bureau.dispose()


def run(playwright, browser, origin):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(origin + "/essai/")
    login(page, "A")
    page.locator("#prepare").click()
    drawn_l(page, context)
    page.locator("#P2").click()
    page.locator("#calculate").click()
    expect(page.locator("#quantities")).to_contain_text("8,94 m²")
    expect(page.locator("#quantities")).to_contain_text("9,83 m²")
    page.locator("#save").click()
    sync(page)
    for name in ["A", "B"]:
        page.locator("#quote-" + name).get_by_role("button", name="Confirmer le report").click()
        expect(page.locator("#quote-" + name)).to_contain_text("8,94 m²")
    witness = context.request.get(origin + "/essai/temoin")
    assert witness.ok and witness.json()["document"]["signature"]["digest"]
    proof = witness.json()
    assert proof["document"]["lines"][0]["quantity"] == 894

    context.set_offline(True)
    expect(page.locator("#network")).to_have_text("Hors connexion")
    expect(page.locator("#p3")).to_be_disabled()
    expect(page.get_by_role("button", name="Créer une pièce P4")).to_be_disabled()
    page.get_by_label("Hauteur de pose (mm)").fill("2100")
    page.locator("#save").click()
    expect(page.locator("#pending")).to_have_text("1 modification à synchroniser")
    expect(page.locator("#message")).to_contain_text("Enregistré sur cet appareil")
    expect(page.locator("#quantities")).to_contain_text("10,35 m²")
    expect(page.get_by_label("Hauteur sous plafond (mm)")).to_have_value("2500")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#login")).to_be_visible()
    expect(page.locator("#visit")).to_be_hidden()
    concurrent_edit(playwright, origin)
    context.set_offline(False)
    login(page, "B")
    expect(page.locator("#message")).to_contain_text("n’a pas accès")
    expect(page.locator("#visit")).to_be_hidden()
    login(page, "A")
    expect(page.locator("#pending")).to_have_text("1 modification à synchroniser")
    page.locator("#P2").click()
    expect(page.get_by_label("Hauteur de pose (mm)")).to_have_value("2100")
    page.locator("#sync").click()
    expect(page.locator("#conflict")).to_be_visible()
    page.locator("#compare").click()
    expect(page.locator("#comparison")).to_have_text("Sur cet appareil · Hauteur de pose 2,1 m / Au bureau · Hauteur de pose 2 m")
    page.screenshot(path=OUT / "02-conflit.png")
    with page.expect_download() as downloaded:
        page.locator("#export").click()
    assert json.loads(Path(downloaded.value.path()).read_text())["poseMm"] == 2100
    page.locator("#rebase").click()
    expect(page.locator("#pending")).to_have_text("0 modifications à synchroniser")
    expect(page.locator("#quote-B")).to_contain_text("Métré obsolète")
    page.locator("#quote-B").get_by_role("button", name="Valider le devis").click()
    expect(page.locator("#quote-message")).to_contain_text("Métré obsolète")
    expect(page.locator("#quote-B")).to_contain_text("8,94 m² · Brouillon")
    page.locator("#quote-A").get_by_role("button", name="Confirmer l’actualisation").click()
    expect(page.locator("#quote-A")).to_contain_text("10,35 m²")
    expect(page.locator("#quote-B")).to_contain_text("8,94 m² · Brouillon")
    page.locator("#quote-B").get_by_role("button", name="Confirmer le détachement").click()
    expect(page.locator("#quote-B")).to_contain_text("8,94 m² · Brouillon · Lien détaché")
    page.locator("#commercial").scroll_into_view_if_needed()
    page.screenshot(path=OUT / "03-devis.png")
    assert context.request.get(origin + "/essai/temoin").json() == proof
    outsider, header = editor(playwright, origin, "B")
    assert outsider.get("/offline/api/devis", headers=header).status == 403
    assert outsider.get("/offline/api/rooms/P2", headers=header).status == 403
    assert outsider.get("/offline/api/devis").status == 401
    outsider.dispose()
    private_keys = re.compile(r'"(?:sourceHash|surveyId|lineKey|roomId|poseMm|measure_links)"')
    assert not private_keys.search(json.dumps(proof))
    cached = page.evaluate("""async () => (await Promise.all((await caches.keys()).map(async key =>
        (await (await caches.open(key)).keys()).map(entry => new URL(entry.url).pathname)))).flat()""")
    assert not any(path in ["/essai/temoin"] or "/api/" in path for path in cached)
    assert not errors, errors
    assert not page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
    admin, header = editor(playwright, origin, "A")
    counts = admin.get("/offline/api/bilan", headers=header).json()
    assert counts["visit"] == {"plans": 4, "history": 4, "receipts": 4, "events": 4}
    assert counts["commercial"]["signatures"] == 1 and counts["integrity"]
    admin.dispose()
    context.close()
    return counts


if __name__ == "__main__":
    OUT.mkdir()
    with subprocess.Popen(["node", str(ROOT / "scripts/serve-poc.mjs"), "--port", "0", "--vertical"],
                          stdout=subprocess.PIPE, text=True, encoding="utf-8") as server:
        try:
            url = server.stdout.readline().strip().split()[-1]
            assert url.endswith("/essai/"), url
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=CHROMIUM)
                try:
                    counts = run(playwright, browser, url.removesuffix("/essai/"))
                    (OUT / "DB-counts.json").write_text(json.dumps(counts, indent=2) + "\n")
                    print(json.dumps({"chromium": browser.version, "widthCssPx": 390, "e2e": True, **counts}))
                finally:
                    browser.close()
        finally:
            server.terminate()
