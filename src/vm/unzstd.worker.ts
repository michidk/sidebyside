// Decodes zstd NARs off the page's thread: the biggest unpack to hundreds of MiB.
import { createZstdDecoder, decodeZstdJs } from "./zstd.ts";

// A failed WASM load uses the existing JS path. A corrupt NAR never falls back.
const decoder = fetch(new URL(`../vendor/zstddec.wasm${new URL(import.meta.url).search}`, import.meta.url), { signal: AbortSignal.timeout(5000) })
  .then(async (res) => {
    if (!res.ok) throw new Error(`zstd WASM: HTTP ${res.status}`);
    return createZstdDecoder(await res.arrayBuffer());
  })
  .catch(() => decodeZstdJs);

self.onmessage = async ({ data: { id, compressed, size } }: MessageEvent<{ id: number; compressed: Uint8Array; size: number }>) => {
  try {
    const out = (await decoder)(compressed, size);
    postMessage({ id, out }, { transfer: [out.buffer] });
  } catch (err) {
    postMessage({ id, error: String((err as Error).message ?? err) });
  }
};
