# Rendering efficiency, 2026-11-28

The main measured cost is guest rendering at high pixel density. In a network-free,
full-window animation in Chromium, the shared-memory display delivered a median of 5.00
updates/s at 1× density and 1.40 updates/s at 2× density. Five samples per density ranged
from 4.20 to 5.00 and 1.20 to 1.40 updates/s, respectively. The 3.57× increase comes with
one quarter as many output pixels. It is a resolution tradeoff, not a faster emulation engine.

The default display now uses 1× density. Settings → **Match screen pixel density** restores
native density and the corresponding device pixel ratio visible to websites. Use it for
comparisons where density affects image selection, media queries or layout.

## GPU findings

There are separate rendering layers:

- Guest browsers render their content. Our kernel configuration does not enable guest GL or
  Vulkan forwarding, and Chromium explicitly has `--disable-gpu`. Changing the host canvas
  presenter does not accelerate guest page rendering.
- wland presents the resulting pixels in the host page. The previous code forced Canvas 2D.
  It now uses wland's `auto` policy, which selects WebGL for recognized hardware renderers
  and falls back to Canvas 2D for software or unavailable WebGL.
- The host browser may composite the page using its own GPU. That is separate from both above.

The shared T3 browser reported `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)
(0x0000C0DE)), SwiftShader driver)`. It has software WebGL, so this environment cannot
establish a physical-GPU speedup. The automatic presenter correctly chose Canvas 2D.

A presenter-only test with identical 1280×720 RGBA input measured a median of 5.03 ms/frame
for Canvas 2D and 19.46 ms/frame for forced software WebGL2. The five-run ranges were
4.48–6.72 and 18.29–28.19 ms/frame. Every output passed a pixel readback check, including
the pixel changed during the trial to reject stale output. This test
reads back every frame to wait for rendering to complete; readback is not part of the
normal display path, so these numbers are diagnostic and do not predict scrolling FPS.
They do not justify forcing software WebGL, nor choosing between renderers on real hardware.

## Comparison with unkernel.dev

At the time of the original comparison, the live site inspected in the shared browser used
the 2026-11-27 unkernel release and this project pinned 2026-11-23. The project has since
updated to the published 2026-11-28 runtime; see [loading.md](loading.md). The upstream desktop code leaves the wland presenter on
its automatic policy, supplies shared-memory buffers, and can supply GPU resources. Its
boot path can enable guest GL and Vulkan. This project's build does not copy the virgl
runtime, its machine configuration does not enable GL, and its browser closure is not
configured with a guest GPU driver. Removing Chromium's GPU-disable flag alone is insufficient.

In the observed upstream session, `vm.gl.status.state` was `idle`, with zero rendered GL
commands, zero presents and zero GL clients. Its console said WebGL2 was available and the
renderer would load on first guest GL use. That establishes capability, not active GPU work.
It also ran on the same software renderer. The desktop shell's smoothness is not an
equivalent workload to a full browser painting inside an emulated VM.

The managed GitHub App had no installation access to `pithings/unkernel`, so additional
GitHub API source inspection was unavailable. The comparison used the live shipped modules,
runtime counters, local installed SDK source and this repository's history.

## Display transport and saved sessions

Commit `f103151` moved all comparisons to `wlandr --buffers copy --profile session` to let
windows survive VM snapshots. It also automatically paused newly started VMs to save them.
That mode remains available through Settings → **Save browser sessions**, or `sessions=1`.

The default now uses `--buffers kwshm --link-on-demand`: the page reads shared buffers
directly and sends window/input messages over vsock. It does not load or write VM snapshots.
Downloaded packages stay cached. This restores the earlier live-display architecture without
removing the option to save sessions.

The transport comparison is recorded in the adjacent JSON. Transport modes ran in separate
VMs, so small differences in FPS cannot establish that transport alone made the workload
faster. Density trials alternated within each VM and showed a much larger difference.

| Display transport | Density | Median updates/s | Five-sample range |
| --- | --- | --- | --- |
| Shared memory | 1× | 5.00 | 4.20–5.00 |
| Shared memory | 2× | 1.40 | 1.20–1.40 |
| Copied session | 1× | 4.20 | 2.20–4.60 |
| Copied session | 2× | 1.20 | 1.20–1.40 |

The copied-session mode was warmed with a discarded full set of trials before collecting
the reported set. Its separate guest process profile recorded 142 wlandr CPU ticks and 342
Chromium CPU ticks, compared with zero and 344 in the shared-memory profile. Median vsock
`bytesIn` per displayed update fell from about 45.7 KB to 170 bytes at 1× density. This
counter includes all VM vsock traffic; the synthetic image is particularly compressible.
These observations support the lower transport cost, but the FPS ranges overlap and the
transport modes were not interleaved, so a transport-only FPS speedup remains inconclusive.

## Limiter and measurement scope

The display was 1280×800 CSS pixels. At the host's 2× density, the guest's output buffer was
2560×1600 pixels, compared with 1280×800 at 1×. Both used four guest CPUs and 2048 MiB of RAM.
The animated page repainted its entire window and fetched nothing over the network.
Samples count actual top-level wland pixel commits, not host requestAnimationFrame callbacks.
They also record guest CPU use, damaged pixels, presentation time and vsock traffic.

Host presentation took roughly 1 ms per commit at 1× and 3 ms at 2×, compared with roughly
200 ms and 750 ms between commits. A separate three-second guest process profile attributed
344 CPU ticks to Chromium processes and zero to wlandr. About one guest CPU was busy. These
observations place the dominant remaining work in the emulated browser, not host presentation.
Do not expect a WebGL presenter alone to turn this workload into 60 FPS.

The host had 12 logical CPUs and load around 6–8, with unrelated workloads running. Only one
test VM ran at a time. The T3 shared browser is headless and uses software rendering. These
results are specific to the tested Chromium animation; Firefox, WebKit, real GPU hardware,
other pages and three simultaneous VMs need separate measurements.

## Reproduce

Build and use the project's managed production preview:

```sh
bun run build
bun build scripts/benchmark-rendering.ts --target browser --outdir dist/client/benchmark
```

In the preview's console, create the network-free workload URL:

```js
const b = await import('/benchmark/benchmark-rendering.js');
location.href = '/vm.html?' + new URLSearchParams({
  browser: 'chromium', cpus: '4', benchmark: '1', url: b.workload,
});
```

After the browser window appears, import the helper again. Warm up for at least 25 seconds,
then collect alternating trials:

```js
const b = await import('/benchmark/benchmark-rendering.js');
for (let i = 0; i < 5; i++) await b.measureVm(5000);
const runs = await b.measureScales();
```

Repeat with `sessions: '1', present: 'never', hidpi: '1'` added to the URL parameters for the
old copied-pixel display configuration. Benchmark mode deliberately skips snapshot loading
and writing in either configuration, so measurements isolate steady-state rendering.
Run `await b.profileVm()` separately from timed samples.

For the presenter-only test, use the idle preview home page, import the helper and call
`await b.measurePresenters()`. The benchmark bundle is generated only by the explicit build
command above; it is not part of the normal application build.

Raw results: [rendering-2026-11-28.json](rendering-2026-11-28.json).

## Functional verification

`bun run check`, `bun test` (27 passing) and the production build passed. The settings switches
were exercised in the shared browser and serialized to `sessions=1&hidpi=1` in the URL.
The optional copied-session mode saved a running Chromium VM and resumed it on reload without
falling back to a fresh boot. The snapshot created for this check was removed afterwards.
The normal application also started a shared-memory pane at 1280×710 output pixels inside a
1280×710 CSS-pixel iframe on the 2× host screen. Navigation through the toolbar kept the VM
running, and the new guest page reported `devicePixelRatio === 1` through its console.
