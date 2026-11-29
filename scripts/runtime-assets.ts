import { cp, mkdir } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";

// Follow the published entry's imports, including re-exports and literal dynamic
// imports. A dependency upgrade must not require maintaining a second file list.
export async function copyRuntimeModules(source: string, destination: string, entry: string) {
  const parser = new Bun.Transpiler({ loader: "js" });
  const seen = new Set<string>();
  const pending = [resolve(source, entry)];
  while (pending.length) {
    const path = pending.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const name = relative(source, path);
    if (name.startsWith("..")) throw new Error(`runtime module leaves its package: ${path}`);
    const target = resolve(destination, name);
    await mkdir(dirname(target), { recursive: true });
    await cp(path, target); // missing published dependencies fail the build
    if (![".js", ".mjs"].includes(extname(path))) continue;
    for (const dependency of parser.scanImports(await Bun.file(path).text())) {
      if (!dependency.path.startsWith(".")) throw new Error(`runtime has an unbundled import: ${dependency.path}`);
      pending.push(resolve(dirname(path), dependency.path));
    }
  }
  return [...seen].map((path) => relative(source, path));
}
