import { expect, test } from "bun:test";
import { BROWSERS } from "../modules/browsers/browsers.ts";
import type { Manifest } from "./store.ts";
import { startupPaths } from "./startup.ts";

test("preloads the pinned browser engines without pulling in the whole closure", async () => {
  const engines: Record<string, string> = {
    firefox: "firefox-unwrapped-",
    "firefox-esr": "firefox-unwrapped-",
    chromium: "chromium-unwrapped-",
    epiphany: "webkitgtk-",
  };
  for (const browser of BROWSERS) {
    const manifest: Manifest = await Bun.file(new URL(`../../public/closures/${browser.id}.json`, import.meta.url)).json();
    const paths = startupPaths(manifest, browser);
    expect(paths.slice(0, manifest.roots.length)).toEqual(manifest.roots);
    const engine = engines[browser.id];
    const extra = paths.filter((path) => !manifest.roots.includes(path));
    expect(extra).toHaveLength(engine ? 1 : 0);
    if (engine) expect(extra[0]?.slice(33).startsWith(engine)).toBe(true);
    expect(new Set(paths).size).toBe(paths.length);
  }
});
