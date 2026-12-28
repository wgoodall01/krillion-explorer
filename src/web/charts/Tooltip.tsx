import type { ReactNode } from "react";

export type At = { x: number; y: number };

/** Sits inside a `relative` box, beside the pointer, and flips before it runs off the edge. */
export function Tooltip({ at, width, children }: { at: At; width: number; children: ReactNode }) {
  const flip = at.x > width / 2;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 w-max max-w-60 rounded-md border border-line bg-raised px-3 py-2 text-sm shadow-lg shadow-black/40"
      style={{
        top: at.y,
        ...(flip ? { right: width - at.x + 14 } : { left: at.x + 14 }),
        transform: "translateY(-50%)",
      }}
    >
      {children}
    </div>
  );
}
