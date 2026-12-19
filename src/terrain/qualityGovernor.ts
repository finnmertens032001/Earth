import type { CloudQualityId, QualityMode, QualityPresetId } from './atmosphere';

export interface AutoQualityLevelConfig {
  level: number;
  label: string;
  renderScale: number;
  cloudQuality: CloudQualityId;
  shadowMapSize: 512 | 1024 | 2048;
  softShadows: boolean;
  shadowsEnabled: boolean;
  drawDist: number;
  vegDensity: number;
  shaderQuality: 0 | 1 | 2;
  effectivePreset: QualityPresetId;
}

/**
 * Automatic quality ladder ordered by step-down priority:
 * 1. Render scale (down to 0.6)
 * 2. Cloud quality (to Low)
 * 3. Shadow map size (1024 -> 512)
 * 4. Soft shadows off
 * 5. Shadows off
 * 6. Draw distance & vegetation density
 */
export const AUTO_QUALITY_LEVELS: readonly AutoQualityLevelConfig[] = [
  {
    level: 0,
    label: 'L0 Nominal',
    renderScale: 1.0,
    cloudQuality: 'balanced',
    shadowMapSize: 1024,
    softShadows: true,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 1,
    label: 'L1 Scale 0.85',
    renderScale: 0.85,
    cloudQuality: 'balanced',
    shadowMapSize: 1024,
    softShadows: true,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 2,
    label: 'L2 Scale 0.72',
    renderScale: 0.72,
    cloudQuality: 'balanced',
    shadowMapSize: 1024,
    softShadows: true,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 3,
    label: 'L3 Scale 0.60',
    renderScale: 0.6,
    cloudQuality: 'balanced',
    shadowMapSize: 1024,
    softShadows: true,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 4,
    label: 'L4 Clouds Low',
    renderScale: 0.6,
    cloudQuality: 'low',
    shadowMapSize: 1024,
    softShadows: true,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 5,
    label: 'L5 Shadow 512',
    renderScale: 0.6,
    cloudQuality: 'low',
    shadowMapSize: 512,
    softShadows: true,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 6,
    label: 'L6 Hard Shadow',
    renderScale: 0.6,
    cloudQuality: 'low',
    shadowMapSize: 512,
    softShadows: false,
    shadowsEnabled: true,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 1,
    effectivePreset: 'balanced',
  },
  {
    level: 7,
    label: 'L7 No Shadows',
    renderScale: 0.6,
    cloudQuality: 'low',
    shadowMapSize: 512,
    softShadows: false,
    shadowsEnabled: false,
    drawDist: 4,
    vegDensity: 1.2,
    shaderQuality: 0,
    effectivePreset: 'potato',
  },
  {
    level: 8,
    label: 'L8 Dist 3 / Veg 0.85',
    renderScale: 0.6,
    cloudQuality: 'low',
    shadowMapSize: 512,
    softShadows: false,
    shadowsEnabled: false,
    drawDist: 3,
    vegDensity: 0.85,
    shaderQuality: 0,
    effectivePreset: 'potato',
  },
  {
    level: 9,
    label: 'L9 Min (Dist 2)',
    renderScale: 0.6,
    cloudQuality: 'low',
    shadowMapSize: 512,
    softShadows: false,
    shadowsEnabled: false,
    drawDist: 2,
    vegDensity: 0.55,
    shaderQuality: 0,
    effectivePreset: 'potato',
  },
];

export const AUTO_GOVERNOR_DEFAULTS = {
  windowMs: 2000,
  downThresholdMs: 22,
  upThresholdMs: 13,
  upHoldMs: 10000,
  cooldownMs: 4000,
  maxSampleMs: 250,
} as const;

export interface AutoQualitySample {
  nowMs: number;
  frameMs: number;
}

export interface AutoQualityState {
  level: number;
  samples: AutoQualitySample[];
  windowStartMs: number;
  rollingAvgMs: number;
  fastStreakMs: number;
  lastEvalMs: number;
  lastChangeMs: number;
}

export interface AutoQualityStepInput {
  nowMs: number;
  frameMs: number;
  isLoadingChunks: boolean;
  enabled: boolean;
  isSoftwareGl?: boolean;
}

export interface AutoQualityStepResult {
  state: AutoQualityState;
  changed: boolean;
  direction: 'up' | 'down' | null;
  levelConfig: AutoQualityLevelConfig;
}

export function createAutoQualityState(initialLevel = 0): AutoQualityState {
  const clamped = Math.max(0, Math.min(AUTO_QUALITY_LEVELS.length - 1, Math.round(initialLevel)));
  return {
    level: clamped,
    samples: [],
    windowStartMs: -1,
    rollingAvgMs: 0,
    fastStreakMs: 0,
    lastEvalMs: -1,
    lastChangeMs: -Infinity,
  };
}

export function getAutoQualityConfig(level: number): AutoQualityLevelConfig {
  const clamped = Math.max(0, Math.min(AUTO_QUALITY_LEVELS.length - 1, Math.round(level)));
  return AUTO_QUALITY_LEVELS[clamped];
}

export function formatAutoQualityLabel(mode: QualityMode, level: number): string {
  if (mode !== 'auto') {
    if (mode === 'potato') return 'Manual (Potato)';
    if (mode === 'balanced') return 'Manual (Balanced)';
    return 'Manual (High)';
  }
  const cfg = getAutoQualityConfig(level);
  return `Auto ${cfg.label}`;
}

export function stepAutoQualityGovernor(
  prev: AutoQualityState,
  input: AutoQualityStepInput
): AutoQualityStepResult {
  const maxLevel = AUTO_QUALITY_LEVELS.length - 1;
  const currentConfig = getAutoQualityConfig(prev.level);

  if (!input.enabled || input.isSoftwareGl) {
    return {
      state: prev,
      changed: false,
      direction: null,
      levelConfig: currentConfig,
    };
  }

  // Never change quality while chunks are loading heavily; clear window & fast streak
  // so loading stalls do not trigger false downgrades.
  if (input.isLoadingChunks) {
    return {
      state: {
        ...prev,
        samples: [],
        windowStartMs: -1,
        fastStreakMs: 0,
        lastEvalMs: input.nowMs,
      },
      changed: false,
      direction: null,
      levelConfig: currentConfig,
    };
  }

  // Ignore invalid or tab-switch/GC spikes
  if (
    !Number.isFinite(input.frameMs) ||
    input.frameMs <= 0 ||
    input.frameMs > AUTO_GOVERNOR_DEFAULTS.maxSampleMs
  ) {
    return {
      state: {
        ...prev,
        lastEvalMs: input.nowMs,
      },
      changed: false,
      direction: null,
      levelConfig: currentConfig,
    };
  }

  const dtMs =
    prev.lastEvalMs >= 0 && input.nowMs >= prev.lastEvalMs
      ? Math.min(input.nowMs - prev.lastEvalMs, AUTO_GOVERNOR_DEFAULTS.maxSampleMs)
      : input.frameMs;

  const cutoffMs = input.nowMs - AUTO_GOVERNOR_DEFAULTS.windowMs;
  const samples = prev.samples.filter((s) => s.nowMs >= cutoffMs);
  samples.push({ nowMs: input.nowMs, frameMs: input.frameMs });

  const windowStartMs = prev.windowStartMs >= 0 ? prev.windowStartMs : input.nowMs;
  const windowElapsedMs = input.nowMs - windowStartMs;

  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i].frameMs;
  const rollingAvgMs = sum / samples.length;

  let level = prev.level;
  let fastStreakMs = prev.fastStreakMs;
  let lastChangeMs = prev.lastChangeMs;
  let nextSamples = samples;
  let nextWindowStartMs = windowStartMs;
  let changed = false;
  let direction: 'up' | 'down' | null = null;

  const cooldownReady = input.nowMs - prev.lastChangeMs >= AUTO_GOVERNOR_DEFAULTS.cooldownMs;
  const windowReady = windowElapsedMs >= AUTO_GOVERNOR_DEFAULTS.windowMs;

  if (windowReady && rollingAvgMs > AUTO_GOVERNOR_DEFAULTS.downThresholdMs) {
    fastStreakMs = 0;
    if (cooldownReady && level < maxLevel) {
      level = level + 1;
      lastChangeMs = input.nowMs;
      nextSamples = [];
      nextWindowStartMs = -1;
      changed = true;
      direction = 'down';
    }
  } else if (rollingAvgMs < AUTO_GOVERNOR_DEFAULTS.upThresholdMs) {
    if (windowReady) {
      fastStreakMs += dtMs;
    }
    if (cooldownReady && fastStreakMs >= AUTO_GOVERNOR_DEFAULTS.upHoldMs && level > 0) {
      level = level - 1;
      fastStreakMs = 0;
      lastChangeMs = input.nowMs;
      nextSamples = [];
      nextWindowStartMs = -1;
      changed = true;
      direction = 'up';
    }
  } else {
    // Hysteresis deadband [13ms, 22ms] resets the 10-second step-up streak
    fastStreakMs = 0;
  }

  return {
    state: {
      level,
      samples: nextSamples,
      windowStartMs: nextWindowStartMs,
      rollingAvgMs,
      fastStreakMs,
      lastEvalMs: input.nowMs,
      lastChangeMs,
    },
    changed,
    direction,
    levelConfig: getAutoQualityConfig(level),
  };
}

export interface MemoryBudgetInput {
  deviceMemoryGb: number | null;
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
}

export interface MemoryBudget {
  deviceMemoryGb: number | null;
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
  heapUsageRatio: number | null;
  isLowMemory: boolean;
  isPressure: boolean;
  maxChunkTextures: number;
  maxVegPatches: number;
  maxResidentChunks: number;
}

export function computeMemoryBudget(input: MemoryBudgetInput): MemoryBudget {
  const heapUsageRatio =
    input.jsHeapUsedMb !== null &&
    input.jsHeapLimitMb !== null &&
    input.jsHeapLimitMb > 0
      ? input.jsHeapUsedMb / input.jsHeapLimitMb
      : null;

  const lowDeviceMem = input.deviceMemoryGb !== null && input.deviceMemoryGb <= 4;
  const highHeapPressure = heapUsageRatio !== null && heapUsageRatio >= 0.72;
  const criticalHeapPressure = heapUsageRatio !== null && heapUsageRatio >= 0.8;
  const isLowMemory = lowDeviceMem || highHeapPressure;

  if (isLowMemory) {
    return {
      deviceMemoryGb: input.deviceMemoryGb,
      jsHeapUsedMb: input.jsHeapUsedMb,
      jsHeapLimitMb: input.jsHeapLimitMb,
      heapUsageRatio,
      isLowMemory: true,
      isPressure: criticalHeapPressure,
      maxChunkTextures: criticalHeapPressure ? 14 : 20,
      maxVegPatches: criticalHeapPressure ? 20 : 32,
      maxResidentChunks: criticalHeapPressure ? 21 : 29,
    };
  }

  if (input.deviceMemoryGb === null || input.deviceMemoryGb <= 8) {
    return {
      deviceMemoryGb: input.deviceMemoryGb,
      jsHeapUsedMb: input.jsHeapUsedMb,
      jsHeapLimitMb: input.jsHeapLimitMb,
      heapUsageRatio,
      isLowMemory: false,
      isPressure: false,
      maxChunkTextures: 42,
      maxVegPatches: 72,
      maxResidentChunks: 64,
    };
  }

  return {
    deviceMemoryGb: input.deviceMemoryGb,
    jsHeapUsedMb: input.jsHeapUsedMb,
    jsHeapLimitMb: input.jsHeapLimitMb,
    heapUsageRatio,
    isLowMemory: false,
    isPressure: false,
    maxChunkTextures: 81,
    maxVegPatches: 140,
    maxResidentChunks: 121,
  };
}

export function readBrowserMemoryBudget(): MemoryBudget {
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number })
    : undefined;
  const perf = typeof performance !== 'undefined'
    ? (performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      })
    : undefined;

  const deviceMemoryGb =
    typeof nav?.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const jsHeapUsedMb =
    typeof perf?.memory?.usedJSHeapSize === 'number'
      ? perf.memory.usedJSHeapSize / (1024 * 1024)
      : null;
  const jsHeapLimitMb =
    typeof perf?.memory?.jsHeapSizeLimit === 'number'
      ? perf.memory.jsHeapSizeLimit / (1024 * 1024)
      : null;

  return computeMemoryBudget({
    deviceMemoryGb,
    jsHeapUsedMb,
    jsHeapLimitMb,
  });
}

/**
 * Selects the farthest entries exceeding `cap`, never evicting entries with
 * `dist <= minProtectedDist`.
 */
export function selectFarthestKeysToEvict(
  entries: ReadonlyArray<{ key: string; dist: number }>,
  cap: number,
  minProtectedDist = 1
): string[] {
  const excess = entries.length - Math.max(0, cap);
  if (excess <= 0) return [];
  const candidates = entries
    .filter((e) => e.dist > minProtectedDist)
    .sort((a, b) => b.dist - a.dist);
  const out: string[] = [];
  for (let i = 0; i < candidates.length && i < excess; i++) {
    out.push(candidates[i].key);
  }
  return out;
}
