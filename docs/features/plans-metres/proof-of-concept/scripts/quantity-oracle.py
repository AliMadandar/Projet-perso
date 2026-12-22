"""Générer le corpus EXP-005 et son oracle indépendant avec Python Fraction."""
import json
import random
from fractions import Fraction


SEED = 20261221
rng = random.Random(SEED)
empty = {"roomId": "room", "walls": []}


def rounded(amount):
    return int(amount * 100 + Fraction(1, 2))


def measure(amount, unit):
    whole, cents = divmod(rounded(amount), 100)
    return {"numerator": str(amount.numerator), "denominator": str(amount.denominator),
            "unit": unit, "displayed": f"{whole}.{cents:02d}"}


def literal(value, unit="mm"):
    return {"op": "literal", "unit": unit, "value": value}


def tree(op, a, b):
    return {"op": op, "left": a, "right": b}


def calc(expression, expected, snapshot=empty, options=None):
    row = {"action": "calculate", "expression": expression, "snapshot": snapshot, "expected": expected}
    if options:
        row["options"] = options
    return row


def valid_distance(i):
    mm = rng.randint(1, 200_000) if i > 1 else [1, 200_000][i]
    unit, scale = [("m", 1000), ("cm", 10), ("mm", 1)][i % 3]
    whole, remainder = divmod(mm, scale)
    text = str(whole)
    if remainder:
        text += [".", ",", "٫"][i % 3] + str(remainder).zfill(len(str(scale)) - 1)
    alphabet = ["0123456789", "۰۱۲۳۴۵۶۷۸۹", "٠١٢٣٤٥٦٧٨٩"][(i // 3) % 3]
    text = text.translate(str.maketrans("0123456789", alphabet))
    return {"action": "parse", "input": text, "unit": unit, "expected": {"mm": mm}}


def invalid_distance(i):
    whole = rng.randint(1, 150)
    text, unit, reason = [
        (f"{whole}e0", "m", "distance-format"), (f"+{whole}", "m", "distance-format"),
        (f"{whole} .1", "m", "distance-format"), (f"{whole}.0001", "m", "distance-precision"),
        (f"{whole},01", "cm", "distance-precision"), (f"{whole}.0", "mm", "distance-precision"),
        ("0,000", "m", "distance-range"), (str(200 + whole), "m", "distance-range"),
        (f"{whole}m", "m", "distance-format"), (str(whole), "ft", "unit")
    ][i % 10]
    return {"action": "parse", "input": text, "unit": unit, "expected": {"error": reason}}


def quote_edge(i):
    step = (i // 5) % 5 + 3
    integer = [0, 9999, 10000, rng.randrange(10000), rng.randrange(10000)][i % 5]
    cent = i // 10 % 10 if i % 5 >= 3 else (99 if i % 5 == 1 else 0)
    text = f"{integer}.{cent:02d}{step}"
    answer = rounded(Fraction(text))
    return {"action": "round", "input": text, "expected": {"cents": answer} if 1 <= answer <= 1_000_000
            else {"error": "quote-range"}}


def rational_math(i):
    w1, w2, h = [rng.randint(1, 200_000) for _ in range(3)]
    d = f"{rng.randint(1, 8)}.{rng.randrange(100):02d}"
    area = Fraction((w1 + w2) * h, 1_000_000) / Fraction(d)
    expr = tree("div", tree("mul", tree("add", literal(w1), literal(w2)), literal(h)), literal(d, "scalar"))
    return calc(expr, measure(area, "m²"))


def windows(i):
    length, length2, ceiling = rng.randint(800, 15000), rng.randint(600, 8000), rng.randint(1800, 6000)
    offset = rng.randrange(length)
    width = rng.randint(1, length - offset)
    sill = rng.randrange(ceiling)
    height = rng.randint(1, ceiling - sill)
    pose = max(1, sill) if i % 5 == 0 else rng.randint(1, ceiling)
    strip = max(0, min(height, pose - sill))
    gross = Fraction((length + length2) * pose, 1_000_000)
    removed = Fraction(strip * width, 1_000_000)
    expected = measure(gross - removed, "m²")
    expected["breakdown"] = {"gross": measure(gross, "m²"), "deduction": measure(removed, "m²")}
    return calc({"op": "wall-area", "wallIds": ["a", "b"], "openingIds": ["f"], "poseMm": pose}, expected,
                {"roomId": "room", "ceilingMm": ceiling, "walls": [{"id": "a", "mm": length}, {"id": "b", "mm": length2}],
                 "openings": [{"id": "f", "wallId": "a", "type": "window", "offsetMm": offset, "widthMm": width,
                               "sillMm": sill, "heightMm": height}]})


def orthogonal_l(i):
    width, height = rng.randint(2, 200_000), rng.randint(2, 200_000)
    cut_width, cut_height = rng.randrange(1, width), rng.randrange(1, height)
    lengths = [width - cut_width, height, width, height - cut_height, cut_width, cut_height]
    area = Fraction(width * height - cut_width * cut_height, 1_000_000)
    walls = [{"id": str(j), "dir": direction, "mm": length}
             for j, (direction, length) in enumerate(zip("ESWNEN", lengths))]
    if i % 4 == 0:
        walls = walls[2:] + walls[:2]
    return calc({"op": "floor"}, measure(area, "m²"), {"roomId": "room", "walls": walls})


def skirting(i):
    distance1, distance2 = rng.randint(600, 10000), rng.randint(600, 10000)
    door = rng.randint(1, distance1)
    window = {"id": "f", "wallId": "b", "type": "window", "sillMm": 0}
    passage = {"id": "d", "wallId": "a", "type": "door", "offsetMm": rng.randint(0, distance1 - door), "widthMm": door}
    floor = Fraction(distance1 + distance2, 1000)
    deducted = Fraction(door, 1000) if i % 3 else Fraction(0)
    chosen = ["d", "f"] if i % 3 else ["f"]
    expected = measure(floor - deducted, "ml")
    expected["breakdown"] = {"gross": measure(floor, "ml"), "deduction": measure(deducted, "ml")}
    return calc({"op": "skirting", "wallIds": ["a", "b", "a"], "openingIds": chosen}, expected,
                {"roomId": "room", "walls": [{"id": "a", "mm": distance1}, {"id": "b", "mm": distance2}],
                 "openings": [passage, window]})


def invalid_opening(i):
    base = windows(i)
    snapshot = base["snapshot"]
    window = snapshot["openings"][0]
    case = i % 4
    if case == 0:
        window["offsetMm"] = snapshot["walls"][0]["mm"]
        reason = "opening-bounds"
    elif case == 1:
        base["expression"]["poseMm"] = snapshot["ceilingMm"] + 1
        reason = "pose-above-ceiling"
    elif case == 2:
        base["expression"]["poseMm"] = snapshot["ceilingMm"] - 1
        window.pop("sillMm")
        reason = "opening-position"
    else:
        snapshot["openings"].append({**window, "id": "overlap"})
        base["expression"]["openingIds"].append("overlap")
        reason = "opening-overlap"
    base["expected"] = {"error": reason}
    return base


def invalid_tree(i):
    x = rng.randint(2, 200_000)
    area = tree("mul", literal(x), literal(x))
    expr, error = [
        (tree("add", literal(x), area), "dimension"),
        (tree("div", literal(x), literal("0", "scalar")), "division-zero"),
        (tree("sub", literal(1), literal(x)), "negative"),
        (tree("mul", area, literal(x)), "dimension"),
        (literal("Infinity", "scalar"), "decimal-format")
    ][i % 5]
    return calc(expr, {"error": error})


def purchases(i):
    width = rng.randint(1, 200_000)
    height = rng.randint(1, 200_000)
    margin = rng.randint(0, 10_000)
    base = Fraction(width * height, 1_000_000)
    return calc(tree("mul", literal(width), literal(height)), measure(base * Fraction(10_000 + margin, 10_000), "m²"),
                options={"purpose": "purchase", "marginBps": margin})


if __name__ == "__main__":
    for factory in (valid_distance, invalid_distance, quote_edge, rational_math, windows, orthogonal_l,
                    skirting, invalid_opening, invalid_tree, purchases):
        for index in range(100):
            case = factory(index)
            print(json.dumps({"id": f"{factory.__name__}-{index:02}", **case}, ensure_ascii=False, separators=(",", ":")))
