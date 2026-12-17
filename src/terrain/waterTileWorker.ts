import { decodeWaterTileFromPbf } from './waterTileDecode';

self.onmessage = (e: MessageEvent<{ id: number; buffer: ArrayBuffer }>) => {
  const { id, buffer } = e.data;
  try {
    const tile = decodeWaterTileFromPbf(buffer);
    self.postMessage({ id, tile });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : 'decode failed' });
  }
};
