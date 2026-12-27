import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export function Preview({ width, children }: { width: number; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<CSSProperties>({ width });

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const scale = Math.min(1, contentRect.width / width);
      setFit({ width: contentRect.width / scale, height: contentRect.height / scale, transform: `scale(${scale})` });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);

  return (
    <div ref={frame} className="lp-preview" aria-hidden inert>
      <div style={fit}>{children}</div>
    </div>
  );
}
