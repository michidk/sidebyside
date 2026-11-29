// Build the VM frame into public/ (vm.html loads it): its bundle, plus unkernel's and wland's
// runtime files copied verbatim from node_modules (they load siblings by relative URL, so they
// aren't bundled). Vite then copies public/ into the site as is. The frame is plain TypeScript,
// not React: its main thread already runs the compositor and the boot log.
import { mkdir, rm, cp } from "node:fs/promises";
import { brotliDecompressSync } from "node:zlib";
import { copyRuntimeModules } from "./runtime-assets.ts";
import { runtimePaths } from "../src/vm/runtime-paths.ts";

const root = new URL("../", import.meta.url).pathname;
const pub = `${root}public/`;
const mod = (p: string) => `${root}node_modules/${p}`;
const unkernelDir = `${pub}${runtimePaths.unkernel}`;
const wlandDir = `${pub}${runtimePaths.wland}`;

await rm(`${pub}vendor`, { recursive: true, force: true });
await rm(`${pub}vm`, { recursive: true, force: true });
await mkdir(unkernelDir, { recursive: true });
await mkdir(wlandDir, { recursive: true });

// unkernel: the kernel (GPL-2.0) and its SDK (MIT). No virgl: the VMs have no GPU.
await copyRuntimeModules(mod("unkernel/dist"), unkernelDir, "web.mjs");
await cp(mod("unkernel/dist/unkernel.wasm"), `${unkernelDir}unkernel.wasm`);
for (const f of ["LICENSE", "LICENSE-MIT"]) await cp(mod(`unkernel/${f}`), `${unkernelDir}${f}`);

// wland's compositor (MPL-2.0 AND MIT): client.mjs and what it imports.
await copyRuntimeModules(mod("wland/dist"), wlandDir, "client.mjs");
await cp(mod("wland/dist/wland.wasm"), `${wlandDir}wland.wasm`);
await cp(mod("wland/LICENSE"), `${wlandDir}LICENSE`);
// Extract the pinned decoder's standalone WASM. Its JS wrapper accumulates copies;
// zstd.ts streams into our preallocated NAR with small scratch buffers instead.
const zstdSource = await Bun.file(mod("zstddec/dist/zstddec-stream.mjs")).text();
const zstdWasm = zstdSource.match(/const wasm\s*=\s*["']([A-Za-z0-9+/=]+)["']/)?.[1];
if (!zstdWasm) throw new Error("zstddec: embedded streaming WASM not found");
await Bun.write(`${pub}vendor/zstddec.wasm`, Buffer.from(zstdWasm, "base64"));
await cp(mod("zstddec/LICENSE"), `${pub}vendor/zstddec-LICENSE`);
// The relay the guest runs: wland's prebuilt static aarch64 binary.
await Bun.write(`${wlandDir}wlandr`, brotliDecompressSync(await Bun.file(mod("wland/dist/wlandr-linux-arm64.br")).bytes()));

// Static hosts can't send COOP/COEP; this service worker adds them.
await cp(mod("coi-serviceworker/coi-serviceworker.js"), `${pub}coi-serviceworker.js`);

const built = await Bun.build({
  entrypoints: [`${root}src/vm/main.ts`, `${root}src/vm/unzstd.worker.ts`],
  outdir: pub,
  root: `${root}src`,
  naming: { entry: "[dir]/[name].[ext]" },
  target: "browser",
  minify: true,
  sourcemap: "linked",
});
if (!built.success) {
  for (const m of built.logs) console.error(m);
  process.exit(1);
}
console.log(built.outputs.map((o) => o.path.replace(pub, "public/")).join("\n"));

// vm.html, stamped with the bundle's hash: the page puts the same version in each frame's URL
// (see vite.config.ts), so a new build never runs with a frame or bundle a browser cached earlier.
const bundle = await Bun.file(`${pub}vm/main.js`).bytes();
const decoder = await Bun.file(`${pub}vm/unzstd.worker.js`).bytes();
const runtime = await Bun.file(`${root}package.json`).json();
const version = Bun.hash(Buffer.concat([
  bundle, decoder, Buffer.from(zstdWasm, "base64"),
  Buffer.from(JSON.stringify({ unkernel: runtime.dependencies.unkernel, wland: runtime.dependencies.wland })),
])).toString(36);
const html = await Bun.file(`${root}src/vm/vm.html`).text();
await Bun.write(`${pub}vm.html`, html.replace('src="vm/main.js"', `src="vm/main.js?v=${version}"`));
