import { useRef, useState } from "react";
import type { DeviceInfo, DisplayMode } from "../lib/api";
import { getStreamUrl, sendTouch } from "../lib/api";

interface ViewportProps {
  device: DeviceInfo;
  displayMode: DisplayMode;
  monitorScale: number;
  showTouchRipple: boolean;
  showDeviceFrame: boolean;
  invertScroll: boolean;
  scrollDistancePct: number;
  scrollDurationMs: number;
}

interface Ripple {
  id: number;
  x: number;
  y: number;
}

function getRealScreenHeightMm(device: DeviceInfo): number {
  const hint = `${device.name} ${device.model}`.toLowerCase();
  if (
    hint.includes("pro max") ||
    hint.includes("plus") ||
    /iphone(13,4|14,3|14,8|15,3|15,5|16,2|17,2)/.test(hint)
  ) {
    return 154.5;
  }
  if (hint.includes("mini") || /iphone(13,1|14,4)/.test(hint)) {
    return 124.5;
  }
  if (hint.includes(" se") || /iphone(12,8|14,6)/.test(hint)) {
    return 104.0;
  }
  return 140.5;
}

export function Viewport({
  device,
  displayMode,
  monitorScale,
  showTouchRipple,
  showDeviceFrame,
  invertScroll,
  scrollDistancePct,
  scrollDurationMs,
}: ViewportProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);

  const aspect = device.screen_width / Math.max(1, device.screen_height);
  const heightMm = getRealScreenHeightMm(device) * monitorScale;
  const widthMm = heightMm * aspect;

  const mapCoords = (clientX: number, clientY: number) => {
    const el = imgRef.current;
    if (!el) return { x: 0, y: 0, relX: 0, relY: 0 };
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const x = Math.round((relX / Math.max(1, rect.width)) * device.screen_width);
    const y = Math.round((relY / Math.max(1, rect.height)) * device.screen_height);
    return { x, y, relX, relY };
  };

  const spawnRipple = (x: number, y: number) => {
    if (!showTouchRipple) return;
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev, { id, x, y }]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 340);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y, relX, relY } = mapCoords(e.clientX, e.clientY);
    dragRef.current = { x, y, time: performance.now() };
    spawnRipple(relX, relY);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const start = dragRef.current;
    if (!start) return;
    dragRef.current = null;

    const end = mapCoords(e.clientX, e.clientY);
    const elapsed = Math.round(performance.now() - start.time);
    const dist = Math.hypot(end.x - start.x, end.y - start.y);

    if (dist < 10) {
      void sendTouch(device.id, {
        kind: "tap",
        x1: start.x,
        y1: start.y,
        duration_ms: Math.max(40, Math.min(elapsed, 1500)),
      });
    } else {
      void sendTouch(device.id, {
        kind: "swipe",
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        duration_ms: Math.max(120, Math.min(elapsed, 1000)),
      });
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    const cx = Math.round(device.screen_width / 2);
    const distFrac = Math.max(0.15, Math.min(0.6, scrollDistancePct / 100));
    const half = distFrac / 2;
    const center = 0.51;
    const scrollDown = invertScroll ? e.deltaY < 0 : e.deltaY > 0;
    const y1 = Math.round(device.screen_height * (scrollDown ? center + half : center - half));
    const y2 = Math.round(device.screen_height * (scrollDown ? center - half : center + half));
    void sendTouch(device.id, {
      kind: "swipe",
      x1: cx,
      y1,
      x2: cx,
      y2,
      duration_ms: Math.max(100, Math.min(450, scrollDurationMs)),
    });
  };

  const frameClass = showDeviceFrame
    ? "relative shrink-0 overflow-hidden rounded-[34px] border-[5px] border-[#2c2c2e] bg-black shadow-[0_24px_70px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.08]"
    : "relative shrink-0 overflow-hidden rounded-xl bg-black shadow-[0_16px_48px_rgba(0,0,0,0.5)]";

  const imgStyle =
    displayMode === "real_1_1"
      ? {
          width: `${widthMm.toFixed(1)}mm`,
          height: `${heightMm.toFixed(1)}mm`,
        }
      : {
          aspectRatio: `${device.screen_width} / ${device.screen_height}`,
        };

  const imgClass =
    displayMode === "real_1_1"
      ? "block cursor-pointer select-none object-fill"
      : "block max-h-[calc(100vh-170px)] max-w-full h-auto w-auto cursor-pointer select-none object-contain";

  return (
    <div className="relative flex shrink-0 items-center justify-center">
      <div className={frameClass}>
        <img
          ref={imgRef}
          src={device.stream_url || getStreamUrl(device.id)}
          alt={device.name}
          draggable={false}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onWheel={handleWheel}
          style={imgStyle}
          className={imgClass}
        />

        {showTouchRipple &&
          ripples.map((r) => (
            <span
              key={r.id}
              style={{ left: r.x, top: r.y }}
              className="animate-touch-ripple pointer-events-none absolute h-7 w-7 rounded-full border border-white/70 bg-white/20"
            />
          ))}
      </div>
    </div>
  );
}
