import * as THREE from 'three';
import { bicubicH, clamp, TILE_RES } from './math';
import { MASK_SIZE } from './vegetationRules';

export interface LatLonPoint {
  lat: number;
  lon: number;
}

export type Point2D = [number, number];

export interface BBox2D {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface WaterWidthConfig {
  /** Default physical channel widths in meters by OSM waterway tag. */
  defaults: Record<string, number>;
  /** Minimum baseline half-width (meters) used for exclusion regardless of visual ribbon tweaks. */
  exclusionMinHalfWidths: Record<string, number>;
  /** Independent safety margin (meters) added outside channel half-width for no-vegetation exclusion. */
  exclusionSafetyMarginM: number;
  /** Minimum distance (meters) from water edge required for trees. */
  treeBankSetbackM: number;
  /** Bank-edge riparian zone (meters) where shrubs/reeds/grass are permitted. */
  shorelineBandM: number;
  /** Clamp bounds for parsed OSM `width` tags. */
  minWidthM: number;
  maxWidthM: number;
}

export const WATER_WIDTH_CONFIG: WaterWidthConfig = {
  defaults: {
    river: 25,
    canal: 12,
    stream: 3,
    creek: 3,
    brook: 2.5,
    ditch: 1.5,
    drain: 1.5,
    tidal_channel: 12,
    riverbank: 25,
  },
  exclusionMinHalfWidths: {
    river: 12.5,
    canal: 6.0,
    stream: 1.5,
    creek: 1.5,
    brook: 1.25,
    ditch: 0.75,
    drain: 0.75,
    tidal_channel: 6.0,
    riverbank: 12.5,
  },
  exclusionSafetyMarginM: 1.5,
  treeBankSetbackM: 2.0,
  shorelineBandM: 3.5,
  minWidthM: 0.75,
  maxWidthM: 250,
};

export interface OsmElementLike {
  id: number;
  type: string;
  tags?: Record<string, string>;
  geometry?: LatLonPoint[];
  members?: Array<{
    type: string;
    ref: number;
    role: string;
    geometry?: LatLonPoint[];
  }>;
}

export interface WaterPolygon {
  osmKey: string;
  tags: Record<string, string>;
  outer: Point2D[];
  holes: Point2D[][];
  bbox: BBox2D;
  waterLevel: number | null;
}

export interface WaterwaySample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  y: number;
  bedY: number;
}

export interface WaterwayFeature {
  osmKey: string;
  waterwayType: string;
  channelWidthM: number;
  exclusionHalfWidthM: number;
  points: Point2D[];
  bbox: BBox2D;
  samples?: WaterwaySample[];
}

export interface WaterMaterialUniforms {
  uTime: { value: number };
  uWindSpeed: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uRainFactor: { value: number };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uStarVis: { value: number };
  uWaterNormalTex: { value: THREE.DataTexture };
}

export interface OceanUniforms {
  uTime: { value: number };
  uWindSpeed: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uRainFactor: { value: number };
  uShaderQuality: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunGlow: { value: THREE.Color };
  uSunDirectVis: { value: number };
  uMoonDir: { value: THREE.Vector3 };
  uMoonLightColor: { value: THREE.Color };
  uMoonLightFactor: { value: number };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uStarVis: { value: number };
  uWaterNormalTex: { value: THREE.DataTexture };
  uOceanDataTex: { value: THREE.DataTexture };
  uOceanBounds: { value: THREE.Vector4 };
  uOceanHasMask: { value: number };
  uOceanTexSize: { value: number };
  uCloudShadowMap: { value: THREE.Texture };
  uShadowCenterXZ: { value: THREE.Vector2 };
  uShadowSpanM: { value: number };
  uCloudCover: { value: number };
  uCloudShadowStrength: { value: number };
  uCloudBaseY: { value: number };
  uCloudTopY: { value: number };
  uZoomScale: { value: number };
}

/**
 * Parses an OSM `width` or `est_width` tag (e.g., "12", "12 m", "3.5", "12,5m", "10 ft") into meters.
 */
export function parseOsmWidthTag(raw?: string | null, config: WaterWidthConfig = WATER_WIDTH_CONFIG): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase().replace(',', '.');
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*(m|meter|meters|metre|metres|ft|feet|'|km)?$/.exec(normalized);
  if (!match) return null;
  let val = Number.parseFloat(match[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = match[2];
  if (unit === 'ft' || unit === 'feet' || unit === "'") val *= 0.3048;
  else if (unit === 'km') val *= 1000;
  return clamp(val, config.minWidthM, config.maxWidthM);
}

/**
 * Resolves realistic waterway channel width (meters) from OSM tags + WATER_WIDTH_CONFIG.
 */
export function resolveWaterwayWidth(
  tags?: Record<string, string>,
  config: WaterWidthConfig = WATER_WIDTH_CONFIG
): number {
  const parsed = parseOsmWidthTag(tags?.width, config) ?? parseOsmWidthTag(tags?.est_width, config);
  if (parsed !== null) return parsed;
  const kind = tags?.waterway?.toLowerCase() ?? '';
  return config.defaults[kind] ?? config.defaults.stream ?? 3;
}

/**
 * Computes plant-exclusion half-width independently of any visual ribbon narrowing.
 */
export function getWaterwayExclusionHalfWidth(
  channelWidthM: number,
  waterwayType: string,
  config: WaterWidthConfig = WATER_WIDTH_CONFIG
): number {
  const floorHalf = config.exclusionMinHalfWidths[waterwayType.toLowerCase()] ?? 1.5;
  return Math.max(channelWidthM * 0.5, floorHalf) + config.exclusionSafetyMarginM;
}

export function computeRingBBox(ring: ReadonlyArray<Point2D>): BBox2D {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const x = ring[i][0];
    const z = ring[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

export function bboxOverlaps(a: BBox2D, b: BBox2D, pad = 0): boolean {
  return (
    a.maxX + pad >= b.minX &&
    a.minX - pad <= b.maxX &&
    a.maxZ + pad >= b.minZ &&
    a.minZ - pad <= b.maxZ
  );
}

/**
 * Signed 2D shoelace area (> 0 for CCW, < 0 for CW).
 */
export function signedPolygonArea(ring: ReadonlyArray<Point2D>): number {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % n];
    sum += x0 * y1 - x1 * y0;
  }
  return sum * 0.5;
}

function dedupeRing(pts: ReadonlyArray<Point2D>, eps = 1e-4): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > eps) {
      out.push([p[0], p[1]]);
    }
  }
  if (
    out.length > 2 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps
  ) {
    out.pop();
  }
  return out;
}

/**
 * Stitches open and closed OSM way segments end-to-end into closed polygon rings.
 * Handles reversed segment ordering and duplicate endpoints cleanly.
 */
export function stitchWaySegments(
  segments: ReadonlyArray<ReadonlyArray<Point2D>>,
  tolerance = 0.5
): Point2D[][] {
  const rings: Point2D[][] = [];
  const open: Point2D[][] = [];
  const tolSq = tolerance * tolerance;

  for (const raw of segments) {
    if (raw.length < 2) continue;
    const cleaned: Point2D[] = [];
    for (let i = 0; i < raw.length; i++) {
      const pt = raw[i];
      if (!cleaned.length || Math.hypot(pt[0] - cleaned[cleaned.length - 1][0], pt[1] - cleaned[cleaned.length - 1][1]) > 1e-5) {
        cleaned.push([pt[0], pt[1]]);
      }
    }
    if (cleaned.length < 2) continue;
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    const d2 = (first[0] - last[0]) ** 2 + (first[1] - last[1]) ** 2;
    if (cleaned.length >= 4 && d2 <= tolSq) {
      const ring = dedupeRing(cleaned, 1e-4);
      if (ring.length >= 3 && Math.abs(signedPolygonArea(ring)) > 1e-4) rings.push(ring);
    } else {
      open.push(cleaned);
    }
  }

  const used = new Uint8Array(open.length);
  for (let startIdx = 0; startIdx < open.length; startIdx++) {
    if (used[startIdx]) continue;
    used[startIdx] = 1;
    let chain = open[startIdx].slice();

    let extended = true;
    while (extended) {
      extended = false;
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (chain.length >= 4 && (head[0] - tail[0]) ** 2 + (head[1] - tail[1]) ** 2 <= tolSq) {
        break;
      }

      let bestIdx = -1;
      let bestDistSq = tolSq;
      let attachAtTail = true;
      let reverseSeg = false;

      for (let i = 0; i < open.length; i++) {
        if (used[i]) continue;
        const seg = open[i];
        const s0 = seg[0];
        const s1 = seg[seg.length - 1];

        const dTailStart = (tail[0] - s0[0]) ** 2 + (tail[1] - s0[1]) ** 2;
        if (dTailStart <= bestDistSq) {
          bestDistSq = dTailStart;
          bestIdx = i;
          attachAtTail = true;
          reverseSeg = false;
        }
        const dTailEnd = (tail[0] - s1[0]) ** 2 + (tail[1] - s1[1]) ** 2;
        if (dTailEnd <= bestDistSq) {
          bestDistSq = dTailEnd;
          bestIdx = i;
          attachAtTail = true;
          reverseSeg = true;
        }
        const dHeadEnd = (head[0] - s1[0]) ** 2 + (head[1] - s1[1]) ** 2;
        if (dHeadEnd <= bestDistSq) {
          bestDistSq = dHeadEnd;
          bestIdx = i;
          attachAtTail = false;
          reverseSeg = false;
        }
        const dHeadStart = (head[0] - s0[0]) ** 2 + (head[1] - s0[1]) ** 2;
        if (dHeadStart <= bestDistSq) {
          bestDistSq = dHeadStart;
          bestIdx = i;
          attachAtTail = false;
          reverseSeg = true;
        }
      }

      if (bestIdx !== -1) {
        used[bestIdx] = 1;
        const seg = reverseSeg ? open[bestIdx].slice().reverse() : open[bestIdx];
        if (attachAtTail) {
          chain.push(...seg.slice(1));
        } else {
          chain = [...seg.slice(0, -1), ...chain];
        }
        extended = true;
      }
    }

    const ring = dedupeRing(chain, 1e-4);
    const head = chain[0];
    const tail = chain[chain.length - 1];
    const closedEnough = (head[0] - tail[0]) ** 2 + (head[1] - tail[1]) ** 2 <= tolSq * 16;
    if (ring.length >= 3 && closedEnough && Math.abs(signedPolygonArea(ring)) > 1e-4) {
      rings.push(ring);
    }
  }

  return rings;
}

export function pointInRing(x: number, z: number, ring: ReadonlyArray<Point2D>): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInPolygonWithHoles(x: number, z: number, poly: Pick<WaterPolygon, 'outer' | 'holes' | 'bbox'>): boolean {
  if (x < poly.bbox.minX || x > poly.bbox.maxX || z < poly.bbox.minZ || z > poly.bbox.maxZ) {
    return false;
  }
  if (!pointInRing(x, z, poly.outer)) return false;
  for (let h = 0; h < poly.holes.length; h++) {
    if (pointInRing(x, z, poly.holes[h])) return false;
  }
  return true;
}

export function distSqPointToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq <= 1e-12) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
  const cx = ax + t * dx;
  const cz = az + t * dz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

export function distanceToPolyline(x: number, z: number, pts: ReadonlyArray<Point2D>): number {
  let minSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d2 = distSqPointToSegment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d2 < minSq) minSq = d2;
  }
  return Math.sqrt(minSq);
}

export function distanceToRingEdges(x: number, z: number, ring: ReadonlyArray<Point2D>): number {
  let minSq = Infinity;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const d2 = distSqPointToSegment(x, z, a[0], a[1], b[0], b[1]);
    if (d2 < minSq) minSq = d2;
  }
  return Math.sqrt(minSq);
}

export function distanceToPolygonBoundary(
  x: number,
  z: number,
  poly: Pick<WaterPolygon, 'outer' | 'holes'>
): number {
  let minD = distanceToRingEdges(x, z, poly.outer);
  for (let h = 0; h < poly.holes.length; h++) {
    const d = distanceToRingEdges(x, z, poly.holes[h]);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Extracts OSM water polygons (both closed `way` polygons and `relation` multipolygons with islands/holes)
 * in projected world XZ coordinates.
 */
export function buildWaterPolygonsFromOsmElement(
  el: OsmElementLike,
  project: (lat: number, lon: number) => Point2D
): WaterPolygon[] {
  const t = el.tags || {};
  const isWaterPoly =
    t.natural === 'water' ||
    t.waterway === 'riverbank' ||
    t.landuse === 'reservoir' ||
    t.landuse === 'basin';
  if (!isWaterPoly) return [];

  if (el.type === 'way') {
    if (!el.geometry || el.geometry.length < 3) return [];
    const ring = dedupeRing(el.geometry.map((g) => project(g.lat, g.lon)), 0.05);
    if (ring.length < 3 || Math.abs(signedPolygonArea(ring)) < 1) return [];
    return [
      {
        osmKey: `way:${el.id}`,
        tags: t,
        outer: ring,
        holes: [],
        bbox: computeRingBBox(ring),
        waterLevel: null,
      },
    ];
  }

  if (el.type === 'relation' && Array.isArray(el.members)) {
    const outerSegs: Point2D[][] = [];
    const innerSegs: Point2D[][] = [];
    for (const m of el.members) {
      if (m.type !== 'way' || !m.geometry || m.geometry.length < 2) continue;
      const pts = m.geometry.map((g) => project(g.lat, g.lon));
      if (m.role === 'inner') innerSegs.push(pts);
      else if (m.role === 'outer' || m.role === '') outerSegs.push(pts);
    }

    const outerRings = stitchWaySegments(outerSegs, 1.5);
    if (!outerRings.length) return [];
    const innerRings = stitchWaySegments(innerSegs, 1.5);

    const outersWithArea = outerRings
      .map((ring) => ({
        ring,
        area: Math.abs(signedPolygonArea(ring)),
        bbox: computeRingBBox(ring),
        holes: [] as Point2D[][],
      }))
      .sort((a, b) => a.area - b.area);

    for (const hole of innerRings) {
      const sample = hole[0];
      for (const candidate of outersWithArea) {
        if (
          sample[0] >= candidate.bbox.minX &&
          sample[0] <= candidate.bbox.maxX &&
          sample[1] >= candidate.bbox.minZ &&
          sample[1] <= candidate.bbox.maxZ &&
          pointInRing(sample[0], sample[1], candidate.ring)
        ) {
          candidate.holes.push(hole);
          break;
        }
      }
    }

    return outersWithArea.map((o, idx) => ({
      osmKey: `rel:${el.id}:${idx}`,
      tags: t,
      outer: o.ring,
      holes: o.holes,
      bbox: o.bbox,
      waterLevel: null,
    }));
  }

  return [];
}

/**
 * Scanline-fills a polygon with optional island holes on a vegetation biome mask.
 * Uses combined even-odd scanline crossings so inner hole rings stay unmasked.
 */
export function excludePolygonWithHolesOnMask(
  mask: Uint8Array,
  outerUv: ReadonlyArray<Point2D>,
  holesUv: ReadonlyArray<ReadonlyArray<Point2D>>,
  size: number,
  excludedValue = 0
): void {
  if (outerUv.length < 3) return;
  const allRings: Point2D[][] = [];
  let minY = size;
  let maxY = -1;

  const convertRing = (ring: ReadonlyArray<Point2D>): Point2D[] =>
    ring.map(([u, v]) => {
      const px = u * (size - 1);
      const py = v * (size - 1);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      return [px, py];
    });

  allRings.push(convertRing(outerUv));
  for (let h = 0; h < holesUv.length; h++) {
    if (holesUv[h].length >= 3) allRings.push(convertRing(holesUv[h]));
  }

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(size - 1, Math.ceil(maxY));
  if (yStart > yEnd) return;

  const xs: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    xs.length = 0;
    const sy = y + 0.5;
    for (let r = 0; r < allRings.length; r++) {
      const pts = allRings[r];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= sy && y2 > sy) || (y2 <= sy && y1 > sy)) {
          xs.push(x1 + ((sy - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.floor(xs[i]));
      const x1 = Math.min(size - 1, Math.ceil(xs[i + 1]));
      for (let x = x0; x <= x1; x++) {
        mask[y * size + x] = excludedValue;
      }
    }
  }
}

export const enum DemWaterType {
  None = 0,
  InlandLake = 1,
  CoastalSea = 2,
}

export interface DemWaterDetectionResult {
  grid: Uint8Array;
  coastalCount: number;
  lakeCount: number;
}

/**
 * Detects water directly from a raw DEM elevation grid (Terrarium 256x256):
 *  1) Coastal/sea-level areas (`H <= 0.35m` and locally flat near sea level or offshore bathymetry).
 *  2) Large perfectly flat inland areas (lakes in Terrarium tiles have near-zero variance) next to sloped terrain.
 */
export function detectDemWaterGrid(H: Float32Array, size = TILE_RES): DemWaterDetectionResult {
  const n = size * size;
  const grid = new Uint8Array(n);
  const flat = new Uint8Array(n);
  const localRange = new Float32Array(n);

  let coastalCount = 0;
  for (let y = 0; y < size; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(size - 1, y + 1);
    for (let x = 0; x < size; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(size - 1, x + 1);
      const k = y * size + x;
      const h = H[k];
      let minH = h;
      let maxH = h;
      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * size;
        for (let nx = x0; nx <= x1; nx++) {
          const nh = H[row + nx];
          if (nh < minH) minH = nh;
          if (nh > maxH) maxH = nh;
        }
      }
      const rng = maxH - minH;
      localRange[k] = rng;

      // Coastal / open ocean detection: Terrarium open sea is flat ~0.0m, shallow beaches <= 0.35m
      if (h <= 0.35 && h >= -15 && rng <= 0.22) {
        grid[k] = DemWaterType.CoastalSea;
        coastalCount++;
      } else if (rng <= 0.045 && h > 0.35) {
        flat[k] = 1;
      }
    }
  }

  // Flood-fill connected flat inland plateaus and accept those surrounded by sloped/higher terrain
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const comp: number[] = [];
  let lakeCount = 0;
  const minLakePixels = Math.max(9, Math.round((size * size) / 4096));

  for (let start = 0; start < n; start++) {
    if (!flat[start] || visited[start]) continue;
    let qHead = 0;
    let qTail = 0;
    comp.length = 0;
    queue[qTail++] = start;
    visited[start] = 1;
    let sumH = 0;

    while (qHead < qTail) {
      const idx = queue[qHead++];
      comp.push(idx);
      const ch = H[idx];
      sumH += ch;
      const x = idx % size;
      const y = (idx / size) | 0;

      const tryPush = (nx: number, ny: number) => {
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) return;
        const ni = ny * size + nx;
        if (visited[ni] || !flat[ni]) return;
        if (Math.abs(H[ni] - ch) <= 0.06) {
          visited[ni] = 1;
          queue[qTail++] = ni;
        }
      };
      tryPush(x - 1, y);
      tryPush(x + 1, y);
      tryPush(x, y - 1);
      tryPush(x, y + 1);
    }

    if (comp.length < minLakePixels) continue;
    const meanH = sumH / comp.length;

    // Inspect boundary neighbors around the flat component to reject mesas/artifacts
    let perimTotal = 0;
    let perimHigherOrSloped = 0;
    let perimLower = 0;
    let maxPerimH = -Infinity;
    const shoreMatches: number[] = [];

    for (let i = 0; i < comp.length; i++) {
      const idx = comp[i];
      const x = idx % size;
      const y = (idx / size) | 0;
      const checkNb = (nx: number, ny: number) => {
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) return;
        const ni = ny * size + nx;
        if (flat[ni] && Math.abs(H[ni] - meanH) <= 0.06) return;
        const nh = H[ni];
        if (Math.abs(nh - meanH) <= 0.06) {
          shoreMatches.push(ni);
          return;
        }
        perimTotal++;
        if (nh > maxPerimH) maxPerimH = nh;
        if (nh > meanH + 0.12 || (nh >= meanH - 0.1 && localRange[ni] >= 0.25)) {
          perimHigherOrSloped++;
        } else if (nh < meanH - 0.35) {
          perimLower++;
        }
      };
      checkNb(x - 1, y);
      checkNb(x + 1, y);
      checkNb(x, y - 1);
      checkNb(x, y + 1);
    }

    // Also include outer neighbors of matching-height shore pixels in perimeter check
    for (let i = 0; i < shoreMatches.length; i++) {
      const idx = shoreMatches[i];
      const x = idx % size;
      const y = (idx / size) | 0;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        const ni = ny * size + nx;
        const nh = H[ni];
        if (Math.abs(nh - meanH) <= 0.06) continue;
        perimTotal++;
        if (nh > maxPerimH) maxPerimH = nh;
        if (nh > meanH + 0.12 || (nh >= meanH - 0.1 && localRange[ni] >= 0.25)) {
          perimHigherOrSloped++;
        } else if (nh < meanH - 0.35) {
          perimLower++;
        }
      }
    }

    const isBasinOrValleyLake =
      perimTotal > 0 &&
      maxPerimH >= meanH + 0.3 &&
      perimHigherOrSloped >= perimTotal * 0.2 &&
      perimHigherOrSloped >= perimLower * 0.6;

    if (isBasinOrValleyLake) {
      for (let i = 0; i < comp.length; i++) {
        grid[comp[i]] = DemWaterType.InlandLake;
      }
      for (let i = 0; i < shoreMatches.length; i++) {
        if (grid[shoreMatches[i]] === DemWaterType.None) {
          grid[shoreMatches[i]] = DemWaterType.InlandLake;
        }
      }
      lakeCount += comp.length + shoreMatches.length;
    }
  }

  return { grid, coastalCount, lakeCount };
}

/**
 * Computes a smoothed, monotonically non-increasing elevation profile in the flow direction.
 * Reverses the order internally if the start sits lower than the end (`reverseFlow: true`).
 */
export function computeMonotonicRiverProfile(
  rawHeights: ReadonlyArray<number>,
  sinkM = 0.22
): { elevations: number[]; reversed: boolean } {
  const n = rawHeights.length;
  if (n === 0) return { elevations: [], reversed: false };
  if (n === 1) return { elevations: [rawHeights[0] - sinkM], reversed: false };

  const qCount = Math.max(1, Math.min(4, Math.floor(n / 4)));
  let startAvg = 0;
  let endAvg = 0;
  for (let i = 0; i < qCount; i++) {
    startAvg += rawHeights[i];
    endAvg += rawHeights[n - 1 - i];
  }
  startAvg /= qCount;
  endAvg /= qCount;

  // Determine whether OSM digitization runs uphill; if so, compute profile in true downhill direction
  const reversed = endAvg > startAvg + 0.35;
  const work = reversed ? rawHeights.slice().reverse() : rawHeights.slice();

  // Pre-smooth raw samples with a light endpoint-anchored low-pass filter to reduce DEM staircase steps
  for (let pass = 0; pass < 3; pass++) {
    const next = work.slice();
    for (let i = 1; i < n - 1; i++) {
      next[i] = 0.25 * work[i - 1] + 0.5 * work[i] + 0.25 * work[i + 1];
    }
    for (let i = 0; i < n; i++) work[i] = next[i];
  }

  // Enforce strict monotonic non-increasing profile downhill
  const mono = new Array<number>(n);
  let cur = work[0] - sinkM;
  mono[0] = cur;
  for (let i = 1; i < n; i++) {
    cur = Math.min(cur, work[i] - sinkM);
    mono[i] = cur;
  }

  // Convex symmetric smoothing preserves monotonic non-increasing property while rounding breaks
  for (let pass = 0; pass < 2; pass++) {
    const next = mono.slice();
    for (let i = 1; i < n - 1; i++) {
      next[i] = 0.25 * mono[i - 1] + 0.5 * mono[i] + 0.25 * mono[i + 1];
    }
    for (let i = 0; i < n; i++) mono[i] = next[i];
  }

  return {
    elevations: reversed ? mono.reverse() : mono,
    reversed,
  };
}

/**
 * Resamples a waterway polyline and evaluates a terrain-following smoothed monotonic elevation profile.
 */
export function buildWaterwaySamples(
  pts: ReadonlyArray<Point2D>,
  channelWidthM: number,
  sampleGround: (x: number, z: number) => number,
  stepM = 10
): WaterwaySample[] {
  if (pts.length < 2) return [];
  const resampled: Point2D[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(segLen / stepM));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      resampled.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  resampled.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);

  const n = resampled.length;
  const tangents: Point2D[] = new Array(n);
  const bankOffset = channelWidthM * 0.5 + 2.5;
  const rawHeights = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const p0 = resampled[Math.max(0, i - 1)];
    const p1 = resampled[Math.min(n - 1, i + 1)];
    let dx = p1[0] - p0[0];
    let dz = p1[1] - p0[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    tangents[i] = [dx, dz];

    const [cx, cz] = resampled[i];
    const hC = sampleGround(cx, cz);
    const hL = sampleGround(cx - dz * bankOffset, cz + dx * bankOffset);
    const hR = sampleGround(cx + dz * bankOffset, cz - dx * bankOffset);
    const bankMin = Math.min(hL, hR);
    // Bias toward channel floor & low bank so water stays slightly below surrounding banks
    rawHeights[i] = Math.min(hC, hC * 0.55 + bankMin * 0.45);
  }

  const sink = clamp(0.18 + channelWidthM * 0.012, 0.18, 0.45);
  const { elevations, reversed } = computeMonotonicRiverProfile(rawHeights, sink);
  const flowSign = reversed ? -1 : 1;
  const bedDepth = clamp(0.45 + channelWidthM * 0.06, 0.45, 2.0);

  return resampled.map(([x, z], i) => ({
    x,
    z,
    tx: tangents[i][0] * flowSign,
    tz: tangents[i][1] * flowSign,
    y: elevations[i],
    bedY: elevations[i] - bedDepth,
  }));
}

/**
 * Carves smooth riverbeds & lake depressions into chunk elevation grid `H2` (without modifying raw `H`),
 * ensuring water ribbons and flat lakes sit cleanly below banks even on coarse DEM cells.
 */
export function carveWaterIntoElevationGrid(
  H_raw: Float32Array,
  H2: Float32Array,
  B: Float32Array,
  ox: number,
  oz: number,
  cs: number,
  waterways: ReadonlyArray<WaterwayFeature>,
  waterPolygons: ReadonlyArray<WaterPolygon>,
  canyonCarveDepth: number,
  size = TILE_RES
): boolean {
  const pm = cs / (size - 1);
  let modified = false;

  // 1. River/stream channel beds & optional canyon carving
  for (const ww of waterways) {
    const samples = ww.samples;
    if (!samples || samples.length < 2) continue;
    const hw = ww.channelWidthM * 0.5;
    const bedRadiusM = Math.max(hw + 2.5, pm * 1.15);
    const bankRadiusM = bedRadiusM + Math.max(4.5, hw * 0.85);
    const canyonRadiusM = canyonCarveDepth > 0 ? Math.max(bankRadiusM, ww.channelWidthM * 1.15) : bankRadiusM;
    const rPx = canyonRadiusM / pm;

    for (let s = 0; s < samples.length; s++) {
      const smp = samples[s];
      const cx = (smp.x - ox) / pm;
      const cz = (smp.z - oz) / pm;
      if (cx < -rPx || cz < -rPx || cx > size - 1 + rPx || cz > size - 1 + rPx) continue;

      const j0 = Math.max(0, Math.floor(cz - rPx));
      const j1 = Math.min(size - 1, Math.ceil(cz + rPx));
      const i0 = Math.max(0, Math.floor(cx - rPx));
      const i1 = Math.min(size - 1, Math.ceil(cx + rPx));

      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dM = Math.hypot(i - cx, j - cz) * pm;
          if (dM >= canyonRadiusM) continue;
          const k = j * size + i;

          // Deep canyon carving where slider > 0
          if (canyonCarveDepth > 0) {
            const dn = dM / canyonRadiusM;
            const d0 = canyonCarveDepth * clamp((B[k] - H_raw[k]) / 120, 0.15, 1);
            const carve = d0 * (1 - dn * dn);
            if (carve > 0.01) {
              H2[k] -= carve * 0.08;
              modified = true;
            }
          }

          // Shallow channel bed so DEM vertices never poke above water ribbon
          if (dM <= bankRadiusM) {
            const t = dM <= bedRadiusM ? 0 : (dM - bedRadiusM) / Math.max(0.01, bankRadiusM - bedRadiusM);
            const smoothT = t * t * (3 - 2 * t);
            const maxAllowedY = smp.bedY + smoothT * (Math.max(H2[k], smp.y + 0.65) - smp.bedY);
            if (H2[k] > maxAllowedY) {
              H2[k] = maxAllowedY;
              modified = true;
            }
          }
        }
      }
    }
  }

  // 2. Flatten/lower interior DEM under flat OSM lakes (preserving islands!) so coarse slopes never poke through
  const chunkBBox: BBox2D = { minX: ox, minZ: oz, maxX: ox + cs, maxZ: oz + cs };
  for (const poly of waterPolygons) {
    if (poly.waterLevel === null || !bboxOverlaps(poly.bbox, chunkBBox, pm * 2)) continue;
    const i0 = Math.max(0, Math.floor((poly.bbox.minX - ox) / pm) - 1);
    const i1 = Math.min(size - 1, Math.ceil((poly.bbox.maxX - ox) / pm) + 1);
    const j0 = Math.max(0, Math.floor((poly.bbox.minZ - oz) / pm) - 1);
    const j1 = Math.min(size - 1, Math.ceil((poly.bbox.maxZ - oz) / pm) + 1);
    const bedTarget = poly.waterLevel - 0.85;

    for (let j = j0; j <= j1; j++) {
      const wz = oz + j * pm;
      for (let i = i0; i <= i1; i++) {
        const wx = ox + i * pm;
        if (!pointInPolygonWithHoles(wx, wz, poly)) continue;
        const k = j * size + i;
        if (H2[k] > bedTarget) {
          const edgeDist = distanceToPolygonBoundary(wx, wz, poly);
          const blend = clamp(edgeDist / Math.max(pm * 1.1, 4.0), 0, 1);
          const target = poly.waterLevel + 0.05 - blend * 0.9;
          if (H2[k] > target) {
            H2[k] = target;
            modified = true;
          }
        }
      }
    }
  }

  return modified;
}

/**
 * Computes a single flat lake elevation from low-percentile (12th) sampled shoreline heights.
 */
export function computeFlatLakeElevation(
  poly: WaterPolygon,
  sampleTerrain: (x: number, z: number) => number | null
): number | null {
  const samples: number[] = [];
  const step = Math.max(1, Math.floor(poly.outer.length / 72));
  for (let i = 0; i < poly.outer.length; i += step) {
    const h = sampleTerrain(poly.outer[i][0], poly.outer[i][1]);
    if (h !== null && Number.isFinite(h)) samples.push(h);
  }
  if (!samples.length) return null;
  samples.sort((a, b) => a - b);
  const idx = clamp(Math.floor(samples.length * 0.12), 0, samples.length - 1);
  return samples[idx] - 0.12;
}

export interface WaterMeshBuffers {
  positions: number[];
  colors: number[];
  flows: number[];
  waterInfo: number[];
}

/**
 * Appends ribbon geometry with flow vectors & bank-edge attributes for one waterway.
 */
export function appendRiverRibbonToBuffers(
  samples: ReadonlyArray<WaterwaySample>,
  widthM: number,
  out: WaterMeshBuffers
): void {
  if (samples.length < 2) return;
  const hw = widthM * 0.5;
  const baseCol = new THREE.Color(0x1f5c7a);
  const bankCol = new THREE.Color(0x3a768a);

  const pushVert = (x: number, y: number, z: number, fx: number, fz: number, edgeDist01: number) => {
    out.positions.push(x, y, z);
    const c = edgeDist01 > 0.5 ? baseCol : bankCol;
    out.colors.push(c.r, c.g, c.b);
    out.flows.push(fx, fz);
    out.waterInfo.push(edgeDist01, 0.0);
  };

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];

    const aL: [number, number] = [a.x + a.tz * hw, a.z - a.tx * hw];
    const aC: [number, number] = [a.x, a.z];
    const aR: [number, number] = [a.x - a.tz * hw, a.z + a.tx * hw];

    const bL: [number, number] = [b.x + b.tz * hw, b.z - b.tx * hw];
    const bC: [number, number] = [b.x, b.z];
    const bR: [number, number] = [b.x - b.tz * hw, b.z + b.tx * hw];

    // Left half quad: [aL..aC..bC..bL] (gives vertex at centerline with edgeDist01 = 1.0, banks = 0.0)
    pushVert(aL[0], a.y, aL[1], a.tx, a.tz, 0.0);
    pushVert(aC[0], a.y, aC[1], a.tx, a.tz, 1.0);
    pushVert(bL[0], b.y, bL[1], b.tx, b.tz, 0.0);

    pushVert(aC[0], a.y, aC[1], a.tx, a.tz, 1.0);
    pushVert(bC[0], b.y, bC[1], b.tx, b.tz, 1.0);
    pushVert(bL[0], b.y, bL[1], b.tx, b.tz, 0.0);

    // Right half quad: [aC..aR..bR..bC]
    pushVert(aC[0], a.y, aC[1], a.tx, a.tz, 1.0);
    pushVert(aR[0], a.y, aR[1], a.tx, a.tz, 0.0);
    pushVert(bC[0], b.y, bC[1], b.tx, b.tz, 1.0);

    pushVert(aR[0], a.y, aR[1], a.tx, a.tz, 0.0);
    pushVert(bR[0], b.y, bR[1], b.tx, b.tz, 0.0);
    pushVert(bC[0], b.y, bC[1], b.tx, b.tz, 1.0);
  }
}

function simplifyRing(ring: ReadonlyArray<Point2D>, minStepM = 1.2): Point2D[] {
  if (ring.length <= 12) return ring.map((p) => [p[0], p[1]]);
  const out: Point2D[] = [[ring[0][0], ring[0][1]]];
  for (let i = 1; i < ring.length; i++) {
    const prev = out[out.length - 1];
    const cur = ring[i];
    if (Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) >= minStepM) {
      out.push([cur[0], cur[1]]);
    }
  }
  if (out.length >= 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < minStepM * 0.5) {
    out.pop();
  }
  return out.length >= 3 ? out : ring.map((p) => [p[0], p[1]]);
}

/**
 * Builds a flat, watertight triangulated lake mesh supporting islands (holes) and edge-threshold
 * subdivision so interior vertices get accurate shore-distance gradients with zero T-junctions.
 */
export function buildLakeGeometry(poly: WaterPolygon, waterY: number): THREE.BufferGeometry | null {
  const outer = simplifyRing(poly.outer, 1.2);
  if (outer.length < 3) return null;
  // Ensure CCW outer and CW holes for THREE.ShapeUtils.triangulateShape
  if (signedPolygonArea(outer) < 0) outer.reverse();

  const holes = poly.holes
    .map((h) => simplifyRing(h, 1.2))
    .filter((h) => h.length >= 3)
    .map((h) => {
      if (signedPolygonArea(h) > 0) h.reverse();
      return h;
    });

  const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
  const holeContours = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
  const tris = THREE.ShapeUtils.triangulateShape(contour, holeContours);
  if (!tris.length) return null;

  const allPts: Point2D[] = [...outer];
  for (const h of holes) allPts.push(...h);

  let triList: Array<[Point2D, Point2D, Point2D]> = tris.map(([a, b, c]) => [
    allPts[a],
    allPts[b],
    allPts[c],
  ]);

  // Deterministic edge-threshold subdivision creates interior vertices away from shores with zero T-junctions
  const splitThresh = 26;
  for (let pass = 0; pass < 2 && triList.length < 1800; pass++) {
    const next: Array<[Point2D, Point2D, Point2D]> = [];
    for (let i = 0; i < triList.length; i++) {
      const [A, B, C] = triList[i];
      const ab = Math.hypot(B[0] - A[0], B[1] - A[1]) > splitThresh;
      const bc = Math.hypot(C[0] - B[0], C[1] - B[1]) > splitThresh;
      const ca = Math.hypot(A[0] - C[0], A[1] - C[1]) > splitThresh;
      const count = (ab ? 1 : 0) + (bc ? 1 : 0) + (ca ? 1 : 0);

      if (count === 0) {
        next.push([A, B, C]);
      } else if (count === 3) {
        const Mab: Point2D = [(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5];
        const Mbc: Point2D = [(B[0] + C[0]) * 0.5, (B[1] + C[1]) * 0.5];
        const Mca: Point2D = [(C[0] + A[0]) * 0.5, (C[1] + A[1]) * 0.5];
        next.push([A, Mab, Mca], [Mab, B, Mbc], [Mca, Mbc, C], [Mab, Mbc, Mca]);
      } else if (count === 1) {
        if (ab) {
          const M: Point2D = [(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5];
          next.push([A, M, C], [M, B, C]);
        } else if (bc) {
          const M: Point2D = [(B[0] + C[0]) * 0.5, (B[1] + C[1]) * 0.5];
          next.push([A, B, M], [A, M, C]);
        } else {
          const M: Point2D = [(C[0] + A[0]) * 0.5, (C[1] + A[1]) * 0.5];
          next.push([A, B, M], [M, B, C]);
        }
      } else {
        // 2 edges split
        if (!ab) {
          const Mbc: Point2D = [(B[0] + C[0]) * 0.5, (B[1] + C[1]) * 0.5];
          const Mca: Point2D = [(C[0] + A[0]) * 0.5, (C[1] + A[1]) * 0.5];
          next.push([C, Mca, Mbc], [A, B, Mbc], [A, Mbc, Mca]);
        } else if (!bc) {
          const Mab: Point2D = [(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5];
          const Mca: Point2D = [(C[0] + A[0]) * 0.5, (C[1] + A[1]) * 0.5];
          next.push([A, Mab, Mca], [Mab, B, C], [Mab, C, Mca]);
        } else {
          const Mab: Point2D = [(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5];
          const Mbc: Point2D = [(B[0] + C[0]) * 0.5, (B[1] + C[1]) * 0.5];
          next.push([B, Mbc, Mab], [A, Mab, Mbc], [A, Mbc, C]);
        }
      }
    }
    triList = next;
  }

  const vCount = triList.length * 3;
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const col = new Float32Array(vCount * 3);
  const flow = new Float32Array(vCount * 2);
  const info = new Float32Array(vCount * 2);
  const cLake = new THREE.Color(0x164966);

  for (let i = 0; i < triList.length; i++) {
    const tri = triList[i];
    // Orient triangle upward (+Y) in XZ plane
    const [p0, p1, p2] = tri;
    const crossY = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
    const ordered: [Point2D, Point2D, Point2D] = crossY < 0 ? [p0, p1, p2] : [p0, p2, p1];

    for (let v = 0; v < 3; v++) {
      const idx = i * 3 + v;
      const [vx, vz] = ordered[v];
      pos[idx * 3] = vx;
      pos[idx * 3 + 1] = waterY;
      pos[idx * 3 + 2] = vz;
      nrm[idx * 3] = 0;
      nrm[idx * 3 + 1] = 1;
      nrm[idx * 3 + 2] = 0;
      col[idx * 3] = cLake.r;
      col[idx * 3 + 1] = cLake.g;
      col[idx * 3 + 2] = cLake.b;
      flow[idx * 2] = 0;
      flow[idx * 2 + 1] = 0;
      const edgeDist = distanceToPolygonBoundary(vx, vz, poly);
      info[idx * 2] = clamp(edgeDist / 14.0, 0, 1);
      info[idx * 2 + 1] = 1.0; // lake body flag
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aFlow', new THREE.BufferAttribute(flow, 2));
  geo.setAttribute('aWaterInfo', new THREE.BufferAttribute(info, 2));
  return geo;
}

export function buildWaterBufferGeometry(buf: WaterMeshBuffers): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(buf.flows, 2));
  g.setAttribute('aWaterInfo', new THREE.Float32BufferAttribute(buf.waterInfo, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Generates a tileable 256x256 procedural wave height & tangent-space normal DataTexture.
 * R,G = tangent normal XY encoded [0..255], B = smooth wave height, A = micro foam noise.
 */
export function createWaterNormalTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const hGrid = new Float32Array(size * size);
  const foamGrid = new Float32Array(size * size);

  const tau = Math.PI * 2;
  const waves: Array<{ kx: number; kz: number; amp: number; phase: number }> = [
    { kx: 2, kz: 1, amp: 0.34, phase: 0.3 },
    { kx: -1, kz: 3, amp: 0.25, phase: 1.7 },
    { kx: 4, kz: -3, amp: 0.16, phase: 2.9 },
    { kx: -5, kz: -2, amp: 0.12, phase: 4.1 },
    { kx: 7, kz: 5, amp: 0.08, phase: 0.9 },
    { kx: -8, kz: 6, amp: 0.05, phase: 3.4 },
  ];

  const tileHash = (ix: number, iy: number, period: number, seed: number) => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    const n = Math.sin(wx * 127.1 + wy * 311.7 + seed * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const tileNoise = (u: number, v: number, period: number, seed: number) => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = tileHash(ix, iy, period, seed);
    const b = tileHash(ix + 1, iy, period, seed);
    const c = tileHash(ix, iy + 1, period, seed);
    const d = tileHash(ix + 1, iy + 1, period, seed);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0;
      for (let w = 0; w < waves.length; w++) {
        const wv = waves[w];
        const arg = tau * (wv.kx * u + wv.kz * v) + wv.phase;
        h += Math.sin(arg) * wv.amp + Math.cos(arg * 2.0 + 0.5) * wv.amp * 0.22;
      }
      const k = y * size + x;
      hGrid[k] = h;
      const fbmFoam =
        tileNoise(u, v, 8, 1.3) * 0.48 +
        tileNoise(u, v, 16, 2.7) * 0.30 +
        tileNoise(u, v, 32, 5.1) * 0.15 +
        tileNoise(u, v, 64, 9.4) * 0.07;
      foamGrid[k] = clamp(fbmFoam, 0, 1);
    }
  }

  const strength = 2.4;
  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;
      const dx = (hGrid[y * size + xNext] - hGrid[y * size + xPrev]) * strength;
      const dz = (hGrid[yNext * size + x] - hGrid[yPrev * size + x]) * strength;
      const len = Math.hypot(dx, 1, dz) || 1;
      const nx = -dx / len;
      const nz = -dz / len;
      const k4 = (y * size + x) * 4;
      data[k4] = Math.round(clamp(nx * 0.5 + 0.5, 0, 1) * 255);
      data[k4 + 1] = Math.round(clamp(nz * 0.5 + 0.5, 0, 1) * 255);
      data[k4 + 2] = Math.round(clamp(hGrid[y * size + x] * 0.38 + 0.5, 0, 1) * 255);
      data[k4 + 3] = Math.round(foamGrid[y * size + x] * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a cheap camera-centered polar ring ocean mesh reaching the horizon (~29 km).
 * Inner rings have ~1.5 m radial spacing near beaches; outer rings expand out smoothly.
 */
export function createOceanClipmapGeometry(
  maxRadiusM = 29000,
  angularSegments = 128,
  radialRings = 72
): THREE.BufferGeometry {
  const cols = angularSegments + 1;
  const rows = radialRings + 1;
  const vCount = cols * rows;
  const pos = new Float32Array(vCount * 3);

  for (let r = 0; r <= radialRings; r++) {
    const t = r / radialRings;
    const rad = maxRadiusM * Math.pow(t, 2.85);
    for (let a = 0; a <= angularSegments; a++) {
      const theta = (a / angularSegments) * Math.PI * 2;
      const idx = r * cols + a;
      pos[idx * 3] = Math.cos(theta) * rad;
      pos[idx * 3 + 1] = 0;
      pos[idx * 3 + 2] = Math.sin(theta) * rad;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < radialRings; r++) {
    for (let a = 0; a < angularSegments; a++) {
      const i0 = r * cols + a;
      const i1 = i0 + 1;
      const i2 = i0 + cols;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(indices);
  return geo;
}

export interface OceanDataChunkInput {
  x: number;
  y: number;
  H: Float32Array;
  demWater?: Uint8Array | null;
  oceanMask?: Uint8Array | null;
  waterMask?: Uint8Array | null;
}

/**
 * Builds a high-res Float32 RGBA ocean height & coastline lookup texture from loaded chunks.
 * R = terrain elevation (m, with vector ocean guidance where DEM is clipped/flat at 0m),
 * G = shoreProximity (1 at coast -> 0 deep offshore),
 * B = OpenFreeMap vector ocean / sea-level harbor polygon coverage (0..1),
 * A = hasData (1 inside loaded chunks, 0 outside).
 */
export function updateOceanDataTexture(
  tex: THREE.DataTexture,
  bounds: BBox2D,
  chunks: ReadonlyArray<OceanDataChunkInput>,
  tx0: number,
  ty0: number,
  cs: number
): void {
  const size = tex.image.width;
  const n = size * size;
  const data = tex.image.data as Float32Array;
  const isLand = new Uint8Array(n);
  const demSeaGrid = new Uint8Array(n);
  const distToLand = new Uint16Array(n);
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
  const cellM = Math.max(spanX, spanZ) / size;

  // Default to deep open ocean outside loaded chunk rectangles
  for (let k = 0; k < n; k++) {
    const k4 = k * 4;
    data[k4] = -18.0;
    data[k4 + 1] = 0.0;
    data[k4 + 2] = 0.0;
    data[k4 + 3] = 0.0;
    distToLand[k] = 60000;
  }

  // Fill loaded chunks directly without per-pixel hash lookups
  for (let ci = 0; ci < chunks.length; ci++) {
    const c = chunks[ci];
    const cox = (c.x - tx0) * cs;
    const coz = (c.y - ty0) * cs;
    if (cox + cs <= bounds.minX || cox >= bounds.maxX || coz + cs <= bounds.minZ || coz >= bounds.maxZ) {
      continue;
    }

    const txStart = Math.max(0, Math.floor(((cox - bounds.minX) / spanX) * size - 0.5));
    const txEnd = Math.min(size - 1, Math.ceil(((cox + cs - bounds.minX) / spanX) * size - 0.5));
    const tzStart = Math.max(0, Math.floor(((coz - bounds.minZ) / spanZ) * size - 0.5));
    const tzEnd = Math.min(size - 1, Math.ceil(((coz + cs - bounds.minZ) / spanZ) * size - 0.5));

    for (let ty = tzStart; ty <= tzEnd; ty++) {
      const wz = bounds.minZ + ((ty + 0.5) / size) * spanZ;
      const v = clamp((wz - coz) / cs, 0, 1);
      const dv = v * (TILE_RES - 1);
      const dRow = Math.round(dv) * TILE_RES;
      const mv = v * (MASK_SIZE - 1);
      const mv0 = Math.min(MASK_SIZE - 1, mv | 0);
      const mv1 = Math.min(MASK_SIZE - 1, mv0 + 1);
      const mfy = mv - mv0;

      for (let tx = txStart; tx <= txEnd; tx++) {
        const wx = bounds.minX + ((tx + 0.5) / size) * spanX;
        const u = clamp((wx - cox) / cs, 0, 1);
        const du = u * (TILE_RES - 1);

        const h = bicubicH(c.H, du, dv);
        const demIdx = dRow + Math.round(du);
        const isDemSea = c.demWater ? c.demWater[demIdx] === DemWaterType.CoastalSea : h <= 0.25 && h >= -15;

        const mu = u * (MASK_SIZE - 1);
        const mu0 = Math.min(MASK_SIZE - 1, mu | 0);
        const mu1 = Math.min(MASK_SIZE - 1, mu0 + 1);
        const mfx = mu - mu0;

        let oceanPoly = 0;
        if (c.oceanMask) {
          const o00 = c.oceanMask[mv0 * MASK_SIZE + mu0];
          const o10 = c.oceanMask[mv0 * MASK_SIZE + mu1];
          const o01 = c.oceanMask[mv1 * MASK_SIZE + mu0];
          const o11 = c.oceanMask[mv1 * MASK_SIZE + mu1];
          oceanPoly =
            (o00 * (1 - mfx) + o10 * mfx) * (1 - mfy) +
            (o01 * (1 - mfx) + o11 * mfx) * mfy;
        }

        let waterPoly = 0;
        if (c.waterMask) {
          const w00 = c.waterMask[mv0 * MASK_SIZE + mu0];
          const w10 = c.waterMask[mv0 * MASK_SIZE + mu1];
          const w01 = c.waterMask[mv1 * MASK_SIZE + mu0];
          const w11 = c.waterMask[mv1 * MASK_SIZE + mu1];
          waterPoly =
            (w00 * (1 - mfx) + w10 * mfx) * (1 - mfy) +
            (w01 * (1 - mfx) + w11 * mfx) * mfy;
        }

        const isSeaLevelHarbor = waterPoly >= 0.5 && h <= 0.48 && h >= -15;
        const effectiveOceanPoly = Math.max(oceanPoly, isSeaLevelHarbor ? waterPoly : 0);
        const land = effectiveOceanPoly < 0.5 && !isDemSea && h > 0.14 ? 1 : 0;
        const k = ty * size + tx;
        const k4 = k * 4;
        data[k4] = h;
        data[k4 + 2] = effectiveOceanPoly;
        data[k4 + 3] = 1.0;
        demSeaGrid[k] = isDemSea ? 1 : 0;
        isLand[k] = land;
        distToLand[k] = land ? 0 : 60000;
      }
    }
  }

  // Two-pass chamfer distance transform to measure offshore distance from nearest land pixel
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      let d = distToLand[k];
      if (x > 0) d = Math.min(d, distToLand[k - 1] + 2);
      if (y > 0) d = Math.min(d, distToLand[k - size] + 2);
      if (x > 0 && y > 0) d = Math.min(d, distToLand[k - size - 1] + 3);
      if (x + 1 < size && y > 0) d = Math.min(d, distToLand[k - size + 1] + 3);
      distToLand[k] = d;
    }
  }
  for (let y = size - 1; y >= 0; y--) {
    for (let x = size - 1; x >= 0; x--) {
      const k = y * size + x;
      let d = distToLand[k];
      if (x + 1 < size) d = Math.min(d, distToLand[k + 1] + 2);
      if (y + 1 < size) d = Math.min(d, distToLand[k + size] + 2);
      if (x + 1 < size && y + 1 < size) d = Math.min(d, distToLand[k + size + 1] + 3);
      if (x > 0 && y + 1 < size) d = Math.min(d, distToLand[k + size - 1] + 3);
      distToLand[k] = d;
    }
  }

  // Apply realistic coastal-to-deep bathymetry where Terrarium clips open ocean to flat 0.0m
  const maxShoreDistM = 480;
  for (let k = 0; k < n; k++) {
    const distM = distToLand[k] * 0.5 * cellM;
    const k4 = k * 4;
    data[k4 + 1] = clamp(1 - distM / maxShoreDistM, 0, 1);
    if (data[k4 + 3] > 0.5) {
      const oceanPoly = data[k4 + 2];
      const h = data[k4];
      const polyWeight = clamp((oceanPoly - 0.35) / 0.45, 0, 1);
      if ((polyWeight > 0 || demSeaGrid[k]) && h <= 0.48 && h >= -1.0) {
        const bathyDepth = clamp(0.22 + distM * 0.055, 0.22, 22.0);
        const guideWeight = demSeaGrid[k] ? Math.max(polyWeight, 0.85) : polyWeight;
        data[k4] = Math.min(h, -bathyDepth * guideWeight);
      }
    }
  }
  tex.needsUpdate = true;
}

/**
 * Upgraded river & lake material with flow-scrolled procedural normal ripples, Fresnel sky reflection,
 * sun/moon specular highlights, rain micro-ripples, shallow depth tint, and soft bank fade/foam.
 */
export function createRiverLakeWaterMaterial(
  terrainUniforms: {
    uShaderQuality: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunGlow: { value: THREE.Color };
    uSunDirectVis: { value: number };
    uMoonDir: { value: THREE.Vector3 };
    uMoonLightColor: { value: THREE.Color };
    uMoonLightFactor: { value: number };
    uCloudShadowMap: { value: THREE.Texture };
    uShadowCenterXZ: { value: THREE.Vector2 };
    uShadowSpanM: { value: number };
    uCloudCover: { value: number };
    uCloudShadowStrength: { value: number };
    uCloudBaseY: { value: number };
    uCloudTopY: { value: number };
  },
  waterUniforms: WaterMaterialUniforms
): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  m.customProgramCacheKey = () => 'osm-water-shader-v3';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uShaderQuality = terrainUniforms.uShaderQuality;
    sh.uniforms.uSunDir = terrainUniforms.uSunDir;
    sh.uniforms.uSunGlow = terrainUniforms.uSunGlow;
    sh.uniforms.uSunDirectVis = terrainUniforms.uSunDirectVis;
    sh.uniforms.uMoonDir = terrainUniforms.uMoonDir;
    sh.uniforms.uMoonLightColor = terrainUniforms.uMoonLightColor;
    sh.uniforms.uMoonLightFactor = terrainUniforms.uMoonLightFactor;
    sh.uniforms.uCloudShadowMap = terrainUniforms.uCloudShadowMap;
    sh.uniforms.uShadowCenterXZ = terrainUniforms.uShadowCenterXZ;
    sh.uniforms.uShadowSpanM = terrainUniforms.uShadowSpanM;
    sh.uniforms.uCloudCover = terrainUniforms.uCloudCover;
    sh.uniforms.uCloudShadowStrength = terrainUniforms.uCloudShadowStrength;
    sh.uniforms.uCloudBaseY = terrainUniforms.uCloudBaseY;
    sh.uniforms.uCloudTopY = terrainUniforms.uCloudTopY;

    sh.uniforms.uTime = waterUniforms.uTime;
    sh.uniforms.uWindSpeed = waterUniforms.uWindSpeed;
    sh.uniforms.uWindDir = waterUniforms.uWindDir;
    sh.uniforms.uRainFactor = waterUniforms.uRainFactor;
    sh.uniforms.uSkyZenith = waterUniforms.uSkyZenith;
    sh.uniforms.uSkyHorizon = waterUniforms.uSkyHorizon;
    sh.uniforms.uStarVis = waterUniforms.uStarVis;
    sh.uniforms.uWaterNormalTex = waterUniforms.uWaterNormalTex;

    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aFlow;
        attribute vec2 aWaterInfo;
        varying vec3 vWaterWP;
        varying vec2 vWaterFlow;
        varying vec2 vWaterInfo;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWaterWP = (modelMatrix * vec4(position, 1.0)).xyz;
        vWaterFlow = aFlow;
        vWaterInfo = aWaterInfo;`
      );

    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWaterWP;
        varying vec2 vWaterFlow;
        varying vec2 vWaterInfo;
        uniform float uShaderQuality;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlow;
        uniform float uSunDirectVis;
        uniform vec3 uMoonDir;
        uniform vec3 uMoonLightColor;
        uniform float uMoonLightFactor;
        uniform float uTime;
        uniform float uWindSpeed;
        uniform vec2 uWindDir;
        uniform float uRainFactor;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform float uStarVis;
        uniform sampler2D uWaterNormalTex;
        uniform sampler2D uCloudShadowMap;
        uniform vec2 uShadowCenterXZ;
        uniform float uShadowSpanM;
        uniform float uCloudCover;
        uniform float uCloudShadowStrength;
        uniform float uCloudBaseY;
        uniform float uCloudTopY;

        float sampleWaterCloudShadow(vec3 wp) {
          if (uCloudShadowStrength <= 0.005 || uCloudCover <= 0.005 || uSunDir.y <= 0.02) return 1.0;
          float sy = max(0.16, uSunDir.y);
          float elevBelow = max(0.0, uCloudBaseY - wp.y);
          vec2 baseXZ = wp.xz + uSunDir.xz * (elevBelow / sy);
          vec2 sUv = (baseXZ - uShadowCenterXZ) / max(100.0, uShadowSpanM) + 0.5;
          vec2 edgeDist = abs(sUv - 0.5) * 2.0;
          float mapValid = 1.0 - smoothstep(0.84, 1.0, max(edgeDist.x, edgeDist.y));
          float tMap = texture2D(uCloudShadowMap, clamp(sUv, vec2(0.002), vec2(0.998))).r;
          float fallbackT = 1.0 - uCloudCover * 0.45;
          float cloudT = mix(fallbackT, tMap, mapValid);
          float aboveFade = smoothstep(uCloudTopY, uCloudBaseY, wp.y);
          float atten = (1.0 - cloudT) * uCloudShadowStrength * aboveFade;
          return clamp(1.0 - atten, 0.08, 1.0);
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float wCloudShadow = sampleWaterCloudShadow(vWaterWP);
        reflectedLight.directDiffuse *= wCloudShadow;
        reflectedLight.indirectDiffuse *= mix(vec3(0.58, 0.64, 0.76), vec3(1.0), wCloudShadow);`
      )
      .replace(
        '#include <opaque_fragment>',
        `float edgeDist = clamp(vWaterInfo.x, 0.0, 1.0);
        float isLake = vWaterInfo.y;
        float flowLen = length(vWaterFlow);
        vec2 flowDir = flowLen > 0.01 ? vWaterFlow / flowLen : uWindDir;
        vec2 crossDir = vec2(-flowDir.y, flowDir.x);

        float windScale = clamp(uWindSpeed / 12.0, 0.25, 2.2);
        vec2 uv1 = vWaterWP.xz * mix(0.055, 0.032, isLake) - flowDir * uTime * mix(0.28, 0.03 * windScale, isLake);
        vec4 nTap1 = texture2D(uWaterNormalTex, uv1);
        vec2 nXY = (nTap1.rg * 2.0 - 1.0) * 0.55;
        float foamNoise = nTap1.a;

        if (uShaderQuality > 0.5) {
          vec2 uv2 = vWaterWP.xz * mix(0.14, 0.085, isLake) - (flowDir * 0.85 + crossDir * 0.35) * uTime * mix(0.42, 0.045 * windScale, isLake);
          vec4 nTap2 = texture2D(uWaterNormalTex, uv2);
          nXY += (nTap2.rg * 2.0 - 1.0) * (0.45 + 0.25 * uRainFactor);
          foamNoise = 0.55 * foamNoise + 0.45 * nTap2.a;
        }
        if (uRainFactor > 0.05 && uShaderQuality > 0.5) {
          vec2 uvRain = vWaterWP.xz * 0.42 + vec2(uTime * 0.31, -uTime * 0.37);
          vec2 nRain = texture2D(uWaterNormalTex, uvRain).rg * 2.0 - 1.0;
          nXY += nRain * 0.45 * uRainFactor;
        }

        float normalAmp = mix(0.16, 0.11 * windScale, isLake) * (1.0 + 0.45 * uRainFactor);
        vec3 waterN = normalize(vec3(nXY.x * normalAmp, 1.0, nXY.y * normalAmp));
        vec3 viewToFrag = normalize(vWaterWP - cameraPosition);
        vec3 refl = reflect(viewToFrag, waterN);

        float cosTheta = clamp(dot(-viewToFrag, waterN), 0.0, 1.0);
        float fresnel = mix(0.05, 0.92, pow(1.0 - cosTheta, 4.0));

        // Shallow turquoise/olive bank tint -> deeper river/lake blue
        vec3 shallowTint = mix(vec3(0.11, 0.26, 0.27), vec3(0.08, 0.24, 0.28), isLake);
        vec3 deepTint = mix(vec3(0.04, 0.12, 0.18), vec3(0.02, 0.08, 0.15), isLake);
        vec3 waterTint = mix(shallowTint, deepTint, smoothstep(0.08, 0.85, edgeDist));
        vec3 baseLit = outgoingLight * (0.45 + 0.55 * edgeDist) + waterTint * (0.28 + 0.4 * max(uSunDir.y, 0.05)) * wCloudShadow;

        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(clamp(refl.y, 0.0, 1.0), 0.46));
        if (uStarVis > 0.1 && uShaderQuality > 1.5 && refl.y > 0.05) {
          float sparkle = smoothstep(0.92, 0.99, sin(refl.x * 260.0 + uTime * 0.4) * cos(refl.z * 260.0 - uTime * 0.3));
          skyRefl += vec3(0.35, 0.45, 0.65) * sparkle * uStarVis * 0.55;
        }
        outgoingLight = mix(baseLit, skyRefl, fresnel * 0.82);

        if (uShaderQuality > 0.5) {
          if (uSunDir.y > -0.02 && uSunDirectVis > 0.01) {
            float shininess = mix(110.0, 48.0, uRainFactor);
            float spec = pow(max(dot(refl, normalize(uSunDir)), 0.0), shininess);
            outgoingLight += uSunGlow * spec * (0.45 + fresnel * 1.15) * uSunDirectVis * wCloudShadow * smoothstep(-0.02, 0.15, uSunDir.y);
          }
          if (uMoonLightFactor > 0.01 && uMoonDir.y > -0.01) {
            float moonSpec = pow(max(dot(refl, normalize(uMoonDir)), 0.0), 86.0);
            outgoingLight += uMoonLightColor * moonSpec * (0.3 + fresnel) * uMoonLightFactor * wCloudShadow * 0.95;
          }
        }

        // Subtle bank-edge shoreline foam & soft bank alpha feathering
        float bankFoam = smoothstep(0.24, 0.02, edgeDist) * smoothstep(0.38, 0.72, foamNoise) * mix(0.45, 0.24, isLake);
        vec3 foamColor = mix(vec3(0.18, 0.22, 0.26), vec3(0.86, 0.92, 0.96), smoothstep(-0.05, 0.22, uSunDir.y));
        outgoingLight = mix(outgoingLight, foamColor, clamp(bankFoam * wCloudShadow, 0.0, 0.55));

        float bankFade = smoothstep(0.0, 0.14, edgeDist);
        float waterAlpha = mix(0.62, 0.94, smoothstep(0.1, 0.85, edgeDist)) * bankFade;
        waterAlpha = max(waterAlpha, bankFoam * 0.85 * bankFade);
        diffuseColor.a = clamp(waterAlpha, 0.0, 0.96);
        #include <opaque_fragment>`
      );
  };
  return m;
}

/**
 * ShaderMaterial for the camera-centered flat y=0m ocean clipmap with Earth curvature drop,
 * per-pixel bicubic DEM water depth, vector ocean shoreline guidance, wind-driven waves,
 * shallow turquoise tint, Fresnel sky/sun glitter, and smooth surf foam.
 */
export function createOceanShaderMaterial(uniforms: OceanUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.FrontSide,
    vertexShader: `
      uniform float uTime;
      uniform float uWindSpeed;
      uniform vec2 uWindDir;
      uniform sampler2D uOceanDataTex;
      uniform vec4 uOceanBounds;
      uniform float uOceanHasMask;
      uniform float uOceanTexSize;
      varying vec3 vOceanWP;
      varying vec2 vOceanDataUv;
      varying float vWaveSlopeX;
      varying float vWaveSlopeZ;
      varying float vFogDist;

      vec4 sampleOceanDataVert(vec2 uv) {
        float invN = 1.0 / max(16.0, uOceanTexSize);
        vec2 p = uv * uOceanTexSize - 0.5;
        vec2 i = floor(p);
        vec2 f = clamp(p - i, 0.0, 1.0);
        vec2 uv00 = (vec2(clamp(i.x, 0.0, uOceanTexSize - 1.0), clamp(i.y, 0.0, uOceanTexSize - 1.0)) + 0.5) * invN;
        vec2 uv10 = (vec2(clamp(i.x + 1.0, 0.0, uOceanTexSize - 1.0), clamp(i.y, 0.0, uOceanTexSize - 1.0)) + 0.5) * invN;
        vec2 uv01 = (vec2(clamp(i.x, 0.0, uOceanTexSize - 1.0), clamp(i.y + 1.0, 0.0, uOceanTexSize - 1.0)) + 0.5) * invN;
        vec2 uv11 = (vec2(clamp(i.x + 1.0, 0.0, uOceanTexSize - 1.0), clamp(i.y + 1.0, 0.0, uOceanTexSize - 1.0)) + 0.5) * invN;
        return mix(
          mix(texture2D(uOceanDataTex, uv00), texture2D(uOceanDataTex, uv10), f.x),
          mix(texture2D(uOceanDataTex, uv01), texture2D(uOceanDataTex, uv11), f.x),
          f.y
        );
      }

      void main() {
        vec4 wp4 = modelMatrix * vec4(position, 1.0);
        vec2 uv = (wp4.xz - uOceanBounds.xy) / max(vec2(10.0), uOceanBounds.zw);
        vOceanDataUv = uv;

        float terrH = -18.0;
        float shoreProx = 0.0;
        if (uOceanHasMask > 0.5 && uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
          vec4 dV = sampleOceanDataVert(uv);
          if (dV.a > 0.5) {
            terrH = dV.r;
            shoreProx = dV.g;
          }
        }

        float distCam = length(wp4.xz - cameraPosition.xz);
        float windFactor = clamp(uWindSpeed / 12.0, 0.2, 2.2);
        float depthApprox = max(0.0, -terrH);
        float deepEnough = smoothstep(0.65, 3.6, max(depthApprox, (1.0 - shoreProx) * 3.6));
        float waveAtten = deepEnough * (1.0 - smoothstep(2500.0, 14000.0, distCam));

        // Layered offshore swell displacement (settles smoothly to 0.0m right at shoreline; troughs stay >= 0.0m)
        vec2 d1 = uWindDir;
        vec2 d2 = normalize(vec2(uWindDir.x * 0.8 - uWindDir.y * 0.6, uWindDir.x * 0.6 + uWindDir.y * 0.8));
        float p1 = dot(wp4.xz, d1) * 0.052 - uTime * (1.35 + 0.55 * windFactor);
        float p2 = dot(wp4.xz, d2) * 0.089 - uTime * (1.85 + 0.65 * windFactor);
        float a1 = 0.20 * windFactor * waveAtten;
        float a2 = 0.10 * windFactor * waveAtten;

        float waveH = sin(p1) * a1 + sin(p2) * a2;
        vWaveSlopeX = cos(p1) * 0.052 * d1.x * a1 + cos(p2) * 0.089 * d2.x * a2;
        vWaveSlopeZ = cos(p1) * 0.052 * d1.y * a1 + cos(p2) * 0.089 * d2.y * a2;

        // Earth curvature drop far beyond loaded coastal terrain so horizon matches uHorizonSin cleanly
        float curveExcess = max(0.0, distCam - 9500.0);
        float earthDrop = (curveExcess * curveExcess) / (2.0 * 6371000.0);

        wp4.y = (a1 + a2) * 1.04 + waveH - earthDrop;
        vOceanWP = wp4.xyz;
        vec4 mvPos = viewMatrix * wp4;
        vFogDist = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uWindSpeed;
      uniform vec2 uWindDir;
      uniform float uRainFactor;
      uniform float uShaderQuality;
      uniform vec3 uSunDir;
      uniform vec3 uSunGlow;
      uniform float uSunDirectVis;
      uniform vec3 uMoonDir;
      uniform vec3 uMoonLightColor;
      uniform float uMoonLightFactor;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uStarVis;
      uniform sampler2D uWaterNormalTex;
      uniform sampler2D uOceanDataTex;
      uniform vec4 uOceanBounds;
      uniform float uOceanHasMask;
      uniform float uOceanTexSize;
      uniform sampler2D uCloudShadowMap;
      uniform vec2 uShadowCenterXZ;
      uniform float uShadowSpanM;
      uniform float uCloudCover;
      uniform float uCloudShadowStrength;
      uniform float uCloudBaseY;
      uniform float uCloudTopY;
      uniform float uZoomScale;

      varying vec3 vOceanWP;
      varying vec2 vOceanDataUv;
      varying float vWaveSlopeX;
      varying float vWaveSlopeZ;
      varying float vFogDist;

      float sampleOceanCloudShadow(vec3 wp) {
        if (uCloudShadowStrength <= 0.005 || uCloudCover <= 0.005 || uSunDir.y <= 0.02) return 1.0;
        float sy = max(0.16, uSunDir.y);
        float elevBelow = max(0.0, uCloudBaseY - wp.y);
        vec2 baseXZ = wp.xz + uSunDir.xz * (elevBelow / sy);
        vec2 sUv = (baseXZ - uShadowCenterXZ) / max(100.0, uShadowSpanM) + 0.5;
        vec2 edgeDist = abs(sUv - 0.5) * 2.0;
        float mapValid = 1.0 - smoothstep(0.84, 1.0, max(edgeDist.x, edgeDist.y));
        float tMap = texture2D(uCloudShadowMap, clamp(sUv, vec2(0.002), vec2(0.998))).r;
        float fallbackT = 1.0 - uCloudCover * 0.45;
        float cloudT = mix(fallbackT, tMap, mapValid);
        float aboveFade = smoothstep(uCloudTopY, uCloudBaseY, wp.y);
        float atten = (1.0 - cloudT) * uCloudShadowStrength * aboveFade;
        return clamp(1.0 - atten, 0.08, 1.0);
      }

      vec4 texelAt(float ix, float iy, float invN) {
        vec2 cUv = (vec2(clamp(ix, 0.0, uOceanTexSize - 1.0), clamp(iy, 0.0, uOceanTexSize - 1.0)) + 0.5) * invN;
        return texture2D(uOceanDataTex, cUv);
      }

      vec4 sampleOceanBilinear(vec2 uv) {
        float invN = 1.0 / max(16.0, uOceanTexSize);
        vec2 p = uv * uOceanTexSize - 0.5;
        vec2 i = floor(p);
        vec2 f = clamp(p - i, 0.0, 1.0);
        vec4 s00 = texelAt(i.x, i.y, invN);
        vec4 s10 = texelAt(i.x + 1.0, i.y, invN);
        vec4 s01 = texelAt(i.x, i.y + 1.0, invN);
        vec4 s11 = texelAt(i.x + 1.0, i.y + 1.0, invN);
        return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
      }

      float cubicW(float p0, float p1, float p2, float p3, float t) {
        float t2 = t * t;
        float t3 = t2 * t;
        float v = 0.5 * (2.0 * p1 + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3);
        return clamp(v, min(p1, p2), max(p1, p2));
      }

      vec4 sampleOceanBicubic(vec2 uv) {
        float invN = 1.0 / max(16.0, uOceanTexSize);
        vec2 p = uv * uOceanTexSize - 0.5;
        vec2 i = floor(p);
        vec2 f = clamp(p - i, 0.0, 1.0);

        float r0 = cubicW(texelAt(i.x - 1.0, i.y - 1.0, invN).r, texelAt(i.x, i.y - 1.0, invN).r, texelAt(i.x + 1.0, i.y - 1.0, invN).r, texelAt(i.x + 2.0, i.y - 1.0, invN).r, f.x);
        vec4 c10 = texelAt(i.x, i.y, invN);
        vec4 c11 = texelAt(i.x + 1.0, i.y, invN);
        vec4 c20 = texelAt(i.x, i.y + 1.0, invN);
        vec4 c21 = texelAt(i.x + 1.0, i.y + 1.0, invN);
        float r1 = cubicW(texelAt(i.x - 1.0, i.y, invN).r, c10.r, c11.r, texelAt(i.x + 2.0, i.y, invN).r, f.x);
        float r2 = cubicW(texelAt(i.x - 1.0, i.y + 1.0, invN).r, c20.r, c21.r, texelAt(i.x + 2.0, i.y + 1.0, invN).r, f.x);
        float r3 = cubicW(texelAt(i.x - 1.0, i.y + 2.0, invN).r, texelAt(i.x, i.y + 2.0, invN).r, texelAt(i.x + 1.0, i.y + 2.0, invN).r, texelAt(i.x + 2.0, i.y + 2.0, invN).r, f.x);
        float hBic = cubicW(r0, r1, r2, r3, f.y);

        vec3 gba = mix(mix(c10.gba, c11.gba, f.x), mix(c20.gba, c21.gba, f.x), f.y);
        return vec4(hBic, gba);
      }

      void main() {
        float terrElevM = -18.0;
        float shoreProx = 0.0;
        float oceanPoly = 0.0;
        float hasData = 0.0;
        if (uOceanHasMask > 0.5 && vOceanDataUv.x >= 0.0 && vOceanDataUv.x <= 1.0 && vOceanDataUv.y >= 0.0 && vOceanDataUv.y <= 1.0) {
          vec4 dSample = uShaderQuality > 0.5 ? sampleOceanBicubic(vOceanDataUv) : sampleOceanBilinear(vOceanDataUv);
          terrElevM = dSample.r;
          shoreProx = dSample.g;
          oceanPoly = dSample.b;
          hasData = dSample.a;
        }

        // Per-pixel bathymetric water depth (positive underwater, negative on dry land)
        float waterDepth = -terrElevM;
        float flatCoastAssist = smoothstep(0.45, 0.85, oceanPoly) * (1.0 - smoothstep(0.05, 0.55, terrElevM));
        waterDepth = max(waterDepth, flatCoastAssist * 0.16);

        if (hasData > 0.5 && waterDepth <= -0.02) discard;

        float distCam = length(vOceanWP - cameraPosition);
        float zoomS = max(1.0, uZoomScale);
        float detailFade = 1.0 - smoothstep(600.0 * zoomS, 9000.0 * zoomS, distCam);
        float windScale = clamp(uWindSpeed / 12.0, 0.25, 2.2);

        vec2 wPerp = vec2(-uWindDir.y, uWindDir.x);
        vec2 rotXZ = vec2(vOceanWP.x * 0.8 - vOceanWP.z * 0.6, vOceanWP.x * 0.6 + vOceanWP.z * 0.8);
        vec2 uv1 = vOceanWP.xz * 0.017 - uWindDir * uTime * (0.042 * windScale);
        vec4 tap1 = texture2D(uWaterNormalTex, uv1);
        vec2 nXY = (tap1.rg * 2.0 - 1.0) * 0.62;
        float foamNoise = tap1.a;

        if (uShaderQuality > 0.5 && detailFade > 0.02) {
          vec2 uv2 = rotXZ * 0.043 - (uWindDir * 0.7 + wPerp * 0.5) * uTime * (0.061 * windScale);
          vec4 tap2 = texture2D(uWaterNormalTex, uv2);
          nXY += (tap2.rg * 2.0 - 1.0) * (0.46 + 0.24 * uRainFactor) * detailFade;
          foamNoise = 0.52 * foamNoise + 0.48 * tap2.a;
        }

        float nAmp = (0.11 + 0.08 * windScale) * (0.35 + 0.65 * detailFade) * (1.0 + 0.4 * uRainFactor);
        vec3 N = normalize(vec3(-vWaveSlopeX + nXY.x * nAmp, 1.0, -vWaveSlopeZ + nXY.y * nAmp));
        vec3 V = normalize(cameraPosition - vOceanWP);
        vec3 refl = reflect(-V, N);

        float cosTheta = clamp(dot(V, N), 0.0, 1.0);
        float fresnel = mix(0.03, 0.96, pow(1.0 - cosTheta, 4.5));

        float cloudShadow = sampleOceanCloudShadow(vOceanWP);
        float dayLight = smoothstep(-0.08, 0.25, uSunDir.y);

        // Smooth depth-driven shallow coastal turquoise -> deep open marine sapphire blue
        float depthShallow = hasData > 0.5 ? (1.0 - smoothstep(0.0, 10.5, max(0.0, waterDepth))) : 0.0;
        float colorShallow = min(depthShallow, 0.35 + 0.65 * pow(clamp(shoreProx, 0.0, 1.0), 1.3));
        vec3 shallowColor = vec3(0.045, 0.33, 0.37);
        vec3 deepColor = vec3(0.012, 0.065, 0.145);
        vec3 waterBody = mix(deepColor, shallowColor, colorShallow);
        waterBody *= (0.10 + 0.90 * dayLight) * mix(0.45, 1.0, cloudShadow);

        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(clamp(refl.y, 0.0, 1.0), 0.44));
        if (uStarVis > 0.1 && uShaderQuality > 1.5 && refl.y > 0.06) {
          float starSparkle = smoothstep(0.93, 0.99, sin(refl.x * 240.0 + uTime * 0.3) * cos(refl.z * 240.0 - uTime * 0.25));
          skyRefl += vec3(0.4, 0.5, 0.7) * starSparkle * uStarVis * 0.55;
        }
        vec3 col = mix(waterBody, skyRefl, fresnel * 0.88);

        // Sun glitter & lunar path reflections
        if (uSunDir.y > -0.02 && uSunDirectVis > 0.01) {
          float glitterExp = mix(160.0, 56.0, uRainFactor);
          float broadExp = 24.0;
          float specTight = pow(max(dot(refl, normalize(uSunDir)), 0.0), glitterExp);
          float specBroad = pow(max(dot(refl, normalize(uSunDir)), 0.0), broadExp) * 0.14;
          col += uSunGlow * (specTight * 1.4 + specBroad) * (0.35 + fresnel) * uSunDirectVis * cloudShadow * smoothstep(-0.02, 0.14, uSunDir.y);
        }
        if (uMoonLightFactor > 0.01 && uMoonDir.y > -0.01) {
          float moonSpec = pow(max(dot(refl, normalize(uMoonDir)), 0.0), 92.0);
          col += uMoonLightColor * moonSpec * (0.3 + fresnel) * uMoonLightFactor * cloudShadow * 0.95;
        }

        // Breaking surf foam strictly inside shallow shoreline depth band [0.01m .. 1.05m]
        float foamDistFade = 1.0 - smoothstep(280.0 * zoomS, 1050.0 * zoomS, distCam);
        float foamDepthBand = hasData > 0.5
          ? (1.0 - smoothstep(0.02, 1.05, max(0.0, waterDepth))) * smoothstep(-0.01, 0.08, waterDepth)
          : 0.0;
        float surfWave = 0.5 + 0.5 * sin(waterDepth * 7.2 - uTime * 1.85 + foamNoise * 4.8);
        float foamAmt = foamDepthBand * foamDistFade * smoothstep(0.32, 0.82, surfWave * 0.58 + foamNoise * 0.52);
        vec3 foamCol = mix(vec3(0.18, 0.22, 0.28), vec3(0.90, 0.95, 0.98), dayLight) * mix(0.55, 1.0, cloudShadow);
        col = mix(col, foamCol, clamp(foamAmt * 0.80, 0.0, 0.80));

        // Exponential distance fog matching terrain/sky
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDist * vFogDist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        // Smooth sub-pixel depth fade right at water's edge
        float shoreAlpha = hasData > 0.5 ? smoothstep(-0.02, 0.28, waterDepth) : 1.0;
        float finalAlpha = clamp(max(shoreAlpha, foamAmt * 0.72 * smoothstep(-0.01, 0.08, waterDepth)), 0.0, 1.0);
        gl_FragColor = vec4(col, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
