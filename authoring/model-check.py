"""Independent domain model verifier + JS === Python 0-DELTA parity check
for pattern-matching-lesson10.
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

AUTH = Path(__file__).resolve().parent


def normalize(cells):
    min_x = min(c[0] for c in cells)
    min_y = min(c[1] for c in cells)
    return sorted([c[0] - min_x, c[1] - min_y] for c in cells)


def transform(cells, rot=0, flip=False):
    pts = [[-x if flip else x, y] for x, y in cells]
    for _ in range(rot % 4):
        pts = [[y, -x] for x, y in pts]
    return normalize(pts)


def key_of(cells):
    return ";".join(f"{x},{y}" for x, y in sorted(cells))


def all_d4(cells):
    return [transform(cells, rot, flip) for flip in (False, True) for rot in range(4)]


def canonical_sig(cells):
    return min(key_of(v) for v in all_d4(cells))


def coarse_sig(cells):
    norm = normalize(cells)
    w = max(x for x, _ in norm) + 1
    h = max(y for _, y in norm) + 1
    return {"area": len(cells), "bboxMin": min(w, h), "bboxMax": max(w, h)}


def best_d4_match(template, cand):
    target = set(map(tuple, normalize(template)))
    best = None
    for flip in (False, True):
        for rot in range(4):
            var = set(map(tuple, transform(cand, rot, flip)))
            inter = len(target & var)
            union = len(target | var)
            xor = union - inter
            iou = round(inter / union, 3) if union else 0.0
            cand_res = {"rot": rot, "flip": flip, "inter": inter, "union": union, "xor": xor, "iou": iou}
            if best is None or iou > best["iou"] or (iou == best["iou"] and xor < best["xor"]):
                best = cand_res
    return best


def main():
    lec = json.loads((AUTH / "lecture-case.json").read_text("utf-8"))
    lab = json.loads((AUTH / "lab-case.json").read_text("utf-8"))

    P = lec["template"]["cells"]
    p_vars = {key_of(v) for v in all_d4(P)}
    assert len(p_vars) == 8, f"Expected 8 distinct D4 variants for P, got {len(p_vars)}"

    Q = transform(P, 1, False)
    D = lec["candidates"]["D_decoy"]["cells"]
    F = lec["candidates"]["F_fuzzy"]["cells"]

    # Check lecture matches
    q_match = best_d4_match(P, Q)
    d_match = best_d4_match(P, D)
    f_match = best_d4_match(P, F)
    assert coarse_sig(P) == coarse_sig(Q) == coarse_sig(D) == coarse_sig(F), (
        coarse_sig(P), coarse_sig(Q), coarse_sig(D), coarse_sig(F)
    )
    assert q_match["xor"] == 0 and q_match["iou"] == 1.0, q_match
    assert d_match["xor"] > 0 and d_match["iou"] < 0.75, d_match
    assert 0.75 <= f_match["iou"] < 1.0, f_match

    # Check lab template H and all 6 candidates
    H = lab["template"]["cells"]
    h_vars = {key_of(v) for v in all_d4(H)}
    assert len(h_vars) == 8, f"Expected 8 distinct D4 variants for H, got {len(h_vars)}"
    assert canonical_sig(P) != canonical_sig(H), "Lab template must differ from lecture!"

    lab_results = {}
    for c in lab["candidates"]:
        if "cells" in c:
            pts = c["cells"]
        else:
            src = H
            if "replace" in c:
                old, new = c["replace"]
                src = [new if p == old else p for p in src]
            pts = transform(src, c["transform"]["rot"], c["transform"]["flip"])
        lab_results[c["id"]] = {
            "coarse": coarse_sig(pts),
            "passesStage1": coarse_sig(pts) == coarse_sig(H),
            "best": best_d4_match(H, pts),
        }

    # Verify exact expected outcomes!
    assert lab_results["C1"]["passesStage1"] and lab_results["C1"]["best"]["xor"] == 0
    assert lab_results["C2"]["passesStage1"] and lab_results["C2"]["best"]["xor"] == 0
    assert lab_results["C3"]["passesStage1"] and lab_results["C3"]["best"]["iou"] < 0.75, lab_results["C3"]
    assert not lab_results["C4"]["passesStage1"]
    assert lab_results["C5"]["passesStage1"] and 0.75 <= lab_results["C5"]["best"]["iou"] < 1.0, lab_results["C5"]
    assert lab_results["C6"]["passesStage1"] and lab_results["C6"]["best"]["xor"] == 0

    # JS === Python 0-DELTA parity check
    js_uri = (AUTH.parent / "js" / "model.mjs").as_uri()
    js_script = (
        f"import {{ LECTURE_TEMPLATE, LAB_TEMPLATE, buildLectureCandidates, buildLabCandidates, coarseMatch, bestD4Match }} from '{js_uri}';"
        "const lec = buildLectureCandidates();"
        "const lab = buildLabCandidates();"
        "console.log(JSON.stringify({"
        "  q: bestD4Match(LECTURE_TEMPLATE, lec.Q),"
        "  d: bestD4Match(LECTURE_TEMPLATE, lec.D),"
        "  f: bestD4Match(LECTURE_TEMPLATE, lec.F),"
        "  lab: Object.fromEntries(lab.map(c => [c.id, { pass1: coarseMatch(LAB_TEMPLATE, c.cells), iou: bestD4Match(LAB_TEMPLATE, c.cells).iou, xor: bestD4Match(LAB_TEMPLATE, c.cells).xor }]))"
        "}));"
    )
    js_out = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", js_script], text=True))
    assert js_out["q"]["xor"] == q_match["xor"] and js_out["q"]["iou"] == q_match["iou"]
    assert js_out["d"]["xor"] == d_match["xor"] and js_out["d"]["iou"] == d_match["iou"]
    assert js_out["f"]["xor"] == f_match["xor"] and js_out["f"]["iou"] == f_match["iou"]
    for cid, r in lab_results.items():
        jr = js_out["lab"][cid]
        assert jr["pass1"] == r["passesStage1"], (cid, jr, r)
        assert jr["iou"] == r["best"]["iou"], (cid, jr, r)
        assert jr["xor"] == r["best"]["xor"], (cid, jr, r)

    report = {
        "ok": True,
        "jsParity": "0-DELTA",
        "lecture": {
            "d4Distinct": len(p_vars),
            "coarse": coarse_sig(P),
            "Q_rot90": q_match,
            "D_decoy": d_match,
            "F_fuzzy": f_match,
        },
        "lab": {
            "d4Distinct": len(h_vars),
            "coarse": coarse_sig(H),
            "candidates": lab_results,
        },
    }
    (AUTH / "model-check.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("MODEL_CHECK_OK", json.dumps({
        "D": d_match, "F": f_match,
        "labSummary": {k: [v["passesStage1"], v["best"]["xor"], v["best"]["iou"]] for k, v in lab_results.items()}
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
