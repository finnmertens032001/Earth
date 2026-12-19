import {
  buildCloudBlueNoise2D,
  buildCloudDetailVolume3D,
  buildCloudShapeVolume3D,
  buildCloudWeatherMap2D,
} from './cloudNoise';

interface CloudNoiseWorkerRequest {
  shapeSize: number;
  detailSize: number;
  weatherSize: number;
  blueNoiseSize: number;
}

const workerScope = self as unknown as {
  onmessage: ((e: MessageEvent<CloudNoiseWorkerRequest>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (e: MessageEvent<CloudNoiseWorkerRequest>) => {
  const { shapeSize, detailSize, weatherSize, blueNoiseSize } = e.data;
  try {
    const shape = buildCloudShapeVolume3D(shapeSize);
    const detail = buildCloudDetailVolume3D(detailSize);
    const weather = buildCloudWeatherMap2D(weatherSize);
    const blue = buildCloudBlueNoise2D(blueNoiseSize);
    const transfer: Transferable[] = [
      shape.data.buffer,
      detail.data.buffer,
      weather.data.buffer,
      blue.data.buffer,
    ];
    workerScope.postMessage(
      {
        shapeSize: shape.size,
        shapeBuffer: shape.data.buffer,
        detailSize: detail.size,
        detailBuffer: detail.data.buffer,
        weatherSize: weather.size,
        weatherBuffer: weather.data.buffer,
        blueNoiseSize: blue.size,
        blueNoiseBuffer: blue.data.buffer,
      },
      transfer
    );
  } catch (err) {
    workerScope.postMessage({
      error: err instanceof Error ? err.message : 'cloud noise generation failed',
    });
  }
};
