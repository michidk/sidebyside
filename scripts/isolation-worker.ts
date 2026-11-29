// Retain the pinned COOP/COEP response handling, but revalidate same-origin
// resources and register updates even when an older worker already isolated us.
export function isolationWorker(upstream: string) {
  const boundary = "\n} else {\n";
  const index = upstream.indexOf(boundary);
  if (index < 0 || !upstream.slice(0, index).includes("fetch(request)")) {
    throw new Error("coi-serviceworker: upstream worker structure changed");
  }
  const worker = upstream.slice(0, index).replace("fetch(request)", `fetch(
    new URL(request.url).origin === self.location.origin
      ? new Request(request, { cache: "no-cache" })
      : request
  )`);
  return `${worker}
} else {
  (() => {
    const serviceWorker = navigator.serviceWorker;
    // An isolated page controlled by our worker must still check for upgrades.
    if (!serviceWorker || !window.isSecureContext ||
        (window.crossOriginIsolated !== false && !serviceWorker.controller)) return;
    const config = window.coi || {};
    let reloading = false;
    serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      reloading = true;
      (config.doReload || (() => location.reload()))();
    });
    serviceWorker.controller?.postMessage({
      type: "coepCredentialless", value: config.coepCredentialless?.() ?? false,
    });
    serviceWorker.register(document.currentScript.src, { updateViaCache: "none" })
      .catch((error) => console.error("Isolation worker registration failed", error));
  })();
}
`;
}
