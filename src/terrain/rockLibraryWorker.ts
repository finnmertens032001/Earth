import { generateRockLibraryData } from './rockLibrary';

self.onmessage = (e: MessageEvent<{ size?: number }>) => {
  try {
    const size = Math.max(64, Math.min(512, e.data?.size ?? 512));
    const lib = generateRockLibraryData(size);
    const albedoBuffer = lib.albedo.buffer;
    const normalHeightBuffer = lib.normalHeight.buffer;
    (self as unknown as Worker).postMessage(
      {
        size: lib.size,
        layers: lib.layers,
        albedoBuffer,
        normalHeightBuffer,
      },
      [albedoBuffer, normalHeightBuffer]
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
