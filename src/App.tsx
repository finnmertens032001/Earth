/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { ControlsOverlay } from './components/ControlsOverlay';
import { VegetationPreview } from './components/VegetationPreview';
import {
  CLOUD_REGIME_PRESETS,
  formatIsoDateUtc,
  QUALITY_PRESETS,
  TIME_PRESET_HOURS,
  type CloudQualityId,
  type CloudRegimeId,
  type SkyClockMode,
} from './terrain/atmosphere';
import {
  TerrainEngine,
  type HudSnapshot,
  type QualityMode,
  type QualityPresetId,
  type TimePresetId,
  type WeatherType,
} from './terrain/TerrainEngine';

const DEFAULT_DATE_ISO = formatIsoDateUtc(Date.now());

const INITIAL_HUD: HudSnapshot = {
  lat: 46.65351,
  lon: 25.02931,
  alt: 0,
  mode: 'WALK',
  chunks: 0,
  loading: 0,
  osmQueue: 0,
  vegCount: 0,
  timeHours: TIME_PRESET_HOURS.noon,
  dateIso: DEFAULT_DATE_ISO,
  clockMode: 'custom',
  moonPhaseName: 'First Quarter',
  moonIllumination: 0.5,
  moonAltitudeDeg: 0,
  moonAzimuthDeg: 0,
  moonParallacticAngleDeg: 0,
  moonAngularDiamDeg: 0.518,
  horizonDipDeg: 0,
  lstHours: 0,
  visiblePlanets: [],
  cloudBaseM: 1400,
  cloudTopM: 2600,
  cloudCirrusM: 4200,
  status: 'Initializing terrain...',
  ready: false,
  pointerLocked: false,
  maskDebug: false,
  maskDebugMode: 0,
  fovDeg: 68,
  perfDebug: false,
  frameMs: 0,
  drawCalls: 0,
  triangles: 0,
  texturesInMemory: 0,
  texUpgradesInFlight: 0,
  texUpgradesQueued: 0,
  activeBakes: 0,
  tileDownloadsInFlight: 0,
  qualityMode: 'auto',
  autoQualityLevel: 0,
  autoQualityLabel: 'Auto L0 Nominal',
  memoryBudgetLow: false,
  chunkTexturesResident: 0,
  chunkTexturesCap: 42,
  vegPatchesResident: 0,
  vegPatchesCap: 72,
  waterTrusted: 0,
  waterConnected: 0,
  waterKept: 0,
  waterRejected: 0,
  waterValidatorMs: 0,
  shadowClipmapMs: 0,
  shadowClipmapCount: 0,
  shadowFrustumRadius: 0,
};

export default function App() {
  const isVegPreview = new URLSearchParams(window.location.search).get('preview') === 'vegetation';
  if (isVegPreview) {
    return <VegetationPreview />;
  }
  return <TerrainExplorerApp />;
}

function TerrainExplorerApp() {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<TerrainEngine | null>(null);

  const [coordInput, setCoordInput] = useState('46.6535098, 25.0293113');
  const [coordError, setCoordError] = useState<string | null>(null);
  const [drawDist, setDrawDist] = useState(4);
  const [osmEnabled, setOsmEnabled] = useState(true);
  const [naturalGround, setNaturalGround] = useState(true);
  const [qualityMode, setQualityMode] = useState<QualityMode>('auto');
  const [qualityPreset, setQualityPreset] = useState<QualityPresetId>('balanced');
  const [shadowsEnabled, setShadowsEnabled] = useState(QUALITY_PRESETS.balanced.shadowsEnabled);
  const [renderScale, setRenderScale] = useState(QUALITY_PRESETS.balanced.renderScale);
  const [reliefBoost, setReliefBoost] = useState(0);
  const [canyonCarve, setCanyonCarve] = useState(40);
  const [vegDensity, setVegDensity] = useState(1.2);
  const [timeHours, setTimeHours] = useState(TIME_PRESET_HOURS.noon);
  const [dateIso, setDateIso] = useState(DEFAULT_DATE_ISO);
  const [clockMode, setClockMode] = useState<SkyClockMode>('custom');
  const [timeSpeed, setTimeSpeed] = useState(0);
  const [constellationsEnabled, setConstellationsEnabled] = useState(false);
  const [milkyWayIntensity, setMilkyWayIntensity] = useState(1.0);
  const [moonClarityAid, setMoonClarityAid] = useState(false);
  const [weather, setWeather] = useState<WeatherType>('clear');
  const [cloudRegime, setCloudRegime] = useState<CloudRegimeId>('cumulus');
  const [cloudCoverage, setCloudCoverage] = useState(CLOUD_REGIME_PRESETS.cumulus.defaultCoverage);
  const [cloudAltitudeOffsetM, setCloudAltitudeOffsetM] = useState(0);
  const [cloudWindSpeedMps, setCloudWindSpeedMps] = useState(11);
  const [cloudWindDirDeg, setCloudWindDirDeg] = useState(255);
  const [cloudEvolutionSpeed, setCloudEvolutionSpeed] = useState(1.0);
  const [cloudGodRays, setCloudGodRays] = useState(true);
  const [cloudQuality, setCloudQuality] = useState<CloudQualityId>('balanced');
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [showHelp, setShowHelp] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') !== '1';
  });
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new TerrainEngine(
      el,
      {
        coords: '46.6535098, 25.0293113',
        drawDist: 4,
        osmEnabled: true,
        naturalGround: true,
        renderScale: QUALITY_PRESETS.balanced.renderScale,
        reliefBoost: 0,
        canyonCarve: 40,
        vegDensity: 1.2,
        qualityMode: 'auto',
        qualityPreset: 'balanced',
        shadowsEnabled: QUALITY_PRESETS.balanced.shadowsEnabled,
        timeHours: TIME_PRESET_HOURS.noon,
        dateIso: DEFAULT_DATE_ISO,
        clockMode: 'custom',
        timeSpeed: 0,
        constellationsEnabled: false,
        milkyWayIntensity: 1.0,
        moonClarityAid: false,
        weather: 'clear',
        cloudRegime: 'cumulus',
        cloudCoverage: CLOUD_REGIME_PRESETS.cumulus.defaultCoverage,
        cloudAltitudeOffsetM: 0,
        cloudWindSpeedMps: 11,
        cloudWindDirDeg: 255,
        cloudEvolutionSpeed: 1.0,
        cloudGodRays: true,
        cloudQuality: 'balanced',
        audioEnabled: false,
      },
      (snapshot) => {
        setHud(snapshot);
      }
    );
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleTeleport = (overrideCoords?: string): boolean => {
    const target = overrideCoords ?? coordInput;
    const ok = engineRef.current?.loadCoords(target);
    if (!ok) {
      setCoordError('Could not parse coordinates. Use decimal (e.g. 46.65, 25.03), DMS, or a Google Maps URL.');
      return false;
    } else {
      if (overrideCoords) {
        setCoordInput(overrideCoords);
      }
      setCoordError(null);
      return true;
    }
  };

  const handleSnapshot = () => {
    const dataUrl = engineRef.current?.captureSnapshot();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `terrain-walker-${hud.lat.toFixed(3)}_${hud.lon.toFixed(3)}.png`;
    a.click();
  };

  const handleQualityModeChange = (mode: QualityMode) => {
    setQualityMode(mode);
    if (mode === 'auto') {
      engineRef.current?.setQualityMode('auto');
      return;
    }
    const preset = QUALITY_PRESETS[mode];
    setQualityPreset(mode);
    setShadowsEnabled(preset.shadowsEnabled);
    setRenderScale(preset.renderScale);
    engineRef.current?.setQualityPreset(mode);
  };

  const handleQualityPresetChange = (presetId: QualityPresetId) => {
    handleQualityModeChange(presetId);
  };

  const activeTimeHours = clockMode === 'realtime' || timeSpeed > 0 ? hud.timeHours : timeHours;
  const activeDateIso = clockMode === 'realtime' || timeSpeed > 0 ? hud.dateIso : dateIso;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 select-none">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      <ControlsOverlay
        hud={hud}
        coordInput={coordInput}
        coordError={coordError}
        vegDensity={vegDensity}
        drawDist={drawDist}
        qualityMode={qualityMode}
        qualityPreset={qualityPreset}
        shadowsEnabled={shadowsEnabled}
        renderScale={renderScale}
        reliefBoost={reliefBoost}
        canyonCarve={canyonCarve}
        osmEnabled={osmEnabled}
        naturalGround={naturalGround}
        timeHours={activeTimeHours}
        dateIso={activeDateIso}
        clockMode={clockMode}
        timeSpeed={timeSpeed}
        constellationsEnabled={constellationsEnabled}
        milkyWayIntensity={milkyWayIntensity}
        moonClarityAid={moonClarityAid}
        weather={weather}
        cloudRegime={cloudRegime}
        cloudCoverage={cloudCoverage}
        cloudAltitudeOffsetM={cloudAltitudeOffsetM}
        cloudWindSpeedMps={cloudWindSpeedMps}
        cloudWindDirDeg={cloudWindDirDeg}
        cloudEvolutionSpeed={cloudEvolutionSpeed}
        cloudGodRays={cloudGodRays}
        cloudQuality={cloudQuality}
        audioEnabled={audioEnabled}
        showHelp={showHelp}
        onCoordInputChange={(val) => {
          setCoordInput(val);
          if (coordError) setCoordError(null);
        }}
        onTeleport={handleTeleport}
        onVegDensityChange={(val) => {
          setVegDensity(val);
          engineRef.current?.setVegDensity(val);
        }}
        onDrawDistChange={(val) => {
          setDrawDist(val);
          engineRef.current?.setDrawDist(val);
        }}
        onQualityModeChange={handleQualityModeChange}
        onQualityPresetChange={handleQualityPresetChange}
        onShadowsToggle={(val) => {
          setShadowsEnabled(val);
          engineRef.current?.setShadowsEnabled(val);
        }}
        onRenderScaleChange={(val) => {
          setRenderScale(val);
          engineRef.current?.setRenderScale(val);
        }}
        onReliefBoostChange={(val) => setReliefBoost(val)}
        onReliefCommit={() => engineRef.current?.setReliefAndCarve(reliefBoost, canyonCarve)}
        onCanyonCarveChange={(val) => setCanyonCarve(val)}
        onCanyonCommit={() => engineRef.current?.setReliefAndCarve(reliefBoost, canyonCarve)}
        onOsmToggle={(val) => {
          setOsmEnabled(val);
          engineRef.current?.setOsmEnabled(val);
        }}
        onNaturalGroundToggle={(val) => {
          setNaturalGround(val);
          engineRef.current?.setNaturalGround(val);
        }}
        onTimeHoursChange={(hours) => {
          if (clockMode === 'realtime') setClockMode('custom');
          setTimeHours(hours);
          engineRef.current?.setTimeHours(hours);
        }}
        onTimePresetChange={(presetId: TimePresetId) => {
          if (clockMode === 'realtime') setClockMode('custom');
          const h = TIME_PRESET_HOURS[presetId];
          setTimeHours(h);
          engineRef.current?.setTimePreset(presetId);
        }}
        onDateIsoChange={(nextDate) => {
          if (!nextDate) return;
          if (clockMode === 'realtime') setClockMode('custom');
          setDateIso(nextDate);
          engineRef.current?.setDateIso(nextDate);
        }}
        onClockModeToggle={() => {
          const next: SkyClockMode = clockMode === 'realtime' ? 'custom' : 'realtime';
          setClockMode(next);
          if (next === 'realtime') {
            setTimeSpeed(0);
          } else {
            setTimeHours(hud.timeHours);
            setDateIso(hud.dateIso);
          }
          engineRef.current?.setClockMode(next);
        }}
        onTimeSpeedChange={(speed) => {
          if (speed > 0 && clockMode === 'realtime') {
            setClockMode('custom');
          }
          if (speed === 0 && timeSpeed > 0) {
            setTimeHours(hud.timeHours);
            setDateIso(hud.dateIso);
          }
          setTimeSpeed(speed);
          engineRef.current?.setTimeSpeed(speed);
        }}
        onConstellationsToggle={(enabled) => {
          setConstellationsEnabled(enabled);
          engineRef.current?.setConstellationsEnabled(enabled);
        }}
        onMilkyWayIntensityChange={(val) => {
          setMilkyWayIntensity(val);
          engineRef.current?.setMilkyWayIntensity(val);
        }}
        onMoonClarityAidToggle={(enabled) => {
          setMoonClarityAid(enabled);
          engineRef.current?.setMoonClarityAid(enabled);
        }}
        onWeatherChange={(val) => {
          setWeather(val);
          engineRef.current?.setWeather(val);
        }}
        onCloudRegimeChange={(regime) => {
          setCloudRegime(regime);
          setCloudCoverage(CLOUD_REGIME_PRESETS[regime].defaultCoverage);
          engineRef.current?.setCloudRegime(regime);
        }}
        onCloudCoverageChange={(val) => {
          setCloudCoverage(val);
          engineRef.current?.setCloudCoverage(val);
        }}
        onCloudAltitudeOffsetChange={(offset) => {
          setCloudAltitudeOffsetM(offset);
          engineRef.current?.setCloudAltitudeOffset(offset);
        }}
        onCloudWindSpeedChange={(mps) => {
          setCloudWindSpeedMps(mps);
          engineRef.current?.setCloudWindSpeed(mps);
        }}
        onCloudWindDirChange={(deg) => {
          setCloudWindDirDeg(deg);
          engineRef.current?.setCloudWindDir(deg);
        }}
        onCloudEvolutionSpeedChange={(spd) => {
          setCloudEvolutionSpeed(spd);
          engineRef.current?.setCloudEvolutionSpeed(spd);
        }}
        onCloudGodRaysToggle={(enabled) => {
          setCloudGodRays(enabled);
          engineRef.current?.setCloudGodRaysEnabled(enabled);
        }}
        onCloudQualityChange={(quality) => {
          setCloudQuality(quality);
          engineRef.current?.setCloudQuality(quality);
        }}
        onAudioToggle={() => {
          const next = !audioEnabled;
          setAudioEnabled(next);
          engineRef.current?.setAudioEnabled(next);
        }}
        onFlyToggle={() => engineRef.current?.toggleFlyMode()}
        onMaskDebugToggle={() => engineRef.current?.toggleMaskDebug()}
        onResetFov={() => engineRef.current?.resetFov()}
        onSnapshot={handleSnapshot}
        onHelpToggle={setShowHelp}
      />
    </main>
  );
}
