import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { isolationWorker } from "./isolation-worker";

const source = isolationWorker(await Bun.file("node_modules/coi-serviceworker/coi-serviceworker.js").text());

test("the isolation worker revalidates local resources and preserves isolation headers", async () => {
  type FetchEvent = { request: Request; respondWith(response: Promise<Response>): void };
  const listeners = new Map<string, (event: FetchEvent) => void>();
  const requests: Request[] = [];
  runInNewContext(source, {
    self: {
      location: { origin: "https://app.test" },
      addEventListener: (name: string, listener: (event: FetchEvent) => void) => listeners.set(name, listener),
    },
    Request, Response, Headers, URL, console,
    fetch: async (request: Request) => { requests.push(request); return new Response("asset"); },
  });
  for (const url of [
    "https://app.test/vm.html?v=old", "https://app.test/vendor/wland/client.mjs",
    "https://cache.nixos.org/nar/example.nar.zst",
  ]) {
    let response: Promise<Response> | undefined;
    listeners.get("fetch")?.({ request: new Request(url), respondWith: (value) => { response = value; } });
    const result = await response;
    expect(await result?.text()).toBe("asset");
    expect(result?.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(result?.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
    expect(result?.headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
  }
  expect(requests.map((request) => request.cache)).toEqual(["no-cache", "no-cache", "default"]);
});

test("an already isolated page upgrades its old worker and reloads once after activation", () => {
  let registered: unknown;
  let reloads = 0;
  const events = new Map<string, () => void>();
  runInNewContext(source, {
    window: { isSecureContext: true, crossOriginIsolated: true, coi: { doReload: () => reloads++ } },
    document: { currentScript: { src: "https://app.test/isolation.js" } },
    navigator: {
      serviceWorker: {
        controller: { postMessage() {} },
        addEventListener: (name: string, listener: () => void) => events.set(name, listener),
        register: (url: string, options: unknown) => { registered = { url, options }; return Promise.resolve(); },
      },
    },
    console,
  });
  expect(registered).toEqual({ url: "https://app.test/isolation.js", options: { updateViaCache: "none" } });
  expect(reloads).toBe(0);
  events.get("controllerchange")?.();
  events.get("controllerchange")?.();
  expect(reloads).toBe(1);
});
