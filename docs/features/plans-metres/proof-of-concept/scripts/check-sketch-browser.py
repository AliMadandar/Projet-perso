"""Contrôles locaux EXP-004. Exige Chromium et Playwright Python."""
import json
import math
import os
import socket
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]).resolve()
CHROMIUM = sys.argv[2] if len(sys.argv) > 2 else None
RESULTS = ROOT / "results/EXP-004/run-01"


def touch(cdp, action, points=()):
    cdp.send("Input.dispatchTouchEvent", {"type": action, "touchPoints": [
        {"x": x, "y": y, "id": index} for index, (x, y) in enumerate(points)
    ]})


def render_trace(page, cdp, points):
    page.locator("#draw").click()
    svg = page.locator("#surface")
    svg.scroll_into_view_if_needed()
    box = svg.bounding_box()
    left = min(x for x, _ in points)
    top = min(y for _, y in points)
    width = max(x for x, _ in points) - left
    height = max(y for _, y in points) - top
    scale = min(1, (box["width"] - 30) / width, (box["height"] - 30) / height)
    screen = [(box["x"] + 15 + (x - left) * scale, box["y"] + 15 + (y - top) * scale) for x, y in points]
    touch(cdp, "touchStart", screen[:1])
    for xy in screen[1:]:
        touch(cdp, "touchMove", [xy])
    touch(cdp, "touchEnd")


def ratio(foreground, background):
    def luminance(rgb):
        srgb = [int(value) / 255 for value in rgb[4:-1].split(", ")]
        linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in srgb]
        return sum(a * b for a, b in zip(linear, (.2126, .7152, .0722)))
    a, b = sorted([luminance(foreground), luminance(background)])
    return (b + .05) / (a + .05)


def sample_timing(page):
    page.locator("#load").click()
    page.evaluate("""
        () => {
          window.durations = [];
          document.querySelector('#walls').addEventListener('click', event => {
            if (!event.target.dataset.choose) return;
            const start = performance.now();
            requestAnimationFrame(() => requestAnimationFrame(() =>
              window.durations.push(performance.now() - start)));
          }, {capture: true});
        }
    """)
    for run in range(110):
        page.locator("#walls button").nth(run % 30).click()
        page.wait_for_function("(count) => window.durations.length >= count", arg=run + 1)
    return page.evaluate("window.durations.slice(10)")


def check_draw_feedback(page, cdp, url):
    page.goto(url)
    surface = page.locator("#surface")
    surface.scroll_into_view_if_needed()
    box = surface.bounding_box()

    def screen(x, y):
        return box["x"] + x, box["y"] + y

    # Revenir près du départ pendant un vrai geste Chromium.
    path = [(62, 40), (250, 40), (250, 179), (21, 179), (21, 95), (62, 95), (67, 45)]
    touch(cdp, "touchStart", [screen(*path[0])])
    for point in path[1:]:
        touch(cdp, "touchMove", [screen(*point)])
    expect(page.locator("#gesture-hint")).to_have_text("Relâchez pour fermer")
    expect(page.locator(".start-ring.ready")).to_have_count(1)
    page.screenshot(path=str(OUT / "fermeture-pendant-geste.png"))
    touch(cdp, "touchMove", [screen(68, 35)])
    touch(cdp, "touchEnd")
    expect(page.locator("#walls button")).to_have_count(6)
    expect(page.locator("#status")).to_contain_text("extrémités ont été rapprochées")
    expect(page.locator("#accept")).to_be_disabled()
    page.locator("#review").check()
    page.locator("#accept").click()

    render_trace(page, cdp, [(62,36),(245,36),(245,170),(24,170),(24,92),(62,92),(63,60)])
    expect(page.locator(".closure-link")).to_have_count(1)
    expect(page.locator("#accept")).to_be_hidden()
    expect(page.locator("#close-stroke")).to_be_visible()
    page.locator("#status").scroll_into_view_if_needed()
    page.screenshot(path=str(OUT / "raccord-propose.png"))
    page.locator("#close-stroke").click()
    expect(page.locator("#walls button")).to_have_count(6)
    expect(page.locator("#accept")).to_be_disabled()

    render_trace(page, cdp, [(54,45),(245,175),(44,175),(242,47),(54,45)])
    expect(page.locator("#status")).to_contain_text("repère rouge")
    expect(page.locator(".crossing-marker")).to_have_count(1)
    expect(page.locator("#accept")).to_be_hidden()
    page.locator("#status").scroll_into_view_if_needed()
    page.screenshot(path=str(OUT / "croisement-localise.png"))

    # Poser le contour par touches, rejeter une diagonale qui coupe la ligne
    # déjà tracée, annuler un coin puis fermer avec le bouton sans viser le départ.
    page.locator("#corner-mode").click()

    def tap_coin(point):
        surface.scroll_into_view_if_needed()
        current = surface.bounding_box()
        page.touchscreen.tap(current["x"] + point[0], current["y"] + point[1])

    hint = page.locator("#gesture-hint")
    for count, point in enumerate([(65, 40), (243, 40), (243, 173), (22, 173)], 1):
        tap_coin(point)
        expect(hint).to_contain_text(str(count) + " coin")
    tap_coin((91, 23))
    expect(page.locator("#status")).to_contain_text("croiserait")
    expect(page.locator(".crossing-marker")).to_have_count(1)
    expect(hint).to_have_text("4 coins posés")
    for count, point in [(5, (22, 91)), (6, (60, 91))]:
        tap_coin(point)
        expect(hint).to_have_text(str(count) + " coins posés")
    page.locator("#undo").click()
    expect(hint).to_have_text("5 coins posés")
    tap_coin((65, 91))
    expect(hint).to_have_text("6 coins posés")
    page.locator("#finish-corners").click()
    expect(page.locator("#status")).to_contain_text("6 murs repérés")
    page.locator("#accept").click()

    return ["repère de départ", "léger dépassement", "raccord explicite", "croisement localisé", "tracé coin par coin"]


def run(browser, url):
    context = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    page = context.new_page()
    cdp = context.new_cdp_session(page)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.evaluate("""
      () => {
        window.parentStarts = 0;
        document.querySelector('main').addEventListener('touchstart', event => {
          if (event.target.closest('#surface')) window.parentStarts++;
        }, {passive: true});
      }
    """)

    # Tracer au toucher, dans les deux sens et selon quatre rotations.
    traces = json.loads((RESULTS / "pointer-traces.json").read_text())
    nominal = [row for row in traces if row["amplitude"] <= 1][:20]
    assert len(nominal) == 20
    gestures = []
    for row in nominal:
        # Vrais Pointer Events de Chromium, avec sous-échantillonnage uniforme
        # pour limiter la durée du test et préserver les six virages.
        render_trace(page, cdp, row["points"][::5])
        status = page.locator("#status").inner_text()
        gestures.append({"id": row["id"], "status": status})
        expect(page.locator("#walls button")).to_have_count(6)
        if page.locator("#review-label").is_visible():
            page.locator("#review").check()
        page.locator("#accept").click()
    six = page.locator("#walls button")
    expect(six).to_have_count(6)

    # Une interruption réelle est émise via Chromium, en gardant le plan déjà accepté.
    cancellations = []
    for kind in ("annulation", "deux doigts", "rotation"):
        page.locator("#draw").click()
        box = page.locator("#surface").bounding_box()
        xy = (box["x"] + 30, box["y"] + 30)
        touch(cdp, "touchStart", [xy])
        touch(cdp, "touchMove", [(xy[0] + 35, xy[1] + 20)])
        if kind == "annulation":
            touch(cdp, "touchCancel")
        elif kind == "deux doigts":
            touch(cdp, "touchStart", [(xy[0] + 35, xy[1] + 20), (xy[0] + 100, xy[1] + 50)])
            touch(cdp, "touchEnd")
        else:
            page.set_viewport_size({"width": 844, "height": 390})
            expect(page.locator("#status")).to_contain_text("interrompu")
            touch(cdp, "touchEnd")
            page.set_viewport_size({"width": 390, "height": 844})
        expect(page.locator("#accept")).to_be_disabled()
        expect(six).to_have_count(6)
        cancellations.append(kind)

    assert page.evaluate("window.parentStarts") == 0
    # Déplacement à deux doigts hors tracé, puis recentrage du contour existant.
    page.locator("#pan").click()
    surface = page.locator("#surface")
    surface.scroll_into_view_if_needed()
    box = surface.bounding_box()
    x, y = box["x"] + 40, box["y"] + 40
    wall = page.locator("#drawing .wall").first
    before = wall.get_attribute("x1")
    touch(cdp, "touchStart", [(x, y), (x + 60, y)])
    touch(cdp, "touchMove", [(x + 10, y + 10), (x + 100, y + 10)])
    touch(cdp, "touchEnd")
    expect(wall).not_to_have_attribute("x1", before)
    expect(six).to_have_count(6)
    page.locator("#fit").click()

    # Le dernier point reste à quelques pixels du départ, en biais.
    render_trace(page, cdp, [(72, 20), (245, 20), (245, 170), (20, 170), (20, 72), (72, 72), (79, 28)])
    expect(six).to_have_count(6)
    expect(page.locator("#status")).to_contain_text("extrémités ont été rapprochées")
    expect(page.locator("#accept")).to_be_disabled()
    page.locator("#review").check()
    page.locator("#accept").click()

    # Correction par la liste, et contrôle de l'absence de fuite des valeurs dans le plan.
    page.locator("#example").click()
    expect(six).to_have_count(6)
    page.locator("#accept").click()
    page.locator("#walls button").first.focus()
    page.keyboard.press("Enter")
    page.locator("#split").click()
    expect(page.locator("#walls button")).to_have_count(7)
    page.locator("#undo").click()
    expect(six).to_have_count(6)
    page.locator("#add-opening").click()
    page.locator("#opening-form [name=width]").fill("1200")
    page.locator("#opening-form [name=height]").fill("1000")
    page.locator("#opening-form button[type=submit]").click()
    expect(page.locator("#wall-detail")).not_to_contain_text("1200")
    opening = page.locator("#openings button").first
    opening.click()
    expect(page.locator("#opening-form [name=width]")).to_have_value("1200")
    expect(page.locator("#opening-form [name=height]")).to_have_value("1000")
    page.keyboard.press("Escape")
    expect(page.locator("#opening-dialog")).not_to_be_visible()
    expect(page.locator("#openings button").first).to_be_focused()

    page.locator("#split").click()
    page.locator("#accept").click()
    expect(page.locator("#replace-dialog")).to_be_visible()
    page.keyboard.press("Escape")
    page.locator("#undo").click()
    expect(six).to_have_count(6)
    expect(page.locator("#openings button")).to_have_count(1)

    page.set_viewport_size({"width": 320, "height": 820})
    page.locator("#example").click()
    expect(six).to_have_count(6)
    page.locator("#accept").click()
    page.locator("#replace-dialog button[value=apply]").click()
    variants = []
    for theme in ("light", "dark"):
        page.locator("#theme").select_option(theme)
        page.evaluate("document.documentElement.dir = 'rtl'; document.documentElement.style.fontSize = '200%'")
        values = page.locator("#walls button").first.evaluate("""
          element => {
            const box = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return { width: box.width, height: box.height, fg: style.color, bg: style.backgroundColor,
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
          }
        """)
        contrast = ratio(values["fg"], values["bg"])
        assert min(values["width"], values["height"]) >= 44, values
        assert not values["overflow"], values
        assert contrast >= 4.5, (theme, contrast)
        variants.append({"theme": theme, "minimumListTargetPx": min(values["width"], values["height"]),
                         "listContrast": contrast, "rootFontPercent": 200, "direction": "rtl"})
    page.evaluate("document.documentElement.dir = 'ltr'; document.documentElement.style.fontSize = ''")
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator("#theme").select_option("light")
    page.screenshot(path=str(OUT / "sketch-mobile.png"), full_page=True)
    times = sample_timing(page)
    feedback = check_draw_feedback(page, cdp, url)
    assert len(times) == 100
    assert not errors, errors
    p95 = sorted(times)[math.ceil(.95 * len(times)) - 1]
    result = {"browser": f"Chromium {browser.version}", "mode": "headless Linux, touch emulated",
              "gestures": len(gestures), "interruptions": cancellations, "surfaceTouchStartsSeenByParent": 0,
              "pinchOutsideDraw": True, "drawFeedback": feedback, "nearClosureRequiresReview": True, "accessibility": variants,
              "keyboard": "list, Escape and focus restoration", "opening": "dimensions on demand",
              "warmups": 10, "measurements": len(times), "load": {"walls": 30, "openings": 20, "calculations": 20},
              "metric": "click to double requestAnimationFrame", "p95Ms": p95,
              "goalMetInTestBrowser": p95 <= 150}
    (OUT / "browser-summary.json").write_text(json.dumps(result, indent=2) + "\n")
    (OUT / "gestures.json").write_text(json.dumps(gestures, ensure_ascii=False, indent=2) + "\n")
    (OUT / "timings.csv").write_text("sample,duration_ms\n" + "\n".join(f"{i},{v:.6f}" for i, v in enumerate(times, 1)) + "\n")
    print(json.dumps(result))
    context.close()


if __name__ == "__main__":
    OUT.mkdir()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with subprocess.Popen(["node", str(ROOT / "scripts/serve-poc.mjs"), "--port", str(port)],
                          stdout=subprocess.PIPE, text=True, env={"PATH": os.environ["PATH"]}) as server:
        try:
            assert server.stdout.readline().strip().endswith("/sketch/")
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=CHROMIUM)
                run(browser, f"http://127.0.0.1:{port}/sketch/")
                browser.close()
        finally:
            server.terminate()
