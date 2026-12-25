import { parseBackup } from '@/lib/storage';

self.onmessage = ({ data }: MessageEvent<string>) => {
  let restorable = true;
  try {
    parseBackup(data);
  } catch {
    restorable = false;
  }
  self.postMessage(restorable);
};
