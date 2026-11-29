// Build for a local production preview:
// bun build scripts/benchmark-rendering.ts --target browser --outdir dist/client/benchmark
// In vm.html?benchmark=1, import('/benchmark/benchmark-rendering.js').
import type { KernelHandle } from "unkernel/web";
import type { CommitEvent, Wland } from "wland/client";
import { runtimePaths } from "../src/vm/runtime-paths.ts";

declare global {
  interface Window {
    sidebysideBenchmark?: { vm: KernelHandle; desktop?: Wland };
  }
}

// Full-window repaint, no network or page downloads in the measured workload.
export const workload = `data:text/html,${encodeURIComponent(`<!doctype html>
<style>body{margin:0;background:#123}canvas{width:100vw;height:100vh;display:block}</style>
<canvas width="960" height="540"></canvas><script>
const c=document.querySelector('canvas'), x=c.getContext('2d');let frame=0;
function draw(){frame++;x.fillStyle=frame%2?'#245678':'#785634';x.fillRect(0,0,960,540);
x.fillStyle='#fff';x.font='32px sans-serif';x.fillText('Side by Side rendering benchmark '+frame,30,60);
requestAnimationFrame(draw)}draw();</script>`)}`;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Run separately from timed trials; /proc reads are deliberately excluded from frame samples.
export async function profileVm(durationMs = 3000) {
  const vm = window.sidebysideBenchmark?.vm;
  if (!vm) throw new Error("No benchmark VM");
  const read = async () => {
    const result = await vm.exec("/bin/sh", ["-c", `for f in /proc/[0-9]*/stat; do
      read -r line < "$f"
      case "$line" in *" (wlandr) "*|*" (chromium) "*) echo "$line";; esac
    done`]);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return new Map(result.stdout.trim().split("\n").map((line) => {
      const fields = line.split(/\s+/);
      return [fields[0]!, { name: fields[1]!, ticks: Number(fields[13]) + Number(fields[14]) }];
    }));
  };
  const before = await read();
  await pause(durationMs);
  const after = await read();
  return [...after].flatMap(([pid, process]) => {
    const previous = before.get(pid);
    return previous ? [{ pid, name: process.name, cpuTicks: process.ticks - previous.ticks }] : [];
  }).sort((a, b) => b.cpuTicks - a.cpuTicks);
}

export async function measureVm(durationMs = 5000, options: { allowIdle?: boolean } = {}) {
  const handles = window.sidebysideBenchmark;
  if (!handles?.desktop) throw new Error("Open vm.html?benchmark=1 and wait for its desktop");
  const { vm, desktop } = handles;
  const cpu = async () => {
    const result = await vm.exec("/bin/sh", ["-c", "read -r line < /proc/stat; echo \"$line\""]);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    const ticks = result.stdout.trim().split(/\s+/).slice(1).map(Number);
    return { busy: ticks.slice(0, 3).reduce((a, b) => a + b, 0) + (ticks[5] ?? 0) + (ticks[6] ?? 0), total: ticks.reduce((a, b) => a + b, 0) };
  };
  const beforeCpu = await cpu();
  const before = vm.stats();
  const started = performance.now();
  const commits: number[] = [];
  let pixels = 0;
  let presentationMs = 0;
  const handle = desktop.view.handle;
  desktop.view.handle = (event) => {
    const begin = performance.now();
    handle(event);
    if (event.type === "commit" && event.role === 1 && event.pixels.length) {
      presentationMs += performance.now() - begin;
      commits.push(performance.now());
      for (let i = 0; i < event.damage.length; i += 4) pixels += event.damage[i + 2]! * event.damage[i + 3]!;
    }
  };
  try {
    await pause(durationMs);
  } finally {
    desktop.view.handle = handle;
  }
  const elapsed = performance.now() - started;
  const after = vm.stats();
  const afterCpu = await cpu();
  if (commits.length < 2 && !options.allowIdle) throw new Error(`Only ${commits.length} commits; the animated workload did not run`);
  const gaps = commits.slice(1).map((at, i) => at - commits[i]!).sort((a, b) => a - b);
  return {
    elapsedMs: elapsed,
    commits: commits.length,
    commitsPerSecond: commits.length * 1000 / elapsed,
    medianGapMs: gaps[Math.floor(gaps.length / 2)],
    p95GapMs: gaps[Math.floor(gaps.length * 0.95)],
    damagedPixels: pixels,
    presentationMs,
    guestBusyCpus: (afterCpu.busy - beforeCpu.busy) / (afterCpu.total - beforeCpu.total) * after.cpus,
    vsockBytesIn: after.vsock!.bytesIn - before.vsock!.bytesIn,
    vsockBytesOut: after.vsock!.bytesOut - before.vsock!.bytesOut,
    shmReads: after.shm!.reads - before.shm!.reads,
    shmInPlaceReads: after.shm!.inPlaceReads - before.shm!.inPlaceReads,
    shmOpen: after.shm!.open,
    presenter: desktop.view.stats,
    cpus: after.cpus,
    dpr: devicePixelRatio,
    canvases: [...document.querySelectorAll("canvas")].map((c) => ({ width: c.width, height: c.height })),
  };
}

export async function measureScales() {
  const desktop = window.sidebysideBenchmark?.desktop;
  if (!desktop) throw new Error("No benchmark desktop");
  const runs = [];
  for (let trial = 0; trial < 5; trial++) {
    for (const scale of trial % 2 ? [2, 1] : [1, 2]) {
      desktop.output.setScale(scale);
      await pause(3000);
      runs.push({ scale, ...await measureVm(5000) });
    }
  }
  return runs;
}

// Presenter-only comparison. readback synchronizes GL so queued uploads cannot appear free.
// Both presenters receive the same RGBA input; guest rendering and transport are excluded.
export async function measurePresenters(width = 1280, height = 720, frames = 30) {
  const module: typeof import("../node_modules/wland/dist/present.mjs") = await import(new URL(`${runtimePaths.wland}present.mjs`, location.href).href);
  const logs: string[] = [];
  const autoUsesGl = module.probeWebGL((line) => logs.push(line));
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([36, 86, 120, 255], i);
  const commit: CommitEvent = {
    type: "commit", conn: 1, surface: 1, role: 1, root: 1, x: 0, y: 0,
    maximized: true, minimized: false, fullscreen: false,
    geometry: { x: 0, y: 0, width, height }, width, height,
    logicalWidth: width, logicalHeight: height, format: "rgba", stride: 0,
    damage: new Int32Array([0, 0, width, height]), pixels,
  };
  const canvas2d = document.createElement("canvas");
  const canvasGl = document.createElement("canvas");
  for (const canvas of [canvas2d, canvasGl]) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = "320px";
    document.body.append(canvas);
  }
  const cpu = module.make2DPresenter(canvas2d);
  const gl = module.makeGLPresenter(canvasGl, (line) => logs.push(line), () => logs.push("context lost"));
  const context = canvasGl.getContext("webgl2") || canvasGl.getContext("webgl");
  const debug = context?.getExtension("WEBGL_debug_renderer_info");
  const renderer = context && debug ? String(context.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "unavailable";
  const runs: { mode: string; msPerFrame: number; correct: boolean }[] = [];
  try {
    for (let trial = 0; trial < 5; trial++) {
      for (const presenter of trial % 2 ? [gl, cpu] : [cpu, gl]) {
        if (!presenter) continue;
        for (let i = 0; i < 5; i++) presenter.present(commit);
        presenter.readback();
        const started = performance.now();
        for (let i = 0; i < frames; i++) {
          pixels[0] = 36 + (i % 2);
          presenter.present(commit);
          // Complete each frame; do not time just GL command submission.
          presenter.readback();
        }
        const elapsed = performance.now() - started;
        const result = presenter.readback();
        // GL readback is bottom-up. Also check the changed pixel, so a stale first frame fails.
        const changed = presenter.kind === "2d" ? 0 : (height - 1) * width * 4;
        const correct = result.width === width && result.height === height && result.data[changed] === pixels[0] &&
          result.data[4] === 36 && result.data[5] === 86 && result.data[6] === 120 && result.data[7] === 255;
        if (!correct) throw new Error(`${presenter.kind} produced incorrect pixels`);
        runs.push({ mode: presenter.kind, msPerFrame: elapsed / frames, correct });
        await pause(50);
      }
    }
  } finally {
    cpu.dispose();
    gl?.dispose();
    canvas2d.remove();
    canvasGl.remove();
  }
  return { width, height, frames, renderer, autoUsesGl, logs, runs };
}
