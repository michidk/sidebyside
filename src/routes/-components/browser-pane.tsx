import type { Browser } from "@/modules/browsers/browsers";
import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, ExternalLink } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { watchPaneVisibility } from "../-lib/pane-visibility";
import type { Usage } from "../-hooks/use-usage";
import { StatsStrip } from "./stats-strip";

interface Props {
  browser: Browser;
  src: string;
  standaloneSrc: string;
  // Its place among the panes: set through CSS, because moving a frame in the DOM reloads it.
  order: number;
  stats: boolean;
  usage: Usage | undefined;
  frameRef: (frame: HTMLIFrameElement | null) => void;
  onLoad: () => void;
}

export function BrowserPane({ browser, src, standaloneSrc, order, stats, usage, frameRef, onLoad }: Props) {
  const section = useRef<HTMLElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [fullscreenError, setFullscreenError] = useState("");
  const element = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === section.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    // Key events inside the same-origin VM frame do not bubble to this document.
    const frameDocument = element.current?.contentDocument;
    document.addEventListener("keydown", escape);
    frameDocument?.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      frameDocument?.removeEventListener("keydown", escape);
    };
  }, [expanded]);
  useEffect(() => {
    if (element.current) return watchPaneVisibility(element.current);
  }, []);
  async function toggleFullscreen() {
    setFullscreenError("");
    if (expanded) {
      setExpanded(false);
    } else if (document.fullscreenElement === section.current) {
      try {
        await document.exitFullscreen();
      } catch {
        setFullscreenError("Could not exit full screen. Press Esc to return.");
      }
    } else {
      try {
        if (!document.fullscreenEnabled || !section.current?.requestFullscreen) {
          setExpanded(true);
          return;
        }
        await section.current.requestFullscreen();
      } catch {
        // Browsers that disallow native fullscreen can still fill the page.
        setExpanded(true);
      }
    }
  }
  const enlarged = fullscreen || expanded;
  return (
    <section
      ref={section}
      style={{ order, ...(expanded ? { position: "fixed", inset: 0, zIndex: 50 } : {}) }}
      className="flex min-h-0 flex-col border-r bg-background last:border-r-0"
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-0.5 border-b px-3 py-1.5">
        <h2 className="text-sm font-semibold">
          {browser.label} <span className="font-normal text-muted-foreground">{browser.engine}</span>
        </h2>
        {stats && <StatsStrip usage={usage} />}
        <div className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`${enlarged ? "Exit full screen for" : "Full screen"} ${browser.label}`}
            aria-pressed={enlarged}
            title={enlarged ? "Exit full screen (Esc)" : "Full screen"}
            onClick={toggleFullscreen}
          >
            {enlarged ? <Minimize /> : <Maximize />}
          </Button>
          <a
            href={standaloneSrc}
            target="_blank"
            rel="noopener"
            aria-label={`Open ${browser.label} in a new tab`}
            title="Open in a new tab (starts a separate browser session)"
            className={buttonVariants({ variant: "ghost", size: "icon-xs" })}
          >
            <ExternalLink />
          </a>
        </div>
      </header>
      {fullscreenError && <p role="alert" className="px-3 py-1 text-sm">{fullscreenError}</p>}
      <iframe
        ref={(frame) => { element.current = frame; frameRef(frame); }}
        src={src}
        title={`${browser.label} in a VM`}
        allow="cross-origin-isolated; clipboard-read; clipboard-write; fullscreen"
        onLoad={onLoad}
        className="w-full flex-1 border-0 bg-[#0f1115]"
      />
    </section>
  );
}
