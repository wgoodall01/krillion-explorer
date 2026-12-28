import { vi } from "vitest";

type Fake = {
  date: string;
  /** The server action's current id. Requests with any other get a 404, as in life. */
  action: string;
  /** Paths that should fail with a 500. */
  broken: Set<string>;
  requests: string[];
};

const SHEETS: Record<string, unknown[]> = {
  p1: [
    { answer: "Bhutan", tier: "krillion", score: 100, quip: "Sloth bears.", aliases: ["Butan"] },
    { answer: "Uzbekistan", tier: "deepcut", score: 85, quip: "$undefined", aliases: [] },
    { answer: "Canada", tier: "plankton", score: 10, quip: "$undefined" },
  ],
  p2: [
    { answer: "$$werve", tier: "rare", score: 60, quip: "$undefined" },
    { answer: "Çatal", tier: "schooler", score: 30, quip: "$undefined" },
  ],
};

/** Stands in for krillion.io. Anything it doesn't recognise throws, so no test can reach
 * the real site. */
export function fakeKrillion(date: string): Fake {
  const fake: Fake = { date, action: "aaa111", broken: new Set(), requests: [] };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin !== "https://krillion.io") throw new Error(`Unexpected fetch: ${req.url}`);
    const route = `${req.method} ${url.pathname}`;
    fake.requests.push(route);
    if (fake.broken.has(route)) return new Response("nope", { status: 500 });

    switch (route) {
      case "GET /api/today":
        return Response.json({
          date: fake.date,
          revision: "rev1",
          dayNumber: 166,
          prompts: [
            { id: "p1", text: "Name a country where bears live" },
            { id: "p2", text: "Name something odd" },
          ],
        });
      case "GET /api/answer-popularity":
        return Response.json({
          date: url.searchParams.get("date"),
          asOf: "2026-12-28T21:05:42.490Z",
          prompts: {
            p1: { Bhutan: 256550, Uzbekistan: 315598, Canada: 491102 },
            p2: { $werve: 3 },
          },
        });
      case "GET /":
        return new Response(
          `<script src="/_next/static/chunks/one.js?dpl=x"></script><script src="/_next/static/chunks/two.js?dpl=x"></script>`,
        );
      case "GET /_next/static/chunks/one.js":
        return new Response("nothing here");
      case "GET /_next/static/chunks/two.js":
        return new Response(
          `r=(0,a.createServerReference)("${fake.action}",a.callServer,void 0,a.findSourceMapURL,"renderDailyAnswerRound");`,
        );
      case "POST /": {
        if (req.headers.get("next-action") !== fake.action) {
          return new Response("Server action not found.", { status: 404 });
        }
        const [, prompt] = await req.json<[string, string]>();
        const row = JSON.stringify(["$", "$L2", null, { answers: SHEETS[prompt] }]);
        return new Response(`2:I[1,[],"default"]\n0:{"a":"$@1"}\n1:${row}\n`);
      }
      default:
        throw new Error(`Unexpected request: ${route}`);
    }
  });
  return fake;
}
