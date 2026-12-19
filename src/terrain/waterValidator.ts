import { BiomeCell, MASK_SIZE } from './vegetationRules';

/**
 * Per-pixel water origin recorded for F3 debug visualization and auditing.
 */
export const enum WaterOrigin {
  None = 0,
  /** Vector water polygons/waterways, ocean mask, DEM-confirmed sea/lake (never reviewed or removed). */
  Trusted = 1,
  /** Fallback water connected within ~2 mask pixels of trusted water (always kept). */
  ConnectedFallback = 2,
  /** Isolated heuristic-only fallback component kept after validation. */
  ValidatedKept = 3,
  /** Isolated heuristic-only fallback component rejected by validation. */
  ValidatedRejected = 4,
}

/**
 * Documented weights for the water-component plausibility score.
 * Base score starts at `base`; components are kept iff `score >= threshold`.
 */
export const WATER_VALIDATOR_WEIGHTS = {
  base: 0.50,
  /** Bonus for larger contiguous components (saturates at 250 px). */
  areaBonus: 0.16,
  /** Bonus for compact bounding-box fill ratio (lakes/ponds/wide rivers vs sparse street grids). */
  fillRatioBonus: 0.18,
  /** Width score mapped over local max/mean width: negative below 4px, positive up to +0.26 at >=10px. */
  widthScoreMax: 0.26,
  /** Penalty for thin linear shapes (maxWidth < 4px). */
  thinWidthPenalty: -0.18,
  /** Slight bonus for natural width variance (stddev/mean around 0.15..0.5). */
  widthVarianceBonus: 0.06,
  /** Strong penalty for two-axis orthogonal orientation clustering (street grids at any rotation). */
  rectilinearityPenalty: -0.46,
  /** Penalty for overlapping the dilated pre-water urban/Excluded footprint. */
  urbanOverlapPenalty: -0.34,
  /** Penalty for high elevation variance (sloped hillside artifacts). */
  elevVariancePenalty: -0.20,
  /** Bonus for flat or monotonically downhill longitudinal elevation profiles. */
  monotonicityBonus: 0.10,
  /** Bonus when close to trusted vector water polygons/waterways. */
  vectorProximityBonus: 0.18,
  /** Strong penalty for tiny isolated noise specks / clipped fragments (<12 px). */
  tinyAreaPenalty: -0.35,
  /** Minimum plausibility score required to keep an isolated heuristic-only component. */
  threshold: 0.50,
} as const;

export interface WaterComponentMetrics {
  area: number;
  bboxWidth: number;
  bboxHeight: number;
  fillRatio: number;
  meanWidth: number;
  maxWidth: number;
  widthVariance: number;
  rectilinearity: number;
  urbanOverlap: number;
  elevVariance: number;
  downhillMonotonicity: number;
  vectorProximity: number;
  score: number;
  kept: boolean;
}

export interface WaterValidatorInput {
  /** Candidate binary water mask (`size * size`, non-zero = water). */
  waterMask: Uint8Array;
  /** Trusted water seed mask (`size * size`, non-zero = vector/ocean/DEM-confirmed water). Never modified. */
  trustedMask: Uint8Array;
  /** Optional pre-water biome mask (`size * size`) used for dilated urban/Excluded overlap. */
  biomeMask?: Uint8Array | null;
  /** Optional elevation grid (`heightSize * heightSize`). */
  heights?: Float32Array | null;
  heightSize?: number;
  /** Optional vector-water-only mask for proximity bonus (falls back to `trustedMask`). */
  vectorWaterMask?: Uint8Array | null;
  size?: number;
  /** Connection distance in mask pixels to classify fallback pixels as connected to trusted water. */
  connectRadiusPx?: number;
  /** Dilation radius in mask pixels for the urban/Excluded footprint. */
  urbanDilateRadiusPx?: number;
}

export interface WaterValidatorCounts {
  trusted: number;
  connected: number;
  kept: number;
  rejected: number;
  reviewedComponents: number;
  keptComponents: number;
  rejectedComponents: number;
}

export interface WaterValidatorResult {
  /** Final validated binary water mask (`size * size`, 0 = land, 1 = water). */
  waterMask: Uint8Array;
  /** Per-pixel origin codes (`WaterOrigin`) for F3 debug overlay. */
  originMask: Uint8Array;
  counts: WaterValidatorCounts;
  components: WaterComponentMetrics[];
  elapsedMs: number;
}

export function computeWaterComponentScore(
  m: Omit<WaterComponentMetrics, 'score' | 'kept'>
): number {
  const w = WATER_VALIDATOR_WEIGHTS;

  const areaFactor = Math.min(1, Math.max(0, (m.area - 20) / 230));
  const areaTerm = w.areaBonus * areaFactor + (m.area < 12 ? w.tinyAreaPenalty : 0);

  const fillFactor = Math.min(1, Math.max(0, m.fillRatio));
  const fillTerm = w.fillRatioBonus * fillFactor;

  // Width contribution: base on meanWidth (not intersection spikes) so thin grids remain penalized.
  let widthTerm = 0;
  const effWidth = Math.min(m.maxWidth, m.meanWidth * 1.65);
  if (m.meanWidth < 2.6) {
    widthTerm = w.thinWidthPenalty * Math.min(1, (2.8 - m.meanWidth) / 1.8);
  } else if (m.maxWidth < 4) {
    widthTerm = w.thinWidthPenalty * Math.min(1, (4 - m.maxWidth) / 2.2);
  } else {
    const wf = Math.min(1, (effWidth - 3.5) / 6.5);
    widthTerm = w.widthScoreMax * wf;
  }

  const widthCv = m.meanWidth > 0.5 ? Math.sqrt(Math.max(0, m.widthVariance)) / m.meanWidth : 0;
  const widthVarTerm = w.widthVarianceBonus * Math.min(1, widthCv / 0.35);

  // Compact bodies (ponds/lakes/basins/wide rivers) naturally have parallel/orthogonal edges,
  // whereas street grids are thin & sparse with high two-axis clustering.
  const compactRelief =
    m.maxWidth >= 6 && m.fillRatio >= 0.45
      ? Math.min(0.85, ((m.maxWidth - 5) / 8) * 0.5 + (m.fillRatio - 0.35) * 0.6)
      : 0;
  const rectTerm = w.rectilinearityPenalty * Math.min(1, Math.max(0, m.rectilinearity)) * (1 - compactRelief);

  const urbanTerm = w.urbanOverlapPenalty * Math.min(1, Math.max(0, m.urbanOverlap));

  // Elevation variance > 0.5 m (var > 0.25 m^2) starts accruing penalty; >= 9 m^2 saturates.
  const elevStd = Math.sqrt(Math.max(0, m.elevVariance));
  const elevVarTerm = w.elevVariancePenalty * Math.min(1, Math.max(0, (elevStd - 0.45) / 3.0));

  const monoTerm = w.monotonicityBonus * Math.min(1, Math.max(0, m.downhillMonotonicity));
  const vecTerm = w.vectorProximityBonus * Math.min(1, Math.max(0, m.vectorProximity));

  return w.base + areaTerm + fillTerm + widthTerm + widthVarTerm + rectTerm + urbanTerm + elevVarTerm + monoTerm + vecTerm;
}

/**
 * Reviews heuristic-only fallback water components and removes urban/street-grid false positives
 * without ever modifying, removing, or reclassifying trusted water pixels.
 */
export function validateFallbackWaterMask(input: WaterValidatorInput): WaterValidatorResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const size = input.size ?? MASK_SIZE;
  const n = size * size;
  const connectRadius = input.connectRadiusPx ?? 2;
  const urbanDilateRadius = input.urbanDilateRadiusPx ?? 3;

  const outWater = new Uint8Array(n);
  const originMask = new Uint8Array(n);
  const fallbackOnly = new Uint8Array(n);

  let trustedCount = 0;
  let fallbackCount = 0;

  // Step 1: Lock all trusted pixels (never modified, removed, or reclassified).
  for (let k = 0; k < n; k++) {
    if (input.trustedMask[k] > 0) {
      outWater[k] = 1;
      originMask[k] = WaterOrigin.Trusted;
      trustedCount++;
    } else if (input.waterMask[k] > 0) {
      fallbackOnly[k] = 1;
      fallbackCount++;
    }
  }

  if (fallbackCount === 0) {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      waterMask: outWater,
      originMask,
      counts: {
        trusted: trustedCount,
        connected: 0,
        kept: 0,
        rejected: 0,
        reviewedComponents: 0,
        keptComponents: 0,
        rejectedComponents: 0,
      },
      components: [],
      elapsedMs: t1 - t0,
    };
  }

  // Step 2: Check trusted connectivity. Use full-grid dilation only when fallback is dense;
  // for sparse fallback pixels, a direct local radius lookup avoids 2 full 512x512 passes.
  const useDirectTrustedCheck = trustedCount > 0 && fallbackCount <= 20000;
  const trustedNear = trustedCount > 0 && !useDirectTrustedCheck
    ? dilateBinarySeparable(originMask, size, connectRadius)
    : null;
  const cr2 = connectRadius * connectRadius;

  // Step 3: Flood-fill connected components on fallbackOnly.
  // Components touching trusted water (within connectRadius) are kept in full as ConnectedFallback.
  const visited = new Uint8Array(n);
  const queue = new Int32Array(fallbackCount);
  const isolatedComps: Array<{
    cells: number[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }> = [];

  let connectedCount = 0;

  for (let start = 0; start < n; start++) {
    if (!fallbackOnly[start] || visited[start]) continue;
    let qH = 0;
    let qT = 0;
    const cells: number[] = [];
    let minX = size;
    let maxX = -1;
    let minY = size;
    let maxY = -1;
    let touchesTrusted = false;

    visited[start] = 1;
    queue[qT++] = start;

    while (qH < qT) {
      const idx = queue[qH++];
      cells.push(idx);
      const x = idx % size;
      const y = (idx / size) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (!touchesTrusted && trustedCount > 0) {
        if (trustedNear) {
          if (trustedNear[idx]) touchesTrusted = true;
        } else if (useDirectTrustedCheck) {
          const tx0 = x > connectRadius ? x - connectRadius : 0;
          const tx1 = x + connectRadius < size ? x + connectRadius : size - 1;
          const ty0 = y > connectRadius ? y - connectRadius : 0;
          const ty1 = y + connectRadius < size ? y + connectRadius : size - 1;
          outer: for (let ty = ty0; ty <= ty1; ty++) {
            const dy = ty - y;
            const dy2 = dy * dy;
            const row = ty * size;
            for (let tx = tx0; tx <= tx1; tx++) {
              const dx = tx - x;
              if (dx * dx + dy2 <= cr2 && originMask[row + tx] === WaterOrigin.Trusted) {
                touchesTrusted = true;
                break outer;
              }
            }
          }
        }
      }

      if (x > 0) {
        const ni = idx - 1;
        if (fallbackOnly[ni] && !visited[ni]) {
          visited[ni] = 1;
          queue[qT++] = ni;
        }
      }
      if (x < size - 1) {
        const ni = idx + 1;
        if (fallbackOnly[ni] && !visited[ni]) {
          visited[ni] = 1;
          queue[qT++] = ni;
        }
      }
      if (y > 0) {
        const ni = idx - size;
        if (fallbackOnly[ni] && !visited[ni]) {
          visited[ni] = 1;
          queue[qT++] = ni;
        }
      }
      if (y < size - 1) {
        const ni = idx + size;
        if (fallbackOnly[ni] && !visited[ni]) {
          visited[ni] = 1;
          queue[qT++] = ni;
        }
      }
    }

    if (touchesTrusted) {
      for (let i = 0; i < cells.length; i++) {
        const ci = cells[i];
        outWater[ci] = 1;
        originMask[ci] = WaterOrigin.ConnectedFallback;
      }
      connectedCount += cells.length;
    } else {
      isolatedComps.push({ cells, minX, maxX, minY, maxY });
    }
  }

  if (isolatedComps.length === 0) {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      waterMask: outWater,
      originMask,
      counts: {
        trusted: trustedCount,
        connected: connectedCount,
        kept: 0,
        rejected: 0,
        reviewedComponents: 0,
        keptComponents: 0,
        rejectedComponents: 0,
      },
      components: [],
      elapsedMs: t1 - t0,
    };
  }

  // Lazy precomputation of dilated urban/Excluded mask only for dense isolated components.
  const hasBiomeMask = Boolean(input.biomeMask && input.biomeMask.length === n);
  const biomeMask = hasBiomeMask ? input.biomeMask! : null;
  let totalIsolatedArea = 0;
  for (let i = 0; i < isolatedComps.length; i++) totalIsolatedArea += isolatedComps[i].cells.length;
  const useDirectUrbanCheck = hasBiomeMask && totalIsolatedArea <= 8000;
  let urbanNear: Uint8Array | null = null;
  if (biomeMask && !useDirectUrbanCheck) {
    const urbanSeed = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      if (biomeMask[k] === BiomeCell.Excluded && !input.waterMask[k] && !input.trustedMask[k]) {
        urbanSeed[k] = 1;
      }
    }
    urbanNear = dilateBinarySeparable(urbanSeed, size, urbanDilateRadius);
  }
  const ur2 = urbanDilateRadius * urbanDilateRadius;

  const vecMask = input.vectorWaterMask && input.vectorWaterMask.length === n
    ? input.vectorWaterMask
    : input.trustedMask;
  const hasHeights = Boolean(
    input.heights &&
    input.heightSize &&
    input.heights.length >= input.heightSize * input.heightSize
  );
  const heights = hasHeights ? input.heights! : null;
  const hSize = hasHeights ? input.heightSize! : 0;

  // Step 4: Score and accept/reject each isolated heuristic-only component.
  const components: WaterComponentMetrics[] = [];
  let keptCount = 0;
  let rejectedCount = 0;
  let keptComponents = 0;
  let rejectedComponents = 0;

  // Reuse orientation histogram arrays across components (18 bins = 10° per bin across [0°, 180°)).
  const BINS = 18;
  const hist = new Float32Array(BINS);
  const smoothHist = new Float32Array(BINS);

  for (let cIdx = 0; cIdx < isolatedComps.length; cIdx++) {
    const comp = isolatedComps[cIdx];
    const { cells, minX, maxX, minY, maxY } = comp;
    const area = cells.length;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const fillRatio = area / Math.max(1, bw * bh);

    // Padded local bbox for fast chamfer distance transform & local orientation gradients
    const lx0 = Math.max(0, minX - 1);
    const ly0 = Math.max(0, minY - 1);
    const lx1 = Math.min(size - 1, maxX + 1);
    const ly1 = Math.min(size - 1, maxY + 1);
    const lw = lx1 - lx0 + 1;
    const lh = ly1 - ly0 + 1;
    const ln = lw * lh;

    const localMask = new Uint8Array(ln);
    const dist = new Uint16Array(ln);
    const INF = 60000;

    dist.fill(INF);
    for (let i = 0; i < area; i++) {
      const idx = cells[i];
      const gx = (idx % size) - lx0;
      const gy = ((idx / size) | 0) - ly0;
      localMask[gy * lw + gx] = 1;
    }

    // Fast integer 3-4 Chamfer distance transform in local bbox (divide by 3 for pixel radius)
    for (let y = 0; y < lh; y++) {
      const row = y * lw;
      for (let x = 0; x < lw; x++) {
        const li = row + x;
        if (!localMask[li]) {
          dist[li] = 0;
          continue;
        }
        let d = INF;
        if (x > 0) {
          const v = dist[li - 1] + 3;
          if (v < d) d = v;
        }
        if (y > 0) {
          const v = dist[li - lw] + 3;
          if (v < d) d = v;
          if (x > 0) {
            const vd = dist[li - lw - 1] + 4;
            if (vd < d) d = vd;
          }
          if (x < lw - 1) {
            const vd = dist[li - lw + 1] + 4;
            if (vd < d) d = vd;
          }
        }
        dist[li] = d;
      }
    }
    for (let y = lh - 1; y >= 0; y--) {
      const row = y * lw;
      for (let x = lw - 1; x >= 0; x--) {
        const li = row + x;
        if (!localMask[li]) continue;
        let d = dist[li];
        if (x < lw - 1) {
          const v = dist[li + 1] + 3;
          if (v < d) d = v;
        }
        if (y < lh - 1) {
          const v = dist[li + lw] + 3;
          if (v < d) d = v;
          if (x < lw - 1) {
            const vd = dist[li + lw + 1] + 4;
            if (vd < d) d = vd;
          }
          if (x > 0) {
            const vd = dist[li + lw - 1] + 4;
            if (vd < d) d = vd;
          }
        }
        dist[li] = d;
      }
    }

    let wSum = 0;
    let wSqSum = 0;
    let maxWidth = 1;
    let urbanHits = 0;
    let elevSum = 0;
    let elevSqSum = 0;
    let meanX = 0;
    let meanY = 0;
    const hScale = heights && size > 1 ? (hSize - 1) / (size - 1) : 0;

    // Sample local width, urban overlap, elevation stats, and centroid
    const sampleElevs = heights ? new Float32Array(area) : null;
    for (let i = 0; i < area; i++) {
      const idx = cells[i];
      const px = idx % size;
      const py = (idx / size) | 0;
      const li = (py - ly0) * lw + (px - lx0);
      const wEst = Math.max(1, (dist[li] * 2) / 3 - 1);
      wSum += wEst;
      wSqSum += wEst * wEst;
      if (wEst > maxWidth) maxWidth = wEst;
      if (urbanNear) {
        if (urbanNear[idx]) urbanHits++;
      } else if (useDirectUrbanCheck && biomeMask) {
        const ux0 = px > urbanDilateRadius ? px - urbanDilateRadius : 0;
        const ux1 = px + urbanDilateRadius < size ? px + urbanDilateRadius : size - 1;
        const uy0 = py > urbanDilateRadius ? py - urbanDilateRadius : 0;
        const uy1 = py + urbanDilateRadius < size ? py + urbanDilateRadius : size - 1;
        outerU: for (let uy = uy0; uy <= uy1; uy++) {
          const dy = uy - py;
          const dy2 = dy * dy;
          const row = uy * size;
          for (let ux = ux0; ux <= ux1; ux++) {
            const dx = ux - px;
            const ui = row + ux;
            if (
              dx * dx + dy2 <= ur2 &&
              biomeMask[ui] === BiomeCell.Excluded &&
              !input.waterMask[ui] &&
              !input.trustedMask[ui]
            ) {
              urbanHits++;
              break outerU;
            }
          }
        }
      }
      meanX += px;
      meanY += py;

      if (heights && sampleElevs) {
        const hx = Math.min(hSize - 1, Math.max(0, Math.round(px * hScale)));
        const hy = Math.min(hSize - 1, Math.max(0, Math.round(py * hScale)));
        const h = heights[hy * hSize + hx];
        sampleElevs[i] = h;
        elevSum += h;
        elevSqSum += h * h;
      }
    }

    const meanWidth = wSum / area;
    const widthVariance = Math.max(0, wSqSum / area - meanWidth * meanWidth);
    const urbanOverlap = urbanNear ? urbanHits / area : 0;
    const elevMean = heights ? elevSum / area : 0;
    const elevVariance = heights ? Math.max(0, elevSqSum / area - elevMean * elevMean) : 0;

    // Orientation histogram + 4-fold Fourier harmonic for rotation-invariant two-axis rectilinearity.
    // Smooth local occupancy gradients cancel 1px stair-stepping on rotated street grids (e.g. 20°).
    hist.fill(0);
    let totalWeight = 0;
    let cos4 = 0;
    let sin4 = 0;
    for (let i = 0; i < area; i++) {
      const idx = cells[i];
      const gx = (idx % size) - lx0;
      const gy = ((idx / size) | 0) - ly0;
      if (gx <= 0 || gx >= lw - 1 || gy <= 0 || gy >= lh - 1) continue;
      const li = gy * lw + gx;

      const tl = localMask[li - lw - 1];
      const tc = localMask[li - lw];
      const tr = localMask[li - lw + 1];
      const ml = localMask[li - 1];
      const mr = localMask[li + 1];
      const bl = localMask[li + lw - 1];
      const bc = localMask[li + lw];
      const br = localMask[li + lw + 1];

      let dx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      let dy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      // Fold in outer ring when inside padded local bounds to suppress diagonal stair-steps.
      if (gx >= 2 && gx <= lw - 3 && gy >= 2 && gy <= lh - 3) {
        const l2 = li - 2 * lw;
        const r2 = li + 2 * lw;
        dx += (localMask[li + 2 - lw] + 2 * localMask[li + 2] + localMask[li + 2 + lw])
          - (localMask[li - 2 - lw] + 2 * localMask[li - 2] + localMask[li - 2 + lw]);
        dy += (localMask[r2 - 1] + 2 * localMask[r2] + localMask[r2 + 1])
          - (localMask[l2 - 1] + 2 * localMask[l2] + localMask[l2 + 1]);
      }

      const mag = Math.hypot(dx, dy);
      if (mag < 0.5) continue;

      let ang = Math.atan2(dy, dx);
      if (ang < 0) ang += Math.PI;
      if (ang >= Math.PI) ang -= Math.PI;
      const bin = Math.min(BINS - 1, Math.floor((ang / Math.PI) * BINS));
      hist[bin] += mag;
      totalWeight += mag;
      const a4 = 4 * ang;
      cos4 += mag * Math.cos(a4);
      sin4 += mag * Math.sin(a4);
    }

    let rectilinearity = 0;
    if (totalWeight > 1e-3) {
      // Wide circular smoothing [0.15, 0.2, 0.3, 0.2, 0.15] so rotated peaks don't split across bins.
      for (let b = 0; b < BINS; b++) {
        const m2 = hist[(b + BINS - 2) % BINS];
        const m1 = hist[(b + BINS - 1) % BINS];
        const p1 = hist[(b + 1) % BINS];
        const p2 = hist[(b + 2) % BINS];
        smoothHist[b] = 0.15 * m2 + 0.2 * m1 + 0.3 * hist[b] + 0.2 * p1 + 0.15 * p2;
      }
      const halfBins = BINS >> 1;
      let bestScore = 0;
      let bestBalance = 0;
      for (let b = 0; b < halfBins; b++) {
        const a = smoothHist[b] + smoothHist[(b + 1) % BINS] * 0.5 + smoothHist[(b + BINS - 1) % BINS] * 0.5;
        const c = smoothHist[b + halfBins] + smoothHist[(b + halfBins + 1) % BINS] * 0.5 + smoothHist[(b + halfBins + BINS - 1) % BINS] * 0.5;
        const conc = Math.min(1, (a + c) / totalWeight);
        const maxAC = Math.max(a, c);
        const orthBalance = maxAC > 1e-6 ? Math.min(a, c) / maxAC : 0;
        const s = conc * (0.12 + 0.88 * Math.min(1, orthBalance * 1.8));
        if (s > bestScore) bestScore = s;
        if (orthBalance > bestBalance) bestBalance = orthBalance;
      }
      // Combine with 4-fold Fourier harmonic gated by orthogonal-pair balance
      // so single-axis straight rivers stay low while perpendicular grids at any angle score high.
      const harmonic4 = (Math.hypot(cos4, sin4) / totalWeight) * Math.min(1, bestBalance * 2.0);
      rectilinearity = Math.min(1, Math.max(bestScore, harmonic4 * 0.92));
    }

    // Longitudinal elevation monotonicity along principal axis
    let downhillMonotonicity = 1.0;
    if (sampleElevs && elevVariance > 0.0625 && area >= 6) {
      meanX /= area;
      meanY /= area;
      let covXX = 0;
      let covXY = 0;
      let covYY = 0;
      for (let i = 0; i < area; i++) {
        const idx = cells[i];
        const dx = (idx % size) - meanX;
        const dy = ((idx / size) | 0) - meanY;
        covXX += dx * dx;
        covXY += dx * dy;
        covYY += dy * dy;
      }
      const theta = 0.5 * Math.atan2(2 * covXY, covXX - covYY);
      const ax = Math.cos(theta);
      const ay = Math.sin(theta);

      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = 0; i < area; i++) {
        const idx = cells[i];
        const p = ((idx % size) - meanX) * ax + (((idx / size) | 0) - meanY) * ay;
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
      const span = Math.max(1e-3, maxP - minP);
      const SLICES = 8;
      const sliceSum = new Float32Array(SLICES);
      const sliceCnt = new Uint32Array(SLICES);
      for (let i = 0; i < area; i++) {
        const idx = cells[i];
        const p = ((idx % size) - meanX) * ax + (((idx / size) | 0) - meanY) * ay;
        const si = Math.min(SLICES - 1, Math.floor(((p - minP) / span) * SLICES));
        sliceSum[si] += sampleElevs[i];
        sliceCnt[si]++;
      }
      const sliceMean: number[] = [];
      for (let s = 0; s < SLICES; s++) {
        if (sliceCnt[s] > 0) sliceMean.push(sliceSum[s] / sliceCnt[s]);
      }
      if (sliceMean.length >= 2) {
        if (sliceMean[0] < sliceMean[sliceMean.length - 1]) sliceMean.reverse();
        let good = 0;
        const steps = sliceMean.length - 1;
        for (let s = 0; s < steps; s++) {
          if (sliceMean[s + 1] <= sliceMean[s] + 0.2) good++;
        }
        downhillMonotonicity = good / steps;
      }
    }

    // Proximity to vector/trusted water within expanded bbox (max 36px)
    const vectorProximity = trustedCount > 0
      ? computeVectorProximity(vecMask, size, minX, maxX, minY, maxY, 36)
      : 0;

    const partial: Omit<WaterComponentMetrics, 'score' | 'kept'> = {
      area,
      bboxWidth: bw,
      bboxHeight: bh,
      fillRatio,
      meanWidth,
      maxWidth,
      widthVariance,
      rectilinearity,
      urbanOverlap,
      elevVariance,
      downhillMonotonicity,
      vectorProximity,
    };

    const score = computeWaterComponentScore(partial);
    const kept = score >= WATER_VALIDATOR_WEIGHTS.threshold;

    components.push({ ...partial, score, kept });
    if (kept) {
      keptComponents++;
      keptCount += area;
      for (let i = 0; i < area; i++) {
        const ci = cells[i];
        outWater[ci] = 1;
        originMask[ci] = WaterOrigin.ValidatedKept;
      }
    } else {
      rejectedComponents++;
      rejectedCount += area;
      for (let i = 0; i < area; i++) {
        const ci = cells[i];
        outWater[ci] = 0;
        originMask[ci] = WaterOrigin.ValidatedRejected;
      }
    }
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    waterMask: outWater,
    originMask,
    counts: {
      trusted: trustedCount,
      connected: connectedCount,
      kept: keptCount,
      rejected: rejectedCount,
      reviewedComponents: isolatedComps.length,
      keptComponents,
      rejectedComponents,
    },
    components,
    elapsedMs: t1 - t0,
  };
}

function computeVectorProximity(
  vecMask: Uint8Array,
  size: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  maxDist: number
): number {
  const x0 = Math.max(0, minX - maxDist);
  const x1 = Math.min(size - 1, maxX + maxDist);
  const y0 = Math.max(0, minY - maxDist);
  const y1 = Math.min(size - 1, maxY + maxDist);
  let bestD2 = maxDist * maxDist + 1;
  const maxD2 = maxDist * maxDist;

  // Coarse-stride scan (step 2) keeps cost negligible even on large bboxes
  for (let y = y0; y <= y1; y += 2) {
    const row = y * size;
    const dy = y < minY ? minY - y : y > maxY ? y - maxY : 0;
    const dy2 = dy * dy;
    if (dy2 >= bestD2) continue;
    for (let x = x0; x <= x1; x += 2) {
      if (!vecMask[row + x]) continue;
      const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
      const d2 = dx * dx + dy2;
      if (d2 < bestD2) {
        bestD2 = d2;
        if (bestD2 <= 16) return 1.0;
      }
    }
  }
  if (bestD2 > maxD2) return 0;
  const dist = Math.sqrt(bestD2);
  return Math.max(0, Math.min(1, 1 - (dist - 4) / (maxDist - 4)));
}

function dilateBinarySeparable(src: Uint8Array, size: number, radius: number): Uint8Array {
  const n = size * size;
  const tmp = new Uint8Array(n);
  const out = new Uint8Array(n);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let run = 0;
    const initEnd = Math.min(size - 1, radius);
    for (let x = 0; x <= initEnd; x++) if (src[row + x] > 0) run++;
    for (let x = 0; x < size; x++) {
      tmp[row + x] = run > 0 ? 1 : 0;
      const rem = x - radius;
      const add = x + radius + 1;
      if (rem >= 0 && src[row + rem] > 0) run--;
      if (add < size && src[row + add] > 0) run++;
    }
  }
  for (let x = 0; x < size; x++) {
    let run = 0;
    const initEnd = Math.min(size - 1, radius);
    for (let y = 0; y <= initEnd; y++) if (tmp[y * size + x] > 0) run++;
    for (let y = 0; y < size; y++) {
      out[y * size + x] = run > 0 ? 1 : 0;
      const rem = y - radius;
      const add = y + radius + 1;
      if (rem >= 0 && tmp[rem * size + x] > 0) run--;
      if (add < size && tmp[add * size + x] > 0) run++;
    }
  }
  return out;
}
