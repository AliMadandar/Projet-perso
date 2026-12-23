"""Vérifie les modes de prise de cote du croquis réel avec Playwright."""
import json
import socket
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1])
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else None


def guided(page, screenshot):
    click = lambda name: page.locator("#" + name).click()
    distance = page.get_by_label("Distance", exact=True)
    message = page.locator("#capture-feedback")
    wall = page.locator("#capture-title")
    count = page.locator("#measured-overview")
    click("start-guide")
    expect(message).to_contain_text("Mur 1 armé")
    for wall_number in [1, 2]:
        expect(wall).to_have_text(f"Mesurer le mur {wall_number}")
        distance.fill("2500")
        click("simulate-shot")
        expect(message).to_contain_text(f"Mur {wall_number + 1} armé")
        expect(count).to_contain_text(f"{wall_number} / 6 murs cotés")
    for index in [0, 1]:
        expect(page.locator("#walls button").nth(index)).to_contain_text("2,5 m")
    page.locator("#capture-panel").scroll_into_view_if_needed()
    page.screenshot(path=OUT / screenshot, full_page=True)

    click("pause-guide")
    expect(message).to_have_text("Guidage en pause sur le mur 3.")
    expect(page.locator("#simulate-shot")).to_be_hidden()
    expect(wall).to_have_text("Mesurer le mur 3")
    click("resume-guide")
    expect(message).to_contain_text("Mur 3 armé")
    page.get_by_text("Options du simulateur", exact=True).click()
    page.evaluate("""() => {
      document.querySelector('#simulate-shot').click();
      document.querySelector('#capture-connection').click();
    }""")
    expect(message).to_contain_text("Simulateur déconnecté")
    expect(page.locator("#manual-capture")).to_be_enabled()
    click("capture-connection")
    expect(message).to_contain_text("Confirmez la reprise sur le mur 3")
    expect(page.locator("#simulate-shot")).to_be_hidden()
    # Attendre au-delà du délai du tir artificiel pour vérifier son invalidation.
    page.wait_for_timeout(420)
    expect(count).to_contain_text("2 / 6 murs cotés")
    click("resume-guide")
    click("skip-guide")
    expect(wall).to_have_text("Mesurer le mur 4")
    expect(count).to_contain_text("2 / 6 murs cotés")
    click("undo-guide")
    expect(wall).to_have_text("Mesurer le mur 2")
    expect(count).to_contain_text("1 / 6 murs cotés")
    click("resume-guide")
    expect(message).to_contain_text("Mur 2 armé")
    page.locator("#zoom-in").focus()
    expect(message).to_contain_text("Prise suspendue")
    expect(page.locator("#resume-guide")).to_be_visible()
    click("resume-guide")
    page.evaluate("window.dispatchEvent(new Event('blur'))")
    expect(page.locator("#resume-guide")).to_be_visible()
    click("cancel-capture")


def confirmed_modes(page):
    click = lambda name: page.locator("#" + name).click()
    distance = page.get_by_label("Distance", exact=True)
    message = page.locator("#capture-feedback")
    current = page.locator("#capture-current")
    count = page.locator("#measured-overview")
    page.get_by_label("Profil simulé").select_option("ambiguous")
    expect(page.locator("#start-guide")).to_be_hidden()
    distance.fill("3000")
    click("arm-capture")
    click("simulate-shot")
    expect(message).to_have_text("Confirmer 3 m pour le mur 2 ?")
    expect(current).to_have_text("Cote à saisir")
    click("cancel-capture")
    expect(count).to_contain_text("1 / 6 murs cotés")
    click("arm-capture")
    click("simulate-shot")
    click("confirm-capture")
    expect(current).to_have_text("3 m · tir simulé")
    expect(count).to_contain_text("2 / 6 murs cotés")

    page.locator("#walls button").nth(2).click()
    page.get_by_label("Profil simulé").select_option("keyboard")
    expect(page.locator("#start-guide")).to_be_hidden()
    click("arm-capture")
    keyboard = page.get_by_label("Distance au clavier avec unité")
    expect(keyboard).to_be_focused()
    keyboard.press_sequentially("2500")
    keyboard.press("Enter")
    expect(message).to_contain_text("Saisissez une distance avec son unité")
    expect(count).to_contain_text("2 / 6 murs cotés")
    keyboard.fill("2,500 m")
    keyboard.press("Tab")
    expect(keyboard).to_be_hidden()
    expect(message).to_contain_text("Champ clavier désarmé")
    expect(count).to_contain_text("2 / 6 murs cotés")
    click("arm-capture")
    keyboard.fill("۲٫۵۰۰m")
    keyboard.press("Enter")
    expect(message).to_have_text("Confirmer 2,5 m pour le mur 3 ?")
    expect(current).to_have_text("Cote à saisir")
    click("confirm-capture")
    expect(current).to_have_text("2,5 m · saisie clavier confirmée")
    expect(page.locator("#wall-state")).to_have_text("2,5 m · saisie clavier confirmée")

    page.locator("#walls button").nth(3).click()
    click("deny-capture")
    expect(message).to_contain_text("Accès au simulateur refusé")
    expect(page.locator("#arm-capture")).to_be_hidden()
    expect(page.locator("#manual-capture")).to_be_enabled()
    distance.fill("2000")
    distance.press("Enter")
    expect(current).to_have_text("2 m · saisie manuelle")
    expect(count).to_contain_text("4 / 6 murs cotés")


def run(browser, url):
    results = []
    for width in [390, 1280]:
        context = browser.new_context(viewport={"width": width, "height": 844},
                                      has_touch=width == 390, is_mobile=width == 390)
        page = context.new_page()
        errors, external = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: external.append(request.url) if not request.url.startswith(url) else None)
        page.goto(url + "/sketch/")
        page.locator("#example").click()
        page.locator("#accept").click()
        expect(page.locator("#manual-capture")).to_be_enabled()
        expect(page.locator("#measured-overview")).to_have_text("0 / 6 murs cotés")
        guided(page, "guidage-mobile.png" if width == 390 else "guidage-bureau.png")
        confirmed_modes(page)
        overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
        assert not errors and not external and not overflow, (errors, external, overflow)
        results.append({"widthCssPx": width, "equalShots": 2, "staleShotIgnored": True, "pauseAndReconnect": True,
                        "skipAndUndo": True, "ambiguousRequiresConfirmation": True, "keyboardRequiresConfirmation": True,
                        "keyboardBlurDisarms": True, "manualAfterDenial": True, "externalRequests": len(external)})
        context.close()
    summary = {"chromium": browser.version, "runs": results}
    (OUT / "browser-summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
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
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=CHROMIUM)
                try:
                    run(browser, f"http://127.0.0.1:{port}")
                finally:
                    browser.close()
        finally:
            server.terminate()
