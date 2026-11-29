import { Decompress } from "fzstd";

export function decodeZstdJs(compressed: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  let at = 0;
  new Decompress((chunk) => {
    if (at + chunk.length > size) throw new Error("NAR longer than the narinfo says");
    out.set(chunk, at);
    at += chunk.length;
  }).push(compressed, true);
  if (at !== size) throw new Error(`NAR is ${at} bytes, the narinfo says ${size}`);
  return out;
}

// zstddec's streaming WASM, with bounded input/output scratch buffers. Writing to
// the final NAR incrementally avoids a second NAR-sized allocation in WASM memory.
export async function createZstdDecoder(wasm: BufferSource) {
  const module = await WebAssembly.compile(wasm);
  const instance = await WebAssembly.instantiate(module, {
    env: { emscripten_notify_memory_growth() {} },
  });
  const memory = instance.exports.memory;
  if (!(memory instanceof WebAssembly.Memory)) throw new Error("zstd: missing memory");
  const call = (name: string, ...args: number[]) => {
    const fn = instance.exports[name];
    if (typeof fn !== "function") throw new Error(`zstd: missing ${name}`);
    const result: unknown = fn(...args);
    if (name === "free" && result === undefined) return 0;
    if (typeof result !== "number") throw new Error(`zstd: invalid ${name} result`);
    return result;
  };
  const chunkSize = 128 * 1024;

  const decode = (compressed: Uint8Array, size: number): Uint8Array<ArrayBuffer> => {
    const out = new Uint8Array(size);
    const allocated: number[] = [];
    let context = 0;
    const malloc = (length: number) => {
      const ptr = call("malloc", length);
      if (!ptr) throw new Error("zstd: out of memory");
      allocated.push(ptr);
      return ptr;
    };
    try {
      const input = malloc(chunkSize), output = malloc(chunkSize);
      const inputStruct = malloc(12), outputStruct = malloc(12);
      context = call("ZSTD_createDCtx");
      if (!context) throw new Error("zstd: could not create decoder");
      let at = 0, remaining = 1;
      for (let offset = 0; offset < compressed.length; offset += chunkSize) {
        const chunk = compressed.subarray(offset, offset + chunkSize);
        new Uint8Array(memory.buffer).set(chunk, input);
        let view = new DataView(memory.buffer);
        view.setUint32(inputStruct, input, true);
        view.setUint32(inputStruct + 4, chunk.length, true);
        view.setUint32(inputStruct + 8, 0, true);
        // Drain buffered output even when the last input byte has been consumed.
        let written: number;
        do {
          const before = view.getUint32(inputStruct + 8, true);
          view.setUint32(outputStruct, output, true);
          view.setUint32(outputStruct + 4, chunkSize, true);
          view.setUint32(outputStruct + 8, 0, true);
          remaining = call("ZSTD_decompressStream", context, outputStruct, inputStruct);
          // size_t is an i32 in this WASM; libzstd error codes arrive negative.
          if (remaining < 0) throw new Error(`zstd: invalid stream (${remaining})`);
          view = new DataView(memory.buffer); // decompression may grow the heap
          written = view.getUint32(outputStruct + 8, true);
          if (at + written > size) throw new Error("NAR longer than the narinfo says");
          out.set(new Uint8Array(memory.buffer, output, written), at);
          at += written;
          if (view.getUint32(inputStruct + 8, true) === before && !written) {
            if (before < chunk.length) throw new Error("zstd: decoder made no progress");
            break;
          }
        } while (view.getUint32(inputStruct + 8, true) < chunk.length || (written === chunkSize && remaining !== 0));
      }
      if (remaining !== 0) throw new Error("zstd: incomplete stream");
      if (at !== size) throw new Error(`NAR is ${at} bytes, the narinfo says ${size}`);
      return out;
    } finally {
      if (context) call("ZSTD_freeDCtx", context);
      for (const ptr of allocated) call("free", ptr);
    }
  };
  return Object.assign(decode, { heapBytes: () => memory.buffer.byteLength });
}
