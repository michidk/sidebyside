# Startup loading, 2026-11-28

Startup now prefetches each browser's engine alongside its launcher, fonts and
certificates. Previously only the root packages started downloading early. The
large Chromium and Firefox executables live in separate `unwrapped` dependencies;
Epiphany depends on WebKitGTK. Those packages exceeded the store's small-dependency
prefetch limit, so their downloads waited for the guest to request them.

The browser configuration names the engine dependencies to preload. Selection is
limited to direct references of the pinned manifest roots; optional speech, media
and other closure packages remain lazy. Existing queue limits, cache sharing and
NAR hash verification still apply. Engine prefetch also starts before waiting for
the runtime import and support check, overlapping those stages.

Metadata lookup now races an existing NAR prefetch against the directory listing.
A stalled listing previously blocked metadata lookup even after the full verified
package arrived. A failed prefetch can still use the listing, and a later file read
can retry the NAR download.

Cache persistence now overlaps decompression and verification on a download miss.
The response copies the compressed bytes before the decoder can transfer them to
a worker. The Web Lock remains held until persistence finishes, so another pane
can reuse the cache entry instead of downloading it again. Cache open, read and
quota failures allow an uncached download.

Validation of the initial prefetch/cache changes: `bun test` passed 34 tests, including checks against every pinned
browser manifest and a stalled-listing regression using real NAR parsing and hash
verification. Cache tests model the browser's CacheStorage and Web Locks boundaries
and use real Responses, buffer transfers and SHA-256. They verify that a download
can be consumed during a blocked cache write, that a second reader shares the
download, and that storage failures do not skip HTTP or hash validation. These
platform tests run in Bun, not a browser.

`bun run check` and `bun run build` pass. These checks establish prefetch selection,
removal of the metadata wait and overlap of cache persistence; they do not measure complete
cold or warm browser launch time. No end-to-end startup speedup is claimed.

The subsequent runtime upgrade, streaming WASM decoder, relay overlap and hidden
pane behavior are documented in [loading.md](loading.md), including browser
measurements and the current 43-test verification result.

The remaining startup costs include large engine transfers, per-VM decompression
and verification, guest initialization, and relay connection setup. Cache hits
reuse compressed NARs, so they still require decompression. GPU presentation does
not remove these startup costs.
