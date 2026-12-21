// Pure D4 geometric pattern-matching model for pattern-matching-lesson10.
// Mirrors authoring/model-check.py with 0-DELTA parity.

export const GRID = 6;

export const LECTURE_TEMPLATE = [
  [1, 1], [1, 2], [1, 3], [1, 4],
  [2, 1], [3, 1], [3, 2], [4, 1],
];

// Asymmetric 8-tile T-hook template for the transfer lab (different from P!)
export const LAB_TEMPLATE = [
  [1, 2], [2, 2], [3, 2], [4, 2],
  [2, 3], [2, 4], [3, 4], [1, 1],
];

export const LAB_TOLERANCE = 0.75;

export function keyOf(cells) {
  return [...cells]
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]))
    .map(([x, y]) => `${x},${y}`)
    .join(";");
}

/** Normalize cells so minX = 0, minY = 0 (translation invariance). */
export function normalize(cells) {
  const minX = Math.min(...cells.map((c) => c[0]));
  const minY = Math.min(...cells.map((c) => c[1]));
  return cells
    .map(([x, y]) => [x - minX, y - minY])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
}

/** Apply D4 transform: optional horizontal flip, then rot * 90 deg CW, then normalize to origin. */
export function transformCells(cells, rot = 0, flip = false) {
  let pts = cells.map(([x, y]) => [flip ? -x : x, y]);
  const r = ((rot % 4) + 4) % 4;
  for (let i = 0; i < r; i++) {
    // 90 deg CW in standard math axes (x right, y up): (x, y) -> (y, -x)
    pts = pts.map(([x, y]) => [y, -x]);
  }
  return normalize(pts);
}

/** Canonicalize to a fixed anchor inside a 6x6 clip for clean visual display. */
export function centerInGrid(normCells, grid = GRID) {
  const maxX = Math.max(...normCells.map((c) => c[0]));
  const maxY = Math.max(...normCells.map((c) => c[1]));
  const ox = Math.floor((grid - 1 - maxX) / 2);
  const oy = Math.floor((grid - 1 - maxY) / 2);
  return normCells.map(([x, y]) => [x + ox, y + oy]);
}

export function allD4(cells) {
  const out = [];
  for (const flip of [false, true]) {
    for (let rot = 0; rot < 4; rot++) {
      const norm = transformCells(cells, rot, flip);
      out.push({ rot, flip, norm, key: keyOf(norm) });
    }
  }
  return out;
}

export function canonicalSignature(cells) {
  const variants = allD4(cells);
  return variants.map((v) => v.key).sort()[0];
}

export function bboxOf(cells) {
  const norm = normalize(cells);
  const w = Math.max(...norm.map((c) => c[0])) + 1;
  const h = Math.max(...norm.map((c) => c[1])) + 1;
  return [w, h];
}

export function coarseSignature(cells) {
  const [w, h] = bboxOf(cells);
  return { area: cells.length, bboxMin: Math.min(w, h), bboxMax: Math.max(w, h) };
}

export function coarseMatch(a, b) {
  const sa = coarseSignature(a);
  const sb = coarseSignature(b);
  return sa.area === sb.area && sa.bboxMin === sb.bboxMin && sa.bboxMax === sb.bboxMax;
}

export function compareNormalized(normA, normB) {
  const sa = new Set(normA.map(([x, y]) => `${x},${y}`));
  const sb = new Set(normB.map(([x, y]) => `${x},${y}`));
  let inter = 0;
  for (const k of sa) if (sb.has(k)) inter++;
  const union = sa.size + sb.size - inter;
  const xor = union - inter;
  const iou = union > 0 ? inter / union : 0;
  return { inter, union, xor, iou: Math.round(iou * 1000) / 1000 };
}

export function bestD4Match(template, candidate) {
  const target = normalize(template);
  let best = null;
  for (const flip of [false, true]) {
    for (let rot = 0; rot < 4; rot++) {
      const variant = transformCells(candidate, rot, flip);
      const metrics = compareNormalized(target, variant);
      if (!best || metrics.iou > best.iou || (metrics.iou === best.iou && metrics.xor < best.xor)) {
        best = { rot, flip, ...metrics, variant };
      }
    }
  }
  return best;
}

export function buildLectureCandidates() {
  const P = LECTURE_TEMPLATE;
  const Q = centerInGrid(transformCells(P, 1, false));
  const D = [
    [1, 1], [1, 2], [1, 3], [1, 4],
    [2, 2], [3, 2], [4, 2], [4, 1],
  ];
  const F = [
    [1, 1], [1, 2], [1, 3], [1, 4],
    [2, 1], [3, 1], [3, 2], [4, 2],
  ];
  return { P, Q, D, F };
}

export function buildLabCandidates() {
  const H = LAB_TEMPLATE;
  const c1 = centerInGrid(normalize(H));
  const c2 = centerInGrid(transformCells(H, 1, true));
  const c3 = centerInGrid(normalize([
    [1, 2], [2, 2], [3, 2], [4, 2],
    [3, 3], [3, 4], [4, 4], [1, 1],
  ]));
  const c4 = centerInGrid(normalize([
    [1, 2], [2, 2], [3, 2],
    [2, 3], [2, 4], [3, 4],
  ]));
  // C5: pullback [3,4] -> [3,3], then rotate 180 deg
  const hPulled = H.map(([x, y]) => (x === 3 && y === 4 ? [3, 3] : [x, y]));
  const c5 = centerInGrid(transformCells(hPulled, 2, false));
  const c6 = centerInGrid(transformCells(H, 3, false));

  return [
    { id: "C1", cells: c1, expectedVerdict: "exact" },
    { id: "C2", cells: c2, expectedVerdict: "exact" },
    { id: "C3", cells: c3, expectedVerdict: "reject" },
    { id: "C4", cells: c4, expectedVerdict: "reject" },
    { id: "C5", cells: c5, expectedVerdict: "fuzzy" },
    { id: "C6", cells: c6, expectedVerdict: "exact" },
  ];
}
