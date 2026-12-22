// Refined, ZERO-blank-opening-frame, 100%-localized 960x640 SVG stage renderer
// for pattern-matching-lesson10 (v31).
// Every scene renders a complete, legible base composition at t = scene.start;
// phrase cues drive motion, transformations, highlights, and verdicts.

import { phaseAt, smooth, interpolate } from "./motion-kit.mjs";
import {
  LECTURE_TEMPLATE,
  LAB_TEMPLATE,
  buildLectureCandidates,
  buildLabCandidates,
  transformCells,
  normalize,
  centerInGrid,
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
    pMeta: "P：面积 8，框 4×4",
    qMeta: "Q = P 顺时针转 90°",
    globalPos: "芯片位置 (42, 18)",
    localPos: "局部原点 (0, 0)",
    clipWin: "6 × 6 切片窗口",
    clipRaw: "局部窗口 [0..5]",
    d4Title: "8 种 D4 对称朝向",
    d4Sub: "4 个旋转 × 2 种镜像",
    d4Count: "= 8 个互异朝向",
    canon: "字典序最小 = 规范签名",
    canonBadge: "规范签名 ★",
    stage1: "粗筛：面积 = 8，外接框 = 4×4",
    pass1: "通过粗筛 ✓",
    collision: "撞哈希！",
    xorD: "XOR = 4 → 拒收 ✕",
    xorQ: "XOR = 0 → 命中 ✓",
    overlapLeg: "重合 (∩)",
    xorLeg: "异或冲突 (⊕)",
    askNext: "随堂检查点 → ?",
    iouLbl: "IoU = |∩| / |∪|",
    fuzzyF: "近似 F (IoU = 0.78)",
    decoyD: "伪装 D (IoU = 0.60)",
    flagged: "命中热点",
    ignored: "漏报忽略",
    falseAlarm: "误报!",
    blocked: "已拦截",
    scanInit: "8 个候选窗口",
    scanDrop: "粗筛秒拒 5 个",
    scanExact: "精确检查 3 个 → 检出 2 热点",
    scanWaiting: "待粗筛",
    scanSkipped: "已跳过",
    scanRejected: "已拒收",
    scanHit: "热点 ★",
    scanFunnel: "8 个窗口  →  粗筛秒拒 5 个  →  3 次 D4 精确验证  →  检出 2 个真热点",
    areaLbl: (a) => `面积 ${a}`,
    boxLbl: (b) => `框 ${b}`,
    labNew: "新模板 H（8 格）",
    labGoal: "6 个候选 · 容差 τ = 0.75",
    labGo: "↓ 在下方实验动手筛选与对齐",
    rot: "转",
    flip: "镜像",
    qWait: "Q（旋转 90°）",
    dWait: "D（撞哈希伪装）",
  },
  en: {
    tag: (ch, t) => `${ch} · ${t}`,
    tplP: "Template P (hotspot)",
    candQ: "Clip Q (rot 90°)",
    rawCmp: "Raw cell compare",
    missed: "MISSED! Half disagree",
    goal: "Need: canonicalize + hash",
    pMeta: "P: area 8, box 4×4",
    qMeta: "Q = rotate90(P)",
    globalPos: "Chip pos (42, 18)",
    localPos: "Local origin (0, 0)",
    clipWin: "6 × 6 clip window",
    clipRaw: "Local window [0..5]",
    d4Title: "8 D4 symmetries",
    d4Sub: "4 rotations × 2 flips",
    d4Count: "= 8 distinct states",
    canon: "Smallest sorted key = hash",
    canonBadge: "CANONICAL ★",
    stage1: "Stage 1: area = 8, box = 4×4",
    pass1: "Passed Stage 1 ✓",
    collision: "Collision!",
    xorD: "XOR = 4 → Reject ✕",
    xorQ: "XOR = 0 → Hit ✓",
    overlapLeg: "Overlap (∩)",
    xorLeg: "XOR mismatch (⊕)",
    askNext: "Checkpoint → ?",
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
    scanWaiting: "Stage 1...",
    scanSkipped: "SKIPPED",
    scanRejected: "REJECTED",
    scanHit: "HOTSPOT ★",
    scanFunnel: "8 clips  →  Stage 1 drops 5  →  3 exact D4 checks  →  2 true hotspots",
    areaLbl: (a) => `area=${a}`,
    boxLbl: (b) => `box=${b}`,
    labNew: "New template H (8 tiles)",
    labGoal: "6 clips · tolerance τ = 0.75",
    labGo: "↓ Filter and align in the lab below",
    rot: "rot",
    flip: "flip",
    qWait: "Q (rot 90°)",
    dWait: "D (collision decoy)",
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
    out += `<text${item.mono ? ' class="f-mono"' : ""} x="${x}" y="${cy}" font-size="${item.size || 14}" font-weight="${item.bold ? 700 : 400}" fill="${item.color || INK}" opacity="${op}">${item.text}</text>`;
    cy += item.lh || 25;
  }
  out += `</g>`;
  return out;
}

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
    out += `<text x="${r1(ox + total / 2)}" y="${oy - 12}" text-anchor="middle" font-size="${opts.titleSize || 13.5}" font-weight="700" fill="${titleColor}">${title}</text>`;
  }
  out += `<rect x="${ox}" y="${oy}" width="${total}" height="${total}" rx="6" fill="#fff" stroke="${opts.frameStroke || RULE}" stroke-width="${opts.frameWidth || 1.4}"/>`;
  for (let i = 1; i < n; i++) {
    out += `<line x1="${ox + i * cellSz}" y1="${oy}" x2="${ox + i * cellSz}" y2="${oy + total}" stroke="${GRID_LINE}" stroke-width="0.9"/>`;
    out += `<line x1="${ox}" y1="${oy + i * cellSz}" x2="${ox + total}" y2="${oy + i * cellSz}" stroke="${GRID_LINE}" stroke-width="0.9"/>`;
  }
  for (const [cx, cy] of cells) {
    const px = ox + cx * cellSz + 1.8;
    const py = oy + (n - 1 - cy) * cellSz + 1.8;
    out += `<rect x="${r1(px)}" y="${r1(py)}" width="${r1(cellSz - 3.6)}" height="${r1(cellSz - 3.6)}" rx="${opts.rx || 3.5}" fill="${fill}" fill-opacity="${opts.fillOp ?? 0.88}" stroke="${stroke}" stroke-width="${opts.cellSw || 1.1}"/>`;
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
  out += `<rect x="${ox}" y="${oy}" width="${total}" height="${total}" rx="6" fill="#fff" stroke="${opts.frameStroke || RULE}" stroke-width="${opts.frameWidth || 1.6}"/>`;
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
        out += `<rect x="${px}" y="${py}" width="${cellSz - 4}" height="${cellSz - 4}" rx="4" fill="${TEAL}" fill-opacity="0.9" stroke="#1f4438" stroke-width="1.2"/>`;
      } else {
        out += `<rect x="${px}" y="${py}" width="${cellSz - 4}" height="${cellSz - 4}" rx="4" fill="${CRIMSON}" fill-opacity="${inA ? 0.78 : 0.42}" stroke="${CRIMSON}" stroke-width="1.6" ${inB ? 'stroke-dasharray="3 2"' : ""}/>`;
      }
    }
  }
  out += `</g>`;
  return out;
}

// ---------------------------------------------------------------------------
// Scene 1: P & Q visible IMMEDIATELY at frame 0 (zero blank screen!)
// ---------------------------------------------------------------------------
function viewWhy(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const { P, Q } = buildLectureCandidates();
  const pQ = ps("showQ", 0.9, 0.25);
  const pOv = ps("overlayBad", 1.1, 0.50);
  const pMiss = ps("showMiss", 0.7, 0.65);
  const pGoal = ps("showGoal", 0.7, 0.84);

  const cellSz = 38;
  const xP = interpolate(80, 128, pOv * 0.4);
  const xQ = interpolate(410, 128, pOv);
  const baseFade = Math.max(0, 1 - pOv * 2.2);

  let out = "";
  out += drawClipGrid(xP, 146, cellSz, P, { fill: TEAL, title: L.tplP, opacity: baseFade, axes: true });
  out += drawClipGrid(xQ, 146, cellSz, Q, {
    fill: pQ > 0.1 ? AMBER : "#b4c1bb",
    stroke: pQ > 0.1 ? "#8a4a07" : "#6f8079",
    title: L.candQ,
    titleColor: pQ > 0.1 ? AMBER : MUTED,
    opacity: (0.62 + 0.38 * pQ) * baseFade,
    axes: true,
  });

  if (pOv < 0.8) {
    out += `<g opacity="${r2((0.35 + 0.65 * pQ) * baseFade)}">
      <path d="M 326 244 Q 368 206 398 244" fill="none" stroke="${AMBER}" stroke-width="2.4" marker-end="url(#pm-amber)"/>
      <text x="362" y="214" text-anchor="middle" font-size="12.5" font-weight="700" fill="${AMBER}">↻ 90°</text>
    </g>`;
  }

  if (pOv > 0.05) {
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
      <rect x="200" y="408" width="320" height="44" rx="8" fill="${CRIMSON_BG}" stroke="${CRIMSON}" stroke-width="1.6"/>
      <text x="360" y="435" text-anchor="middle" font-size="14" font-weight="700" fill="${CRIMSON}">${L.missed} · raw IoU = ${rawIou}</text>
    </g>`;
  }

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.pMeta, color: TEAL, op: 1 },
    { text: L.qMeta, color: AMBER, bold: pQ > 0.2, op: 0.45 + 0.55 * pQ },
    { gap: 10 },
    { text: L.missed, color: CRIMSON, bold: true, op: pMiss },
    { gap: 12 },
    { text: L.goal, color: TEAL, bold: true, op: pGoal },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 2: Full die + local clip visible IMMEDIATELY at frame 0
// ---------------------------------------------------------------------------
function viewClip(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pBox = ps("showBox", 0.9, 0.14);
  const pGlob = ps("showGlobal", 0.8, 0.42);
  const pSnap = ps("snapOrigin", 1.2, 0.68);

  const P = LECTURE_TEMPLATE;
  const Pnorm = normalize(P);

  const dieX = 68, dieY = 128, dieW = 268, dieH = 268;
  let out = `<rect x="${dieX}" y="${dieY}" width="${dieW}" height="${dieH}" rx="8" fill="#f7f9f5" stroke="${RULE}" stroke-width="1.6"/>`;
  for (let i = 1; i < 8; i++) {
    out += `<line x1="${dieX + i * 33.5}" y1="${dieY}" x2="${dieX + i * 33.5}" y2="${dieY + dieH}" stroke="${GRID_LINE}" stroke-width="0.9"/>`;
    out += `<line x1="${dieX}" y1="${dieY + i * 33.5}" x2="${dieX + dieW}" y2="${dieY + i * 33.5}" stroke="${GRID_LINE}" stroke-width="0.9"/>`;
  }
  const bars = [[22,30,70,12],[40,80,12,60],[120,40,80,12],[210,160,12,80],[60,210,90,12],[180,220,55,14]];
  for (const [bx, by, bw, bh] of bars) {
    out += `<rect x="${dieX + bx}" y="${dieY + by}" width="${bw}" height="${bh}" rx="2" fill="#cdd6cb" opacity="0.78"/>`;
  }

  const wx = interpolate(dieX + 24, dieX + 126, pBox);
  const wy = interpolate(dieY + 180, dieY + 86, pBox);
  // Show mini motif inside the clip window for extra realism!
  for (const [cx, cy] of P) {
    out += `<rect x="${r1(wx + cx * 12 + 4)}" y="${r1(wy + (5 - cy) * 12 + 4)}" width="10" height="10" rx="1.5" fill="${TEAL}" opacity="0.75"/>`;
  }
  out += `<rect x="${r1(wx)}" y="${r1(wy)}" width="84" height="84" rx="4" fill="${AMBER_BG}" fill-opacity="0.3" stroke="${AMBER}" stroke-width="2.6" stroke-dasharray="6 3"/>`;
  out += `<text x="${r1(wx + 42)}" y="${r1(wy - 8)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${AMBER}" opacity="${r2(0.4 + 0.6 * pGlob)}">${L.globalPos}</text>`;

  out += `<line x1="${r1(wx + 88)}" y1="${r1(wy + 42)}" x2="416" y2="262" stroke="${AMBER}" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#pm-amber)" opacity="${r2(0.45 + 0.55 * pGlob)}"/>`;

  const curCells = P.map(([x, y], idx) => [
    interpolate(x, Pnorm[idx][0], pSnap),
    interpolate(y, Pnorm[idx][1], pSnap),
  ]);
  out += drawClipGrid(430, 148, 39, curCells, {
    fill: pSnap > 0.5 ? TEAL : AMBER,
    stroke: pSnap > 0.5 ? "#1f4438" : "#8a4a07",
    title: pSnap > 0.5 ? L.localPos : L.clipRaw,
    titleColor: pSnap > 0.5 ? TEAL : AMBER,
    axes: true,
  });

  if (pSnap > 0.1) {
    out += `<text x="547" y="428" text-anchor="middle" font-size="13.5" font-weight="700" fill="${TEAL}" opacity="${r2(pSnap)}">(x − minX, y − minY) → (0, 0)</text>`;
  }

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.clipWin, op: 1, bold: true },
    { text: L.globalPos, color: AMBER, op: 0.45 + 0.55 * pGlob },
    { gap: 10 },
    { text: "minX = 1, minY = 1", color: MUTED, op: pSnap },
    { text: L.localPos, color: TEAL, bold: true, op: pSnap },
    { gap: 10 },
    { text: "N(S)={(x−xmin,y−ymin)}", color: INK, mono: true, size: 11.2, op: 0.45 + 0.55 * pSnap },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 3: Top rotation row visible IMMEDIATELY at frame 0 (no 8.5s blank!)
// ---------------------------------------------------------------------------
function viewD4(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pRing = ps("showRing", 1.1, 0.14);
  const pFlip = ps("flipRow", 1.1, 0.44);
  const pCanon = ps("pickCanon", 0.9, 0.72);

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
    // Always show 0° clearly and top row softly at frame 0; mirror row softly ghosts in too!
    const baseOp = row === 0 ? (col === 0 ? 1 : 0.42) : 0.18;
    const reveal = row === 0 ? clamp01(pRing * 4 - col * 0.5) : clamp01(pFlip * 4 - col * 0.5);
    const op = Math.max(baseOp, reveal) * (pCanon > 0.5 && v.key !== canonKey ? 0.42 : 1);
    const isCanon = v.key === canonKey;
    const hl = isCanon && pCanon > 0.1;

    out += drawClipGrid(ox, oy, 20, centerInGrid(v.norm), {
      fill: hl ? TEAL : row === 0 ? "#3f6f68" : AMBER,
      stroke: hl ? "#1f4438" : row === 0 ? TEAL : "#8a4a07",
      frameStroke: hl ? TEAL : RULE,
      frameWidth: hl ? 3 : 1.3,
      opacity: op,
      title: `${v.flip ? `${L.flip} · ` : ""}${v.rot * 90}°`,
      titleSize: 12.5,
      titleColor: hl ? TEAL : MUTED,
    });
    if (hl) {
      out += `<rect x="${ox - 4}" y="${oy + 128}" width="128" height="22" rx="5" fill="${TEAL_BG}" stroke="${TEAL}" opacity="${r2(pCanon)}"/>
              <text x="${ox + 60}" y="${oy + 143}" text-anchor="middle" font-size="11" font-weight="700" fill="${TEAL}" opacity="${r2(pCanon)}">${L.canonBadge}</text>`;
    }
  });

  if (pCanon > 0.1) {
    out += `<rect x="86" y="468" width="560" height="36" rx="6" fill="${TEAL_BG}" stroke="#b9d0b5" opacity="${r2(pCanon)}"/>
            <text x="366" y="491" text-anchor="middle" font-size="12" font-weight="700" fill="${INK}" opacity="${r2(pCanon)}" style="font-variant-numeric:tabular-nums">min(D4) = "${canonKey}"</text>`;
  }

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.d4Sub, op: 1, bold: true },
    { text: L.d4Count, color: TEAL, op: 0.4 + 0.6 * pFlip },
    { gap: 10 },
    { text: "flip: (x,y)↦(−x, y)", color: INK, mono: true, size: 11.2, op: 0.4 + 0.6 * pFlip, lh: 20 },
    { text: "rot90: (x,y)↦(y, −x)", color: INK, mono: true, size: 11.2, op: 0.4 + 0.6 * pRing, lh: 22 },
    { gap: 8 },
    { text: L.canon, color: TEAL, bold: true, op: pCanon, lh: 22 },
    { text: "min(g∈D4) k(N(g(S)))", color: TEAL, mono: true, size: 11.2, bold: true, op: 0.35 + 0.65 * pCanon },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 4: Stage-1 banner + D/Q grids visible IMMEDIATELY at frame 0!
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
  let out = `<rect x="64" y="68" width="612" height="44" rx="8" fill="${AMBER_BG}" stroke="#e3c98f"/>
             <text x="370" y="95" text-anchor="middle" font-size="13.5" font-weight="700" fill="${AMBER}">${L.stage1}   ·   P ✓   D ${pD > 0.1 ? "✓" : "?"}   Q ✓</text>`;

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
      fill: pD > 0.1 ? AMBER : "#8fa099",
      stroke: pD > 0.1 ? "#8a4a07" : "#5e7069",
      title: pD > 0.1 ? `D · ${L.collision}` : L.dWait,
      titleColor: pD > 0.1 ? AMBER : MUTED,
      opacity: 0.72 + 0.28 * pD,
    });
  }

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
      title: L.qWait,
      opacity: 0.85,
    });
  }

  out += `<g transform="translate(170,432)">
    <rect x="0" y="0" width="16" height="16" rx="3" fill="${TEAL}"/><text x="24" y="13" font-size="12.5" fill="${INK}">${L.overlapLeg}</text>
    <rect x="148" y="0" width="16" height="16" rx="3" fill="${CRIMSON}" fill-opacity="0.72"/><text x="172" y="13" font-size="12.5" fill="${CRIMSON}">${L.xorLeg}</text>
  </g>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.pass1, color: AMBER, op: 0.65 + 0.35 * pS1 },
    { text: "f=(|S|,min(w,h),max(w,h))", color: AMBER, mono: true, size: 10.6, op: 0.6 + 0.4 * pS1, lh: 22 },
    { text: L.collision, color: CRIMSON, bold: true, op: pD },
    { gap: 8 },
    { text: L.xorD, color: CRIMSON, bold: true, op: pXorD, lh: 22 },
    { text: L.xorQ, color: TEAL, bold: true, op: pXorQ, lh: 22 },
    { text: "min|N(A)⊕N(g(B))|=0", color: INK, mono: true, size: 11.2, op: Math.max(0.35, pXorQ), lh: 22 },
    { gap: 8 },
    { text: L.askNext, color: AMBER, bold: true, size: 15, op: pAsk },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 5: F & D + IoU bar visible IMMEDIATELY at frame 0 (supports Trial!)
// ---------------------------------------------------------------------------
function viewFuzzy(scene, time, state, L) {
  const { ps } = makeProg(scene, time);
  const { P, D, F } = buildLectureCandidates();
  const inTrial = Boolean(state.trial);
  const pF = inTrial ? 1 : ps("showF", 0.8, 0.14);
  const pIoU = inTrial ? 1 : ps("showIoU", 0.9, 0.42);
  const pSweep = inTrial ? 1 : ps("sweepTau", 1.8, 0.68);

  const tau = inTrial ? Number(state.trial.tau ?? 0.75) : pSweep > 0.01 ? interpolate(0.55, 0.9, pSweep) : 0.75;
  const fHit = 0.778 >= tau;
  const dHit = 0.6 >= tau;

  const cellSz = 31;
  let out = drawXorGrid(92, 118, cellSz, P, F, {
    title: L.fuzzyF,
    titleColor: fHit ? TEAL : MUTED,
    frameStroke: fHit ? TEAL : RULE,
    frameWidth: fHit ? 2.4 : 1.4,
    opacity: 0.85 + 0.15 * pF,
  });
  out += drawXorGrid(432, 118, cellSz, P, D, {
    title: L.decoyD,
    titleColor: dHit ? CRIMSON : TEAL,
    frameStroke: dHit ? CRIMSON : RULE,
    frameWidth: dHit ? 2.4 : 1.4,
    opacity: 0.72 + 0.28 * pIoU,
  });

  out += `<rect x="118" y="318" width="134" height="28" rx="6" fill="${fHit ? TEAL_BG : "#f1f3ee"}" stroke="${fHit ? TEAL : RULE}"/>
          <text x="185" y="337" text-anchor="middle" font-size="12.5" font-weight="700" fill="${fHit ? TEAL : MUTED}">${fHit ? L.flagged : L.ignored}</text>`;
  out += `<rect x="458" y="318" width="134" height="28" rx="6" fill="${dHit ? CRIMSON_BG : TEAL_BG}" stroke="${dHit ? CRIMSON : TEAL}"/>
          <text x="525" y="337" text-anchor="middle" font-size="12.5" font-weight="700" fill="${dHit ? CRIMSON : TEAL}">${dHit ? L.falseAlarm : L.blocked}</text>`;

  const bx = 92, bw = 526, by = 406;
  const toBar = (v) => bx + ((v - 0.4) / 0.6) * bw;
  out += `<g>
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
    { text: "F: 7 / 9 ≈ 0.78", color: TEAL, bold: true, op: 1 },
    { text: "D: 6 / 10 = 0.60", color: CRIMSON, op: 1 },
    { gap: 8 },
    { text: "IoU=max|A∩gB|/|A∪gB|", color: INK, mono: true, size: 10.8, op: 1, lh: 20 },
    { text: "XOR = |∪| − |∩|", color: MUTED, mono: true, size: 11.2, op: 1, lh: 22 },
    { gap: 8 },
    { text: `τ = ${tau.toFixed(2)}`, color: AMBER, bold: true, size: 17, op: 1 },
    { text: fHit ? `F → ${L.flagged}` : `F → ${L.ignored}`, color: fHit ? TEAL : MUTED, op: 1 },
    { text: dHit ? `D → ${L.falseAlarm}` : `D → ${L.blocked}`, color: dHit ? CRIMSON : TEAL, op: 1 },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 6: 8 miniature clip cards WITH REAL SHAPE PREVIEWS, localized 100%!
// ---------------------------------------------------------------------------
function viewScan(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const { P, Q, D } = buildLectureCandidates();
  const pDrop = ps("dropFive", 1.1, 0.44);
  const pVer = ps("verifyThree", 1.2, 0.72);

  const items = [
    { id: "W1", status: "drop", note: L.areaLbl(5), cells: [[1,1],[1,2],[1,3],[2,1],[3,1]] },
    { id: "W2", status: "hit", note: `0° · XOR=0`, cells: P },
    { id: "W3", status: "drop", note: L.boxLbl("3×5"), cells: [[1,0],[1,1],[1,2],[1,3],[1,4],[2,0],[3,0],[3,2]] },
    { id: "W4", status: "decoy", note: "XOR = 4", cells: D },
    { id: "W5", status: "drop", note: L.areaLbl(11), cells: [[0,1],[1,1],[2,1],[3,1],[4,1],[0,2],[2,2],[4,2],[1,3],[2,3],[3,3]] },
    { id: "W6", status: "drop", note: L.areaLbl(4), cells: [[2,2],[2,3],[3,2],[3,3]] },
    { id: "W7", status: "hit", note: `90°+${L.flip}`, cells: centerInGrid(transformCells(P, 1, true)) },
    { id: "W8", status: "drop", note: L.areaLbl(7), cells: [[1,1],[1,2],[1,3],[2,2],[3,2],[3,3],[4,3]] },
  ];

  let out = "";
  const sx = 68, sy = 96, cw = 138, ch = 128, gx = 20, gy = 22;
  items.forEach((it, idx) => {
    const col = idx % 4, row = Math.floor(idx / 4);
    const x = sx + col * (cw + gx);
    const y = sy + row * (ch + gy);
    let fill = "#fff", stroke = RULE, op = 1;
    let badge = L.scanWaiting, subCol = MUTED, shapeCol = "#6d8078";

    if (it.status === "drop" && pDrop > 0.2) {
      fill = "#f3f4f1"; stroke = "#d0d5cd"; op = interpolate(1, 0.48, pDrop);
      badge = L.scanSkipped; shapeCol = "#b0bab5";
    } else if (it.status === "decoy" && pVer > 0.2) {
      fill = AMBER_BG; stroke = AMBER; subCol = AMBER; badge = L.scanRejected; shapeCol = AMBER;
    } else if (it.status === "hit" && pVer > 0.2) {
      fill = CRIMSON_BG; stroke = CRIMSON; subCol = CRIMSON; badge = L.scanHit; shapeCol = CRIMSON;
    }
    out += `<g opacity="${r2(op)}">
      <rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${it.status === "hit" && pVer > 0.2 ? 2.6 : 1.4}"/>
      <text x="${x + 12}" y="${y + 22}" font-size="12.5" font-weight="700" fill="${INK}">${it.id}</text>
      <text x="${x + cw - 10}" y="${y + 21}" text-anchor="end" font-size="10.5" font-weight="700" fill="${subCol}">${badge}</text>
      ${drawClipGrid(x + 39, y + 32, 10, it.cells, { fill: shapeCol, stroke: shapeCol, frameStroke: "#dde3da", frameWidth: 1, rx: 1.5, cellSw: 0.4 })}
      <text x="${x + cw / 2}" y="${y + 114}" text-anchor="middle" font-size="11.5" font-weight="600" fill="${subCol}">${it.note}</text>
    </g>`;
  });

  out += `<g transform="translate(68,408)">
    <rect x="0" y="0" width="612" height="50" rx="8" fill="${TEAL_BG}" stroke="#b9d0b5"/>
    <text x="306" y="30" text-anchor="middle" font-size="13.5" font-weight="700" fill="${INK}">${L.scanFunnel}</text>
  </g>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.scanInit, op: 1, bold: true },
    { text: L.scanDrop, color: MUTED, op: 0.45 + 0.55 * pDrop },
    { gap: 10 },
    { text: L.scanExact, color: CRIMSON, bold: true, op: 0.35 + 0.65 * pVer },
  ]);
  return out;
}

// ---------------------------------------------------------------------------
// Scene 7: New template H + ALL 6 candidates visible IMMEDIATELY at frame 0!
// ---------------------------------------------------------------------------
function viewHandoff(scene, time, L) {
  const { ps } = makeProg(scene, time);
  const pSt = ps("showSteps", 0.9, 0.55);
  const labCands = buildLabCandidates();

  let out = drawClipGrid(82, 134, 34, LAB_TEMPLATE, {
    fill: CRIMSON,
    stroke: "#7f1030",
    title: L.labNew,
    titleColor: CRIMSON,
    axes: true,
    opacity: 1,
  });

  labCands.forEach((c, idx) => {
    const col = idx % 3, row = Math.floor(idx / 3);
    out += drawClipGrid(338 + col * 124, 134 + row * 144, 17, c.cells, {
      fill: c.id === "C4" ? "#9aa7a1" : c.id === "C3" || c.id === "C5" ? AMBER : TEAL,
      title: c.id,
      opacity: 0.72 + 0.28 * clamp01(pSt * 2 - idx * 0.12),
    });
  });

  out += `<text x="366" y="468" text-anchor="middle" font-size="14.5" font-weight="700" fill="${TEAL}">${L.labGo}</text>`;

  out += marginNote(L.tag(scene.chapter, scene.title), [
    { text: L.labNew, color: CRIMSON, bold: true, op: 1 },
    { text: L.labGoal, color: TEAL, op: 1 },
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
