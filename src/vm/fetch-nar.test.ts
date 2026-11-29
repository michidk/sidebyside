import { afterEach, expect, test } from "bun:test";
import { fetchNar, type PathInfo } from "./fetch-nar.ts";

const bytes = new TextEncoder().encode("hello");
const info: PathInfo = {
  url: "https://cache.test/hello.nar",
  compression: "none",
  fileSize: bytes.length,
  narSize: bytes.length,
  narHash: "sha256:094qif9n4cq4fdg459qzbhg1c6wywawwaaivx0k0x8xhbyx4vwic",
  references: [],
};
const originals = new Map(["caches", "navigator", "fetch"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
afterEach(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

// Bun has no CacheStorage or Web Locks. Model those platform boundaries; use real
// Responses, buffer transfer and SHA-256 for the download/persistence path.
function platform(options: { fail?: "open" | "match" | "put"; writeGate?: Promise<void>; status?: number } = {}) {
  let stored: Response | undefined;
  let downloads = 0;
  let tail = Promise.resolve();
  const cache = {
    async match() {
      if (options.fail === "match") throw new Error("storage unavailable");
      return stored?.clone();
    },
    async put(_url: string, response: Response) {
      await options.writeGate;
      if (options.fail === "put") throw new Error("quota exceeded");
      stored = response;
    },
  };
  const values = {
    caches: { async open() {
      if (options.fail === "open") throw new Error("storage disabled");
      return cache;
    } },
    navigator: { locks: { request<T>(_name: string, run: () => Promise<T>) {
      const result = tail.then(run);
      tail = result.then(() => {}, () => {});
      return result;
    } } },
    fetch: async () => {
      downloads++;
      return new Response(bytes, { status: options.status ?? 200 });
    },
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  return { downloads: () => downloads, settled: () => tail, cached: () => stored?.clone() };
}

async function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("download waited for persistence")), 1000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

test("verification overlaps cache writes, retaining the lock and an independent cache copy", async () => {
  const gate = Promise.withResolvers<void>();
  const p = platform({ writeGate: gate.promise });
  try {
    const first = await within(fetchNar(info, "hello"));
    expect(first).toEqual(bytes);
    expect(p.cached()).toBeUndefined();
    // The real decoder transfers ownership of its input buffer to a worker.
    structuredClone(first, { transfer: [first.buffer] });
    expect(first.byteLength).toBe(0);

    let completed = false;
    const second = fetchNar(info, "hello").then((out) => { completed = true; return out; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completed).toBe(false);
    expect(p.downloads()).toBe(1);
    gate.resolve();
    expect(await within(second)).toEqual(bytes);
    expect(p.downloads()).toBe(1);
    expect(await p.cached()?.text()).toBe("hello");
  } finally {
    gate.resolve();
    await p.settled();
  }
});

for (const fail of ["open", "match", "put"] as const) {
  test(`loads and verifies without working cache ${fail}`, async () => {
    const p = platform({ fail });
    try {
      expect(await within(fetchNar(info, "hello"))).toEqual(bytes);
      expect(p.downloads()).toBe(1);
    } finally {
      await p.settled();
    }
  });
}

test("still rejects HTTP errors and invalid hashes on the cache path", async () => {
  const p = platform({ status: 503 });
  await expect(fetchNar(info, "hello")).rejects.toThrow("HTTP 503");
  await p.settled();
  const validNetwork = platform();
  try {
    await expect(fetchNar({ ...info, narHash: `sha256:${"0".repeat(52)}` }, "hello")).rejects.toThrow("hash mismatch");
  } finally {
    await validNetwork.settled();
  }
});
