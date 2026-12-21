// Continuous time-driven 960x640 SVG stage renderer for pattern-matching-lesson10.
// Paper-ink editorial style matching compaction-lesson05 / routing-global-lesson02.
// Every frame is a pure function of `time` (audio clock).

import { phaseAt, smooth, interpolate } from "./motion-kit.mjs";
import {
  LECTURE_TEMPLATE,
  LAB_TEMPLATE,
  buildLectureCandidates,
  buildLabCandidates,
  transformCells,
  normalize,
  centerInGrid,
  bestD4Match,
} from "./model.mjs";

const PAPER = "#fcfcf8";
const INK = "#172b29";
const MUTED = "#60736d";
const GRID_LINE = "#dfe4dc";
const RULE = "#c5cec4";
const TEAL = "#2d685f";
const TEAL_BG = "#e6eee3";
const AMBER = "#b45309";
const AMBER_BG = "#fff7ed";
const CRIMSON = "#9f1239";
const CRIMSON_BG = "#fdf2f4";

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

const LABELS = {
  zh: {
    tag: (ch, t) => `${ch} · ${t}`,
    tplP: "模板 P（热点）",
    candQ: "候选 Q（转 90°）",
    rawCmp: "直接逐格比对",
    missed: "漏报！一半对不上",
    goal: "需要：规范化 + 签名",
    globalPos: "芯片位置 (42, 18)",
    localPos: "局部原点 (0, 0)",
    d4Title: "8 种 D4 朝向",
    canon: "字典序最小 = 规范签名",
    stage1: "粗筛：面积=8, 框=4×4",
    pass1: "通过粗筛 ✓",
    collision: "撞哈希！",
    xorD: "XOR = 4 → 拒收 ✕",
    xorQ: "XOR = 0 → 命中 ✓",
    iouLbl: "IoU = |∩| / |∪|",
    fuzzyF: "近似 F (IoU = 0.78)",
    decoyD: "伪装 D (IoU = 0.60)",
    flagged: "命中热点",
    ignored: "漏报忽略",
    falseAlarm: "误报!",
    blocked: "已拦截",
    scanInit: "8 个候选窗口",
    scanDrop: "粗筛秒拒 5 个",
    scanExact: "精确检查 3 个 → 抓出 2 热点",
    labNew: "新模板 H（8 格）",
    labGoal: "6 个候选 · 容差 τ = 0.75",
    labGo: "↓ 在下方实验动手筛选与对齐",
    rot: "转",
    flip: "镜像",
  },
  en: {
    tag: (ch, t) => `${ch} · ${t}`,
    tplP: "Template P (hotspot)",
    candQ: "Clip Q (rot 90°)",
    rawCmp: "Raw cell compare",
    missed: "MISSED! Half disagree",
    goal: "Need: canonicalize + hash",
    globalPos: "Chip pos (42, 18)",
    localPos: "Local origin (0, 0)",
    d4Title: "8 D4 orientations",
    canon: "Smallest sorted key = hash",
    stage1: "Stage 1: area=8, box=4×4",
    pass1: "Passed Stage 1 ✓",
    collision: "Collision!",
    xorD: "XOR = 4 → Reject ✕",
    xorQ: "XOR = 0 → Hit ✓",
    iouLbl: "IoU = |∩| / |∪|",
    fuzzyF: "Fuzzy F (IoU = 0.78)",
    decoyD: "Decoy D (IoU = 0.60)",
    flagged: "FLAGGED",
    ignored: "missed",
    falseAlarm: "FALSE ALARM!",
    blocked: "blocked",
    scanInit: "8 candidate clips",
    scanDrop: "5 dropped in Stage 1",
    scanExact: "3 exact checks → 2 hits",
    labNew: "New template H (8 tiles)",
    labGoal: "6 clips · tolerance τ = 0.75",
    labGo: "↓ Filter and align in the lab below",
    rot: "rot",
    flip: "flip",
  },
};

function makeProg(scene, time) {
  const cues = {};
  for (const c of scene.cues || []) cues[c.action] = c.from;
  const at = (k, fb = 0) => (cues[k] != null ? cues[k] : scene.start + (scene.end - scene.start) * fb);
  const p = (k, d = 0.9, fb = 0) => phaseAt(time, at(k, fb), at(k, fb) + d);
  const ps = (k, d = 0.9, fb = 0) => smooth(p(k, d, fb));
  return { p, ps };
}

function marginNote(title, lines, x = 738, y = 84) {
  let out = `<g>
    <text x="${x}" y="${y}" font-size="12.5" font-weight="600" fill="${MUTED}">${title}</text>
    <line x1="${x}" y1="${y + 10}" x2="928" y2="${y + 10}" stroke="${RULE}" stroke-width="1"/>`;
  let cy = y + 36;
  for (const item of lines) {
    if (!item || item.op === 0) continue;
    if (item.gap) { cy += item.gap; continue; }
    const op = item.op == null ? 1 : r2(item.op);
    if (op <= 0.02) continue;
    out += `<text x="${x}" y="${cy}" font-size="${item.size || 14}" font-weight="${item.bold ? 700 : 400}" fill="${item.color || INK}" opacity="${op}">${item.text}</text>`;
    cy += item.lh || 25;
  }
  out += `</g>`;
  return out;
}

/** Draw a 6x6 Manhattan clip grid (y grows UP visually!). */
function drawClipGrid(ox, oy, cellSz, cells, opts = {}) {
  const n = opts.n || 6;
  const total = n * cellSz;
  const fill = opts.fill || TEAL;
  const stroke = opts.stroke || "#1f4438";
  const op = opts.opacity == null ? 1 : r2(opts.opacity);
  const title = opts.title || "";
  const titleColor = opts.titleColor || INK;

  let out = `<g opacity="${op}">`;
  if (title) {
    out += `<text x="${r1(ox + total / 2)}" y="${oy - 12}" text-anchor="middle" font-size="13.5" font-weight="700" fill="${titleColor}">${title}</text>`;
  }
  out += `<rect x="${ox}" y="${oy}" width="${total}" height="${total}" rx="6" fill="#fff" stroke="${opts.frameStroke || RULE}" stroke-width="${opts.frameWidth || 1.4}"/>`;
  for (let i = 1; i < n; i++) {
    out += `<line x1="${ox + i * cellSz}" y1="${oy}" x2="${ox + i * cellSz}" y2="${oy + total}" stroke="${GRID_LINE}" stroke-width="1"/>`;
    out += `<line x1="${ox}" y1="${oy + i * cellSz}" x2="${ox + total}" y2="${oy + i * cellSz}" stroke="${GRID_LINE}" stroke-width="1"/>`;
  }
  for (const [cx, cy] of cells) {
    const px = ox + cx * cellSz + 2;
    const py = oy + (n - 1 - cy) * cellSz + 2;
    out += `<rect x="${px}" y="${py}" width="${cellSz - 4}" height="${cellSz - 4}" rx="4" fill="${fill}" fill-opacity="${opts.fillOp ?? 0.85}" stroke="${stroke}" stroke-width="1.3"/>`;
  }
  if (opts.axes) {
    for (let i = 0; i < n; i++) {
      out += `<text x="${ox + i * cellSz + cellSz / 2}" y="${oy + total + 16}" text-anchor="middle" font-size="10.5" fill="${MUTED}">${i}</text>`;
      out += `<text x="${ox - 10}" y="${oy + (n - 1 - i) * cellSz + cellSz / 2 + 4}" text-anchor="end" font-size="10.5" fill="${MUTED}">${i}</text>`;
    }
  }
  out += `</g>`;
  return out;
}

/** Draw an overlay XOR grid: green = overlap, crimson = mismatch. */
function drawXorGrid(ox, oy, cellSz, aCells, bCells, opts = {}) {
  const n = 6;
  const total = n * cellSz;
  const sa = new Set(aCells.map(([x, y]) => `${x},${y}`));
  const sb = new Set(bCells.map(([x, y]) => `${x},${y}`));
  const op = opts.opacity == null ? 1 : r2(opts.opacity);
  let out = `<g opacity="${op}">`;
  if (opts.title) {
    out += `<text x="${r1(ox + total / 2)}" y="${oy - 12}" text-anchor="middle" font-size="13.5" font-weight="700" fill="${opts.titleColor || INK}">${opts.title}</text>`;
  }
  out += `<rect x="${ox}" y="${oy}" width="${total}" height="${total}" rx="6" fill="#fff" stroke="${opts.frameStroke || RULE}" stroke-width="1.6"/>`;
  for (let i = 1; i < n; i++) {
    out += `<line x1="${ox + i * cellSz}" y1="${oy}" x2="${ox + i * cellSz}" y2="${oy + total}" stroke="${GRID_LINE}" stroke-width="1"/>`;
    out += `<line x1="${ox}" y1="${oy + i * cellSz}" x2="${ox + total}" y2="${oy + i * cellSz}" stroke="${GRID_LINE}" stroke-width="1"/>`;
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      const k = `${x},${y}`;
      const inA = sa.has(k), inB = sb.has(k);
      if (!inA && !inB) continue;
      const px = ox + x * cellSz + 2;
      const py = oy + (n - 1 - y) * cellSz + 2;
      if (inA && inB) {
        out += `<rect x="${px}" y="${py}" width="${cellSz - 4}" height="${cellSz - 4}" rx="4" fill="${TEAL}" fill-opacity="0.88" stroke="#1f4438" stroke-width="1.2"/>`;
      } else {
        out += `<rect x="${px}" y="${py}" width="${cellSz - 4}" height="${cellSz - 4}" rx="4" fill="${CRIMSON}" fill-opacity="${inA ? 0.78 : 0.42}" stroke="${CRIMSON}" stroke-width="1.6" ${inB ? 'stroke-dasharray="3 2"' : ""}/>`;
      }
    }
  }
  out += `</g>`;
  return out;
}

// ---------------------------------------------------------------------------
// Scene 1: Why raw coordinates fail (P vs rotated Q)
// ---------------------------------------------------------------------------
function viewWhy(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const { P, Q } = buildLectureCandidates();
  const pP = ps("showP", 0.7, 0.08);
  const pQ = ps("showQ", 0.9, 0.25);
  const pOv = ps("overlayBad", 1.1, 0.50);
  const pMiss = ps("showMiss", 0.7, 0.65);
  const pGoal = ps("showGoal", 0.7, 0.84);

  const cellSz = 38;
  const xP = interpolate(80, 128, pOv * 0.5);
  const xQ = interpolate(410, 128, pOv);
  let out = "";

  // Base grids fade cleanly before the XOR overlay takes center stage
  const baseFade = Math.max(0, 1 - pOv * 2.2);
  out += drawClipGrid(xP, 146, cellSz, P, { fill: TEAL, title: L.tplP, opacity: pP * baseFade, axes: true });
  out += drawClipGrid(xQ, 146, cellSz, Q, { fill: AMBER, stroke: "#8a4a07", title: L.candQ, titleColor: AMBER, opacity: pQ * baseFade, axes: true });

  // Rotation arrow before overlay
  if (pQ > 0.1 && pOv < 0.8) {
    out += `<g opacity="${r2(pQ * (1 - pOv))}">
      <path d="M 326 244 Q 368 206 398 244" fill="none" stroke="${AMBER}" stroke-width="2.4" marker-end="url(#pm-amber)"/>
      <text x="362" y="214" text-anchor="middle" font-size="12.5" font-weight="700" fill="${AMBER}">↻ 90°</text>
    </g>`;
  }

  // Raw overlay showing mismatch!
  if (pOv > 0.05) {
    const raw = bestD4Match(P, Q); // exact under D4, NOT raw!
    void raw;
    out += drawXorGrid(246, 146, cellSz, P, Q, {
      title: L.rawCmp,
      titleColor: CRIMSON,
      frameStroke: CRIMSON,
      frameWidth: 2,
      opacity: pOv,
    });
    const sa = new Set(P.map(([x, y]) => `${x},${y}`));
    const sb = new Set(Q.map(([x, y]) => `${x},${y}`));
    let inter = 0;
    for (const k of sa) if (sb.has(k)) inter++;
    const union = sa.size + sb.size - inter;
    const rawIou = (inter / union).toFixed(2);
    out += `<g opacity="${r2(pMiss)}">
      <rect x="210" y="408" width="300" height="44" rx="8" fill="${CRIMSON_BG}" stroke="${CRIMSON}" stroke-width="1.6"/>
      <text x="360" y="435" text-anchor="middle" font-size="14" font-weight="700" fill="${CRIMSON}">${L.missed} · raw IoU = ${rawIou}</text>
    </g>`;
  }

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: "P: area = 8, box = 4×4", color: TEAL, op: pP },
    { text: "Q = rotate90(P)", color: AMBER, bold: true, op: pQ },
    { gap: 10 },
    { text: L.missed, color: CRIMSON, bold: true, op: pMiss },
    { gap: 12 },
    { text: L.goal, color: TEAL, bold: true, op: pGoal },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 2: Clip window & translation origin shift
// ---------------------------------------------------------------------------
function viewClip(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pBox = ps("showBox", 0.9, 0.14);
  const pGlob = ps("showGlobal", 0.8, 0.42);
  const pSnap = ps("snapOrigin", 1.2, 0.68);

  const P = LECTURE_TEMPLATE;
  const Pnorm = normalize(P);

  // Full die miniature on the left
  const dieX = 68, dieY = 128, dieW = 268, dieH = 268;
  let out = `<rect x="${dieX}" y="${dieY}" width="${dieW}" height="${dieH}" rx="8" fill="#f7f9f5" stroke="${RULE}" stroke-width="1.6"/>`;
  for (let i = 1; i < 8; i++) {
    out += `<line x1="${dieX + i * 33.5}" y1="${dieY}" x2="${dieX + i * 33.5}" y2="${dieY + dieH}" stroke="${GRID_LINE}" stroke-width="0.9"/>`;
    out += `<line x1="${dieX}" y1="${dieY + i * 33.5}" x2="${dieX + dieW}" y2="${dieY + i * 33.5}" stroke="${GRID_LINE}" stroke-width="0.9"/>`;
  }
  // Background dummy metal bars on the chip
  const bars = [[22,30,70,12],[40,80,12,60],[120,40,80,12],[210,160,12,80],[60,210,90,12],[180,220,55,14]];
  for (const [bx, by, bw, bh] of bars) {
    out += `<rect x="${dieX + bx}" y="${dieY + by}" width="${bw}" height="${bh}" rx="2" fill="#cdd6cb" opacity="0.7"/>`;
  }

  // Sliding clip window on the full die
  const wx = interpolate(dieX + 24, dieX + 126, pBox);
  const wy = interpolate(dieY + 180, dieY + 86, pBox);
  out += `<rect x="${r1(wx)}" y="${r1(wy)}" width="84" height="84" rx="4" fill="${AMBER_BG}" fill-opacity="0.55" stroke="${AMBER}" stroke-width="2.6" stroke-dasharray="6 3"/>`;
  out += `<text x="${r1(wx + 42)}" y="${r1(wy - 8)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${AMBER}" opacity="${r2(pGlob)}">${L.globalPos}</text>`;

  // Arrow from clip to local grid
  out += `<line x1="${r1(wx + 88)}" y1="${r1(wy + 42)}" x2="412" y2="262" stroke="${AMBER}" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#pm-amber)" opacity="${r2(pGlob)}"/>`;

  // Right 6x6 local grid: cells slide from offset (1,1) down-left to (0,0)!
  const curCells = P.map(([x, y], idx) => [
    interpolate(x, Pnorm[idx][0], pSnap),
    interpolate(y, Pnorm[idx][1], pSnap),
  ]);
  out += drawClipGrid(430, 148, 39, curCells, {
    fill: pSnap > 0.5 ? TEAL : AMBER,
    stroke: pSnap > 0.5 ? "#1f4438" : "#8a4a07",
    title: pSnap > 0.5 ? L.localPos : "clip [0..5]",
    titleColor: pSnap > 0.5 ? TEAL : AMBER,
    axes: true,
  });

  if (pSnap > 0.1) {
    out += `<text x="547" y="428" text-anchor="middle" font-size="13.5" font-weight="700" fill="${TEAL}" opacity="${r2(pSnap)}">(x − minX, y − minY) → (0, 0)</text>`;
  }

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: "1. 6 × 6 clip window", op: pBox, bold: true },
    { text: L.globalPos, color: AMBER, op: pGlob },
    { gap: 10 },
    { text: "minX = 1, minY = 1", color: MUTED, op: pSnap },
    { text: L.localPos, color: TEAL, bold: true, op: pSnap },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 3: All 8 D4 symmetries & canonical pick
// ---------------------------------------------------------------------------
function viewD4(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pRing = ps("showRing", 1.2, 0.14);
  const pFlip = ps("flipRow", 1.2, 0.44);
  const pCanon = ps("pickCanon", 0.9, 0.72);

  // Find lexicographically smallest variant
  const variants = [];
  for (const flip of [false, true]) {
    for (let rot = 0; rot < 4; rot++) {
      const norm = transformCells(LECTURE_TEMPLATE, rot, flip);
      const key = norm.map(([x, y]) => `${x},${y}`).join(";");
      variants.push({ rot, flip, norm, key });
    }
  }
  const canonKey = variants.map((v) => v.key).sort()[0];

  let out = `<text x="366" y="76" text-anchor="middle" font-size="15" font-weight="700" fill="${INK}">${L.d4Title}</text>`;
  const gx0 = 68, gyTop = 112, gyBot = 304, stepX = 160;
  variants.forEach((v, i) => {
    const col = i % 4, row = Math.floor(i / 4);
    const ox = gx0 + col * stepX;
    const oy = row === 0 ? gyTop : gyBot;
    const show = row === 0 ? clamp01(pRing * 4 - col * 0.6) : clamp01(pFlip * 4 - col * 0.6);
    const isCanon = v.key === canonKey;
    const hl = isCanon && pCanon > 0.1;
    out += drawClipGrid(ox, oy, 20, centerInGrid(v.norm), {
      fill: hl ? TEAL : row === 0 ? "#3f6f68" : AMBER,
      stroke: hl ? "#1f4438" : row === 0 ? TEAL : "#8a4a07",
      frameStroke: hl ? TEAL : RULE,
      frameWidth: hl ? 3 : 1.3,
      opacity: show * (pCanon > 0.5 && !isCanon ? 0.45 : 1),
      title: `${v.flip ? `${L.flip} · ` : ""}${v.rot * 90}°`,
      titleColor: hl ? TEAL : MUTED,
    });
    if (hl) {
      out += `<rect x="${ox - 4}" y="${oy + 128}" width="128" height="22" rx="5" fill="${TEAL_BG}" stroke="${TEAL}" opacity="${r2(pCanon)}"/>
              <text x="${ox + 60}" y="${oy + 143}" text-anchor="middle" font-size="11" font-weight="700" fill="${TEAL}" opacity="${r2(pCanon)}">CANONICAL ★</text>`;
    }
  });

  if (pCanon > 0.1) {
    out += `<rect x="86" y="468" width="560" height="36" rx="6" fill="${TEAL_BG}" stroke="#b9d0b5" opacity="${r2(pCanon)}"/>
            <text x="366" y="491" text-anchor="middle" font-size="12" font-weight="700" fill="${INK}" opacity="${r2(pCanon)}" style="font-variant-numeric:tabular-nums">min(D4) = "${canonKey}"</text>`;
  }

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: "4 rotations × 2 flips", op: pRing, bold: true },
    { text: "= 8 distinct states", color: TEAL, op: pFlip },
    { gap: 10 },
    { text: L.canon, color: TEAL, bold: true, op: pCanon },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 4: Two-stage filter — Coarse collision (Decoy D) vs Exact XOR
// ---------------------------------------------------------------------------
function viewHash(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const { P, Q, D } = buildLectureCandidates();
  const pS1 = ps("showStage1", 0.7, 0.10);
  const pD = ps("showDecoy", 0.9, 0.30);
  const pXorD = ps("xorDecoy", 1.0, 0.50);
  const pXorQ = ps("xorQ", 1.0, 0.68);
  const pAsk = ps("askCheck", 0.6, 0.86);

  const cellSz = 31;
  let out = `<rect x="64" y="68" width="612" height="44" rx="8" fill="${AMBER_BG}" stroke="#e3c98f" opacity="${r2(pS1)}"/>
             <text x="370" y="95" text-anchor="middle" font-size="13.5" font-weight="700" fill="${AMBER}" opacity="${r2(pS1)}">${L.stage1}   ·   P ✓   D ✓   Q ✓</text>`;

  // Left: Decoy D colliding -> XOR = 4
  if (pXorD > 0.05) {
    out += drawXorGrid(92, 168, cellSz, P, D, {
      title: `D · ${L.xorD}`,
      titleColor: CRIMSON,
      frameStroke: CRIMSON,
      frameWidth: 2.4,
      opacity: pXorD,
    });
    out += `<text x="185" y="382" text-anchor="middle" font-size="12.5" font-weight="700" fill="${CRIMSON}" opacity="${r2(pXorD)}">|∩| = 6,  XOR = 4,  IoU = 0.60</text>`;
  } else {
    out += drawClipGrid(92, 168, cellSz, D, {
      fill: AMBER,
      stroke: "#8a4a07",
      title: `D · ${L.collision}`,
      titleColor: AMBER,
      opacity: pD,
    });
  }

  // Right: Rotated Q aligned -> XOR = 0!
  const qAligned = normalize(transformCells(Q, 3, false));
  const pNorm = normalize(P);
  if (pXorQ > 0.05) {
    out += drawXorGrid(432, 168, cellSz, centerInGrid(pNorm), centerInGrid(qAligned), {
      title: `Q · ${L.xorQ}`,
      titleColor: TEAL,
      frameStroke: TEAL,
      frameWidth: 2.4,
      opacity: pXorQ,
    });
    out += `<text x="525" y="382" text-anchor="middle" font-size="12.5" font-weight="700" fill="${TEAL}" opacity="${r2(pXorQ)}">|∩| = 8,  XOR = 0,  IoU = 1.00</text>`;
  } else {
    out += drawClipGrid(432, 168, cellSz, Q, {
      fill: TEAL,
      title: "Q (rot 90°)",
      opacity: pS1 * 0.85,
    });
  }

  // Subtle legend pills at bottom
  out += `<g transform="translate(150,432)">
    <rect x="0" y="0" width="16" height="16" rx="3" fill="${TEAL}"/><text x="24" y="13" font-size="12.5" fill="${INK}">Overlap (∩)</text>
    <rect x="148" y="0" width="16" height="16" rx="3" fill="${CRIMSON}" fill-opacity="0.72"/><text x="172" y="13" font-size="12.5" fill="${CRIMSON}">XOR mismatch (⊕)</text>
  </g>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.pass1, color: AMBER, op: pS1 },
    { text: L.collision, color: CRIMSON, bold: true, op: pD },
    { gap: 10 },
    { text: L.xorD, color: CRIMSON, bold: true, op: pXorD },
    { text: L.xorQ, color: TEAL, bold: true, op: pXorQ },
    { gap: 12 },
    { text: "Checkpoint → ?", color: AMBER, bold: true, size: 16, op: pAsk },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 5: Fuzzy matching IoU & continuous threshold sweep (supports Trial!)
// ---------------------------------------------------------------------------
function viewFuzzy(scene, time, state, L) {
  const { ps } = makeProg(scene, time);
  const { P, D, F } = buildLectureCandidates();
  const inTrial = Boolean(state.trial);
  const pF = inTrial ? 1 : ps("showF", 0.8, 0.14);
  const pIoU = inTrial ? 1 : ps("showIoU", 0.9, 0.42);
  const pSweep = inTrial ? 1 : ps("sweepTau", 1.8, 0.68);

  const tau = inTrial ? Number(state.trial.tau ?? 0.75) : interpolate(0.55, 0.9, pSweep);
  const fHit = 0.778 >= tau;
  const dHit = 0.6 >= tau;

  const cellSz = 31;
  let out = drawXorGrid(92, 118, cellSz, P, F, {
    title: L.fuzzyF,
    titleColor: fHit ? TEAL : MUTED,
    frameStroke: fHit ? TEAL : RULE,
    frameWidth: fHit ? 2.4 : 1.4,
    opacity: pF,
  });
  out += drawXorGrid(432, 118, cellSz, P, D, {
    title: L.decoyD,
    titleColor: dHit ? CRIMSON : TEAL,
    frameStroke: dHit ? CRIMSON : RULE,
    frameWidth: dHit ? 2.4 : 1.4,
    opacity: pIoU,
  });

  // Verdict badges right beneath grids
  out += `<rect x="118" y="318" width="134" height="28" rx="6" fill="${fHit ? TEAL_BG : "#f1f3ee"}" stroke="${fHit ? TEAL : RULE}"/>
          <text x="185" y="337" text-anchor="middle" font-size="12.5" font-weight="700" fill="${fHit ? TEAL : MUTED}">${fHit ? L.flagged : L.ignored}</text>`;
  out += `<rect x="458" y="318" width="134" height="28" rx="6" fill="${dHit ? CRIMSON_BG : TEAL_BG}" stroke="${dHit ? CRIMSON : TEAL}" opacity="${r2(pIoU)}"/>
          <text x="525" y="337" text-anchor="middle" font-size="12.5" font-weight="700" fill="${dHit ? CRIMSON : TEAL}" opacity="${r2(pIoU)}">${dHit ? L.falseAlarm : L.blocked}</text>`;

  // IoU threshold bar (0.40 .. 1.00)
  const bx = 92, bw = 526, by = 406;
  const toBar = (v) => bx + ((v - 0.4) / 0.6) * bw;
  out += `<g opacity="${r2(clamp01(pIoU + 0.15))}">
    <text x="${bx}" y="${by - 14}" font-size="12.5" font-weight="700" fill="${INK}">${L.iouLbl}   ·   τ = ${tau.toFixed(2)}</text>
    <rect x="${bx}" y="${by}" width="${bw}" height="16" rx="8" fill="#eaede7"/>
    <circle cx="${r1(toBar(0.6))}" cy="${by + 8}" r="7" fill="${CRIMSON}"/>
    <text x="${r1(toBar(0.6))}" y="${by + 36}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${CRIMSON}">D (0.60)</text>
    <circle cx="${r1(toBar(0.778))}" cy="${by + 8}" r="7" fill="${TEAL}"/>
    <text x="${r1(toBar(0.778))}" y="${by + 36}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${TEAL}">F (0.78)</text>
    <circle cx="${r1(toBar(1.0))}" cy="${by + 8}" r="7" fill="${INK}"/>
    <text x="${r1(toBar(1.0))}" y="${by + 36}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${INK}">Q (1.00)</text>
    <line x1="${r1(toBar(tau))}" y1="${by - 10}" x2="${r1(toBar(tau))}" y2="${by + 24}" stroke="${AMBER}" stroke-width="3"/>
  </g>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: "F: 7 / 9 ≈ 0.78", color: TEAL, bold: true, op: pF },
    { text: "D: 6 / 10 = 0.60", color: CRIMSON, op: pIoU },
    { gap: 10 },
    { text: `τ = ${tau.toFixed(2)}`, color: AMBER, bold: true, size: 17, op: pIoU },
    { text: fHit ? `F → ${L.flagged}` : `F → ${L.ignored}`, color: fHit ? TEAL : MUTED, op: pIoU },
    { text: dHit ? `D → ${L.falseAlarm}` : `D → ${L.blocked}`, color: dHit ? CRIMSON : TEAL, op: pIoU },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 6: Full-layout 8-window scan pipeline
// ---------------------------------------------------------------------------
function viewScan(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pStart = ps("sweepStart", 0.9, 0.14);
  const pDrop = ps("dropFive", 1.1, 0.44);
  const pVer = ps("verifyThree", 1.2, 0.72);

  // 8 candidate clips arranged cleanly in 4x2 grid
  const items = [
    { id: "W1", status: "drop", note: "area=5" },
    { id: "W2", status: "hit", note: "0° · XOR=0" },
    { id: "W3", status: "drop", note: "box=3×5" },
    { id: "W4", status: "decoy", note: "XOR=4" },
    { id: "W5", status: "drop", note: "area=11" },
    { id: "W6", status: "drop", note: "area=4" },
    { id: "W7", status: "hit", note: "90°+flip" },
    { id: "W8", status: "drop", note: "area=7" },
  ];

  let out = "";
  const sx = 68, sy = 104, cw = 138, ch = 112, gx = 20, gy = 28;
  items.forEach((it, idx) => {
    const col = idx % 4, row = Math.floor(idx / 4);
    const x = sx + col * (cw + gx);
    const y = sy + row * (ch + gy);
    let fill = "#fff", stroke = RULE, op = pStart;
    let sub = it.note, subCol = MUTED;
    if (it.status === "drop" && pDrop > 0.2) {
      fill = "#f3f4f1"; stroke = "#d0d5cd"; op = interpolate(1, 0.42, pDrop); subCol = MUTED;
    } else if (it.status === "decoy" && pVer > 0.2) {
      fill = AMBER_BG; stroke = AMBER; subCol = AMBER;
    } else if (it.status === "hit" && pVer > 0.2) {
      fill = CRIMSON_BG; stroke = CRIMSON; subCol = CRIMSON;
    }
    out += `<g opacity="${r2(op)}">
      <rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${it.status === "hit" && pVer > 0.2 ? 2.6 : 1.5}"/>
      <text x="${x + 14}" y="${y + 26}" font-size="13.5" font-weight="700" fill="${INK}">${it.id}</text>
      <text x="${x + cw / 2}" y="${y + 66}" text-anchor="middle" font-size="13" font-weight="700" fill="${subCol}">${it.status === "hit" && pVer > 0.2 ? "HOTSPOT ★" : it.status === "decoy" && pVer > 0.2 ? "REJECTED" : it.status === "drop" && pDrop > 0.2 ? "SKIPPED" : "Stage 1..."}</text>
      <text x="${x + cw / 2}" y="${y + 92}" text-anchor="middle" font-size="11.5" fill="${subCol}">${sub}</text>
    </g>`;
  });

  // Funnel summary bar at bottom
  const funnelTxt = L.rot === "转"
    ? "8 个窗口  →  粗筛秒拒 5 个  →  3 次 D4 精确验证  →  检出 2 个真热点"
    : "8 clips  →  Stage 1 drops 5  →  3 exact D4 checks  →  2 true hotspots";
  out += `<g transform="translate(68,408)" opacity="${r2(clamp01(pDrop + 0.15))}">
    <rect x="0" y="0" width="612" height="54" rx="8" fill="${TEAL_BG}" stroke="#b9d0b5"/>
    <text x="306" y="33" text-anchor="middle" font-size="14" font-weight="700" fill="${INK}">${funnelTxt}</text>
  </g>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.scanInit, op: pStart, bold: true },
    { text: L.scanDrop, color: MUTED, op: pDrop },
    { gap: 10 },
    { text: L.scanExact, color: CRIMSON, bold: true, op: pVer },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 7: Handoff to brand-new lab template H
// ---------------------------------------------------------------------------
function viewHandoff(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pH = ps("showH", 0.9, 0.15);
  const pSt = ps("showSteps", 0.9, 0.55);
  const labCands = buildLabCandidates().slice(0, 3);

  let out = drawClipGrid(82, 134, 34, LAB_TEMPLATE, {
    fill: CRIMSON,
    stroke: "#7f1030",
    title: L.labNew,
    titleColor: CRIMSON,
    axes: true,
    opacity: pH,
  });

  labCands.forEach((c, idx) => {
    out += drawClipGrid(338 + idx * 124, 166, 17, c.cells, {
      fill: idx === 2 ? AMBER : TEAL,
      title: c.id,
      opacity: clamp01((pSt - idx * 0.12) / 0.6),
    });
  });

  out += `<text x="366" y="452" text-anchor="middle" font-size="14.5" font-weight="700" fill="${TEAL}" opacity="${r2(pSt)}">${L.labGo}</text>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.labNew, color: CRIMSON, bold: true, op: pH },
    { text: L.labGoal, color: TEAL, op: pSt },
  ]);
  return out;
}

function sharedDefs() {
  return `<defs>
    <marker id="pm-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0.8 L7,4 L0,7.2 Z" fill="${AMBER}"/>
    </marker>
    <marker id="pm-teal" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0.8 L7,4 L0,7.2 Z" fill="${TEAL}"/>
    </marker>
  </defs>`;
}

export function renderScene(scene, time, state, data) {
  const L = LABELS[data?.lang === "en" ? "en" : "zh"];
  let body = "";
  switch (scene.view) {
    case "why": body = viewWhy(scene, time, L); break;
    case "clip": body = viewClip(scene, time, L); break;
    case "d4": body = viewD4(scene, time, L); break;
    case "hash": body = viewHash(scene, time, L); break;
    case "fuzzy": body = viewFuzzy(scene, time, state, L); break;
    case "scan": body = viewScan(scene, time, L); break;
    case "handoff": body = viewHandoff(scene, time, L); break;
    default: body = viewWhy(scene, time, L);
  }
  return sharedDefs() + `<rect x="0" y="0" width="960" height="640" fill="${PAPER}"/>` + body;
}
