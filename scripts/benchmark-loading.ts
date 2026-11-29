import { checkHash } from "../src/vm/nar.ts";
import type { PathInfo } from "../src/vm/fetch-nar.ts";
import { createZstdDecoder, decodeZstdJs } from "../src/vm/zstd.ts";

// Inputs are loaded before timing. Hash every result outside the timed region;
// alternate order to distribute warmup and host load over both implementations.
export async function measureDecoders(info: PathInfo, compressed: Uint8Array, wasm: ArrayBuffer, runs = 5) {
  const started = performance.now();
  const decodeWasm = await createZstdDecoder(wasm);
  const initMs = performance.now() - started;
  const samples: { js: number[]; wasm: number[] } = { js: [], wasm: [] };
  for (let run = -1; run < runs; run++) {
    const order = run % 2 ? ["wasm", "js"] as const : ["js", "wasm"] as const;
    for (const kind of order) {
      const start = performance.now();
      const out = (kind === "js" ? decodeZstdJs : decodeWasm)(compressed, info.narSize);
      const elapsed = performance.now() - start;
      await checkHash(out, info.narHash, "benchmark NAR");
      if (run >= 0) samples[kind].push(elapsed);
    }
  }
  const summarize = (values: number[]) => {
    const sorted = values.toSorted((a, b) => a - b);
    return { medianMs: sorted[Math.floor(sorted.length / 2)], minMs: sorted[0], maxMs: sorted.at(-1), samplesMs: values };
  };
  return { compressedBytes: compressed.length, narBytes: info.narSize, initMs, wasmHeapBytes: decodeWasm.heapBytes(), js: summarize(samples.js), wasm: summarize(samples.wasm), verifiedOutputs: (runs + 1) * 2 };
}
