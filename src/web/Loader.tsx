import { useState } from "react";

/** A krill, facing left. Each letter is a colour in FILLS; the legs and tail have two frames. */
const BODY = [
  "....a...a...............",
  "...a...a..oooooo........",
  "..a...a.oosooosooo......",
  "..a..aooooosooosooso....",
  "...aoooooooosooosoosoo..",
  "...oooweooooosooosoosoo.",
  "..ooooeeooooosoo..oosoo.",
  "..ooooooaooooo.....ooso.",
  "...oooooooooo.......ooo.",
];
const FRAMES = [
  ["....s.s.s.s.s.......ooo.", "...s.s.s.s.s.......oosoo", "...................o...o"],
  ["....s.s.s.s.s.......ooo.", ".....s.s.s.s.s......oso.", "....................o.o."],
];
const FILLS = { a: "#f7a99a", o: "#f0705a", s: "#b8483a", e: "#071a2c", w: "#ffffff" };

/** What the page shows until it has data: a krill, swimming. */
export function Loader({ label }: { label: string }) {
  // The label changes as one step hands over to the next, which mounts a new Loader. Starting
  // each animation where the page's clock says it would be keeps the krill from jumping.
  const [animationDelay] = useState(() => `-${Math.round(performance.now())}ms`);
  const style = { animationDelay };
  return (
    <div role="status" className="grid min-h-dvh place-content-center justify-items-center gap-6">
      <svg viewBox="-4 -8 32 22" className="w-56" shapeRendering="crispEdges" aria-hidden>
        <g className="animate-bubble fill-muted" style={style}>
          <path d="M-4 3h1v1h-1z" />
        </g>
        <g className="animate-bubble-late fill-muted" style={style}>
          <path d="M-2 0h2v2h-2z" />
        </g>
        <g className="animate-bob" style={style}>
          <Pixels rows={BODY} />
          <g className="animate-frame-a" style={style}>
            <Pixels rows={FRAMES[0] ?? []} top={BODY.length} />
          </g>
          <g className="animate-frame-b opacity-0" style={style}>
            <Pixels rows={FRAMES[1] ?? []} top={BODY.length} />
          </g>
        </g>
      </svg>
      <p className="font-display text-3xl text-muted">{label}</p>
    </div>
  );
}

function Pixels({ rows, top = 0 }: { rows: string[]; top?: number }) {
  return Object.entries(FILLS).map(([letter, fill]) => {
    const d = rows.flatMap((row, y) =>
      Array.from(row, (c, x) => (c === letter ? `M${x} ${y + top}h1v1h-1z` : "")),
    );
    return <path key={letter} fill={fill} d={d.join("")} />;
  });
}
