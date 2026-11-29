# Loading and hidden panes, 2026-11-29

All four follow-up changes are implemented: streaming WebAssembly decompression,
overlapped relay warmup, current published unkernel/wland runtimes, and suspension
of rendering in offscreen panes.

## Decoder measurements

The Chromium engine package decoded in a median of **2.523 s with WASM versus
11.013 s with JavaScript**, a 4.37× improvement in decoding time. Five alternating
samples per implementation ranged from 2.464–2.806 s and 10.436–11.589 s. The
156 MiB compressed package expands to 678 MiB. WASM scratch memory stayed at
16.125 MiB; the compressed input and final 678 MiB output are additional memory.

The smaller fonts package decoded in a median of 27.73 ms versus 152.58 ms, with
ranges of 25.24–56.68 ms and 110.38–225.35 ms across five samples each. Each
comparison also ran one warmup per implementation. All twelve decoded outputs
per package passed the pinned NAR SHA-256 check.

Measurements ran in Chrome 157 on the shared headless browser. Inputs were loaded
before timing; hashing was outside timing. The large-package test ran in a worker,
as production decoding does. It completed before the VM startup test began.
Decoder initialization took 3.56 ms in that test, excluding the WASM download.
The host had 12 logical CPUs and unrelated workloads, with load around 4–9.
These are decoding measurements, not a 4.37× improvement in complete startup.

The decoder uses zstddec 0.3.4's pinned streaming WASM, extracted at build time.
Its C streaming interface writes through 128 KiB input/output scratch buffers
into one preallocated NAR. A one-shot decoder would require another NAR-sized
buffer in WASM memory. The wrapper frees its context and scratch allocations on
success and failure, checks stream errors/completion and exact output size, and
leaves hash verification in the existing download path. If the WASM cannot load
or initialize, including a five-second fetch timeout, the worker uses fzstd.
Invalid compressed data is rejected. A browser test forced a WASM 404 and verified
that the fallback decoded the fonts NAR with the correct hash.

## Offscreen work

Parent panes use IntersectionObserver and document visibility to tell their VM
when they are offscreen. wland's `setVisible` stops guest window rendering while
preserving the window, VM and navigation state. New windows inherit the current
visibility. Showing a pane restores rendering. Focus changes leave visible panes
running, so side-by-side comparisons remain active. This does not pause guest
network requests or arbitrary background JavaScript timers.

The earlier animation measurements used unversioned runtime URLs and may have
reused cached SDK modules. They are retained in the raw record under
`supersededRuntimeChecks` and are not evidence for the pinned runtime upgrade.
The independent decoder measurements above do not depend on those runtime URLs.

## Runtime and startup verification

The app now pins unkernel `0.2.0-261128-df6d726` and wland
`0.1.0-261125-0023837`. The published unkernel includes worker mount snapshot
support, so the local patch and its Bun configuration have been removed.
The earlier mount snapshot check may have used an older cached SDK and has been
marked as superseded in the raw record.

The first upgrade build omitted `dnd.mjs`, newly imported by wland's client.
The VM build now copies the complete module graph, including re-exports and
literal dynamic imports, and fails on missing dependencies. Runtime directories
include the exact package version so relative JS and WASM requests change
together on an upgrade. Tests cover transitive imports, cycles, missing files,
and the actual pinned wland graph containing `dnd.mjs`.

Cached pages from before URL versioning still request `/vendor/unkernel/unkernel.wasm`
and the other unversioned runtime paths. The build also retains their original
unkernel and wland releases at those paths, including the original relay. These
come from pinned build-only aliases; new pages download only the versioned runtimes.
A build regression test checks both module graphs and their matching WASM files.
A browser smoke test booted the legacy worker SDK and executed a shell command
successfully using the formerly missing unversioned kernel URL.

Keeping old URLs alone does not repair a mixed browser HTTP cache. The upstream
isolation worker also skipped registration once a page was already isolated,
so such a page could keep using the old fetch policy. `isolation.js` retains the
pinned COOP/COEP handling, revalidates same-origin resources, and checks for
worker updates even on isolated pages it controls. It reloads once on
`controllerchange`, after activation, instead of reloading on `updatefound`
before the replacement is ready. Nix cache requests keep their existing policy.
Tests exercise fetch headers, revalidation, and an already isolated loader's
upgrade and reload behavior. A browser that started under `coi-serviceworker.js`
upgraded to `isolation.js` and stayed cross-origin isolated.


The network warmup starts immediately after boot, alongside mount, relay and
system-file setup. It probes only the target HTTP(S) origin with `wget --spider`,
avoiding a duplicate download of the target page body. Non-HTTP URLs skip the
probe. The browser still waits for it before starting, preserving the protection
against the first connection timing out while guest rendering is busy.

After fixing packaging, a new incognito browser session imported both versioned
SDK entry points and fetched `dnd.mjs` successfully. Chromium rendered
`https://example.com/` in the production app using the versioned SDK and WASM.
Its first window appeared at 52.0 s in this single run with an initially empty
incognito cache. This is a smoke test, not a controlled launch-time comparison.
The earlier 28.4 s startup observation may have used cached older modules and is
marked as superseded in the raw record.

The VM build version now includes the decoder bundle, WASM and runtime versions,
so those changes invalidate frame/snapshot keys too. The WASM request carries
that version. Guest GL/Vulkan forwarding remains unconfigured; the runtime
upgrade does not by itself enable GPU rendering inside the guest browsers.

`bun run check`, `bun test` (43 passing), and the production build pass.
The managed preview doctor passed. Tests cover corrupt/truncated
streams, multiple frames, output-size bounds, recovery after decode errors,
scratch-memory growth, cache concurrency and strict visibility messages. The
versioned runtime was exercised with Chromium in a fresh incognito session.
A subsequent existing-profile upgrade from the old isolation worker booted all
three browsers and visibly rendered example.com without the compositor import
failure. Epiphany displayed a Page Unresponsive dialog after rendering, so this
confirms startup recovery, not sustained responsiveness. All three VMs were
closed after the check.

Raw measurements and integration observations:
[loading-2026-11-28.json](loading-2026-11-28.json).

## Reproduce decoder measurements

```sh
bun run build
bun build scripts/benchmark-loading.worker.ts --target browser --outdir dist/client/benchmark
```

Load a manifest entry and its compressed bytes before timing. Create a module
worker from `/benchmark/benchmark-loading.worker.js`, then post
`{ info, compressed, wasm }`, where `wasm` is the ArrayBuffer fetched from
`/vendor/zstddec.wasm`. Transfer the two input buffers. The worker returns a
`result` with all samples, heap size and verified-output count, or an `error`.
Terminate it after collecting the result. Run only one large-package test or VM
at a time. Remove the generated benchmark directory afterwards.
