"""Parité EXP-005 dans Chromium local. Playwright Python requis."""
import gzip
import json
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from sys import argv

from playwright.sync_api import sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return


def read_jsonl(path):
    return [json.loads(row) for row in gzip.decompress(path.read_bytes()).splitlines()]


def inspect(browser, origin, cases):
    page = browser.new_page()
    page.goto(origin + "/datasets/DS-05.json")
    return json.loads(page.evaluate("""
        async (serialized) => {
          const cases = JSON.parse(serialized);
          const { observeCase, bath } = await import('/tests/quantity-cases.mjs');
          const { evaluate, confirmResult, prepareQuoteLine } = await import('/src/quantities.mjs');
          const rows = [];
          for (const row of cases) rows.push({ id: row.id, actual: await observeCase(row) });
          const fixture = await (await fetch('/datasets/DS-05.json')).json();
          const { expression, snapshot } = bath(fixture);
          const before = await evaluate(expression, snapshot);
          const confirmed = await confirmResult(expression, snapshot, before);
          const line = await prepareQuoteLine({ unit: 'm²', quantity: 1100, price: 4500 }, expression, snapshot, confirmed);
          const renamed = await evaluate(expression, { ...snapshot, name: 'Bain renommé' });
          let stale;
          try {
            await prepareQuoteLine(line, { ...expression, poseMm: 2100 }, snapshot, confirmed);
          } catch (error) {
            stale = error.code;
          }
          for (let i = 0; i < 10; i++) await evaluate(expression, snapshot);
          const samples = [];
          for (let i = 0; i < 100; i++) {
            const start = performance.now();
            await evaluate(expression, snapshot);
            samples.push(performance.now() - start);
          }
          return JSON.stringify({ rows, samples, stillCurrentWhenRenamed: renamed.sourceHash === before.sourceHash,
            line, stale });
        }
    """, json.dumps(cases)))


def main(run, executable):
    root = Path(__file__).resolve().parents[1]
    cases = read_jsonl(run / "cases.jsonl.gz")
    node = read_jsonl(run / "units-quantities-oracles.jsonl.gz")
    reference = [{"id": row["id"], "actual": row["actual"]} for row in node]
    assert len(reference) == len(cases) == 1055
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=root)) as server:
        with ThreadPoolExecutor(1) as pool:
            pool.submit(server.serve_forever)
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=executable)
                    result = inspect(browser, f"http://127.0.0.1:{server.server_port}", cases)
                    version = browser.version
                    browser.close()
            finally:
                server.shutdown()
    differences = sum(a != b for a, b in zip(result["rows"], reference, strict=True))
    assert differences == 0
    assert all(row["pass"] for row in node)
    assert result["line"] == {"unit": "m²", "quantity": 894, "price": 4500}
    assert result["stillCurrentWhenRenamed"] and result["stale"] == "result-changed"
    assert len(result["samples"]) == 100
    hash_count = sum("sourceHash" in row["actual"] for row in reference)
    data = {"browser": f"Chromium {version}", "mode": "headless Linux",
            "compared": len(reference), "sourceHashesCompared": hash_count, "differences": differences,
            "staleResultBlocked": True, "renamedResultRetained": True, "unitPricePreserved": True,
            "inputHash": sha256(gzip.decompress((run / "cases.jsonl.gz").read_bytes())).hexdigest(),
            "benchmark": {"p95Ms": sorted(result["samples"])[94], "samples": 100, "warmups": 10}}
    (run / "parity-chromium.json").write_text(json.dumps(data, indent=2) + "\n")
    (run / "benchmark-chromium.csv").write_text("sample,ms\n" + "\n".join(
        f"{i},{ms}" for i, ms in enumerate(result["samples"], 1)) + "\n")
    print(json.dumps(data))


if __name__ == "__main__":
    main(Path(argv[1]), argv[2] if len(argv) > 2 else None)
