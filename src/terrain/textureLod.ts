import type { QualityPresetId } from './atmosphere';

export interface ChunkTexConfig {
  /** Satellite imagery download tier: 0 = 128px (1 tile), 1 = 256px (1 tile), 2 = 512px (4 tiles), 3 = 1024px (16 tiles) */
  satTier: number;
  /** Number of satellite tiles per axis (1, 2, or 4) */
  tilesPerAxis: number;
  /** ArcGIS zoom level offset from base ZOOM (0, 1, or 2) */
  zoomOffset: number;
  /** Satellite fetch canvas pixel dimension */
  satSize: number;
  /** Final baked texture pixel dimension (capped at 512 when naturalGround is ON) */
  bakeSize: number;
}

export interface ChunkTexConfigInput {
  chunkDist: number;
  meshLod: number;
  naturalGround: boolean;
  inViewCone: boolean;
  zoomFactor: number;
}

export interface TextureUpgradeEntry {
  key: string;
  targetTier: number;
  targetBakeSize: number;
  dist: number;
  inCone: boolean;
  priority: number;
}

export function getMaxTextureUpgrades(preset: QualityPresetId): number {
  return preset === 'potato' ? 1 : 2;
}

export function computeChunkTexConfig(input: ChunkTexConfigInput): ChunkTexConfig {
  const { chunkDist, meshLod, naturalGround, inViewCone, zoomFactor } = input;
  let effD = chunkDist;
  if (zoomFactor > 1.15 && chunkDist > 1 && inViewCone) {
    effD = chunkDist / Math.min(zoomFactor, 4.5);
  }

  if (naturalGround) {
    // When naturalGround is ON: never use tier 2 or 3 for satellite download (at most 1 tile, 256x256).
    // Natural ground color comes from the shared macro field + procedural detail; bake max is 512x512.
    if (effD <= 2) {
      return {
        satTier: 1,
        tilesPerAxis: 1,
        zoomOffset: 0,
        satSize: 256,
        bakeSize: 512,
      };
    }
    if (effD <= 3) {
      return {
        satTier: 1,
        tilesPerAxis: 1,
        zoomOffset: 0,
        satSize: 256,
        bakeSize: 256,
      };
    }
    return {
      satTier: 0,
      tilesPerAxis: 1,
      zoomOffset: 0,
      satSize: 128,
      bakeSize: 128,
    };
  }

  // Satellite-only mode (naturalGround OFF): preserve original higher tiers up to 1024px / 16 tiles
  const maxTierForLod = meshLod === 2 ? 3 : meshLod === 1 ? 2 : 1;
  let tier = 0;
  if (effD <= 1) tier = 3;
  else if (effD <= 2) tier = 2;
  else if (effD <= 3) tier = 1;
  else tier = 0;

  tier = Math.min(maxTierForLod, tier);
  const tilesPerAxis = [1, 1, 2, 4][tier];
  const zoomOffset = [0, 0, 1, 2][tier];
  const satSize = tier === 0 ? 128 : tilesPerAxis * 256;
  return {
    satTier: tier,
    tilesPerAxis,
    zoomOffset,
    satSize,
    bakeSize: satSize,
  };
}

/**
 * Returns a numeric score where smaller values run first.
 * Nearest chunks run first, and chunks inside the active view cone strictly beat
 * equidistant chunks outside the cone.
 */
export function computeUpgradePriority(dist: number, inCone: boolean): number {
  return dist + (inCone ? 0 : 0.4);
}

/**
 * Pauses texture upgrades while the player is moving rapidly or immediately after
 * crossing a chunk boundary so fast flight doesn't trigger wasted tile/bake work.
 */
export function shouldPauseTextureUpgrades(opts: {
  speedMps: number;
  msSinceChunkChange: number;
  maxSpeedMps?: number;
  chunkSettleMs?: number;
}): boolean {
  const maxSpeedMps = opts.maxSpeedMps ?? 35;
  const chunkSettleMs = opts.chunkSettleMs ?? 600;
  if (opts.speedMps > maxSpeedMps) return true;
  if (opts.msSinceChunkChange < chunkSettleMs) return true;
  return false;
}

/**
 * Returns true when a chunk is far enough away (and not zoomed into) to dispose
 * heavy natTex / satTex / satCanvas backing buffers while keeping memory bounded.
 */
export function shouldDowngradeChunkTextures(opts: {
  chunkDist: number;
  drawDist: number;
  inViewCone: boolean;
  zoomFactor: number;
}): boolean {
  if (opts.zoomFactor > 1.15 && opts.inViewCone) return false;
  const downgradeDist = Math.max(3, opts.drawDist);
  return opts.chunkDist >= downgradeDist;
}

/**
 * Bounded-concurrency priority queue for chunk texture upgrades.
 * Automatically deduplicates by chunk key, orders nearest & view-cone chunks first,
 * and drops entries that are no longer wanted.
 */
export class TextureUpgradeQueue {
  private readonly queued = new Map<string, TextureUpgradeEntry>();
  private readonly inFlight = new Set<string>();

  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  public get queuedCount(): number {
    return this.queued.size;
  }

  public hasInFlight(key: string): boolean {
    return this.inFlight.has(key);
  }

  public hasQueued(key: string): boolean {
    return this.queued.has(key);
  }

  public enqueue(
    entry: Omit<TextureUpgradeEntry, 'priority'> & { priority?: number }
  ): boolean {
    if (this.inFlight.has(entry.key)) return false;
    const priority = entry.priority ?? computeUpgradePriority(entry.dist, entry.inCone);
    const prev = this.queued.get(entry.key);
    if (prev) {
      prev.targetTier = entry.targetTier;
      prev.targetBakeSize = entry.targetBakeSize;
      prev.dist = entry.dist;
      prev.inCone = entry.inCone;
      prev.priority = priority;
      return false;
    }
    this.queued.set(entry.key, {
      key: entry.key,
      targetTier: entry.targetTier,
      targetBakeSize: entry.targetBakeSize,
      dist: entry.dist,
      inCone: entry.inCone,
      priority,
    });
    return true;
  }

  public remove(key: string): void {
    this.queued.delete(key);
  }

  public prune(isWanted: (entry: TextureUpgradeEntry) => boolean): number {
    let removed = 0;
    for (const [key, entry] of this.queued.entries()) {
      if (!isWanted(entry)) {
        this.queued.delete(key);
        removed++;
      }
    }
    return removed;
  }

  public popNext(
    maxConcurrent: number,
    isWanted: (entry: TextureUpgradeEntry) => boolean
  ): TextureUpgradeEntry | null {
    if (this.inFlight.size >= Math.max(0, maxConcurrent)) return null;
    while (this.queued.size > 0) {
      let best: TextureUpgradeEntry | null = null;
      for (const entry of this.queued.values()) {
        if (!best || entry.priority < best.priority) {
          best = entry;
        }
      }
      if (!best) return null;
      this.queued.delete(best.key);
      if (!isWanted(best)) continue;
      this.inFlight.add(best.key);
      return best;
    }
    return null;
  }

  public complete(key: string): void {
    this.inFlight.delete(key);
  }

  public clear(): void {
    this.queued.clear();
    // Do not clear inFlight; active async tasks will call complete(key) in finally.
  }

  public reset(): void {
    this.queued.clear();
    this.inFlight.clear();
  }
}
