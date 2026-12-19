import { clamp } from './math';
import { BiomeCell, MASK_SIZE } from './vegetationRules';
import {
  decodeWaterTileFromPbf,
  ROAD_CLASS_WIDTH_M,
  resolveVectorRoadWidthM,
  type DecodedRoadLine,
  type DecodedWaterTile,
  type TilePoint,
} from './waterTileDecode';

export { ROAD_CLASS_WIDTH_M, resolveVectorRoadWidthM };
export type { DecodedRoadLine, DecodedWaterTile, TilePoint };

const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const WATER_CACHE_NAME = 'openfreemap-water-v1';
const MAX_MEM_TILES = 600;
const TILE_TIMEOUT_MS = 3200;

export const enum WaterBandCell {
  Dry = 0,
  BankBand = 1, // ~1px (6-10m) margin around water: grass/reeds/shrubs allowed, trees blocked
  Water = 2,    // Open water: all vegetation blocked
}

export interface ChunkVectorWaterResult {
  ok: boolean;
  waterBandMask: Uint8Array;
  oceanMask: Uint8Array;
  roadMask: Uint8Array;
  waterPixelCount: number;
  oceanPixelCount: number;
  roadPixelCount: number;
}

interface TileJsonResponse {
  tiles?: string[];
}

// Singleton TileJSON template state (never hardcodes versioned OpenFreeMap build URL)
let tileTemplatePromise: Promise<string | null> | null = null;
const decodedTileCache = new Map<string, DecodedWaterTile>();
const inFlightTileFetches = new Map<string, Promise<DecodedWaterTile | null>>();

let decodeWorker: Worker | null = null;
let workerDisabled = false;
let nextWorkerReqId = 1;
const workerPending = new Map<number, { resolve: (t: DecodedWaterTile | null) => void }>();

function getDecodeWorker(): Worker | null {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (decodeWorker) return decodeWorker;
  try {
    decodeWorker = new Worker(new URL('./waterTileWorker.ts', import.meta.url), { type: 'module' });
    decodeWorker.onmessage = (e: MessageEvent<{ id: number; tile?: DecodedWaterTile }>) => {
      const pending = workerPending.get(e.data.id);
      if (!pending) return;
      workerPending.delete(e.data.id);
      pending.resolve(e.data.tile ?? null);
    };
    decodeWorker.onerror = () => {
      workerDisabled = true;
      for (const p of workerPending.values()) p.resolve(null);
      workerPending.clear();
      decodeWorker = null;
    };
    return decodeWorker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

async function decodeBufferOffThread(buffer: ArrayBuffer): Promise<DecodedWaterTile | null> {
  const worker = getDecodeWorker();
  if (!worker) {
    try {
      return decodeWaterTileFromPbf(buffer);
    } catch {
      return null;
    }
  }
  const id = nextWorkerReqId++;
  return new Promise<DecodedWaterTile | null>((resolve) => {
    workerPending.set(id, { resolve });
    // Transfer the ArrayBuffer zero-copy to the worker
    worker.postMessage({ id, buffer }, [buffer]);
  });
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches the OpenFreeMap TileJSON from https://tiles.openfreemap.org/planet and extracts tiles[0].
 * Caches the resolved template URL for the session; retries briefly if transient error occurs.
 */
export async function getOpenFreeMapTileTemplate(): Promise<string | null> {
  if (tileTemplatePromise) return tileTemplatePromise;
  tileTemplatePromise = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(OPENFREEMAP_TILEJSON_URL, 3500);
        if (res.ok) {
          const json = (await res.json()) as TileJsonResponse;
          if (Array.isArray(json.tiles) && typeof json.tiles[0] === 'string' && json.tiles[0].includes('{z}')) {
            return json.tiles[0];
          }
        }
      } catch {
        // retry once after brief backoff
      }
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
    tileTemplatePromise = null;
    return null;
  })();
  return tileTemplatePromise;
}

function setCachedTile(key: string, tile: DecodedWaterTile): void {
  if (decodedTileCache.has(key)) decodedTileCache.delete(key);
  decodedTileCache.set(key, tile);
  if (decodedTileCache.size > MAX_MEM_TILES) {
    const oldest = decodedTileCache.keys().next().value;
    if (oldest !== undefined) decodedTileCache.delete(oldest);
  }
}

async function readTileFromBrowserCache(url: string): Promise<ArrayBuffer | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(WATER_CACHE_NAME);
    const hit = await cache.match(url);
    if (!hit) return null;
    return await hit.arrayBuffer();
  } catch {
    return null;
  }
}

async function writeTileToBrowserCache(url: string, buffer: ArrayBuffer): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(WATER_CACHE_NAME);
    await cache.put(
      url,
      new Response(buffer, {
        headers: { 'Content-Type': 'application/x-protobuf' },
      })
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Fetches and decodes one z/x/y OpenFreeMap vector tile with memory + Cache API caching and retry/backoff.
 */
export async function fetchDecodedWaterTile(z: number, x: number, y: number): Promise<DecodedWaterTile | null> {
  const n = 1 << z;
  const wrappedX = ((x % n) + n) % n;
  if (y < 0 || y >= n) return null;

  const key = `${z}/${wrappedX}/${y}`;
  const memHit = decodedTileCache.get(key);
  if (memHit) return memHit;

  const existingFlight = inFlightTileFetches.get(key);
  if (existingFlight) return existingFlight;

  const job = (async (): Promise<DecodedWaterTile | null> => {
    const template = await getOpenFreeMapTileTemplate();
    if (!template) return null;
    const url = template
      .replace('{z}', String(z))
      .replace('{x}', String(wrappedX))
      .replace('{y}', String(y));

    // 1. Check Cache API first
    const cachedBuf = await readTileFromBrowserCache(url);
    if (cachedBuf) {
      const decoded = await decodeBufferOffThread(cachedBuf);
      if (decoded) {
        setCachedTile(key, decoded);
        return decoded;
      }
    }

    // 2. Network fetch with backoff retry (tolerates 204 empty ocean tiles cleanly!)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(url, TILE_TIMEOUT_MS);
        if (res.status === 204 || res.status === 404) {
          const empty: DecodedWaterTile = { polygons: [], waterways: [], roads: [] };
          setCachedTile(key, empty);
          return empty;
        }
        if (res.ok) {
          const rawBuf = await res.arrayBuffer();
          const cacheCopy = rawBuf.slice(0);
          void writeTileToBrowserCache(url, cacheCopy);
          const decoded = await decodeBufferOffThread(rawBuf);
          if (decoded) {
            setCachedTile(key, decoded);
            return decoded;
          }
        }
      } catch {
        // retry on transient timeout/network error
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    return null;
  })().finally(() => {
    inFlightTileFetches.delete(key);
  });

  inFlightTileFetches.set(key, job);
  return job;
}

/**
 * Pure software scanline rasterizer with even-odd rule for polygons with holes (used in Node tests and fallback).
 */
export function rasterizeRingsEvenOddOnGrid(
  grid: Uint8Array,
  ringsPx: ReadonlyArray<ReadonlyArray<TilePoint>>,
  size: number,
  fillValue: number
): void {
  if (!ringsPx.length) return;
  let minY = size;
  let maxY = -1;
  for (let r = 0; r < ringsPx.length; r++) {
    const ring = ringsPx[r];
    for (let i = 0; i < ring.length; i++) {
      const py = ring[i][1];
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(size - 1, Math.ceil(maxY));
  if (y0 > y1) return;

  const xs: number[] = [];
  for (let y = y0; y <= y1; y++) {
    xs.length = 0;
    const sy = y + 0.5;
    for (let r = 0; r < ringsPx.length; r++) {
      const pts = ringsPx[r];
      const n = pts.length;
      if (n < 3) continue;
      for (let i = 0; i < n; i++) {
        const [x1, y1p] = pts[i];
        const [x2, y2p] = pts[(i + 1) % n];
        if ((y1p <= sy && y2p > sy) || (y2p <= sy && y1p > sy)) {
          xs.push(x1 + ((sy - y1p) * (x2 - x1)) / (y2p - y1p));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.max(0, Math.floor(xs[i]));
      const xb = Math.min(size - 1, Math.ceil(xs[i + 1]));
      const row = y * size;
      for (let x = xa; x <= xb; x++) {
        grid[row + x] = fillValue;
      }
    }
  }
}

/**
 * Pure software rounded polyline rasterizer onto a mask grid (used in Node tests and fallback).
 */
export function strokeLineOnGrid(
  grid: Uint8Array,
  ptsPx: ReadonlyArray<TilePoint>,
  strokeWidthPx: number,
  size: number,
  fillValue: number
): void {
  if (ptsPx.length < 2) return;
  const rad = Math.max(0.6, strokeWidthPx * 0.5);
  const radSq = rad * rad;
  for (let i = 0; i < ptsPx.length - 1; i++) {
    const [ax, ay] = ptsPx[i];
    const [bx, by] = ptsPx[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - rad));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + rad));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - rad));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(ay, by) + rad));
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      const row = y * size;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const t = lenSq <= 1e-9 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        if ((px - cx) * (px - cx) + (py - cy) * (py - cy) <= radSq) {
          grid[row + x] = fillValue;
        }
      }
    }
  }
}

/**
 * Dilates a water mask by `radiusPx` pixels (default 1 px = ~6-10 m) for tree exclusion.
 * Output encodes WaterBandCell: 0 = dry land, 1 = 1px bank band (trees blocked, grass/shrubs allowed), 2 = water.
 */
export function buildWaterBandMask(
  waterSource: Uint8Array,
  size: number = MASK_SIZE,
  isBiomeMask = true,
  radiusPx = 1
): Uint8Array {
  const n = size * size;
  const out = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const isW = isBiomeMask ? waterSource[i] === BiomeCell.Water : waterSource[i] > 0;
    if (isW) out[i] = WaterBandCell.Water;
  }

  for (let y = 0; y < size; y++) {
    const y0 = Math.max(0, y - radiusPx);
    const y1 = Math.min(size - 1, y + radiusPx);
    const row = y * size;
    for (let x = 0; x < size; x++) {
      if (out[row + x] === WaterBandCell.Water) continue;
      const x0 = Math.max(0, x - radiusPx);
      const x1 = Math.min(size - 1, x + radiusPx);
      let nearWater = false;
      for (let ny = y0; ny <= y1 && !nearWater; ny++) {
        const nrow = ny * size;
        for (let nx = x0; nx <= x1; nx++) {
          if (out[nrow + nx] === WaterBandCell.Water) {
            nearWater = true;
            break;
          }
        }
      }
      if (nearWater) out[row + x] = WaterBandCell.BankBand;
    }
  }

  return out;
}

export interface QuadrantTileEntry {
  dx: number; // 0 or 1
  dy: number; // 0 or 1
  tile: DecodedWaterTile;
}

/**
 * Rasterizes the 4 z14 child OpenFreeMap tiles onto the chunk's 512x512 biomeMask (BiomeCell.Water),
 * ocean-class mask (`oceanMask`), and optional road/rail mask (`roadMask`).
 * Uses Canvas 2D `'evenodd'` in browser and pure JS fallback in Node.
 */
export function rasterizeVectorWaterTiles(
  quads: ReadonlyArray<QuadrantTileEntry>,
  chunkSizeM: number,
  biomeMask: Uint8Array,
  oceanMask: Uint8Array,
  size: number = MASK_SIZE,
  roadMask?: Uint8Array
): { waterPixelCount: number; oceanPixelCount: number; roadPixelCount: number } {
  const half = size * 0.5;
  const mppMask = Math.max(0.5, chunkSizeM / size);
  let waterPixelCount = 0;
  let oceanPixelCount = 0;
  let roadPixelCount = 0;

  if (typeof document !== 'undefined') {
    // Browser path: Canvas 2D fill('evenodd') + round stroke
    const waterCv = document.createElement('canvas');
    waterCv.width = waterCv.height = size;
    const wCtx = waterCv.getContext('2d')!;
    wCtx.clearRect(0, 0, size, size);
    wCtx.fillStyle = '#ffffff';
    wCtx.strokeStyle = '#ffffff';
    wCtx.lineCap = 'round';
    wCtx.lineJoin = 'round';

    let hasOceanPolys = false;
    let hasRoads = false;
    for (const q of quads) {
      if (!hasOceanPolys && q.tile.polygons.some((p) => p.waterClass === 'ocean' || p.waterClass === 'sea')) {
        hasOceanPolys = true;
      }
      if (!hasRoads && roadMask && q.tile.roads && q.tile.roads.length > 0) {
        hasRoads = true;
      }
    }

    let oCtx: CanvasRenderingContext2D | null = null;
    let oceanCv: HTMLCanvasElement | null = null;
    if (hasOceanPolys) {
      oceanCv = document.createElement('canvas');
      oceanCv.width = oceanCv.height = size;
      oCtx = oceanCv.getContext('2d')!;
      oCtx.clearRect(0, 0, size, size);
      oCtx.fillStyle = '#ffffff';
    }

    let rCtx: CanvasRenderingContext2D | null = null;
    let roadCv: HTMLCanvasElement | null = null;
    if (hasRoads && roadMask) {
      roadCv = document.createElement('canvas');
      roadCv.width = roadCv.height = size;
      rCtx = roadCv.getContext('2d')!;
      rCtx.clearRect(0, 0, size, size);
      rCtx.strokeStyle = '#ffffff';
      rCtx.lineCap = 'round';
      rCtx.lineJoin = 'round';
    }

    for (const q of quads) {
      const qx = q.dx * half;
      const qy = q.dy * half;

      for (let i = 0; i < q.tile.polygons.length; i++) {
        const poly = q.tile.polygons[i];
        wCtx.beginPath();
        for (let r = 0; r < poly.rings.length; r++) {
          const ring = poly.rings[r];
          if (ring.length < 3) continue;
          wCtx.moveTo(qx + ring[0][0] * half, qy + ring[0][1] * half);
          for (let p = 1; p < ring.length; p++) {
            wCtx.lineTo(qx + ring[p][0] * half, qy + ring[p][1] * half);
          }
          wCtx.closePath();
        }
        wCtx.fill('evenodd');

        if (oCtx && (poly.waterClass === 'ocean' || poly.waterClass === 'sea')) {
          oCtx.beginPath();
          for (let r = 0; r < poly.rings.length; r++) {
            const ring = poly.rings[r];
            if (ring.length < 3) continue;
            oCtx.moveTo(qx + ring[0][0] * half, qy + ring[0][1] * half);
            for (let p = 1; p < ring.length; p++) {
              oCtx.lineTo(qx + ring[p][0] * half, qy + ring[p][1] * half);
            }
            oCtx.closePath();
          }
          oCtx.fill('evenodd');
        }
      }

      for (let i = 0; i < q.tile.waterways.length; i++) {
        const ww = q.tile.waterways[i];
        const pxW = Math.max(1.2, ww.widthM / mppMask);
        wCtx.lineWidth = pxW;
        wCtx.beginPath();
        for (let l = 0; l < ww.lines.length; l++) {
          const pts = ww.lines[l];
          if (pts.length < 2) continue;
          wCtx.moveTo(qx + pts[0][0] * half, qy + pts[0][1] * half);
          for (let p = 1; p < pts.length; p++) {
            wCtx.lineTo(qx + pts[p][0] * half, qy + pts[p][1] * half);
          }
        }
        wCtx.stroke();
      }

      if (rCtx && q.tile.roads) {
        for (let i = 0; i < q.tile.roads.length; i++) {
          const rd = q.tile.roads[i];
          // Class width in meters + 1 px margin on each side (+2 px total stroke width)
          const pxW = Math.max(1.2, rd.widthM / mppMask) + 2;
          rCtx.lineWidth = pxW;
          rCtx.beginPath();
          for (let l = 0; l < rd.lines.length; l++) {
            const pts = rd.lines[l];
            if (pts.length < 2) continue;
            rCtx.moveTo(qx + pts[0][0] * half, qy + pts[0][1] * half);
            for (let p = 1; p < pts.length; p++) {
              rCtx.lineTo(qx + pts[p][0] * half, qy + pts[p][1] * half);
            }
          }
          rCtx.stroke();
        }
      }
    }

    const wData = wCtx.getImageData(0, 0, size, size).data;
    const oData = oCtx ? oCtx.getImageData(0, 0, size, size).data : null;
    const rData = rCtx ? rCtx.getImageData(0, 0, size, size).data : null;
    for (let k = 0; k < size * size; k++) {
      if (wData[k * 4 + 3] >= 96) {
        biomeMask[k] = BiomeCell.Water;
        waterPixelCount++;
      }
      if (oData && oData[k * 4 + 3] >= 96) {
        oceanMask[k] = 1;
        oceanPixelCount++;
      }
      if (roadMask && rData && rData[k * 4 + 3] >= 64) {
        roadMask[k] = 1;
        roadPixelCount++;
      }
    }
    return { waterPixelCount, oceanPixelCount, roadPixelCount };
  }

  // Software fallback (Node tests)
  const waterTmp = new Uint8Array(size * size);
  for (const q of quads) {
    const qx = q.dx * half;
    const qy = q.dy * half;

    for (let i = 0; i < q.tile.polygons.length; i++) {
      const poly = q.tile.polygons[i];
      const pxRings = poly.rings.map((ring) =>
        ring.map(([rx, ry]) => [qx + rx * half, qy + ry * half] as TilePoint)
      );
      rasterizeRingsEvenOddOnGrid(waterTmp, pxRings, size, 1);
      if (poly.waterClass === 'ocean' || poly.waterClass === 'sea') {
        rasterizeRingsEvenOddOnGrid(oceanMask, pxRings, size, 1);
      }
    }

    for (let i = 0; i < q.tile.waterways.length; i++) {
      const ww = q.tile.waterways[i];
      const pxW = Math.max(1.2, ww.widthM / mppMask);
      for (let l = 0; l < ww.lines.length; l++) {
        const pxPts = ww.lines[l].map(([rx, ry]) => [qx + rx * half, qy + ry * half] as TilePoint);
        strokeLineOnGrid(waterTmp, pxPts, pxW, size, 1);
      }
    }

    if (roadMask && q.tile.roads) {
      for (let i = 0; i < q.tile.roads.length; i++) {
        const rd = q.tile.roads[i];
        const pxW = Math.max(1.2, rd.widthM / mppMask) + 2;
        for (let l = 0; l < rd.lines.length; l++) {
          const pxPts = rd.lines[l].map(([rx, ry]) => [qx + rx * half, qy + ry * half] as TilePoint);
          strokeLineOnGrid(roadMask, pxPts, pxW, size, 1);
        }
      }
    }
  }

  for (let k = 0; k < size * size; k++) {
    if (waterTmp[k] > 0) {
      biomeMask[k] = BiomeCell.Water;
      waterPixelCount++;
    }
    if (oceanMask[k] > 0) oceanPixelCount++;
    if (roadMask && roadMask[k] > 0) roadPixelCount++;
  }
  return { waterPixelCount, oceanPixelCount, roadPixelCount };
}

/**
 * Fetches the 4 z14 child OpenFreeMap vector tiles for a z13 terrain chunk and stamps water and roads into its 512x512 masks.
 */
export async function fetchAndRasterizeChunkVectorWater(
  z13x: number,
  z13y: number,
  chunkSizeM: number,
  biomeMask: Uint8Array,
  size: number = MASK_SIZE
): Promise<ChunkVectorWaterResult> {
  const coords: Array<{ dx: number; dy: number; x14: number; y14: number }> = [
    { dx: 0, dy: 0, x14: z13x * 2, y14: z13y * 2 },
    { dx: 1, dy: 0, x14: z13x * 2 + 1, y14: z13y * 2 },
    { dx: 0, dy: 1, x14: z13x * 2, y14: z13y * 2 + 1 },
    { dx: 1, dy: 1, x14: z13x * 2 + 1, y14: z13y * 2 + 1 },
  ];

  const tiles = await Promise.all(coords.map((c) => fetchDecodedWaterTile(14, c.x14, c.y14)));
  const quads: QuadrantTileEntry[] = [];
  let okCount = 0;
  for (let i = 0; i < coords.length; i++) {
    const t = tiles[i];
    if (t) {
      okCount++;
      quads.push({ dx: coords[i].dx, dy: coords[i].dy, tile: t });
    }
  }

  const oceanMask = new Uint8Array(size * size);
  const roadMask = new Uint8Array(size * size);
  const { waterPixelCount, oceanPixelCount, roadPixelCount } = rasterizeVectorWaterTiles(
    quads,
    chunkSizeM,
    biomeMask,
    oceanMask,
    size,
    roadMask
  );
  const waterBandMask = buildWaterBandMask(biomeMask, size, true, 1);

  return {
    ok: okCount > 0,
    waterBandMask,
    oceanMask,
    roadMask,
    waterPixelCount,
    oceanPixelCount,
    roadPixelCount,
  };
}

/**
 * Placement-time geometric safety net: rejects any candidate on a flat DEM plateau
 * whose elevation matches a nearby known water body (within ~45m), even if vector tiles
 * and OSM both missed an oxbow, bay, or lagoon edge.
 */
export function isFlatPlateauAdjacentToWater(
  H: Float32Array,
  u: number,
  v: number,
  demWater?: Uint8Array | null,
  waterBandMask?: Uint8Array | null,
  tileRes = 256,
  maskSize = MASK_SIZE
): boolean {
  const gx = Math.min(tileRes - 1, Math.max(0, Math.round(u * (tileRes - 1))));
  const gz = Math.min(tileRes - 1, Math.max(0, Math.round(v * (tileRes - 1))));
  const h0 = H[gz * tileRes + gx];

  // Check immediate 3x3 DEM flatness (flat plateau <= 0.25m local range)
  let minH = h0;
  let maxH = h0;
  for (let dz = -1; dz <= 1; dz++) {
    const nz = gz + dz;
    if (nz < 0 || nz >= tileRes) continue;
    const row = nz * tileRes;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = gx + dx;
      if (nx < 0 || nx >= tileRes) continue;
      const nh = H[row + nx];
      if (nh < minH) minH = nh;
      if (nh > maxH) maxH = nh;
    }
  }
  if (maxH - minH > 0.25) return false;

  // Scan nearby cells (up to 4 DEM pixels ~40-60m) for a water pixel at matching elevation
  const r = 4;
  for (let dz = -r; dz <= r; dz++) {
    const nz = gz + dz;
    if (nz < 0 || nz >= tileRes) continue;
    const row = nz * tileRes;
    const mz = Math.min(maskSize - 1, Math.round((nz / (tileRes - 1)) * (maskSize - 1)));
    const mRow = mz * maskSize;
    for (let dx = -r; dx <= r; dx++) {
      const nx = gx + dx;
      if (nx < 0 || nx >= tileRes) continue;
      const nh = H[row + nx];
      if (Math.abs(nh - h0) > 0.35) continue;
      if (demWater && demWater[row + nx] !== 0) return true;
      if (waterBandMask) {
        const mx = Math.min(maskSize - 1, Math.round((nx / (tileRes - 1)) * (maskSize - 1)));
        if (waterBandMask[mRow + mx] === WaterBandCell.Water) return true;
      }
    }
  }
  return false;
}

export const WATER_TEXTURE_PAD = 48;
export const WATER_MAX_SHORE_DIST_M = 225;
export const WATER_SDF_HALF_BAND_M = 16;

export interface WaterFallbackInput {
  rgba: Uint8ClampedArray;
  rgbaSize?: number;
  size?: number;
  heights?: Float32Array | null;
  heightSize?: number;
  chunkSizeM: number;
  /** Optional known seed water grid (`size * size`, non-zero = water from vector tiles, ocean mask, DEM water, OSM). */
  seedWater?: Uint8Array | null;
  /** Optional biome mask (`size * size`) computed BEFORE vector/OSM/DEM water stamping. */
  biomeMask?: Uint8Array | null;
  /** Optional rasterized road/rail mask (`size * size`, non-zero = road/rail). Trusted water always wins over roads. */
  roadMask?: Uint8Array | null;
  outWater?: Uint8Array;
}

export interface WaterFallbackResult {
  waterMask: Uint8Array;
  waterPixelCount: number;
  fallbackPixelCount: number;
}

/**
 * Computes a robust binary water mask (`0` = land, `1` = water) from the union of:
 *   1) `seedWater` (vector water polygons/waterways, ocean mask, DEM sea/lakes, OSM water)
 *   2) Elevation-gated shoreline flood-fill from `seedWater` into adjacent flat non-vegetated water edges
 *   3) Color + DEM flatness fallback catching unmapped lakes, ponds, harbors, bays, and slow rivers
 *      while rejecting sloped terrain, noisy city blocks, and small isolated roof/shadow specks.
 */
export function detectWaterFallbackMask(input: WaterFallbackInput): WaterFallbackResult {
  const size = input.size ?? MASK_SIZE;
  const rgbaSize = input.rgbaSize ?? size;
  const n = size * size;
  const out = input.outWater && input.outWater.length === n ? input.outWater : new Uint8Array(n);
  out.fill(0);

  const seed = input.seedWater;
  const isSeed = new Uint8Array(n);
  let waterPixelCount = 0;
  if (seed) {
    for (let k = 0; k < n; k++) {
      if (seed[k] > 0) {
        out[k] = 1;
        isSeed[k] = 1;
        waterPixelCount++;
      }
    }
  }

  // Precompute DEM elevation and local 3x3 height range mapped onto the mask grid
  const heights = input.heights;
  const hSize = input.heightSize ?? 256;
  const hasHeights = Boolean(heights && heights.length >= hSize * hSize);
  let altArr: Float32Array | null = null;
  let hRangeArr: Float32Array | null = null;

  if (hasHeights && heights) {
    const hn = hSize * hSize;
    const rawRange = new Float32Array(hn);
    for (let y = 0; y < hSize; y++) {
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y < hSize - 1 ? y + 1 : hSize - 1;
      for (let x = 0; x < hSize; x++) {
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x < hSize - 1 ? x + 1 : hSize - 1;
        const center = heights[y * hSize + x];
        let minH = center;
        let maxH = center;
        for (let ny = y0; ny <= y1; ny++) {
          const row = ny * hSize;
          for (let nx = x0; nx <= x1; nx++) {
            const nh = heights[row + nx];
            if (nh < minH) minH = nh;
            if (nh > maxH) maxH = nh;
          }
        }
        rawRange[y * hSize + x] = maxH - minH;
      }
    }

    altArr = new Float32Array(n);
    hRangeArr = new Float32Array(n);
    const hScale = size > 1 ? (hSize - 1) / (size - 1) : 0;
    for (let y = 0; y < size; y++) {
      const hy = clamp(y * hScale, 0, hSize - 1);
      const hy0 = hy | 0;
      const hy1 = Math.min(hSize - 1, hy0 + 1);
      const fy = hy - hy0;
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const hx = clamp(x * hScale, 0, hSize - 1);
        const hx0 = hx | 0;
        const hx1 = Math.min(hSize - 1, hx0 + 1);
        const fx = hx - hx0;
        const i00 = hy0 * hSize + hx0;
        const i10 = hy0 * hSize + hx1;
        const i01 = hy1 * hSize + hx0;
        const i11 = hy1 * hSize + hx1;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        altArr[row + x] = heights[i00] * w00 + heights[i10] * w10 + heights[i01] * w01 + heights[i11] * w11;
        let hR = w00 > 0.15 ? rawRange[i00] : 0;
        if (w10 > 0.15 && rawRange[i10] > hR) hR = rawRange[i10];
        if (w01 > 0.15 && rawRange[i01] > hR) hR = rawRange[i01];
        if (w11 > 0.15 && rawRange[i11] > hR) hR = rawRange[i11];
        hRangeArr[row + x] = hR;
      }
    }
  }

  // Extract RGB / luminance / chroma / greenExcess on the mask grid
  const rArr = new Uint8Array(n);
  const gArr = new Uint8Array(n);
  const bArr = new Uint8Array(n);
  const lumArr = new Float32Array(n);
  const chromaArr = new Float32Array(n);
  const imgScale = rgbaSize / size;

  for (let y = 0; y < size; y++) {
    const sy = Math.min(rgbaSize - 1, Math.floor((y + 0.5) * imgScale));
    const sRow = sy * rgbaSize;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const sx = Math.min(rgbaSize - 1, Math.floor((x + 0.5) * imgScale));
      const s4 = (sRow + sx) * 4;
      const r = input.rgba[s4];
      const g = input.rgba[s4 + 1];
      const b = input.rgba[s4 + 2];
      const k = row + x;
      rArr[k] = r;
      gArr[k] = g;
      bArr[k] = b;
      lumArr[k] = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      chromaArr[k] = maxC - minC;
    }
  }

  // Local 3x3 texture smoothness & color classification
  // 0 = land, 1 = strong blue/teal candidate, 2 = smooth dark/murky candidate
  const cand = new Uint8Array(n);
  const localContrast = new Float32Array(n);

  for (let y = 0; y < size; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < size - 1 ? y + 1 : size - 1;
    const row = y * size;

    for (let x = 0; x < size; x++) {
      const k = row + x;
      const l = lumArr[k];
      const chroma = chromaArr[k];
      let minL = l;
      let maxL = l;
      let minC = chroma;
      let maxC = chroma;
      let flatCount = 0;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < size - 1 ? x + 1 : size - 1;

      for (let ny = y0; ny <= y1; ny++) {
        const nRow = ny * size;
        for (let nx = x0; nx <= x1; nx++) {
          const nk = nRow + nx;
          const nl = lumArr[nk];
          const nc = chromaArr[nk];
          if (nl < minL) minL = nl;
          if (nl > maxL) maxL = nl;
          if (nc < minC) minC = nc;
          if (nc > maxC) maxC = nc;
          if (Math.abs(nl - l) <= 7) flatCount++;
        }
      }

      const contrast = maxL - minL;
      const chromaContrast = maxC - minC;
      localContrast[k] = contrast;
      if (out[k]) continue;

      // Reject clouds / snow / bright white roofs
      if (l > 200 && chroma < 24) continue;

      const hRange = hRangeArr ? hRangeArr[k] : 0;
      const alt = altArr ? altArr[k] : 0;
      const isCoastalLevel = Boolean(altArr) && alt <= 0.65 && alt >= -20 && hRange <= 1.65;
      const isFlatDem = !hRangeArr || hRange <= 1.25 || isCoastalLevel;
      if (!isFlatDem) continue;

      const isVeryFlat = !hRangeArr || hRange <= 0.48;
      const isLocallyFlat = contrast <= 8 || flatCount >= 5;
      const isLowTexSmooth =
        (contrast <= 8 && chromaContrast <= 7 && flatCount >= 5) ||
        (contrast <= 5 && flatCount >= 6);

      const r = rArr[k];
      const g = gArr[k];
      const b = bArr[k];
      const greenExcess = g - Math.max(r, b);

      const isBlueWater =
        b > r + 6 &&
        b >= g - 6 &&
        l < 178 &&
        (isLocallyFlat || b > r + 14);
      const isTealWater =
        b >= r + 12 &&
        g >= r + 6 &&
        l < 175 &&
        isLocallyFlat &&
        (isVeryFlat || isCoastalLevel);
      const isDarkWater =
        l < 46 &&
        greenExcess < 5 &&
        isLocallyFlat &&
        (isVeryFlat || isCoastalLevel || b >= r - 2);
      const isMurkyFlatWater =
        (isVeryFlat || isCoastalLevel) &&
        isLowTexSmooth &&
        l >= 16 &&
        l <= 118 &&
        greenExcess < 6 &&
        chroma <= 26 &&
        (b >= r - 6 || r - b < 12);

      if (isBlueWater || isTealWater) {
        cand[k] = 1;
      } else if (isDarkWater || isMurkyFlatWater) {
        cand[k] = 2;
      }
    }
  }

  // Requirement 1: Reject murky/dark candidates (cand = 2) inside or within 3 mask pixels
  // of Excluded/urban cells from the pre-water biome mask (excluding pixels that are themselves
  // water candidates so smooth unmapped natural ponds remain intact).
  const biomeMask = input.biomeMask;
  let urbanSeed: Uint8Array | null = null;
  if (biomeMask && biomeMask.length === n) {
    urbanSeed = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      if (biomeMask[k] === BiomeCell.Excluded && cand[k] === 0 && !out[k]) {
        urbanSeed[k] = 1;
      }
    }
    const urbanNear = dilateBinaryMaskSeparable(urbanSeed, size, 3);
    for (let k = 0; k < n; k++) {
      if (cand[k] === 2 && urbanNear[k]) {
        cand[k] = 0;
      }
    }
  }

  // Reject any murky/dark fallback candidate inside roadMask or within 1 px of it.
  // Trusted water (isSeed) is untouched and always wins over roads (e.g., rivers under bridges).
  const roadMask = input.roadMask && input.roadMask.length === n ? input.roadMask : null;
  const roadNear = roadMask ? dilateBinaryMaskSeparable(roadMask, size, 1) : null;
  if (roadNear) {
    for (let k = 0; k < n; k++) {
      if (cand[k] === 2 && roadNear[k]) {
        cand[k] = 0;
      }
    }
  }

  // Flood-fill short shore alignment gaps (at most 3 px) from seed water across matching flat
  // non-vegetated water pixels; never expand into roadMask or urban cells.
  let fallbackPixelCount = 0;
  if (waterPixelCount > 0) {
    const queue = new Int32Array(n);
    const seedDist = new Uint8Array(n);
    const seedElev = new Float32Array(n);
    let qHead = 0;
    let qTail = 0;
    const maxSealSteps = 3;

    for (let k = 0; k < n; k++) {
      if (isSeed[k]) {
        seedDist[k] = 0;
        seedElev[k] = altArr ? altArr[k] : 0;
        queue[qTail++] = k;
      } else {
        seedDist[k] = 255;
      }
    }

    while (qHead < qTail) {
      const k = queue[qHead++];
      const d = seedDist[k];
      if (d >= maxSealSteps) continue;
      const nd = d + 1;
      const sAlt = seedElev[k];
      const x = k % size;
      const y = (k / size) | 0;

      const tryNeighbor = (nx: number, ny: number) => {
        const nk = ny * size + nx;
        if (out[nk] || seedDist[nk] <= nd) return;
        if (roadMask && roadMask[nk]) return;
        if (roadNear && roadNear[nk] && cand[nk] !== 1) return;
        if (urbanSeed && urbanSeed[nk]) return;
        const l = lumArr[nk];
        const c = chromaArr[nk];
        if (l > 175 || (l > 155 && c < 22)) return; // never expand into bright beaches/clouds/buildings
        const r = rArr[nk];
        const g = gArr[nk];
        const b = bArr[nk];
        const greenExcess = g - Math.max(r, b);
        if (greenExcess >= 9 && localContrast[nk] >= 8) return; // keep lush bank vegetation dry

        if (altArr && hRangeArr) {
          const nAlt = altArr[nk];
          if (hRangeArr[nk] > 0.75 || Math.abs(nAlt - sAlt) > 0.48) return;
        }
        // Only bridge if pixel has plausible water color/smoothness or is immediate 1-2px coast seam
        if (cand[nk] === 0 && !(nd <= 2 && (b >= r - 6 || l < 96))) return;

        seedDist[nk] = nd;
        seedElev[nk] = sAlt;
        out[nk] = 1;
        waterPixelCount++;
        fallbackPixelCount++;
        queue[qTail++] = nk;
      };

      if (x > 0) tryNeighbor(x - 1, y);
      if (x < size - 1) tryNeighbor(x + 1, y);
      if (y > 0) tryNeighbor(x, y - 1);
      if (y < size - 1) tryNeighbor(x, y + 1);
    }
  }

  // Accept remaining color+flatness candidates that pass local neighborhood consistency
  // (strong blue/teal >= 3 neighbors in 3x3; murky/dark component >= 6 connected pixels)
  const strongAccepted = new Uint8Array(n);
  for (let y = 0; y < size; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < size - 1 ? y + 1 : size - 1;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const k = row + x;
      if (out[k] || cand[k] !== 1) continue;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < size - 1 ? x + 1 : size - 1;
      let nbCount = 0;
      for (let ny = y0; ny <= y1; ny++) {
        const nRow = ny * size;
        for (let nx = x0; nx <= x1; nx++) {
          const nk = nRow + nx;
          if (out[nk] || cand[nk] > 0) nbCount++;
        }
      }
      if (nbCount >= 3) strongAccepted[k] = 1;
    }
  }
  for (let k = 0; k < n; k++) {
    if (strongAccepted[k]) {
      out[k] = 1;
      waterPixelCount++;
      fallbackPixelCount++;
    }
  }

  // First pass: dark/murky (cand = 2) components touching seed water may ONLY accept pixels within
  // 3 px geodesic distance of seed water AND passing the morphological thickness test (erode/dilate 2).
  // Never accept an entire dark component simply because one pixel touches seed water (e.g. a road/bridge).
  const visited = new Uint8Array(n);
  const compQueue = new Int32Array(n);
  const compCells: number[] = [];
  const standaloneCand = new Uint8Array(n);
  const touchedNearSeed = new Uint8Array(n);
  let hasTouchedNearSeed = false;

  // Bounded geodesic distance (max 3 px) from seed water through water/cand=2 pixels (never crossing roadMask)
  const MAX_TOUCH_GEODESIC_PX = 3;
  const geoDist = new Uint8Array(n);
  if (waterPixelCount > 0) {
    geoDist.fill(255);
    let gHead = 0;
    let gTail = 0;
    for (let k = 0; k < n; k++) {
      if (isSeed[k]) {
        geoDist[k] = 0;
        compQueue[gTail++] = k;
      }
    }
    while (gHead < gTail) {
      const k = compQueue[gHead++];
      const d = geoDist[k];
      if (d >= MAX_TOUCH_GEODESIC_PX) continue;
      const nd = d + 1;
      const x = k % size;
      const y = (k / size) | 0;
      const step = (nx: number, ny: number) => {
        const nk = ny * size + nx;
        if (geoDist[nk] <= nd) return;
        if (roadNear && roadNear[nk]) return;
        if (urbanSeed && urbanSeed[nk]) return;
        if (!out[nk] && cand[nk] === 0) return;
        geoDist[nk] = nd;
        compQueue[gTail++] = nk;
      };
      if (x > 0) step(x - 1, y);
      if (x < size - 1) step(x + 1, y);
      if (y > 0) step(x, y - 1);
      if (y < size - 1) step(x, y + 1);
    }
  }

  for (let start = 0; start < n; start++) {
    if (out[start] || cand[start] !== 2 || visited[start]) continue;
    let qH = 0;
    let qT = 0;
    compCells.length = 0;
    let touchesExistingWater = false;
    visited[start] = 1;
    compQueue[qT++] = start;

    while (qH < qT) {
      const idx = compQueue[qH++];
      compCells.push(idx);
      const x = idx % size;
      const y = (idx / size) | 0;
      const checkNb = (nx: number, ny: number) => {
        const ni = ny * size + nx;
        if (out[ni]) {
          touchesExistingWater = true;
          return;
        }
        if (!visited[ni] && cand[ni] > 0) {
          visited[ni] = 1;
          compQueue[qT++] = ni;
        }
      };
      if (x > 0) checkNb(x - 1, y);
      if (x < size - 1) checkNb(x + 1, y);
      if (y > 0) checkNb(x, y - 1);
      if (y < size - 1) checkNb(x, y + 1);
    }

    if (touchesExistingWater) {
      for (let i = 0; i < compCells.length; i++) {
        const ci = compCells[i];
        if (!out[ci] && geoDist[ci] <= MAX_TOUCH_GEODESIC_PX) {
          touchedNearSeed[ci] = 1;
          hasTouchedNearSeed = true;
        }
      }
    } else {
      for (let i = 0; i < compCells.length; i++) {
        standaloneCand[compCells[i]] = 1;
      }
    }
  }

  if (hasTouchedNearSeed) {
    // Thickness test (erode by 2 then dilate by 2) evaluated against seed water + near-seed candidates
    // so thick embayments touching seed water remain intact while thin roads/cracks are removed.
    const unionMask = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      if (isSeed[k] || out[k] || touchedNearSeed[k]) unionMask[k] = 1;
    }
    const erodedNear = erodeBinaryMaskSeparable(unionMask, size, 2);
    const openedNear = dilateBinaryMaskSeparable(erodedNear, size, 2);
    for (let k = 0; k < n; k++) {
      if (touchedNearSeed[k] && openedNear[k] && !out[k]) {
        out[k] = 1;
        waterPixelCount++;
        fallbackPixelCount++;
      }
    }
  }

  // Requirement 2: Reject standalone murky/dark candidates in busy 9x9 urban-texture areas
  // (large 9x9 luminance range combined with high local sharp-edge density).
  let hasStandalone = false;
  for (let k = 0; k < n; k++) {
    if (standaloneCand[k]) {
      hasStandalone = true;
      break;
    }
  }

  if (hasStandalone) {
    const busy9x9 = compute9x9UrbanBusyMask(lumArr, localContrast, size);
    for (let k = 0; k < n; k++) {
      if (standaloneCand[k] && busy9x9[k]) {
        standaloneCand[k] = 0;
      }
    }

    // Requirement 3: Morphological opening (erode by 2 then dilate by 2) removes thin linear
    // shapes such as asphalt streets, ditches, and roads while keeping compact ponds/lakes.
    const eroded = erodeBinaryMaskSeparable(standaloneCand, size, 2);
    const opened = dilateBinaryMaskSeparable(eroded, size, 2);
    for (let k = 0; k < n; k++) {
      standaloneCand[k] = standaloneCand[k] && opened[k] ? 1 : 0;
    }

    // Requirement 4: Standalone murky/dark components must have >= 80 pixels,
    // bounding box >= 6x6, and fill ratio > 0.45 of the bounding box.
    const visitedStandalone = new Uint8Array(n);
    const MIN_STANDALONE_PIXELS = 80;
    const MIN_STANDALONE_BBOX = 6;
    const MIN_STANDALONE_FILL = 0.45;

    for (let start = 0; start < n; start++) {
      if (!standaloneCand[start] || out[start] || visitedStandalone[start]) continue;
      let qH = 0;
      let qT = 0;
      compCells.length = 0;
      let minX = size;
      let maxX = -1;
      let minY = size;
      let maxY = -1;
      visitedStandalone[start] = 1;
      compQueue[qT++] = start;

      while (qH < qT) {
        const idx = compQueue[qH++];
        compCells.push(idx);
        const x = idx % size;
        const y = (idx / size) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const checkNb = (nx: number, ny: number) => {
          const ni = ny * size + nx;
          if (!visitedStandalone[ni] && standaloneCand[ni] && !out[ni]) {
            visitedStandalone[ni] = 1;
            compQueue[qT++] = ni;
          }
        };
        if (x > 0) checkNb(x - 1, y);
        if (x < size - 1) checkNb(x + 1, y);
        if (y > 0) checkNb(x, y - 1);
        if (y < size - 1) checkNb(x, y + 1);
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const area = compCells.length;
      if (
        area >= MIN_STANDALONE_PIXELS &&
        bw >= MIN_STANDALONE_BBOX &&
        bh >= MIN_STANDALONE_BBOX &&
        area > MIN_STANDALONE_FILL * bw * bh
      ) {
        for (let i = 0; i < area; i++) {
          const ci = compCells[i];
          if (!out[ci]) {
            out[ci] = 1;
            waterPixelCount++;
            fallbackPixelCount++;
          }
        }
      }
    }
  }

  return { waterMask: out, waterPixelCount, fallbackPixelCount };
}

function dilateBinaryMaskSeparable(src: Uint8Array, size: number, radius: number): Uint8Array {
  const n = size * size;
  const tmp = new Uint8Array(n);
  const out = new Uint8Array(n);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let run = 0;
    const initEnd = Math.min(size - 1, radius);
    for (let x = 0; x <= initEnd; x++) run += src[row + x];
    for (let x = 0; x < size; x++) {
      tmp[row + x] = run > 0 ? 1 : 0;
      const rem = x - radius;
      const add = x + radius + 1;
      if (rem >= 0) run -= src[row + rem];
      if (add < size) run += src[row + add];
    }
  }
  for (let x = 0; x < size; x++) {
    let run = 0;
    const initEnd = Math.min(size - 1, radius);
    for (let y = 0; y <= initEnd; y++) run += tmp[y * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = run > 0 ? 1 : 0;
      const rem = y - radius;
      const add = y + radius + 1;
      if (rem >= 0) run -= tmp[rem * size + x];
      if (add < size) run += tmp[add * size + x];
    }
  }
  return out;
}

function erodeBinaryMaskSeparable(src: Uint8Array, size: number, radius: number): Uint8Array {
  const n = size * size;
  const tmp = new Uint8Array(n);
  const out = new Uint8Array(n);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let zeros = 0;
    const initEnd = Math.min(size - 1, radius);
    for (let x = 0; x <= initEnd; x++) if (!src[row + x]) zeros++;
    for (let x = 0; x < size; x++) {
      tmp[row + x] = zeros === 0 ? 1 : 0;
      const rem = x - radius;
      const add = x + radius + 1;
      if (rem >= 0 && !src[row + rem]) zeros--;
      if (add < size && !src[row + add]) zeros++;
    }
  }
  for (let x = 0; x < size; x++) {
    let zeros = 0;
    const initEnd = Math.min(size - 1, radius);
    for (let y = 0; y <= initEnd; y++) if (!tmp[y * size + x]) zeros++;
    for (let y = 0; y < size; y++) {
      out[y * size + x] = zeros === 0 ? 1 : 0;
      const rem = y - radius;
      const add = y + radius + 1;
      if (rem >= 0 && !tmp[rem * size + x]) zeros--;
      if (add < size && !tmp[add * size + x]) zeros++;
    }
  }
  return out;
}

/**
 * Flags pixels in a 9x9 window (radius = 4) that exhibit urban-like texture:
 * large luminance span (> 40) combined with high sharp-edge density (>= 30/81 pixels
 * with 3x3 luminance contrast >= 24).
 */
function compute9x9UrbanBusyMask(
  lumArr: Float32Array,
  localContrast: Float32Array,
  size: number
): Uint8Array {
  const n = size * size;
  const r = 4;
  const tmpMin = new Float32Array(n);
  const tmpMax = new Float32Array(n);
  const edge = new Uint8Array(n);
  const tmpEdge = new Uint16Array(n);

  for (let k = 0; k < n; k++) {
    edge[k] = localContrast[k] >= 24 ? 1 : 0;
  }

  for (let y = 0; y < size; y++) {
    const row = y * size;
    let edgeSum = 0;
    const initEnd = Math.min(size - 1, r);
    for (let x = 0; x <= initEnd; x++) edgeSum += edge[row + x];
    for (let x = 0; x < size; x++) {
      const x0 = x > r ? x - r : 0;
      const x1 = x + r < size ? x + r : size - 1;
      let mn = lumArr[row + x0];
      let mx = mn;
      for (let xx = x0 + 1; xx <= x1; xx++) {
        const v = lumArr[row + xx];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      tmpMin[row + x] = mn;
      tmpMax[row + x] = mx;
      tmpEdge[row + x] = edgeSum;
      const rem = x - r;
      const add = x + r + 1;
      if (rem >= 0) edgeSum -= edge[row + rem];
      if (add < size) edgeSum += edge[row + add];
    }
  }

  const busy = new Uint8Array(n);
  for (let x = 0; x < size; x++) {
    let edgeSum = 0;
    const initEnd = Math.min(size - 1, r);
    for (let y = 0; y <= initEnd; y++) edgeSum += tmpEdge[y * size + x];
    for (let y = 0; y < size; y++) {
      const y0 = y > r ? y - r : 0;
      const y1 = y + r < size ? y + r : size - 1;
      let mn = tmpMin[y0 * size + x];
      let mx = tmpMax[y0 * size + x];
      for (let yy = y0 + 1; yy <= y1; yy++) {
        const idx = yy * size + x;
        if (tmpMin[idx] < mn) mn = tmpMin[idx];
        if (tmpMax[idx] > mx) mx = tmpMax[idx];
      }
      if (mx - mn > 40 && edgeSum >= 30) {
        busy[y * size + x] = 1;
      }
      const rem = y - r;
      const add = y + r + 1;
      if (rem >= 0) edgeSum -= tmpEdge[rem * size + x];
      if (add < size) edgeSum += tmpEdge[add * size + x];
    }
  }
  return busy;
}

const EDT_BIG = 1e9;
const EDT_INF = 1e20;

function edt1d(
  f: Float32Array,
  n: number,
  v: Int32Array,
  z: Float32Array,
  out: Float32Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -EDT_INF;
  z[1] = EDT_INF;
  for (let q = 1; q < n; q++) {
    let s = 0;
    while (true) {
      const vk = v[k];
      s = (f[q] + q * q - (f[vk] + vk * vk)) / (2 * q - 2 * vk);
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = EDT_INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    out[q] = dx * dx + f[v[k]];
  }
}

/**
 * Exact 2D Euclidean Squared Distance Transform (Felzenszwalb & Huttenlocher, O(N)).
 * Every index where `isZero[k] > 0` receives distance 0; all other cells receive exact squared
 * Euclidean distance (in grid texels^2) to the nearest zero cell.
 */
export function computeExactEuclideanDistanceSq(isZero: Uint8Array, size: number): Float32Array {
  const n = size * size;
  const tmp = new Float32Array(n);
  const distSq = new Float32Array(n);
  const f = new Float32Array(size);
  const colOut = new Float32Array(size);
  const v = new Int32Array(size);
  const z = new Float32Array(size + 1);

  // Pass 1: along columns
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      f[y] = isZero[y * size + x] ? 0 : EDT_BIG;
    }
    edt1d(f, size, v, z, colOut);
    for (let y = 0; y < size; y++) {
      tmp[y * size + x] = colOut[y];
    }
  }

  // Pass 2: along rows
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      f[x] = tmp[row + x];
    }
    edt1d(f, size, v, z, colOut);
    for (let x = 0; x < size; x++) {
      distSq[row + x] = colOut[x];
    }
  }

  return distSq;
}

export interface SmoothWaterTextureInput {
  waterMask: Uint8Array;
  size: number;
  paddedWater?: Uint8Array;
  pad?: number;
  chunkSizeM: number;
  out?: Uint8Array;
}

export interface SmoothWaterTextureResult {
  rgba: Uint8Array;
  hasWater: boolean;
  allWater: boolean;
}

/**
 * Generates a hardware-bilinear (`THREE.LinearFilter`) RGBA water lookup texture:
 *   R = normalized smooth Signed Distance Field to shoreline (0.5 at exact edge; >0.5 water, <0.5 land)
 *   G = perceptually scaled distance from shore inside water (sqrt(distM / 225m), 0 at shore -> 1 deep)
 *   B = 0
 *   A = 255
 * Operating over a neighbor-padded grid (`paddedWater`) ensures shorelines & depth gradients match seamlessly across chunk edges.
 */
export function buildSmoothWaterTextureData(input: SmoothWaterTextureInput): SmoothWaterTextureResult {
  const { size, chunkSizeM } = input;
  const pad = input.paddedWater ? (input.pad ?? WATER_TEXTURE_PAD) : 0;
  const gSize = input.paddedWater ? size + 2 * pad : size;
  const gN = gSize * gSize;
  const srcWater = input.paddedWater ?? input.waterMask;

  const outLen = size * size * 4;
  const out = input.out && input.out.length === outLen ? input.out : new Uint8Array(outLen);

  let waterCount = 0;
  for (let k = 0; k < gN; k++) {
    if (srcWater[k] > 0) waterCount++;
  }

  if (waterCount === 0) {
    for (let k4 = 0; k4 < outLen; k4 += 4) {
      out[k4] = 0;
      out[k4 + 1] = 0;
      out[k4 + 2] = 0;
      out[k4 + 3] = 255;
    }
    return { rgba: out, hasWater: false, allWater: false };
  }

  if (waterCount === gN) {
    for (let k4 = 0; k4 < outLen; k4 += 4) {
      out[k4] = 255;
      out[k4 + 1] = 255;
      out[k4 + 2] = 0;
      out[k4 + 3] = 255;
    }
    return { rgba: out, hasWater: true, allWater: true };
  }

  const dryIsZero = new Uint8Array(gN);
  const waterIsZero = new Uint8Array(gN);
  for (let k = 0; k < gN; k++) {
    if (srcWater[k] > 0) {
      waterIsZero[k] = 1;
    } else {
      dryIsZero[k] = 1;
    }
  }

  const distInSq = computeExactEuclideanDistanceSq(dryIsZero, gSize);
  const distOutSq = computeExactEuclideanDistanceSq(waterIsZero, gSize);

  const cellM = chunkSizeM / Math.max(1, size);
  const rawSdf = new Float32Array(gN);
  for (let k = 0; k < gN; k++) {
    if (waterIsZero[k]) {
      rawSdf[k] = (Math.sqrt(distInSq[k]) - 0.5) * cellM;
    } else {
      rawSdf[k] = -(Math.sqrt(distOutSq[k]) - 0.5) * cellM;
    }
  }

  // Light separable [0.25, 0.5, 0.25] binomial smoothing on signed distance to round off 1-px raster steps
  const tmpSdf = new Float32Array(gN);
  for (let y = 0; y < gSize; y++) {
    const row = y * gSize;
    for (let x = 0; x < gSize; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < gSize - 1 ? x + 1 : gSize - 1;
      tmpSdf[row + x] = 0.25 * rawSdf[row + xm] + 0.5 * rawSdf[row + x] + 0.25 * rawSdf[row + xp];
    }
  }
  const smoothSdf = new Float32Array(gN);
  for (let y = 0; y < gSize; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < gSize - 1 ? y + 1 : gSize - 1;
    const row = y * gSize;
    for (let x = 0; x < gSize; x++) {
      smoothSdf[row + x] =
        0.25 * tmpSdf[ym * gSize + x] + 0.5 * tmpSdf[row + x] + 0.25 * tmpSdf[yp * gSize + x];
    }
  }

  const sdfHalfBandM = Math.max(cellM * 2.5, WATER_SDF_HALF_BAND_M);
  const invSdfSpan = 1 / (2 * sdfHalfBandM);
  const invMaxDepthM = 1 / WATER_MAX_SHORE_DIST_M;

  for (let y = 0; y < size; y++) {
    const gy = y + pad;
    const gRow = gy * gSize;
    const oRow = y * size;
    for (let x = 0; x < size; x++) {
      const s = smoothSdf[gRow + (x + pad)];
      const rNorm = clamp(0.5 + s * invSdfSpan, 0, 1);
      const depthM = s > 0 ? s : 0;
      const depth01 = depthM > 0 ? clamp(Math.sqrt(depthM * invMaxDepthM), 0, 1) : 0;

      const k4 = (oRow + x) * 4;
      out[k4] = Math.round(rNorm * 255);
      out[k4 + 1] = Math.round(depth01 * 255);
      out[k4 + 2] = 0;
      out[k4 + 3] = 255;
    }
  }

  return { rgba: out, hasWater: true, allWater: false };
}

