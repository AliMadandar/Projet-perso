"""Parcours EXP-015 sous Chromium ou contrôle du tracé sous WebKit avec Playwright."""
import json
import re
import subprocess
import sys
import uuid
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1])
ENGINE = sys.argv[2] if len(sys.argv) > 2 else None


def login(page, account):
    page.get_by_label("Compte", exact=True).select_option(account)
    page.get_by_label("Code d’essai").fill("test-" + account)
    page.get_by_role("button", name="Se connecter", exact=True).click()


def step(page, name):
    expect(page.locator("body")).to_have_attribute("data-step", name)


def sync(page, count=0):
    page.locator("#review-sync").click()
    expect(page.locator("#review-pending")).to_have_text(f"{count} modification{'s' if count != 1 else ''} à synchroniser")


def return_to_visit(page):
    page.locator("#back-step").click()
    if page.locator("body").get_attribute("data-step") == "measure":
        page.locator("#back-step").click()
    step(page, "visit")


def drawn_l(page, context):
    page.locator("#P1").tap()
    step(page, "outline")
    frame = page.locator("#sketch")
    shape = frame.locator("#surface")
    expect(shape).to_be_visible()
    expect(page.locator("iframe")).to_have_count(0)
    expect(page.locator("#piece")).to_be_hidden()
    expect(page.locator("#commercial")).to_be_hidden()
    assert frame.locator("#canvas-wrap").evaluate("(element) => getComputedStyle(element).touchAction") == "none"
    assert shape.evaluate("(element) => getComputedStyle(element).touchAction") == "none"
    assert not page.evaluate("document.documentElement.scrollHeight > innerHeight + 1")
    box = shape.bounding_box()
    assert box["height"] > page.viewport_size["height"] * 0.6
    assert frame.locator("#draw").bounding_box()["y"] >= box["y"] + box["height"] - 1
    expect(frame.get_by_label("Options du tracé", exact=True)).to_be_in_viewport(ratio=1)
    before = page.evaluate("window.scrollY")
    coords = [(0.23, .15), (.84, .15), (.84, .75), (.09, .75), (.09, .45), (.23, .45), (.23, .15)]
    cdp = context.new_cdp_session(page)
    for i, (x, y) in enumerate(coords):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove" if i else "touchStart", "touchPoints": [
            {"x": box["x"] + x * box["width"], "y": box["y"] + y * box["height"], "id": 0}
        ]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    assert page.evaluate("window.scrollY") == before
    expect(frame.locator("#walls button")).to_have_count(6)
    corner = shape.locator(".corner").nth(4)
    corner.tap()
    remove = frame.locator("#remove-on-plan")
    expect(remove).to_be_visible()
    box = remove.bounding_box()
    assert box["height"] >= 44 and box["width"] >= 44
    page.screenshot(path=OUT / "01-trace.png")
    remove.tap()
    expect(frame.locator("#walls button")).to_have_count(5)
    frame.locator("#undo").tap()
    expect(frame.locator("#walls button")).to_have_count(6)
    if frame.locator("#review").is_visible():
        frame.locator("#review").check()
    frame.locator("#accept").tap()
    step(page, "measure")
    expect(frame.locator("#draw")).to_be_hidden()
    expect(frame.locator("#outline-options")).to_be_hidden()
    expect(frame.locator("#wall-list")).not_to_have_attribute("open", "")
    frame.locator("#wall-list summary").tap()
    frame.locator("#walls button").first.tap()
    frame.locator("#wall-list summary").tap()
    fixture = json.loads((ROOT / "datasets/DS-02.json").read_text())
    lengths = next(c["lengths_mm"] for c in fixture["cases"] if c["id"] == "G-L")
    for number, value in enumerate(lengths):
        if number:
            frame.locator("#next-wall").tap()
        expect(frame.locator("#capture-title")).to_contain_text(str(number + 1))
        frame.get_by_label("Distance", exact=True).fill(str(value))
        frame.locator("#manual-capture").tap()
        expect(shape.locator(".wall-readout")).to_contain_text(f"Mur {number + 1} ·")
    expect(frame.locator("#measured-overview")).to_contain_text("11 m² · périmètre 14 m")
    frame.locator("#wall-list summary").tap()
    frame.locator("#walls button").first.tap()
    frame.locator("#wall-list summary").tap()
    page.evaluate("window.scrollTo(0, 0)")
    page.screenshot(path=OUT / "02-cotes.png")
    frame.locator("#add-opening").tap()
    frame.locator("#opening-form [name=kind]").select_option("Porte")
    frame.get_by_label("Largeur (mm)", exact=True).fill("830")
    frame.get_by_label("Hauteur (mm)", exact=True).fill("2040")
    frame.get_by_role("button", name="Appliquer", exact=True).tap()
    expect(frame.locator("#opening-dialog")).to_be_hidden()
    frame.get_by_role("button", name="Porte", exact=True).tap()
    expect(frame.get_by_label("Largeur (mm)", exact=True)).to_have_value("830")
    frame.get_by_role("button", name="Fermer", exact=True).tap()
    expect(frame.locator("#opening-dialog")).to_be_hidden()
    expect(frame.locator("#arm-capture")).to_be_hidden()
    page.locator("#calculate").tap()
    step(page, "review")
    expect(shape).to_be_hidden()
    expect(page.locator("#commercial")).to_be_hidden()
    expect(page.locator("#quantities")).to_contain_text("11,00 m²")
    expect(page.locator("#quantities")).to_contain_text("33,31 m²")
    expect(page.locator("#quantities")).to_contain_text("12,10 m²")
    page.locator("#review-save").tap()
    expect(page.locator("#review-pending")).to_have_text("1 modification à synchroniser")
    page.screenshot(path=OUT / "03-metres.png")
    sync(page)
    return_to_visit(page)


def check_compact(browser, origin):
    context = browser.new_context(viewport={"width": 320, "height": 568}, is_mobile=True, has_touch=True)
    page = context.new_page()
    page.goto(origin + "/essai/")
    login(page, "A")
    page.locator("#prepare").tap()
    page.locator("#P1").tap()
    step(page, "outline")
    page.locator("#corner-mode").tap()
    shape = page.locator("#surface")
    for x, y in [(0.23, .2), (.84, .2), (.84, .75), (.09, .75), (.09, .45), (.23, .45)]:
        box = shape.bounding_box()
        page.touchscreen.tap(box["x"] + x * box["width"], box["y"] + y * box["height"])
    page.locator("#finish-corners").tap()
    expect(page.locator("#walls button")).to_have_count(6)
    expect(page.locator("#accept")).to_be_in_viewport(ratio=1)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight + 1")
    for width, height in [(667, 375), (932, 430)]:
        page.set_viewport_size({"width": width, "height": height})
        expect(page.locator("#stage-title")).to_be_visible()
        expect(page.locator("#accept")).to_be_in_viewport(ratio=1)
        expect(shape).to_be_in_viewport(ratio=1)
        assert page.evaluate("document.documentElement.scrollHeight <= innerHeight + 1")
    page.locator("#accept").tap()
    step(page, "measure")
    page.locator("#modify-sketch").tap()
    step(page, "outline")
    page.get_by_label("Retour aux cotes").tap()
    step(page, "measure")
    expect(page.locator("#capture-title")).to_contain_text("mur 1")
    context.close()


def check_webkit_outline(browser, origin):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = context.new_page()
    page.goto(origin + "/essai/")
    login(page, "A")
    page.locator("#prepare").tap()
    page.locator("#P1").tap()
    step(page, "outline")
    shape = page.locator("#surface")
    expect(shape).to_be_visible()
    box = shape.bounding_box()
    # Le doigt ferme le L au milieu du premier mur.
    coords = [(.5, .15), (.84, .15), (.84, .75), (.09, .75), (.09, .45), (.23, .45), (.23, .15), (.5, .15)]
    for i, (x, y) in enumerate(coords):
        page.mouse.move(box["x"] + x * box["width"], box["y"] + y * box["height"])
        if not i:
            page.mouse.down()
    page.mouse.up()
    expect(page.locator("#walls button")).to_have_count(6)
    expect(page.locator("#accept")).to_be_visible()
    shape.locator(".corner").nth(4).tap()
    expect(page.locator("#remove-on-plan")).to_be_visible()
    page.screenshot(path=OUT / "trace-webkit.png")
    page.locator("#remove-on-plan").tap()
    expect(page.locator("#walls button")).to_have_count(5)
    page.locator("#undo").tap()
    if page.locator("#review").is_visible():
        page.locator("#review").check()
    page.locator("#accept").tap()
    step(page, "measure")
    expect(page.locator("#capture-title")).to_contain_text("mur 1")
    context.close()


def check_desktop(browser, origin):
    page = browser.new_page(viewport={"width": 1280, "height": 850})
    page.goto(origin + "/essai/")
    login(page, "A")
    page.locator("#prepare").click()
    expect(page.locator("#stage-nav")).to_be_hidden()
    expect(page.locator("#surface")).to_be_visible()
    page.locator("#example").click()
    page.locator("#accept").click()
    expect(page.locator("#walls button")).to_have_count(6)
    expect(page.locator("#piece")).to_be_visible()
    expect(page.locator("#commercial")).to_be_visible()
    page.close()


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
    page.goto(origin)
    page.evaluate("caches.open('rivqo-exp015-shell-4').then(() => undefined)")
    page.goto(origin + "/essai/")
    login(page, "A")
    page.locator("#prepare").click()
    drawn_l(page, context)
    page.locator("#P2").click()
    page.locator("#calculate").click()
    expect(page.locator("#quantities")).to_contain_text("8,94 m²")
    expect(page.locator("#quantities")).to_contain_text("9,83 m²")
    page.locator("#review-save").click()
    sync(page)
    page.locator("#review-quotes").click()
    step(page, "quotes")
    for name in ["A", "B"]:
        page.locator("#quote-" + name).get_by_role("button", name="Confirmer le report").click()
        expect(page.locator("#quote-" + name)).to_contain_text("8,94 m²")
    witness = context.request.get(origin + "/essai/temoin")
    assert witness.ok and witness.json()["document"]["signature"]["digest"]
    proof = witness.json()
    assert proof["document"]["lines"][0]["quantity"] == 894

    context.set_offline(True)
    expect(page.locator("#network")).to_have_text("Hors connexion")
    return_to_visit(page)
    page.locator("#visit-options summary").click()
    expect(page.locator("#p3")).to_be_disabled()
    expect(page.get_by_role("button", name="Créer une pièce P4")).to_be_disabled()
    page.locator("#P2").click()
    page.get_by_label("Hauteur de pose (mm)").fill("2100")
    expect(page.get_by_label("Hauteur sous plafond (mm)")).to_have_value("2500")
    page.locator("#calculate").click()
    page.locator("#review-save").click()
    expect(page.locator("#review-pending")).to_have_text("1 modification à synchroniser")
    expect(page.locator("#message")).to_contain_text("Enregistré sur cet appareil")
    expect(page.locator("#quantities")).to_contain_text("10,35 m²")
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
    page.locator("#calculate").click()
    page.locator("#review-sync").click()
    step(page, "visit")
    expect(page.locator("#conflict")).to_be_visible()
    page.locator("#compare").click()
    expect(page.locator("#comparison")).to_have_text("Sur cet appareil · Hauteur de pose 2,1 m / Au bureau · Hauteur de pose 2 m")
    page.screenshot(path=OUT / "04-conflit.png")
    with page.expect_download() as downloaded:
        page.locator("#export").click()
    assert json.loads(Path(downloaded.value.path()).read_text())["poseMm"] == 2100
    page.locator("#rebase").click()
    expect(page.locator("#pending")).to_have_text("0 modifications à synchroniser")
    page.locator("#open-quotes").click()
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
    page.screenshot(path=OUT / "05-devis.png")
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
    names = page.evaluate("caches.keys()")
    assert len(names) == 1 and re.fullmatch(r"rivqo-exp015-shell-\d+", names[0]), names
    assert names[0] != "rivqo-exp015-shell-4" and "/essai/" in cached, (names, cached)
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
                origin = url.removesuffix("/essai/")
                if ENGINE == "--webkit":
                    with playwright.webkit.launch() as browser:
                        check_compact(browser, origin)
                        check_webkit_outline(browser, origin)
                        print(json.dumps({"webkit": browser.version, "freehand": "mouse",
                                          "touch": ["corner placement", "vertex removal", "accept"],
                                          "viewports": ["390x844", "320x568", "667x375", "932x430"]}))
                else:
                    with playwright.chromium.launch(executable_path=ENGINE) as browser:
                        check_compact(browser, origin)
                        check_desktop(browser, origin)
                        counts = run(playwright, browser, origin)
                        (OUT / "DB-counts.json").write_text(json.dumps(counts, indent=2) + "\n")
                        print(json.dumps({"chromium": browser.version, "widthCssPx": 390,
                                          "compact": ["320x568", "667x375", "932x430"], "desktop": True, "e2e": True, **counts}))
        finally:
            server.terminate()
