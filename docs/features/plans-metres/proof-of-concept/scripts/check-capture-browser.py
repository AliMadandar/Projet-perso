"""Parcours simulé du croquis sous Chromium. Playwright Python requis."""
import json
import socket
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1])
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else None


def select_segment(page, index):
    surface = page.locator("#surface")
    surface.scroll_into_view_if_needed()
    box = surface.bounding_box()
    coords = page.locator("#drawing .hit").nth(index - 1).evaluate(
        "edge => [(+edge.getAttribute('x1') + +edge.getAttribute('x2')) / 2,"
        " (+edge.getAttribute('y1') + +edge.getAttribute('y2')) / 2]")
    page.mouse.click(box["x"] + coords[0], box["y"] + coords[1])
    expect(page.locator("#capture-title")).to_have_text(f"Mesurer le mur {index}")


def run(browser, url):
    page = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.locator("#example").click()
    expect(page.locator("#accept")).to_be_enabled()
    page.locator("#accept").click()
    expect(page.locator("#measured-overview")).to_have_text("0 / 6 murs cotés")

    # Un changement de cible pendant le tir annule l'affectation.
    select_segment(page, 1)
    page.locator("#arm-capture").click()
    page.evaluate("""
      () => {
        document.querySelector('#simulate-shot').click();
        document.querySelectorAll('#walls button')[1].click();
      }
    """)
    expect(page.locator("#capture-title")).to_have_text("Mesurer le mur 2")
    page.wait_for_timeout(420)
    expect(page.locator("#measured-overview")).to_have_text("0 / 6 murs cotés")

    for index, value in enumerate([3000, 3000, 4000, 2000, 1000, 1000], 1):
        select_segment(page, index)
        expect(page.get_by_label("Distance", exact=True)).to_have_value(str(value))
        page.locator("#arm-capture").click()
        expect(page.locator("#capture-feedback")).to_contain_text(f"Mur {index} armé")
        page.locator("#simulate-shot").click()
        expect(page.locator("#capture-feedback")).to_contain_text(f"Tir simulé associé au mur {index}")
        expect(page.locator("#capture-current")).to_contain_text("tir simulé")
    expect(page.locator("#measured-overview")).to_contain_text("11 m² · périmètre 14 m")
    page.locator("#capture-panel").scroll_into_view_if_needed()
    page.screenshot(path=str(OUT / "mesures-simulees.png"), full_page=True)

    select_segment(page, 2)
    page.get_by_label("Distance", exact=True).fill("3")
    page.get_by_label("Unité", exact=True).select_option("m")
    page.locator("#manual-capture").click()
    expect(page.locator("#confirm-capture")).to_be_hidden()
    expect(page.locator("#capture-feedback")).to_contain_text("Cote déjà enregistrée")
    expect(page.locator("#capture-current")).to_have_text("3 m · tir simulé")
    page.get_by_label("Distance", exact=True).fill("3,100")
    page.get_by_label("Unité", exact=True).select_option("m")
    page.locator("#manual-capture").click()
    expect(page.locator("#confirm-capture")).to_be_visible()
    expect(page.locator("#capture-current")).to_have_text("3 m · tir simulé")
    page.locator("#confirm-capture").click()
    expect(page.locator("#capture-current")).to_have_text("3,1 m · saisie manuelle")
    expect(page.locator("#measured-overview")).to_contain_text("ne ferme pas")
    page.locator("#undo").click()
    expect(page.locator("#measured-overview")).to_contain_text("11 m² · périmètre 14 m")
    # Reproduire les six cotes signalées dans le L et remettre les trois
    # références sans modifier une mesure avant confirmation.
    for index, value in [(1, "1800"), (3, "2500"), (4, "1500")]:
        select_segment(page, index)
        page.get_by_label("Distance", exact=True).fill(value)
        page.locator("#manual-capture").click()
        page.locator("#confirm-capture").click()
    details = page.locator("#closure-details")
    expect(details.locator("li")).to_have_count(2)
    expect(details.locator("li").nth(0)).to_have_text(
        "Axe du mur 1 · écart de 300 mm (murs 1, 5 à 2,8 m contre mur 3 à 2,5 m).")
    expect(details.locator("li").nth(1)).to_have_text(
        "Axe perpendiculaire · écart de 500 mm (mur 2 à 3 m contre murs 4, 6 à 2,5 m).")
    closure_screenshot = OUT / "ecarts-de-fermeture.png"
    page.screenshot(path=str(closure_screenshot), full_page=True)
    for index, value in [(1, "3000"), (3, "4000"), (4, "2000")]:
        select_segment(page, index)
        before = page.locator("#capture-current").inner_text()
        page.locator("#example-distance").click()
        expect(page.get_by_label("Distance", exact=True)).to_have_value(value)
        expect(page.locator("#capture-current")).to_have_text(before)
        page.locator("#manual-capture").click()
        page.locator("#confirm-capture").click()
    expect(details).to_be_hidden()
    expect(page.locator("#measured-overview")).to_contain_text("11 m² · périmètre 14 m")
    assert errors == [], errors
    summary = {"chromium": browser.version, "widthCssPx": 390, "shotsAssigned": 6,
               "lateShotCancelled": True, "manualReplacementConfirmed": True,
               "inconsistentLengthsFlagged": True, "undoRestoresArea": True,
               "reportedClosureGapsMm": [300, 500], "exampleRestoredWithConfirmation": True,
               "areaM2": 11, "perimeterM": 14}
    (OUT / "browser-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))


if __name__ == "__main__":
    OUT.mkdir()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with subprocess.Popen(["node", str(ROOT / "scripts/serve-poc.mjs"), "--port", str(port), "--local-only"],
                          stdout=subprocess.PIPE, text=True, encoding="utf-8") as server:
        try:
            assert server.stdout.readline().strip().endswith("/sketch/")
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=CHROMIUM)
                run(browser, f"http://127.0.0.1:{port}/sketch/")
                browser.close()
        finally:
            server.terminate()
