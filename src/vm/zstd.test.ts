import { expect, test } from "bun:test";
import { createZstdDecoder, decodeZstdJs } from "./zstd.ts";

const source = await Bun.file(new URL("../../node_modules/zstddec/dist/zstddec-stream.mjs", import.meta.url)).text();
const encoded = source.match(/const wasm\s*=\s*["']([A-Za-z0-9+/=]+)["']/)?.[1];
if (!encoded) throw new Error("missing zstd WASM fixture");
const decode = await createZstdDecoder(Uint8Array.fromBase64(encoded));

test("streaming decoder handles empty, block-sized, incompressible and multi-frame data", () => {
  for (const size of [0, 1, 128 * 1024, 600_000]) {
    const input = new Uint8Array(size);
    for (let at = 0; at < size; at += 65536) crypto.getRandomValues(input.subarray(at, at + 65536));
    const compressed = Bun.zstdCompressSync(input);
    expect(decode(compressed, size)).toEqual(input);
    expect(decodeZstdJs(compressed, size)).toEqual(input);
  }
  const first = new TextEncoder().encode("hello ".repeat(100_000));
  const second = new TextEncoder().encode("world ".repeat(100_000));
  const frames = new Uint8Array(Buffer.concat([Bun.zstdCompressSync(first), Bun.zstdCompressSync(second)]));
  expect(decode(frames, first.length + second.length)).toEqual(new Uint8Array(Buffer.concat([first, second])));
});

test("refuses corrupt, truncated and wrong-sized data and can decode again after errors", () => {
  const input = new TextEncoder().encode("some data ".repeat(100_000));
  const compressed = Bun.zstdCompressSync(input);
  expect(() => decode(new Uint8Array([1, 2, 3, 4]), input.length)).toThrow();
  expect(() => decode(compressed.subarray(0, compressed.length - 1), input.length)).toThrow();
  expect(() => decode(compressed, input.length - 1)).toThrow(/longer/);
  expect(() => decode(compressed, input.length + 1)).toThrow(/narinfo/);
  expect(decode(compressed, input.length)).toEqual(input);
});

test("WASM scratch heap does not grow to fit the decompressed NAR", () => {
  const input = new Uint8Array(48 * 2 ** 20).fill(42);
  expect(decode(Bun.zstdCompressSync(input), input.length)).toEqual(input);
  expect(decode.heapBytes()).toBeLessThan(32 * 2 ** 20);
});
