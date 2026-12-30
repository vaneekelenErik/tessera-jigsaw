import type { EdgeDetectionMode, PieceColorFeature, Tray } from '../types/puzzle';
import { createRng } from './prng';

/**
 * Perceptually uniform OKLab color space conversion (Björn Ottosson)
 * Outperforms RGB and CIELAB for natural human color grouping on photographs.
 */
function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const v =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(255, v * 255)));
}

export function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}

export function oklabToHex(L: number, a: number, b: number): string {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  const r = linearToSrgb(lr);
  const g = linearToSrgb(lg);
  const bl = linearToSrgb(lb);

  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

/**
 * Generates a friendly, human-readable swatch label from an OKLab centroid.
 */
export function nameOklabColor(L: number, a: number, b: number): string {
  const chroma = Math.hypot(a, b);
  const hueDeg = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;

  // Neutrals — differentiate warm vs cool undertones and fine lightness tiers
  if (chroma < 0.035) {
    const isWarm = b >= 0.004 || a >= 0.004;
    if (L > 0.85) return isWarm ? 'Warm Ivory' : 'Cloud White';
    if (L > 0.70) return isWarm ? 'Oatmeal Sand' : 'Mist Silver';
    if (L > 0.54) return isWarm ? 'Warm Taupe' : 'Cool Pewter';
    if (L > 0.39) return isWarm ? 'Umber Stone' : 'Slate Gray';
    if (L > 0.25) return isWarm ? 'Espresso' : 'Deep Slate';
    return 'Charcoal Ink';
  }

  const tone = L > 0.75 ? 'Pale' : L > 0.55 ? 'Warm' : L > 0.38 ? 'Rich' : 'Deep';

  if (hueDeg < 22 || hueDeg >= 342) {
    return L > 0.65 ? 'Soft Rose' : `${tone} Crimson`;
  }
  if (hueDeg < 52) {
    return L > 0.65 ? 'Peach Apricot' : L > 0.44 ? 'Terracotta' : 'Rust Umber';
  }
  if (hueDeg < 85) {
    return L > 0.72 ? 'Sunlit Gold' : L > 0.5 ? 'Golden Ochre' : 'Warm Bronze';
  }
  if (hueDeg < 118) {
    return L > 0.68 ? 'Soft Olive' : 'Moss Green';
  }
  if (hueDeg < 160) {
    return L > 0.65 ? 'Sage Leaf' : L > 0.42 ? 'Forest Green' : 'Deep Pine';
  }
  if (hueDeg < 205) {
    return L > 0.68 ? 'Seafoam' : L > 0.45 ? 'Lagoon Teal' : 'Deep Teal';
  }
  if (hueDeg < 252) {
    return L > 0.72 ? 'Sky Blue' : L > 0.48 ? 'Cerulean' : 'Navy Blue';
  }
  if (hueDeg < 292) {
    return L > 0.68 ? 'Periwinkle' : L > 0.45 ? 'Indigo Slate' : 'Midnight Blue';
  }
  return L > 0.68 ? 'Blush Mauve' : 'Plum Berry';
}

// Distinct WCAG 1.4.1 non-color icon identifiers assigned to auto-generated color trays
const COLOR_TRAY_ICONS = [
  'sun',
  'waves',
  'leaf',
  'mountain',
  'cloud',
  'flower',
  'droplet',
  'flame',
  'compass',
  'feather',
];

function sqDist(f: PieceColorFeature, c: [number, number, number]): number {
  const dL = (f.meanL - c[0]) * 1.15;
  const da = (f.meanA - c[1]) * 1.6;
  const db = (f.meanB - c[2]) * 1.6;
  return dL * dL + da * da + db * db;
}

export interface AutoSortResult {
  trays: Tray[];
  assignments: Record<number, string>;
}

/**
 * Runs the PRD Adaptive OKLab Sorting Pipeline:
 * 1. Optional Edge / Corner separation (`off` | `edges` | `corners_and_edges`)
 * 2. Perceptual OKLab variance isolation -> dedicated "Mixed / Detail" tray
 * 3. Balanced k-means++ clustering (k = 4..7, scaling with piece count)
 * 4. Accessible swatch hex + unique WCAG 1.4.1 iconId + readable color label
 */
export function runAdaptiveColorSort(params: {
  pieces: Array<{ id: number; isCorner: boolean; isEdge: boolean }>;
  features: Map<number, PieceColorFeature>;
  edgeDetection: EdgeDetectionMode;
  seed: number;
  existingSortOrderStart?: number;
  trayIdPrefix?: string;
}): AutoSortResult {
  const {
    pieces,
    features,
    edgeDetection,
    seed,
    existingSortOrderStart = 0,
    trayIdPrefix = 'auto',
  } = params;

  const trays: Tray[] = [];
  const assignments: Record<number, string> = {};
  let sortOrder = existingSortOrderStart;

  const interiorCandidates: Array<{ id: number; feature: PieceColorFeature }> = [];

  // Step 1: Edge & Corner Extraction
  let cornersTrayId: string | null = null;
  let edgesTrayId: string | null = null;

  if (edgeDetection === 'corners_and_edges') {
    const corners = pieces.filter((p) => p.isCorner);
    const edges = pieces.filter((p) => p.isEdge && !p.isCorner);
    if (corners.length > 0) {
      cornersTrayId = `${trayIdPrefix}-corners`;
      trays.push({
        id: cornersTrayId,
        type: 'corners',
        origin: 'system',
        label: 'Corners',
        hexColor: '#d97742',
        iconId: 'corner-frame',
        sortOrder: sortOrder++,
      });
      for (const p of corners) assignments[p.id] = cornersTrayId;
    }
    if (edges.length > 0) {
      edgesTrayId = `${trayIdPrefix}-edges`;
      trays.push({
        id: edgesTrayId,
        type: 'edges',
        origin: 'system',
        label: 'Edges',
        hexColor: '#5c8f83',
        iconId: 'border-frame',
        sortOrder: sortOrder++,
      });
      for (const p of edges) assignments[p.id] = edgesTrayId;
    }
  } else if (edgeDetection === 'edges') {
    const edges = pieces.filter((p) => p.isEdge || p.isCorner);
    if (edges.length > 0) {
      edgesTrayId = `${trayIdPrefix}-edges`;
      trays.push({
        id: edgesTrayId,
        type: 'edges',
        origin: 'system',
        label: 'Edges',
        hexColor: '#5c8f83',
        iconId: 'border-frame',
        sortOrder: sortOrder++,
      });
      for (const p of edges) assignments[p.id] = edgesTrayId;
    }
  }

  for (const p of pieces) {
    if (assignments[p.id]) continue;
    const feat = features.get(p.id);
    if (feat) {
      interiorCandidates.push({ id: p.id, feature: feat });
    }
  }

  if (interiorCandidates.length === 0) {
    return { trays, assignments };
  }

  // Step 2: Variance-Based "Mixed / Detail" Isolation
  // Adaptive threshold: pieces whose OKLab std-dev exceeds both a minimum floor (0.115)
  // and sits in the top ~18% highest-variance interior pieces go to Mixed / Detail.
  const variances = interiorCandidates.map((c) => c.feature.variance).sort((a, b) => a - b);
  const p82 = variances[Math.min(variances.length - 1, Math.floor(variances.length * 0.82))] ?? 0.14;
  const varianceThreshold = Math.max(0.115, Math.min(0.20, p82));

  const mixedIds: number[] = [];
  const clusterCandidates: Array<{ id: number; feature: PieceColorFeature }> = [];

  for (const c of interiorCandidates) {
    if (c.feature.variance >= varianceThreshold && interiorCandidates.length >= 16) {
      mixedIds.push(c.id);
    } else {
      clusterCandidates.push(c);
    }
  }

  // Keep Mixed / Detail reasonable (at most 28% of interior pieces)
  if (mixedIds.length > Math.floor(interiorCandidates.length * 0.28)) {
    const sortedByVar = interiorCandidates
      .slice()
      .sort((a, b) => b.feature.variance - a.feature.variance);
    const keepMixed = Math.max(4, Math.floor(interiorCandidates.length * 0.18));
    mixedIds.length = 0;
    clusterCandidates.length = 0;
    sortedByVar.forEach((item, idx) => {
      if (idx < keepMixed) mixedIds.push(item.id);
      else clusterCandidates.push(item);
    });
  }

  if (mixedIds.length > 0) {
    const mixedTrayId = `${trayIdPrefix}-mixed`;
    trays.push({
      id: mixedTrayId,
      type: 'mixed',
      origin: 'system',
      label: 'Mixed / Detail',
      hexColor: '#a88463',
      iconId: 'sparkles',
      sortOrder: sortOrder++,
    });
    for (const id of mixedIds) {
      assignments[id] = mixedTrayId;
    }
  }

  if (clusterCandidates.length === 0) {
    return { trays, assignments };
  }

  // Step 3: Balanced k-means++ Clustering in OKLab
  // Scale k from 4 to 7 with piece count (clamped by available candidates)
  let targetK = 4;
  if (pieces.length >= 500) targetK = 7;
  else if (pieces.length >= 300) targetK = 6;
  else if (pieces.length >= 140) targetK = 5;
  else targetK = 4;

  const k = Math.max(1, Math.min(targetK, Math.floor(clusterCandidates.length / 4) || 1));
  const rng = createRng(seed ^ 0x45d9f3b);

  // k-means++ initialization
  const centroids: Array<[number, number, number]> = [];
  const firstIdx = Math.floor(rng() * clusterCandidates.length);
  const first = clusterCandidates[firstIdx].feature;
  centroids.push([first.meanL, first.meanA, first.meanB]);

  while (centroids.length < k) {
    const dists = clusterCandidates.map((c) => {
      let minD = Infinity;
      for (const cen of centroids) {
        const d = sqDist(c.feature, cen);
        if (d < minD) minD = d;
      }
      return minD;
    });
    const sumD = dists.reduce((acc, d) => acc + d, 0);
    if (sumD <= 1e-9) break;
    let target = rng() * sumD;
    let picked = clusterCandidates.length - 1;
    for (let i = 0; i < dists.length; i++) {
      target -= dists[i];
      if (target <= 0) {
        picked = i;
        break;
      }
    }
    const pf = clusterCandidates[picked].feature;
    centroids.push([pf.meanL, pf.meanA, pf.meanB]);
  }

  const actualK = centroids.length;
  const labels = new Int32Array(clusterCandidates.length);

  // Lloyd iterations (18 iterations is super fast and converges tightly in OKLab)
  for (let iter = 0; iter < 18; iter++) {
    let changed = false;
    for (let i = 0; i < clusterCandidates.length; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < actualK; c++) {
        const d = sqDist(clusterCandidates[i].feature, centroids[c]);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      if (labels[i] !== bestC) {
        labels[i] = bestC;
        changed = true;
      }
    }
    if (!changed && iter > 2) break;

    const sumL = new Float64Array(actualK);
    const sumA = new Float64Array(actualK);
    const sumB = new Float64Array(actualK);
    const counts = new Int32Array(actualK);

    for (let i = 0; i < clusterCandidates.length; i++) {
      const c = labels[i];
      const f = clusterCandidates[i].feature;
      sumL[c] += f.meanL;
      sumA[c] += f.meanA;
      sumB[c] += f.meanB;
      counts[c]++;
    }

    for (let c = 0; c < actualK; c++) {
      if (counts[c] > 0) {
        centroids[c] = [sumL[c] / counts[c], sumA[c] / counts[c], sumB[c] / counts[c]];
      }
    }
  }

  // Group pieces per cluster and sort clusters by hue/lightness for visual harmony
  const clusterGroups: Array<{
    centroid: [number, number, number];
    pieceIds: number[];
    hueKey: number;
  }> = [];

  for (let c = 0; c < actualK; c++) {
    const ids: number[] = [];
    for (let i = 0; i < clusterCandidates.length; i++) {
      if (labels[i] === c) ids.push(clusterCandidates[i].id);
    }
    if (ids.length === 0) continue;
    const [L, a, b] = centroids[c];
    const chroma = Math.hypot(a, b);
    const hue = chroma < 0.03 ? 400 + (1 - L) * 100 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
    clusterGroups.push({ centroid: centroids[c], pieceIds: ids, hueKey: hue });
  }

  clusterGroups.sort((x, y) => x.hueKey - y.hueKey);

  // Assign natural, distinct human labels — never append raw "2" / "3" suffixes
  const baseNames = clusterGroups.map((grp) => nameOklabColor(...grp.centroid));
  const indicesByBase = new Map<string, number[]>();
  baseNames.forEach((name, idx) => {
    const arr = indicesByBase.get(name) ?? [];
    arr.push(idx);
    indicesByBase.set(name, arr);
  });

  const resolvedLabels = baseNames.slice();
  const stripLeadingTone = (name: string) =>
    name.replace(/^(Pale|Soft|Warm|Cool|Rich|Deep|Light|Dark|Mist|Sunlit)\s+/i, '');

  for (const [base, idxs] of indicesByBase.entries()) {
    if (idxs.length <= 1) continue;
    // Sort lightest -> darkest by OKLab L
    const ordered = idxs.slice().sort((i, j) => clusterGroups[j].centroid[0] - clusterGroups[i].centroid[0]);
    const core = stripLeadingTone(base);
    const prefixes =
      ordered.length === 2
        ? ['Light', 'Deep']
        : ordered.length === 3
          ? ['Light', 'Mid', 'Dark']
          : ['Pale', 'Light', 'Mid', 'Deep', 'Dark'];

    ordered.forEach((grpIdx, rank) => {
      const prefix = prefixes[rank] ?? `Tone ${rank + 1}`;
      resolvedLabels[grpIdx] = `${prefix} ${core}`;
    });
  }

  clusterGroups.forEach((grp, idx) => {
    const [L, a, b] = grp.centroid;
    const hexColor = oklabToHex(L, a, b);
    const label = resolvedLabels[idx];

    const trayId = `${trayIdPrefix}-color-${idx}`;
    trays.push({
      id: trayId,
      type: 'color',
      origin: 'system',
      label,
      hexColor,
      iconId: COLOR_TRAY_ICONS[idx % COLOR_TRAY_ICONS.length],
      sortOrder: sortOrder++,
    });

    for (const pid of grp.pieceIds) {
      assignments[pid] = trayId;
    }
  });

  return { trays, assignments };
}
