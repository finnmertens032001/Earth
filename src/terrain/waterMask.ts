import { BiomeCell, MASK_SIZE } from './vegetationRules';
import {
  decodeWaterTileFromPbf,
  type DecodedWaterTile,
  type TilePoint,
} from './waterTileDecode';

export type { DecodedWaterTile, TilePoint };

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
  waterPixelCount: number;
  oceanPixelCount: number;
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
          const empty: DecodedWaterTile = { polygons: [], waterways: [] };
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
 * Rasterizes the 4 z14 child OpenFreeMap tiles onto the chunk's 512x512 biomeMask (BiomeCell.Water)
 * and builds an ocean-class mask (`oceanMask`). Uses Canvas 2D `'evenodd'` in browser and pure JS fallback in Node.
 */
export function rasterizeVectorWaterTiles(
  quads: ReadonlyArray<QuadrantTileEntry>,
  chunkSizeM: number,
  biomeMask: Uint8Array,
  oceanMask: Uint8Array,
  size: number = MASK_SIZE
): { waterPixelCount: number; oceanPixelCount: number } {
  const half = size * 0.5;
  const mppMask = Math.max(0.5, chunkSizeM / size);
  let waterPixelCount = 0;
  let oceanPixelCount = 0;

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
    for (const q of quads) {
      if (q.tile.polygons.some((p) => p.waterClass === 'ocean' || p.waterClass === 'sea')) {
        hasOceanPolys = true;
        break;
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
    }

    const wData = wCtx.getImageData(0, 0, size, size).data;
    const oData = oCtx ? oCtx.getImageData(0, 0, size, size).data : null;
    for (let k = 0; k < size * size; k++) {
      if (wData[k * 4 + 3] >= 96) {
        biomeMask[k] = BiomeCell.Water;
        waterPixelCount++;
      }
      if (oData && oData[k * 4 + 3] >= 96) {
        oceanMask[k] = 1;
        oceanPixelCount++;
      }
    }
    return { waterPixelCount, oceanPixelCount };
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
  }

  for (let k = 0; k < size * size; k++) {
    if (waterTmp[k] > 0) {
      biomeMask[k] = BiomeCell.Water;
      waterPixelCount++;
    }
    if (oceanMask[k] > 0) oceanPixelCount++;
  }
  return { waterPixelCount, oceanPixelCount };
}

/**
 * Fetches the 4 z14 child OpenFreeMap vector tiles for a z13 terrain chunk and stamps water into its 512x512 masks.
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
  const { waterPixelCount, oceanPixelCount } = rasterizeVectorWaterTiles(
    quads,
    chunkSizeM,
    biomeMask,
    oceanMask,
    size
  );
  const waterBandMask = buildWaterBandMask(biomeMask, size, true, 1);

  return {
    ok: okCount > 0,
    waterBandMask,
    oceanMask,
    waterPixelCount,
    oceanPixelCount,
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

