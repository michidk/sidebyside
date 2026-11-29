import type { Browser } from "../modules/browsers/browsers.ts";
import type { Manifest } from "./store.ts";

// Only preload named engine dependencies directly referenced by a root. The rest of
// the closure stays lazy (it includes large optional speech and media packages).
export function startupPaths(manifest: Manifest, browser: Pick<Browser, "startupReferences">): string[] {
  const paths = new Set(manifest.roots);
  for (const root of manifest.roots) {
    for (const ref of manifest.paths[root]?.references ?? []) {
      const name = ref.slice(33);
      if (browser.startupReferences?.some((pkg) => name.startsWith(`${pkg}-`))) paths.add(ref);
    }
  }
  return [...paths];
}
