import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { copyRuntimeModules } from "./runtime-assets";

test("copies transitive imports, re-exports and dynamic imports, including cycles", async () => {
  const root = await mkdtemp(join(tmpdir(), "runtime-assets-"));
  try {
    const source = join(root, "source");
    const destination = join(root, "output");
    await mkdir(join(source, "nested"), { recursive: true });
    await Bun.write(join(source, "entry.mjs"), 'export * from "./nested/reexport.mjs"; import("./dynamic.mjs");');
    await Bun.write(join(source, "nested/reexport.mjs"), 'import "../entry.mjs"; export const value = 1;');
    await Bun.write(join(source, "dynamic.mjs"), 'import "./nested/reexport.mjs";');
    const copied = await copyRuntimeModules(source, destination, "entry.mjs");
    expect(copied.sort()).toEqual(["dynamic.mjs", "entry.mjs", "nested/reexport.mjs"]);
    for (const file of copied) {
      expect(await Bun.file(join(destination, file)).text()).toBe(await Bun.file(join(source, file)).text());
    }
    await Bun.write(join(source, "entry.mjs"), 'import "./missing.mjs";');
    await expect(copyRuntimeModules(source, destination, "entry.mjs")).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the pinned wland entry ships every imported module, including drag and drop", async () => {
  const destination = await mkdtemp(join(tmpdir(), "wland-assets-"));
  try {
    const copied = await copyRuntimeModules(resolve("node_modules/wland/dist"), destination, "client.mjs");
    expect(copied).toContain("dnd.mjs");
    expect(copied).toContain("present.mjs");
    expect(await Bun.file(join(destination, "dnd.mjs")).exists()).toBe(true);
  } finally {
    await rm(destination, { recursive: true, force: true });
  }
});
