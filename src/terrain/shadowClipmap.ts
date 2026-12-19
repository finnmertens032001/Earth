export const SHADOW_CLIPMAP_SIZE = 512;
export const SHADOW_CLIPMAP_HALF_EXTENT_M = 6000;
export const SHADOW_CLIPMAP_SPAN_M = SHADOW_CLIPMAP_HALF_EXTENT_M * 2;
export const SHADOW_CLIPMAP_TEXEL_M = SHADOW_CLIPMAP_SPAN_M / SHADOW_CLIPMAP_SIZE; // 23.4375 m

export const SHADOW_CLIPMAP_MIN_INTERVAL_MS = 3000;
export const SHADOW_CLIPMAP_MOVE_THRESHOLD_M = 400;
export const SHADOW_CLIPMAP_SUN_ANGLE_THRESHOLD_DEG = 1.5;
export const SHADOW_CLIPMAP_CHUNK_DEBOUNCE_MS = 600;

export interface ShadowClipmapBounds {
  size: number;
  spanM: number;
  halfExtentM: number;
  texelM: number;
  centerX: number;
  centerZ: number;
  originX: number;
  originZ: number;
}

/**
 * Computes texel-grid-snapped clipmap bounds around the player so texels never shimmer while moving.
 */
export function computeShadowClipmapBounds(
  playerX: number,
  playerZ: number,
  size = SHADOW_CLIPMAP_SIZE,
  halfExtentM = SHADOW_CLIPMAP_HALF_EXTENT_M
): ShadowClipmapBounds {
  const spanM = halfExtentM * 2;
  const texelM = spanM / size;
  const centerX = Math.round(playerX / texelM) * texelM;
  const centerZ = Math.round(playerZ / texelM) * texelM;
  return {
    size,
    spanM,
    halfExtentM,
    texelM,
    centerX,
    centerZ,
    originX: centerX - halfExtentM,
    originZ: centerZ - halfExtentM,
  };
}

/**
 * Angular difference between two sun directions in degrees (handles 0/360 azimuth wrap).
 */
export function sunAngleDeltaDeg(
  azADeg: number,
  elADeg: number,
  azBDeg: number,
  elBDeg: number
): { azimuthDeg: number; elevationDeg: number; maxDeg: number } {
  const rawAz = Math.abs(azADeg - azBDeg) % 360;
  const azimuthDeg = rawAz > 180 ? 360 - rawAz : rawAz;
  const elevationDeg = Math.abs(elADeg - elBDeg);
  return {
    azimuthDeg,
    elevationDeg,
    maxDeg: Math.max(azimuthDeg, elevationDeg),
  };
}

export interface ShadowClipmapTriggerInput {
  nowMs: number;
  hasRunOnce: boolean;
  inFlight: boolean;
  lastReqMs: number;
  playerX: number;
  playerZ: number;
  lastCenterX: number;
  lastCenterZ: number;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lastSunAzimuthDeg: number;
  lastSunElevationDeg: number;
  chunksDirty: boolean;
  lastChunkChangeMs: number;
  minIntervalMs?: number;
  moveThresholdM?: number;
  sunAngleThresholdDeg?: number;
  chunkDebounceMs?: number;
}

/**
 * Decides whether the far-field shadow clipmap should be rebaked right now.
 * Enforces the 3 s minimum interval after the initial bake and debounces chunk bursts.
 */
export function shouldRecomputeShadowClipmap(input: ShadowClipmapTriggerInput): boolean {
  if (input.inFlight) return false;
  const minInterval = input.minIntervalMs ?? SHADOW_CLIPMAP_MIN_INTERVAL_MS;
  const moveThresh = input.moveThresholdM ?? SHADOW_CLIPMAP_MOVE_THRESHOLD_M;
  const sunThresh = input.sunAngleThresholdDeg ?? SHADOW_CLIPMAP_SUN_ANGLE_THRESHOLD_DEG;
  const chunkDebounce = input.chunkDebounceMs ?? SHADOW_CLIPMAP_CHUNK_DEBOUNCE_MS;

  if (!input.hasRunOnce) {
    // Allow first bake once initial chunks have settled briefly (or immediately if no burst active)
    return input.chunksDirty ? input.nowMs - input.lastChunkChangeMs >= 180 : true;
  }

  if (input.nowMs - input.lastReqMs < minInterval) {
    return false;
  }

  // Sun angle change (skip micro-updates when both old & new sun are deeply below horizon)
  const bothDeepNight = input.sunElevationDeg < -2 && input.lastSunElevationDeg < -2;
  const crossedHorizon =
    (input.sunElevationDeg <= 0) !== (input.lastSunElevationDeg <= 0);
  if (crossedHorizon) return true;
  if (!bothDeepNight) {
    const delta = sunAngleDeltaDeg(
      input.sunAzimuthDeg,
      input.sunElevationDeg,
      input.lastSunAzimuthDeg,
      input.lastSunElevationDeg
    );
    if (delta.maxDeg > sunThresh) return true;
  }

  // Player horizontal displacement from snapped clipmap center
  const moved = Math.hypot(input.playerX - input.lastCenterX, input.playerZ - input.lastCenterZ);
  if (moved > moveThresh) return true;

  // Debounced new-chunk trigger
  if (input.chunksDirty && input.nowMs - input.lastChunkChangeMs >= chunkDebounce) {
    return true;
  }

  return false;
}

export interface ComputeShadowClipmapOptions {
  heights: Float32Array;
  size: number;
  texelM: number;
  /** Unit vector pointing TOWARD the sun in world frame (X=East, Y=Up, Z=South). */
  sunDir: readonly [number, number, number];
  /** Apply a fast separable [1, 2, 1]/4 tent blur for soft shadow edges (default true). */
  softBlur?: boolean;
  /** Optional reusable output buffer (length === size * size). */
  out?: Uint8Array;
}

/**
 * Pure O(N) horizon/shadow-plane sweep along the sun direction.
 * Produces an R8 visibility map (0 = shadowed, 255 = sunlit).
 *
 * Uses a bijective integer-shifted row/column sweep so every texel is visited exactly once
 * with zero ray gaps and zero cross-ray peak diffusion on thin ridges at any azimuth.
 * Missing/unloaded heights (-Infinity or NaN) stay lit (255) and never cast fake cliffs.
 */
export function computeShadowClipmap(options: ComputeShadowClipmapOptions): Uint8Array {
  const { heights, size, texelM } = options;
  const n = size * size;
  const out = options.out && options.out.length === n ? options.out : new Uint8Array(n);

  const rawSx = options.sunDir[0];
  const rawSy = options.sunDir[1];
  const rawSz = options.sunDir[2];
  const invLen = 1 / (Math.hypot(rawSx, rawSy, rawSz) || 1);
  const sx = rawSx * invLen;
  const sy = rawSy * invLen;
  const sz = rawSz * invLen;

  // Sun at or below horizon -> fully shadowed
  if (sy <= 0) {
    out.fill(0);
    return out;
  }

  const horizLen = Math.hypot(sx, sz);
  // Sun straight overhead (~90 deg elevation) -> fully sunlit
  if (sy >= 0.99999 || horizLen < 1e-4) {
    out.fill(255);
    return out;
  }

  // Sweep direction points AWAY from the sun (direction shadows are cast)
  const dx = -sx / horizLen;
  const dz = -sz / horizLen;
  const tanElev = sy / horizLen;

  const softBlur = options.softBlur !== false;
  const raw = softBlur ? new Uint8Array(n) : out;

  let prevShadow = new Float32Array(size);
  let curShadow = new Float32Array(size);
  prevShadow.fill(-Infinity);

  if (Math.abs(dx) >= Math.abs(dz)) {
    // X-major bijective sweep
    const stepX = dx >= 0 ? 1 : -1;
    const slope = dz / Math.abs(dx);
    const stepDistM = texelM / Math.abs(dx);
    const dropPerStep = stepDistM * tanElev;
    // Soft penumbra height band proportional to a single shadow step (keeps distance edge accurate)
    const invPenumbra = 1 / Math.max(1.5, dropPerStep * 0.45);
    const xStart = stepX > 0 ? 0 : size - 1;
    let prevRound = 0;

    for (let s = 0; s < size; s++) {
      const ix = xStart + s * stepX;
      const curRound = Math.round(s * slope);
      const shift = s === 0 ? 0 : curRound - prevRound;
      prevRound = curRound;

      for (let iz = 0; iz < size; iz++) {
        const srcZ = iz - shift;
        const incoming =
          s > 0 && srcZ >= 0 && srcZ < size ? prevShadow[srcZ] - dropPerStep : -Infinity;
        const idx = iz * size + ix;
        const h = heights[idx];

        if (!(h > -1e30 && h < 1e30)) {
          // Missing/unloaded chunk cell: stay sunlit and never cast a bogus edge cliff
          curShadow[iz] = -Infinity;
          raw[idx] = 255;
        } else if (h >= incoming) {
          curShadow[iz] = h;
          raw[idx] = 255;
        } else {
          curShadow[iz] = incoming;
          const vis = 1 + (h - incoming) * invPenumbra;
          raw[idx] = vis <= 0 ? 0 : vis >= 1 ? 255 : Math.round(vis * 255);
        }
      }

      const tmp = prevShadow;
      prevShadow = curShadow;
      curShadow = tmp;
    }
  } else {
    // Z-major bijective sweep
    const stepZ = dz >= 0 ? 1 : -1;
    const slope = dx / Math.abs(dz);
    const stepDistM = texelM / Math.abs(dz);
    const dropPerStep = stepDistM * tanElev;
    const invPenumbra = 1 / Math.max(1.5, dropPerStep * 0.45);
    const zStart = stepZ > 0 ? 0 : size - 1;
    let prevRound = 0;

    for (let s = 0; s < size; s++) {
      const iz = zStart + s * stepZ;
      const curRound = Math.round(s * slope);
      const shift = s === 0 ? 0 : curRound - prevRound;
      prevRound = curRound;
      const row = iz * size;

      for (let ix = 0; ix < size; ix++) {
        const srcX = ix - shift;
        const incoming =
          s > 0 && srcX >= 0 && srcX < size ? prevShadow[srcX] - dropPerStep : -Infinity;
        const idx = row + ix;
        const h = heights[idx];

        if (!(h > -1e30 && h < 1e30)) {
          curShadow[ix] = -Infinity;
          raw[idx] = 255;
        } else if (h >= incoming) {
          curShadow[ix] = h;
          raw[idx] = 255;
        } else {
          curShadow[ix] = incoming;
          const vis = 1 + (h - incoming) * invPenumbra;
          raw[idx] = vis <= 0 ? 0 : vis >= 1 ? 255 : Math.round(vis * 255);
        }
      }

      const tmp = prevShadow;
      prevShadow = curShadow;
      curShadow = tmp;
    }
  }

  if (!softBlur) {
    return out;
  }

  // Fast 1-pass separable [1, 2, 1]/4 tent blur softens jagged silhouette steps with ~2 ms overhead
  const tmp = new Uint8Array(n);
  const maxIdx = size - 1;
  for (let z = 0; z < size; z++) {
    const row = z * size;
    for (let x = 0; x < size; x++) {
      const l = x > 0 ? raw[row + x - 1] : raw[row + x];
      const c = raw[row + x];
      const r = x < maxIdx ? raw[row + x + 1] : raw[row + x];
      tmp[row + x] = (l + (c << 1) + r + 2) >> 2;
    }
  }
  for (let z = 0; z < size; z++) {
    const row = z * size;
    const rowU = z > 0 ? (z - 1) * size : row;
    const rowD = z < maxIdx ? (z + 1) * size : row;
    for (let x = 0; x < size; x++) {
      out[row + x] = (tmp[rowU + x] + (tmp[row + x] << 1) + tmp[rowD + x] + 2) >> 2;
    }
  }

  return out;
}

export interface ChunkHeightSource {
  x: number;
  y: number;
  grid: Float32Array;
  res: number;
}

/**
 * Assembles a coarse height grid covering the clipmap bounds directly from loaded chunk height arrays.
 * Missing areas remain -Infinity so unloaded borders never cast false shadows.
 */
export function assembleClipmapHeightGrid(
  bounds: ShadowClipmapBounds,
  chunks: ReadonlyArray<ChunkHeightSource>,
  tx0: number,
  ty0: number,
  cs: number,
  out?: Float32Array
): Float32Array {
  const { size, originX, originZ, texelM, spanM } = bounds;
  const maxX = originX + spanM;
  const maxZ = originZ + spanM;
  const grid = out && out.length === size * size ? out : new Float32Array(size * size);
  grid.fill(-Infinity);

  for (let ci = 0; ci < chunks.length; ci++) {
    const c = chunks[ci];
    const cMinX = (c.x - tx0) * cs;
    const cMinZ = (c.y - ty0) * cs;
    const cMaxX = cMinX + cs;
    const cMaxZ = cMinZ + cs;
    if (cMaxX <= originX || cMinX >= maxX || cMaxZ <= originZ || cMinZ >= maxZ) continue;

    const ix0 = Math.max(0, Math.floor((cMinX - originX) / texelM));
    const ix1 = Math.min(size - 1, Math.ceil((cMaxX - originX) / texelM) - 1);
    const iz0 = Math.max(0, Math.floor((cMinZ - originZ) / texelM));
    const iz1 = Math.min(size - 1, Math.ceil((cMaxZ - originZ) / texelM) - 1);

    const src = c.grid;
    const res = c.res;
    const scale = (res - 1) / cs;

    for (let iz = iz0; iz <= iz1; iz++) {
      const wz = originZ + (iz + 0.5) * texelM;
      const v = (wz - cMinZ) * scale;
      if (v < 0 || v > res - 1) continue;
      const sy = Math.round(v);
      const srcRow = sy * res;
      const dstRow = iz * size;

      for (let ix = ix0; ix <= ix1; ix++) {
        const wx = originX + (ix + 0.5) * texelM;
        const u = (wx - cMinX) * scale;
        if (u < 0 || u > res - 1) continue;
        const sx = Math.round(u);
        const h = src[srcRow + sx];
        if (Number.isFinite(h)) {
          grid[dstRow + ix] = h;
        }
      }
    }
  }

  return grid;
}

/**
 * Patches Three.js `ShaderChunk.lights_fragment_begin` to seamlessly blend the real-time
 * directional shadow map (light 0 / sun) with the far-field terrain shadow clipmap across
 * smoothstep(0.65, 0.95, edge). When shadow maps are disabled (e.g. Potato preset), light 0
 * still receives the clipmap term directly.
 */
export function patchLightsFragmentBeginForShadowClipmap(
  lightsFragmentBeginChunk: string,
  clipVisVar: string
): string {
  const re =
    /#if defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS \)[\s\S]*?#endif/;
  if (!re.test(lightsFragmentBeginChunk)) {
    return lightsFragmentBeginChunk;
  }
  return lightsFragmentBeginChunk.replace(
    re,
    `#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
      {
        directionalLightShadow = directionalLightShadows[ i ];
        float _scMap = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
        vec2 _scUv = vDirectionalShadowCoord[ i ].xy / max( 1e-4, vDirectionalShadowCoord[ i ].w );
        float _scEdge = max( abs( _scUv.x - 0.5 ), abs( _scUv.y - 0.5 ) ) * 2.0;
        float _scZ = vDirectionalShadowCoord[ i ].z / max( 1e-4, vDirectionalShadowCoord[ i ].w );
        float _scBlend = _scZ > 1.0 ? 1.0 : smoothstep( 0.65, 0.95, _scEdge );
        directLight.color *= mix( _scMap, ${clipVisVar}, _scBlend );
      }
    #elif ( UNROLLED_LOOP_INDEX == 0 )
      directLight.color *= ${clipVisVar};
    #endif`
  );
}

