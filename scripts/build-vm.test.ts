import { expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { runtimePaths } from "../src/vm/runtime-paths";

test("build ships complete current and legacy runtimes with matching WASM and relay", async () => {
  const build = Bun.spawn(["bun", "scripts/build-vm.ts"], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    build.exited, new Response(build.stdout).text(), new Response(build.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`VM build failed: ${stdout}\n${stderr}`);

  const parser = new Bun.Transpiler({ loader: "js" });
  for (const entry of [
    `${runtimePaths.unkernel}web.mjs`, `${runtimePaths.wland}client.mjs`,
    "vendor/unkernel/web.mjs", "vendor/wland/client.mjs",
  ]) {
    const pending = [resolve("public", entry)];
    const visited = new Set<string>();
    while (pending.length) {
      const path = pending.pop()!;
      if (visited.has(path)) continue;
      visited.add(path);
      expect(await Bun.file(path).exists()).toBe(true);
      for (const dependency of parser.scanImports(await Bun.file(path).text())) {
        pending.push(resolve(dirname(path), dependency.path));
      }
    }
  }
  for (const [path, source] of [
    [`${runtimePaths.unkernel}unkernel.wasm`, "unkernel/dist/unkernel.wasm"],
    [`${runtimePaths.wland}wland.wasm`, "wland/dist/wland.wasm"],
    ["vendor/unkernel/unkernel.wasm", "unkernel-legacy/dist/unkernel.wasm"],
    ["vendor/wland/wland.wasm", "wland-legacy/dist/wland.wasm"],
  ]) {
    expect(Bun.hash(await Bun.file(`public/${path}`).bytes()))
      .toBe(Bun.hash(await Bun.file(`node_modules/${source}`).bytes()));
  }
  expect((await Bun.file("public/vendor/wlandr").bytes()).slice(0, 4))
    .toEqual(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]));
  expect(await Bun.file(`public/${runtimePaths.wland}wlandr`).exists()).toBe(true);
}, 30_000);
