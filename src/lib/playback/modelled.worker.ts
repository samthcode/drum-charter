import { drawTakes } from './modelled';

type Request = { id: number; args: Parameters<typeof drawTakes> };

self.onmessage = ({ data: { id, args } }: MessageEvent<Request>) => {
  const takes = drawTakes(...args);
  (self as unknown as Worker).postMessage(
    { id, takes },
    takes.map((take) => take.samples.buffer),
  );
};
