import { bicubicH, clamp, TILE_RES } from './math';
import { MASK_SIZE } from './vegetationRules';
import { computeExactEuclideanDistanceSq, WATER_SDF_HALF_BAND_M } from './waterMask';

export interface OceanBounds2D {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export const DEM_WATER_COASTAL_SEA = 2;

export interface OceanDataChunkInput {
  x: number;
  y: number;
  H: Float32Array;
  demWater?: Uint8Array | null;
  /** Compact binary CoastalSea grid (`TILE_RES * TILE_RES`, 1 = CoastalSea) for worker transfer. */
  demSea?: Uint8Array | null;
  oceanMask?: Uint8Array | null;
  waterMask?: Uint8Array | null;
  /** Single-channel R bytes (`MASK_SIZE * MASK_SIZE`) from `buildSmoothWaterTextureData` (`128` = exact shore). */
  waterSdf?: Uint8Array | null;
  /** Full RGBA buffer (`MASK_SIZE * MASK_SIZE * 4`) from `buildSmoothWaterTextureData`, if already on caller. */
  smoothWaterRgba?: Uint8Array | null;
  /** 0 = sample waterSdf/masks, 1 = chunk is 100% dry, 2 = chunk is 100% water. */
  waterState?: 0 | 1 | 2;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Pure CPU computation of the ocean height, smooth shore distance, and continuous shoreline coverage atlas (`texSize x texSize` Float32 RGBA).
 *
 * Channels:
 *   R = terrain / carved bathymetric elevation in meters
 *   G = isotropic shore proximity (`1` at shoreline -> `0` at >= 480m offshore)
 *   B = continuous signed shoreline coverage (`0` dry .. `0.5` shoreline .. `1` open water), shared with `buildSmoothWaterTextureData`
 *   A = hasData (`1` inside loaded chunks, `0` outside)
 */
export function computeOceanDataBuffer(
  bounds: OceanBounds2D,
  chunks: ReadonlyArray<OceanDataChunkInput>,
  tx0: number,
  ty0: number,
  cs: number,
  texSize: number,
  outBuf?: Float32Array
): Float32Array {
  const n = texSize * texSize;
  const data = outBuf && outBuf.length === n * 4 ? outBuf : new Float32Array(n * 4);
  const seaCov = new Float32Array(n);
  const hasSmoothSdf = new Uint8Array(n);
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
  const cellM = Math.max(spanX, spanZ) / Math.max(1, texSize);

  // Outside loaded chunks: deep open ocean (`hasData = 0`, `seaCov = 1`)
  for (let k = 0; k < n; k++) {
    const k4 = k * 4;
    data[k4] = -18.0;
    data[k4 + 1] = 0.0;
    data[k4 + 2] = 0.0;
    data[k4 + 3] = 0.0;
    seaCov[k] = 1.0;
  }

  for (let ci = 0; ci < chunks.length; ci++) {
    const c = chunks[ci];
    const cox = (c.x - tx0) * cs;
    const coz = (c.y - ty0) * cs;
    if (cox + cs <= bounds.minX || cox >= bounds.maxX || coz + cs <= bounds.minZ || coz >= bounds.maxZ) {
      continue;
    }

    const txStart = Math.max(0, Math.floor(((cox - bounds.minX) / spanX) * texSize - 0.5));
    const txEnd = Math.min(texSize - 1, Math.ceil(((cox + cs - bounds.minX) / spanX) * texSize - 0.5));
    const tzStart = Math.max(0, Math.floor(((coz - bounds.minZ) / spanZ) * texSize - 0.5));
    const tzEnd = Math.min(texSize - 1, Math.ceil(((coz + cs - bounds.minZ) / spanZ) * texSize - 0.5));

    const chunkHasSmooth = Boolean(c.waterSdf || c.smoothWaterRgba || c.waterState === 1 || c.waterState === 2);
    const sdfBytes = c.waterSdf ?? null;
    const rgbaBytes = !sdfBytes ? (c.smoothWaterRgba ?? null) : null;

    for (let ty = tzStart; ty <= tzEnd; ty++) {
      const wz = bounds.minZ + ((ty + 0.5) / texSize) * spanZ;
      const v = clamp((wz - coz) / cs, 0, 1);
      const dv = v * (TILE_RES - 1);
      const dv0 = Math.min(TILE_RES - 1, dv | 0);
      const dv1 = Math.min(TILE_RES - 1, dv0 + 1);
      const dfy = dv - dv0;
      const dRow0 = dv0 * TILE_RES;
      const dRow1 = dv1 * TILE_RES;

      const mv = v * (MASK_SIZE - 1);
      const mv0 = Math.min(MASK_SIZE - 1, mv | 0);
      const mv1 = Math.min(MASK_SIZE - 1, mv0 + 1);
      const mfy = mv - mv0;
      const mRow0 = mv0 * MASK_SIZE;
      const mRow1 = mv1 * MASK_SIZE;

      for (let tx = txStart; tx <= txEnd; tx++) {
        const wx = bounds.minX + ((tx + 0.5) / texSize) * spanX;
        const u = clamp((wx - cox) / cs, 0, 1);
        const du = u * (TILE_RES - 1);
        const du0 = Math.min(TILE_RES - 1, du | 0);
        const du1 = Math.min(TILE_RES - 1, du0 + 1);
        const dfx = du - du0;

        const h = bicubicH(c.H, du, dv);

        // Smooth bilinear DEM CoastalSea coverage (never nearest-neighbor)
        let demSeaCov = 0;
        if (c.demSea) {
          const s00 = c.demSea[dRow0 + du0];
          const s10 = c.demSea[dRow0 + du1];
          const s01 = c.demSea[dRow1 + du0];
          const s11 = c.demSea[dRow1 + du1];
          demSeaCov = (s00 * (1 - dfx) + s10 * dfx) * (1 - dfy) + (s01 * (1 - dfx) + s11 * dfx) * dfy;
        } else if (c.demWater) {
          const s00 = c.demWater[dRow0 + du0] === DEM_WATER_COASTAL_SEA ? 1 : 0;
          const s10 = c.demWater[dRow0 + du1] === DEM_WATER_COASTAL_SEA ? 1 : 0;
          const s01 = c.demWater[dRow1 + du0] === DEM_WATER_COASTAL_SEA ? 1 : 0;
          const s11 = c.demWater[dRow1 + du1] === DEM_WATER_COASTAL_SEA ? 1 : 0;
          demSeaCov = (s00 * (1 - dfx) + s10 * dfx) * (1 - dfy) + (s01 * (1 - dfx) + s11 * dfx) * dfy;
        } else if (h >= -15) {
          demSeaCov = clamp((0.35 - h) / 0.30, 0, 1);
        }

        const mu = u * (MASK_SIZE - 1);
        const mu0 = Math.min(MASK_SIZE - 1, mu | 0);
        const mu1 = Math.min(MASK_SIZE - 1, mu0 + 1);
        const mfx = mu - mu0;

        const m00 = mRow0 + mu0;
        const m10 = mRow0 + mu1;
        const m01 = mRow1 + mu0;
        const m11 = mRow1 + mu1;
        const mw00 = (1 - mfx) * (1 - mfy);
        const mw10 = mfx * (1 - mfy);
        const mw01 = (1 - mfx) * mfy;
        const mw11 = mfx * mfy;

        let oceanPoly = 0;
        if (c.oceanMask) {
          oceanPoly =
            c.oceanMask[m00] * mw00 +
            c.oceanMask[m10] * mw10 +
            c.oceanMask[m01] * mw01 +
            c.oceanMask[m11] * mw11;
        }

        let waterPoly = 0;
        if (c.waterMask) {
          waterPoly =
            c.waterMask[m00] * mw00 +
            c.waterMask[m10] * mw10 +
            c.waterMask[m01] * mw01 +
            c.waterMask[m11] * mw11;
        }

        let cov = 0;
        let usedSmooth = false;
        if (chunkHasSmooth) {
          let rawSdf01 = 0;
          if (c.waterState === 1) {
            rawSdf01 = 0;
          } else if (c.waterState === 2) {
            rawSdf01 = 1;
          } else if (sdfBytes) {
            rawSdf01 =
              (sdfBytes[m00] * mw00 +
                sdfBytes[m10] * mw10 +
                sdfBytes[m01] * mw01 +
                sdfBytes[m11] * mw11) /
              255;
          } else if (rgbaBytes) {
            rawSdf01 =
              (rgbaBytes[m00 * 4] * mw00 +
                rgbaBytes[m10 * 4] * mw10 +
                rgbaBytes[m01 * 4] * mw01 +
                rgbaBytes[m11 * 4] * mw11) /
              255;
          }

          // Gate by coastal/sea context so elevated inland lakes/ponds never leak into sea-level ocean
          const elevGate = h >= -20 ? clamp((1.05 - h) / 0.55, 0, 1) : 0;
          const seaGate = Math.max(oceanPoly, demSeaCov, elevGate);
          cov = rawSdf01 * seaGate;
          usedSmooth = seaGate >= 0.99;
        } else {
          const harborGate = h >= -15 ? clamp((0.68 - h) / 0.36, 0, 1) : 0;
          cov = Math.max(oceanPoly, waterPoly * harborGate, demSeaCov);
        }

        const k = ty * texSize + tx;
        const k4 = k * 4;
        data[k4] = h;
        data[k4 + 2] = cov;
        data[k4 + 3] = 1.0;
        seaCov[k] = cov;
        hasSmoothSdf[k] = usedSmooth ? 1 : 0;
      }
    }
  }

  // Exact isotropic 2D Euclidean distance transform (zero chamfer octagon artifacts)
  const dryIsZero = new Uint8Array(n);
  const seaIsZero = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    if (seaCov[k] >= 0.5) {
      seaIsZero[k] = 1;
    } else {
      dryIsZero[k] = 1;
    }
  }

  const distInSq = computeExactEuclideanDistanceSq(dryIsZero, texSize);
  const distOutSq = computeExactEuclideanDistanceSq(seaIsZero, texSize);

  const sdfM = new Float32Array(n);
  const invBandM = 2 * WATER_SDF_HALF_BAND_M;
  for (let k = 0; k < n; k++) {
    const rawSdf =
      seaIsZero[k] > 0
        ? (Math.sqrt(distInSq[k]) - 0.5) * cellM
        : -(Math.sqrt(distOutSq[k]) - 0.5) * cellM;

    if (Math.abs(rawSdf) < cellM * 1.45 && seaCov[k] > 0.01 && seaCov[k] < 0.99) {
      const subSdf = hasSmoothSdf[k]
        ? (seaCov[k] - 0.5) * invBandM
        : (seaCov[k] - 0.5) * cellM * 1.1;
      const blend = 1 - clamp(Math.abs(rawSdf) / (cellM * 1.45), 0, 1);
      sdfM[k] = rawSdf * (1 - blend * 0.75) + clamp(subSdf, -cellM * 1.5, cellM * 1.5) * (blend * 0.75);
    } else {
      sdfM[k] = rawSdf;
    }
  }

  // Two passes of separable [0.25, 0.5, 0.25] smoothing to eliminate diagonal shore & corner stepping
  const tmpSdf = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < texSize; y++) {
      const row = y * texSize;
      for (let x = 0; x < texSize; x++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < texSize - 1 ? x + 1 : texSize - 1;
        tmpSdf[row + x] = 0.25 * sdfM[row + xm] + 0.5 * sdfM[row + x] + 0.25 * sdfM[row + xp];
      }
    }
    for (let y = 0; y < texSize; y++) {
      const ym = y > 0 ? y - 1 : 0;
      const yp = y < texSize - 1 ? y + 1 : texSize - 1;
      const row = y * texSize;
      for (let x = 0; x < texSize; x++) {
        sdfM[row + x] = 0.25 * tmpSdf[ym * texSize + x] + 0.5 * tmpSdf[row + x] + 0.25 * tmpSdf[yp * texSize + x];
      }
    }
  }

  const maxShoreDistM = 480;
  const fallbackHalfBand = Math.max(cellM * 0.75, 14);
  const invFallbackSpan = 1 / (2 * fallbackHalfBand);

  for (let k = 0; k < n; k++) {
    const k4 = k * 4;
    if (data[k4 + 3] < 0.5) {
      data[k4 + 1] = 0.0;
      data[k4 + 2] = 0.0;
      continue;
    }

    const sM = sdfM[k];
    const distOffshoreM = sM > 0 ? sM : 0;
    data[k4 + 1] = clamp(1 - distOffshoreM / maxShoreDistM, 0, 1);

    const smoothCov = clamp(0.5 + sM * invFallbackSpan, 0, 1);
    const covOut = hasSmoothSdf[k]
      ? seaCov[k] * 0.65 + smoothCov * 0.35
      : smoothCov;
    data[k4 + 2] = covOut;

    const h = data[k4];
    if (h <= 0.65 && h >= -1.5) {
      const shoreWeight = smoothstep01(0.32, 0.78, covOut);
      if (shoreWeight > 0) {
        const bathyDepth = clamp(0.18 + distOffshoreM * 0.055, 0.18, 22.0);
        const targetBed = -bathyDepth;
        data[k4] = Math.min(h, h + (targetBed - h) * shoreWeight);
      }
    }
  }

  return data;
}
