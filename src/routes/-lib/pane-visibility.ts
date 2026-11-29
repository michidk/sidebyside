import type { VisibilityMessage } from "@/modules/vm-frame/messages";

// Offscreen panes stay mounted. Focusing another pane does not hide any visible comparison.
export function watchPaneVisibility(frame: HTMLIFrameElement) {
  const rect = frame.getBoundingClientRect();
  let intersects = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  const publish = () => frame.contentWindow?.postMessage({
    type: "visibility",
    visible: intersects && !document.hidden,
  } satisfies VisibilityMessage, location.origin);
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry) return;
    intersects = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
    publish();
  });
  observer.observe(frame);
  frame.addEventListener("load", publish);
  document.addEventListener("visibilitychange", publish);
  publish();
  return () => {
    observer.disconnect();
    frame.removeEventListener("load", publish);
    document.removeEventListener("visibilitychange", publish);
  };
}
