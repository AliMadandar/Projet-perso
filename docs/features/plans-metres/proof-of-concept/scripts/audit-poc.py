"""Contrôle du registre et recalcul des indicateurs de l’audit C."""
import argparse
import csv
import hashlib
import json
import math
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path


POC = Path(__file__).resolve().parents[1]
REPO = POC.parents[3]
RESULTS = POC / "results"
COMMERCIAL = "890156e264a21f5fb2480cc4578f6efa0ac4a0b2"


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def read_csv(path):
    with Path(path).open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def hash_of(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def require(condition, label):
    if not condition:
        raise SystemExit("Vérification en échec · " + label)


def p95(values):
    ordered = sorted(values)
    return ordered[math.ceil(0.95 * len(ordered)) - 1]


def verify_inventory():
    rows = read_csv(RESULTS / "experiment-status.csv")
    require([row["experiment"] for row in rows] == [f"EXP-{i:03d}" for i in range(1, 16)], "registre des 15 expériences")
    hypotheses = {ident for row in rows for ident in row["hypotheses"].split(",")}
    require(hypotheses == {f"H-{i:03d}" for i in range(1, 24)}, "couverture des 23 hypothèses")
    proof_files = set()
    for row in rows:
        ran = int(row["executions"]) > 0
        require(ran == bool(row["proof"]), row["experiment"] + " présence de preuve")
        if not ran:
            continue
        for link in re.split(r"\s+(?:;|et)\s+", row["proof"]):
            path = (RESULTS / link).resolve()
            require(path.is_relative_to(POC) and path.is_file(), link)
            proof_files.add(path)
    manifest = read_json(POC / "evidence/EXP-001/hashes.json")
    fixtures = {f"datasets/DS-{i:02d}.json": None for i in range(1, 14)}
    for path in fixtures:
        fixtures[path] = hash_of(POC / path)
        require(fixtures[path] == manifest[path], path + " empreinte du corpus")
    return {
        "experiments": len(rows),
        "executed": sum(int(row["executions"]) > 0 for row in rows),
        "statuses": dict(sorted(Counter(row["status"] for row in rows).items())),
        "hypothesesMapped": len(hypotheses),
        "corpusSha256": fixtures,
        "registeredProofSha256": {path.relative_to(POC).as_posix(): hash_of(path) for path in sorted(proof_files)},
    }


def verify_geometry():
    folder = RESULTS / "EXP-002/run-01"
    strict = read_json(folder / "summary.json")
    strict_raw = folder / "topology-cases.jsonl"
    strict_rows = [json.loads(row) for row in strict_raw.read_text(encoding="utf-8").splitlines()]
    require(hash_of(strict_raw) == strict["rawSha256"], "EXP-002 empreinte des cas")
    require(len(strict_rows) == strict["cases"] == 127 and strict["failures"] == 0 and
            all(row["actual"] == row["expected"] and row["pass"] for row in strict_rows), "EXP-002 127 cas")

    approximate = RESULTS / "EXP-003/run-02"
    calibration = [row for row in read_csv(approximate / "grid-results.csv")
                   if row["phase"] == "calibration" and row["stratum"] == "total"]
    eligible = sum(int(row["admitted"]) > 0 and int(row["violations"]) == 0 for row in calibration)
    require(len(calibration) == 32 and eligible == 0 and read_json(approximate / "selection.json")["policy"] is None,
            "EXP-003 absence de politique retenue")
    parity = read_json(RESULTS / "EXP-005/run-01/parity-chromium.json")
    require(parity["compared"] == 1055 and parity["sourceHashesCompared"] == 518 and parity["differences"] == 0,
            "EXP-005 parité Node et Chromium")
    return {"strictCases": len(strict_rows), "estimatePoliciesTested": len(calibration),
            "estimatePoliciesEligible": eligible, "quantityCases": parity["compared"]}


def verify_integrity():
    offline = read_json(RESULTS / "EXP-006/run-01/browser-summary.json")
    require(offline["recoveries"] == 10 and offline["falseSavedBadges"] == 0 and offline["privateCacheEntries"] == 0,
            "EXP-006 reprise et cache")
    sync = read_json(RESULTS / "EXP-007/run-01/server-summary.json")
    require(sync["sameCommandRetries"] == 100 and sync["distinctCommands"] == 100 and
            sync["duplicateWrites"] == sync["acknowledgedWritesLost"] == 0, "EXP-007 reçus")
    rollbacks = read_csv(RESULTS / "EXP-008/run-01/transaction-results.csv")
    require(len(rollbacks) == 4 and all(row["before_sha256"] == row["after_sha256"] and row["rollback"] == "true"
                                      for row in rollbacks), "EXP-008 atomicité")
    scans = read_csv(RESULTS / "EXP-009/run-01/canary-scan.csv")
    proof = read_json(RESULTS / "EXP-009/run-01/proof-hashes.json")
    require(len(scans) == 31 and not any(int(row["matches"]) for row in scans), "EXP-009 rapport des canaris")
    require(set(proof) == {"signed", "witness", "archived", "afterSourceCorrection"} and len(set(proof.values())) == 1,
            "EXP-009 preuve figée")
    targets = read_csv(RESULTS / "EXP-010/run-01/target-map.csv")
    require(len(targets) == 50 and all(row["actual"] == row["expected"] for row in targets), "EXP-010 cibles synthétiques")
    return {"simulatedShots": len(targets), "offlineRecoveries": offline["recoveries"],
            "rollbacks": len(rollbacks), "canaryChecks": len(scans), "signedProofUnchanged": True}


def verify_operations():
    load = RESULTS / "EXP-013/run-01"
    stats = read_json(load / "stats.json")
    raw = load / "raw-latency.csv"
    require(hash_of(raw) == stats["rawLatencySha256"], "EXP-013 empreinte des latences")
    groups = defaultdict(list)
    for row in read_csv(raw):
        if row["variant"] != "stress" and row["phase"] in ("read", "write"):
            require(row["status"] == "200", "EXP-013 réponses standard")
            groups[(row["variant"], str(row["repetition"]), row["phase"])].append(float(row["elapsedMs"]))
    require(len(groups) == 12 and all(len(series) == 100 for series in groups.values()), "EXP-013 taille des séries")
    expected = {(row["variant"], str(row["repetition"]), phase): row[label]["httpMs"]["p95"]
                for row in stats["standard"] for phase, label in (("read", "reads"), ("write", "writes"))}
    measured = {group: p95(series) for group, series in groups.items()}
    require(measured == expected and max(measured.values()) <= 500, "EXP-013 recalcul des p95")
    restores = read_json(RESULTS / "EXP-014/run-01/comparisons.json")["runs"]
    require(len(restores) == 3 and all(run["before"] == run["migrationRollback"] and run["backupIncludesWrite"] and
            run["sameSecondStartup"] and run["savedReceiptReplayed"] for run in restores), "EXP-014 restauration et rollback")
    restore_records = read_csv(RESULTS / "EXP-014/run-01/restore-times.csv")
    recovered = [float(row["ms"]) for row in restore_records if row["operation"].startswith("rto-verifie-")]
    require(len(recovered) == 6 and max(recovered) <= 14400000, "EXP-014 vérifications après restauration")
    return {"standardHttpSamples": sum(map(len, groups.values())), "maximumLoadP95Ms": max(measured.values()),
            "verifiedRestores": len(recovered), "maximumVerifiedRestoreMs": max(recovered)}


def verify_replay(tap, browser_counts):
    expected = read_json(RESULTS / "EXP-015/run-01/DB-counts.json")
    require(read_json(browser_counts) == expected and expected["integrity"], "EXP-015 nouveau rejeu Chromium")
    timings = read_csv(RESULTS / "EXP-015/run-01/timings.csv")
    value = p95([float(row["duration_ms"]) for row in timings])
    recorded = read_json(RESULTS / "EXP-015/run-01/sketch-browser.json")
    require(len(timings) == 100 and math.isclose(value, recorded["p95Ms"], abs_tol=0.0001), "EXP-015 recalcul du p95 des interactions")
    report = Path(tap).read_text(encoding="utf-8")
    totals = re.search(r"^# tests (\d+)\s*\n# suites \d+\s*\n# pass (\d+)\s*\n# fail 0\s*$", report, re.MULTILINE)
    require(totals and totals[1] == totals[2] and int(totals[2]) >= 47, "suite Node complète")
    return {"nodeTestsPassed": int(totals[2]), "nodeTapSha256": hash_of(tap),
            "chromiumReplayed": True, "browserReplaySha256": hash_of(browser_counts),
            "chromiumTouchP95Ms": value, "physicalIphoneEvidence": "pending"}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=REPO, text=True, encoding="utf-8").strip()


def audit(tap, browser_counts):
    revision = git("rev-parse", "HEAD")
    paths = git("diff", "--name-only", f"{COMMERCIAL}..{revision}").splitlines()
    require(bool(paths) and all(path.startswith(POC.relative_to(REPO).as_posix() + "/") for path in paths),
            "périmètre des modifications du PoC")
    return {"auditedRevision": revision, "commercialRevision": COMMERCIAL,
            "runtime": {"node": subprocess.check_output(["node", "--version"], text=True).strip()},
            "ledger": verify_inventory(), "geometry": verify_geometry(), "integrity": verify_integrity(),
            "operations": verify_operations(), "replay": verify_replay(tap, browser_counts)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tap", required=True, type=Path)
    parser.add_argument("--browser-counts", required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(args.tap, args.browser_counts), ensure_ascii=False, indent=2))
