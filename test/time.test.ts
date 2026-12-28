import { describe, expect, it } from "vitest";
import { firstFreeSlot, partitionFor } from "../src/api/time.ts";

describe("partitionFor", () => {
  it.each([
    ["2026-12-28T21:05:42Z", "2026-12-28", "16_05"],
    ["2026-12-29T04:59:59Z", "2026-12-28", "23_59"],
    ["2026-12-29T05:00:00Z", "2026-12-29", "00_00"],
    ["2026-07-01T03:50:00Z", "2026-06-30", "23_50"],
  ])("%s is %s %s in New York", (at, dt, fetch) => {
    expect(partitionFor(new Date(at))).toEqual({ dt, fetch });
  });
});

describe("firstFreeSlot", () => {
  it("keeps the wanted minute when it can", () => {
    expect(firstFreeSlot("16_05", new Set(["16_04"]))).toBe("16_05");
  });
  it("moves on when daylight saving repeats an hour", () => {
    expect(firstFreeSlot("01_50", new Set(["01_50"]))).toBe("01_51");
    expect(firstFreeSlot("01_59", new Set(["01_59"]))).toBe("02_00");
  });
  it("won't spill into the next day", () => {
    expect(() => firstFreeSlot("23_59", new Set(["23_59"]))).toThrow("No free");
  });
});
