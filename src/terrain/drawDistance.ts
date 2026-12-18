import { QUALITY_PRESETS, type QualityPresetId } from './atmosphere';
import { clamp } from './math';

export interface DynamicPerfState {
  /** Exponential moving average frame interval in milliseconds */
  emaFrameMs: number;
  /** Normalized performance scale in [0.50, 1.35]; 1.0 = preset nominal */
  perfScale: number;
  /** Derived shadow draw-distance multiplier */
  shadowScale: number;
  /** Derived vegetation draw-distance multiplier */
  vegScale: number;
  /** Number of valid non-idle frame samples observed */
  sampleCount: number;
}

export interface DynamicPerfStepOptions {
  /** Measured frame interval (ms) since last tick */
  frameMs: number;
  /** Measured CPU/render tick duration (ms), optional extra signal */
  workMs?: number;
  /** Elapsed frame delta in seconds (clamped) */
  dtSec: number;
  /** True when running under software WebGL (e.g. SwiftShader) */
  isSoftwareGl?: boolean;
  /** True once initial terrain chunk is ready */
  ready?: boolean;
}

export interface ShadowFrustumInput {
  preset: QualityPresetId;
  shadowsEnabled: boolean;
  mapSize: number;
  shadowScale: number;
  playerX: number;
  playerY: number;
  playerZ: number;
  /** Player yaw in radians (Three.js YXZ, forward = (-sin(yaw), -cos(yaw))) */
  yaw: number;
  /** Player pitch in radians */
  pitch: number;
  /** Height above terrain in meters (>= 0) */
  aglMeters: number;
  /** Optical zoom multiplier (1.0 = normal 68 deg FOV) */
  zoomFactor: number;
}

export interface DynamicShadowFrustum {
  enabled: boolean;
  radius: number;
  /** Snapped world-space center of the shadow ortho box */
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Forward horizontal bias distance in meters */
  forwardOffsetMeters: number;
  /** Effective max reach ahead of player along camera view (radius + forwardOffset) */
  forwardReachMeters: number;
  texelWorldMeters: number;
  lightDistance: number;
  cameraNear: number;
  cameraFar: number;
  bias: number;
  normalBias: number;
}

export interface VegDistancesInput {
  preset: QualityPresetId;
  vegScale: number;
  zoomFactor: number;
  aglMeters: number;
}

export interface DynamicVegDistances {
  tree360: number;
  treeCone: number;
  treeFadeStart: number;
  treeFadeEnd: number;

  cactus360: number;
  cactusCone: number;
  cactusFadeStart: number;
  cactusFadeEnd: number;

  rock360: number;
  rockCone: number;
  rockFadeStart: number;
  rockFadeEnd: number;

  shrub360: number;
  shrubCone: number;
  shrubFadeStart: number;
  shrubFadeEnd: number;

  grassBuild: number;
  grass360: number;
  grassCone: number;
  grassFadeStart: number;
  grassFadeEnd: number;

  keepRadius: number;
  maxPatchesPerFrame: number;
  /** Soft density multiplier [0.68, 1.0] applied to dense grass/shrub counts under heavy FPS pressure */
  nearDensityScale: number;
}

const PRESET_VEG_SCALE: Record<QualityPresetId, number> = {
  potato: 0.72,
  balanced: 1.0,
  high: 1.18,
};

export function createDynamicPerfState(): DynamicPerfState {
  return {
    emaFrameMs: 16.67,
    perfScale: 1.0,
    shadowScale: 1.0,
    vegScale: 1.0,
    sampleCount: 0,
  };
}

/**
 * Closed-loop frame-time governor with hysteresis deadband.
 * Expands draw distances smoothly when GPU/CPU frame budget is healthy (< 19.5 ms),
 * holds steady in [19.5 ms, 25.5 ms], and pulls back proportionally if FPS drops (< ~39 FPS)
 * so shadow & vegetation distance stay as far as the machine can sustain smoothly.
 */
export function stepDynamicPerfGovernor(
  state: DynamicPerfState,
  opts: DynamicPerfStepOptions
): DynamicPerfState {
  if (!opts.ready || opts.isSoftwareGl) {
    return state;
  }

  // Ignore tab-background pauses, initial burst frames, or degenerate zero intervals
  if (!Number.isFinite(opts.frameMs) || opts.frameMs <= 1 || opts.frameMs > 250) {
    return state;
  }

  const dt = clamp(opts.dtSec, 0.001, 0.08);
  const workMs = Number.isFinite(opts.workMs) ? (opts.workMs as number) : 0;
  // Combine vsync interval with heavy synchronous CPU/GL submit cost if it exceeds frame budget
  const effectiveMs = Math.max(opts.frameMs, workMs * 1.15);

  const alpha = state.sampleCount < 8 ? 0.25 : 0.08;
  const emaFrameMs = state.emaFrameMs + (effectiveMs - state.emaFrameMs) * alpha;
  const sampleCount = state.sampleCount + 1;

  // Wait a few settled frames after startup before ramping distances up/down
  let perfScale = state.perfScale;
  if (sampleCount >= 12) {
    if (emaFrameMs <= 19.5) {
      // Healthy headroom (>= ~51 FPS): gently expand toward 1.32
      const headroom = clamp((19.5 - emaFrameMs) / 7.0, 0.25, 1.0);
      perfScale = Math.min(1.32, perfScale + 0.12 * headroom * dt);
    } else if (emaFrameMs >= 25.5) {
      // Frame pressure (< ~39 FPS): scale back smoothly proportionally to overshoot
      const pressure = clamp((emaFrameMs - 25.5) / 18.0, 0.25, 1.6);
      perfScale = Math.max(0.5, perfScale - 0.42 * pressure * dt);
    }
  }

  const shadowScale = clamp(0.52 + (perfScale - 0.5) * (0.83 / 0.82), 0.52, 1.35);
  const vegScale = clamp(0.54 + (perfScale - 0.5) * (0.81 / 0.82), 0.54, 1.35);

  return {
    emaFrameMs,
    perfScale,
    shadowScale,
    vegScale,
    sampleCount,
  };
}

/**
 * Computes a forward-biased, texel-snapped, altitude/zoom/FPS-adaptive directional shadow frustum.
 * Shifting the ortho center ahead along view direction extends visible shadow reach ~1.5x
 * without spending extra shadow map resolution.
 */
export function computeDynamicShadowFrustum(input: ShadowFrustumInput): DynamicShadowFrustum {
  const cfg = QUALITY_PRESETS[input.preset];
  const enabled = input.shadowsEnabled;

  // Altitude expansion: flying high opens wide valley vistas that benefit from broader shadow coverage
  const aglBoost = 1 + clamp((input.aglMeters - 25) / 420, 0, 0.45);
  // Subtle zoom boost keeps far ridge shadows active when using binoculars without blurring close trees
  const zoomBoost = 1 + clamp((input.zoomFactor - 1) / 3.5, 0, 0.24);

  const rawRadius = cfg.shadowFrustumRadius * input.shadowScale * aglBoost * zoomBoost;
  // Quantize radius to 16m steps to avoid per-frame shadow projection matrix churn
  const radius = Math.round(clamp(rawRadius, 120, 920) / 16) * 16;

  // Reduce forward offset when looking steeply downward so underfoot terrain stays centered
  const pitchFactor = clamp(Math.cos(clamp(input.pitch, -Math.PI * 0.48, Math.PI * 0.48)), 0.35, 1.0);
  const zoomBiasBoost = clamp((input.zoomFactor - 1) * 0.04, 0, 0.14);
  const forwardBiasRatio = clamp((0.5 + zoomBiasBoost) * pitchFactor, 0.22, 0.62);
  const forwardOffsetMeters = radius * forwardBiasRatio;

  const fwdX = -Math.sin(input.yaw);
  const fwdZ = -Math.cos(input.yaw);

  const mapRes = Math.max(256, input.mapSize);
  const texelWorldMeters = (radius * 2) / mapRes;

  const rawTargetX = input.playerX + fwdX * forwardOffsetMeters;
  const rawTargetZ = input.playerZ + fwdZ * forwardOffsetMeters;
  const targetX = Math.round(rawTargetX / texelWorldMeters) * texelWorldMeters;
  const targetZ = Math.round(rawTargetZ / texelWorldMeters) * texelWorldMeters;
  const targetY = Math.round(input.playerY / texelWorldMeters) * texelWorldMeters;

  const lightDistance = Math.max(2200, Math.round(radius * 3.8));
  const cameraNear = 80;
  const cameraFar = Math.round(lightDistance * 2 + radius * 2.4);

  // Scale normalBias proportionally with world texel size (baseline 0.215 m/texel @ 220m / 2048px)
  const texelRatio = texelWorldMeters / 0.215;
  const normalBias = clamp(0.08 * texelRatio, 0.06, 0.45);
  const depthScale = 3300 / Math.max(2400, cameraFar - cameraNear);
  const bias = -clamp(0.00045 * Math.sqrt(texelRatio) * (0.75 + 0.25 / depthScale), 0.00038, 0.00125);

  return {
    enabled,
    radius,
    targetX,
    targetY,
    targetZ,
    forwardOffsetMeters,
    forwardReachMeters: radius + forwardOffsetMeters,
    texelWorldMeters,
    lightDistance,
    cameraNear,
    cameraFar,
    bias,
    normalBias,
  };
}

/**
 * Computes extended, view-cone-prioritized & FPS-adaptive vegetation draw distances.
 * Balances long scenic vistas ahead with tight 360-degree & altitude-aware culling so FPS remains smooth.
 */
export function computeDynamicVegDistances(input: VegDistancesInput): DynamicVegDistances {
  const presetFactor = PRESET_VEG_SCALE[input.preset];
  const perf = clamp(input.vegScale, 0.5, 1.35);
  const dyn = presetFactor * perf;

  const zoom = clamp(input.zoomFactor, 1, 4.5);
  const zoomed = zoom > 1.15;
  const zoomMul = zoomed ? clamp(1 + (zoom - 1) * 0.42, 1, 2.2) : 1;

  // Higher altitude widens distant tree horizon while trimming ground-hugging grass tufts high in the sky
  const treeAltBoost = 1 + clamp((input.aglMeters - 30) / 500, 0, 0.22);
  const grassAltTrim = clamp(1 - (input.aglMeters - 90) / 380, 0.55, 1.0);

  const tree360 = Math.round(clamp(1080 * dyn * treeAltBoost, 620, 1650));
  const treeCone = Math.round(
    clamp(1820 * dyn * treeAltBoost * zoomMul, tree360 + 180, zoomed ? 3400 : 2550)
  );
  const treeFadeEnd = Math.round(treeCone);
  const treeFadeStart = Math.round(Math.max(520, treeFadeEnd * 0.85));

  const cactus360 = Math.round(clamp(680 * dyn, 400, 1020));
  const cactusCone = Math.round(
    clamp(1080 * dyn * zoomMul, cactus360 + 120, zoomed ? 2200 : 1520)
  );
  const cactusFadeEnd = cactusCone;
  const cactusFadeStart = Math.round(cactusFadeEnd * 0.82);

  const rock360 = Math.round(clamp(620 * dyn, 360, 940));
  const rockCone = Math.round(
    clamp(980 * dyn * zoomMul, rock360 + 100, zoomed ? 2000 : 1400)
  );
  const rockFadeEnd = rockCone;
  const rockFadeStart = Math.round(rockFadeEnd * 0.81);

  const shrub360 = Math.round(clamp(540 * dyn, 310, 820));
  const shrubCone = Math.round(
    clamp(860 * dyn * zoomMul, shrub360 + 100, zoomed ? 1750 : 1220)
  );
  const shrubFadeEnd = shrubCone;
  const shrubFadeStart = Math.round(shrubFadeEnd * 0.8);

  const grass360 = Math.round(clamp(200 * dyn * grassAltTrim, 105, 310));
  const grassCone = Math.round(
    clamp(290 * dyn * grassAltTrim * (zoomed ? clamp(zoom * 0.72, 1, 2.6) : 1), grass360 + 35, zoomed ? 780 : 410)
  );
  const grassFadeEnd = Math.round(grassCone * 0.86);
  const grassFadeStart = Math.round(grassFadeEnd * 0.7);
  const grassBuild = Math.round(Math.max(grass360, grassCone) + 85);

  const keepRadius = treeCone + 320 * 1.4;
  const maxPatchesPerFrame = perf < 0.75 ? 1 : zoomed ? 4 : perf > 1.08 ? 3 : 2;
  const nearDensityScale = clamp((perf - 0.45) / 0.45, 0.65, 1.0);

  return {
    tree360,
    treeCone,
    treeFadeStart,
    treeFadeEnd,
    cactus360,
    cactusCone,
    cactusFadeStart,
    cactusFadeEnd,
    rock360,
    rockCone,
    rockFadeStart,
    rockFadeEnd,
    shrub360,
    shrubCone,
    shrubFadeStart,
    shrubFadeEnd,
    grassBuild,
    grass360,
    grassCone,
    grassFadeStart,
    grassFadeEnd,
    keepRadius,
    maxPatchesPerFrame,
    nearDensityScale,
  };
}

/**
 * Checks whether a vegetation patch overlaps the active directional shadow ortho box.
 * Distant patches outside the shadow box disable castShadow so 2km vistas cost zero shadow draw work.
 */
export function isPatchInShadowBounds(
  patchCenterX: number,
  patchCenterZ: number,
  patchHalfDiagMeters: number,
  shadowTargetX: number,
  shadowTargetZ: number,
  shadowRadius: number
): boolean {
  const reach = shadowRadius + patchHalfDiagMeters;
  return (
    Math.abs(patchCenterX - shadowTargetX) <= reach &&
    Math.abs(patchCenterZ - shadowTargetZ) <= reach
  );
}
