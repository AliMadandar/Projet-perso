"""Comparer le solveur dans Chromium aux observations Node. Playwright Python requis."""
import gzip
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from sys import argv
from threading import Thread

from playwright.sync_api import sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return


def read_rows(directory, name):
    return [json.loads(row) for row in gzip.decompress((directory / name).read_bytes()).splitlines()]


def main(directory, chromium_path):
    root = Path(__file__).resolve().parents[1]
    expected = read_rows(directory, "raw-vs-derived.jsonl.gz")
    inputs = {phase: read_rows(directory, f"{phase}-corpus.jsonl.gz")
              for phase in ("calibration", "test")}
    fields = ("phase", "method", "id", "status", "reason", "residualMm", "metrics",
              "changesMm", "derivedMm", "derivedAreaMm2")
    reference = [{key: row.get(key) for key in fields} for row in expected]

    handler = partial(QuietHandler, directory=root)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=chromium_path)
                page = browser.new_page()
                page.goto(f"http://127.0.0.1:{server.server_port}/src/")
                actual = json.loads(page.evaluate("""
                    async (payload) => {
                      const inputs = JSON.parse(payload);
                      const { proposeEstimate, confirmEstimate, prepareEstimatedReport } =
                        await import('/src/estimation.mjs');
                      const rows = [];
                      for (const [phase, cases] of Object.entries(inputs)) {
                        for (const method of ['uniform', 'relative']) {
                          for (const { id, walls } of cases) {
                            const result = proposeEstimate(walls, {
                              method, maxCorrectionMm: 20, maxCorrectionBps: 100
                            });
                            rows.push({ phase, method, id, status: result.status,
                              reason: result.reason ?? null, residualMm: result.residualMm ?? null,
                              metrics: result.metrics ?? null, changesMm: result.changes ?? null,
                              derivedMm: result.derived?.walls.map(wall => wall.mm) ?? null,
                              derivedAreaMm2: result.derived?.areaMm2 ?? null });
                          }
                        }
                      }
                      const input = {
                        walls: ['E','S','W','N'].map((dir, i) => ({
                          id: 'm' + i, dir, mm: [3000, 4000, 3002, 4000][i]
                        })),
                        policy: { method: 'uniform', maxCorrectionMm: 20, maxCorrectionBps: 100 },
                        source: { id: 'room-a', version: 3 },
                        diagonals: [{ corner: 1, mm: 5001 }]
                      };
                      const pending = await confirmEstimate(input);
                      const estimation = { action: 'confirm-estimate', fingerprint: pending.fingerprint };
                      const report = { action: 'confirm-report', fingerprint: pending.fingerprint };
                      const accepted = await prepareEstimatedReport(input, estimation, report);
                      const afterChange = await prepareEstimatedReport(
                        { ...input, source: { ...input.source, version: 4 } }, estimation, report);
                      return JSON.stringify({ rows, accepted, afterChange: afterChange.status });
                    }
                """, json.dumps(inputs)))
                assert actual["rows"] == reference
                assert actual["accepted"]["status"] == "estimated-report"
                assert actual["accepted"]["areaMm2"] == "12004000"
                assert actual["afterChange"] == "confirmation-required"
                print(json.dumps({"browser": f"Chromium {browser.version}", "mode": "headless",
                                  "observations": len(reference), "identicalToNode": True,
                                  "confirmedReport": actual["accepted"], "afterSourceChange": actual["afterChange"]},
                                 indent=2))
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    main(Path(argv[1]), argv[2] if len(argv) > 2 else None)
