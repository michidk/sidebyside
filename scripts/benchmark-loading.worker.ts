import { measureDecoders } from "./benchmark-loading.ts";
import type { PathInfo } from "../src/vm/fetch-nar.ts";

self.onmessage = async ({ data }: MessageEvent<{ info: PathInfo; compressed: Uint8Array; wasm: ArrayBuffer }>) => {
  try {
    const result = await measureDecoders(data.info, data.compressed, data.wasm);
    postMessage({ result });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
