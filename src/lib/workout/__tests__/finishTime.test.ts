import { describe, it, expect } from "vitest";
import { finishTime } from "@/lib/workout/stale";
import { resolveLoggedAt } from "@/lib/workout/loggedAt";
import { dateKeyInZone } from "@/lib/progress/matrix";

const TZ = "America/Chicago";
const at = (iso: string) => new Date(iso);

describe("finishTime", () => {
  // December in Chicago is UTC minus 6.
  it("dates an abandoned workout to its last set, not to the moment it closed", () => {
    expect(
      finishTime(
        "2026-12-21T23:50:00Z",
        ["2026-12-22T00:40:00.000Z", "2026-12-22T00:05:00.000Z"],
        at("2026-12-22T14:00:00Z"),
        TZ,
      ),
    ).toBe("2026-12-22T00:40:00.000Z");
  });

  it("keeps the moment of the tap for a workout still in progress", () => {
    expect(
      finishTime("2026-12-21T18:00:00Z", ["2026-12-21T18:30:00Z"], at("2026-12-21T19:00:00Z"), TZ),
    ).toBe("2026-12-21T19:00:00.000Z");
  });

  // 11:15pm Monday to 12:30am Tuesday counts for Monday.
  it.each([
    ["finished by hand", "2026-12-22T06:31:00Z"],
    ["left open", "2026-12-22T14:00:00Z"],
  ])("counts a workout across midnight for the day it started, %s", (_, now) => {
    const end = finishTime(
      "2026-12-22T05:10:00Z",
      ["2026-12-22T05:15:00Z", "2026-12-22T06:30:00Z"],
      at(now),
      TZ,
    );
    expect(end).toBe("2026-12-22T05:59:59.999Z");
    expect(dateKeyInZone(end, TZ)).toBe("2026-12-21");
  });

  // Opened on Monday, trained on Tuesday. The first set is when it started.
  it("goes by the first set rather than by when the screen was opened", () => {
    const end = finishTime(
      "2026-12-21T18:00:00Z",
      ["2026-12-22T18:00:00Z", "2026-12-22T18:40:00Z"],
      at("2026-12-23T14:00:00Z"),
      TZ,
    );
    expect(dateKeyInZone(end, TZ)).toBe("2026-12-22");
  });

  it.each([
    ["spring forward", "2026-03-08T07:30:00Z", "2026-03-09T04:59:59.999Z", "2026-03-08"],
    ["fall back", "2026-11-01T05:30:00Z", "2026-11-02T05:59:59.999Z", "2026-11-01"],
  ])("finds the end of the day on %s", (_, start, expected, key) => {
    expect(dateKeyInZone(expected, TZ)).toBe(key);
    // One set every five hours keeps it active until the following day.
    const sets = [0, 5, 10, 15, 20, 25, 28].map((h) =>
      new Date(Date.parse(start) + h * 3_600_000).toISOString(),
    );
    expect(finishTime(start, sets, at(sets[6]), TZ)).toBe(expected);
  });
});

describe("resolveLoggedAt", () => {
  const now = at("2026-12-22T14:00:00Z");
  const started = "2026-12-21T23:50:00Z";

  it("keeps the time a set was really logged when it syncs late", () => {
    expect(resolveLoggedAt("2026-12-22T00:40:00.000Z", started, now)).toBe(
      "2026-12-22T00:40:00.000Z",
    );
  });

  it.each([
    ["missing", undefined],
    ["not a date", "yesterday"],
    ["in the future", "2027-01-01T00:00:00Z"],
  ])("leaves the time to the server when it is %s", (_, claimed) => {
    expect(resolveLoggedAt(claimed, started, now)).toBeNull();
  });

  it("never dates a set before its workout started", () => {
    expect(resolveLoggedAt("2020-01-01T00:00:00Z", started, now)).toBe(
      "2026-12-21T23:50:00.000Z",
    );
  });
});
