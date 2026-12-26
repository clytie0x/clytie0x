import { describe, expect, test } from "bun:test";
import { computeSolarSchedule, fixedPhaseForMinute, formatMinutes } from "../src/solar.ts";

const HAT_YAI_LAT = 7.0086;
const HAT_YAI_LON = 100.4747;
const BKK_OFFSET = 420; // UTC+7

describe("solar calculator (Hat Yai)", () => {
  test("computes realistic sunrise, sunset, and golden window across seasons", () => {
    const sampleDates = [
      new Date("2026-01-15T05:00:00Z"),
      new Date("2026-03-21T05:00:00Z"),
      new Date("2026-06-21T05:00:00Z"),
      new Date("2026-09-22T05:00:00Z"),
      new Date("2026-12-21T05:00:00Z"),
    ];

    for (const date of sampleDates) {
      const s = computeSolarSchedule(date, HAT_YAI_LAT, HAT_YAI_LON, BKK_OFFSET, "solar");
      // Hat Yai sunrise is roughly 05:50–06:35 local time all year.
      expect(s.sunriseMin).toBeGreaterThanOrEqual(5 * 60 + 45);
      expect(s.sunriseMin).toBeLessThanOrEqual(6 * 60 + 40);
      // Hat Yai sunset is roughly 17:55–18:45 local time all year.
      expect(s.sunsetMin).toBeGreaterThanOrEqual(17 * 60 + 50);
      expect(s.sunsetMin).toBeLessThanOrEqual(18 * 60 + 50);
      // Non-empty golden window ~115 minutes (95 before + 20 after sunset).
      expect(s.nightStartMin - s.goldenStartMin).toBe(115);
      expect(s.morningStartMin).toBeLessThan(11 * 60);
      expect(s.goldenStartMin).toBeGreaterThan(11 * 60);
      // Noon local time (05:00Z = 12:00 BKK) has high solar elevation.
      expect(s.elevationDeg).toBeGreaterThan(55);
      expect(s.hhmm).toBe("12:00");
      expect(s.phase).toBe("day");
    }
  });

  test("solar transitions produce all four phases cleanly on a single day", () => {
    const seen = new Set<string>();
    for (let m = 0; m < 1440; m += 15) {
      const utcMs = Date.UTC(2026, 11, 27, 0, m, 0) - BKK_OFFSET * 60000;
      const s = computeSolarSchedule(new Date(utcMs), HAT_YAI_LAT, HAT_YAI_LON, BKK_OFFSET, "solar");
      seen.add(s.phase);
    }
    expect(seen).toEqual(new Set(["morning", "day", "golden", "night"]));
  });

  test("fixed mode matches scripts/set-banner.sh across all 1440 minutes", () => {
    for (let m = 0; m < 1440; m += 1) {
      const expected =
        m >= 360 && m < 660
          ? "morning"
          : m >= 660 && m < 990
            ? "day"
            : m >= 990 && m < 1140
              ? "golden"
              : "night";
      expect(fixedPhaseForMinute(m)).toBe(expected);
      const utcMs = Date.UTC(2026, 11, 27, 0, m, 0) - BKK_OFFSET * 60000;
      const s = computeSolarSchedule(new Date(utcMs), HAT_YAI_LAT, HAT_YAI_LON, BKK_OFFSET, "fixed");
      expect(s.phase).toBe(expected);
    }
  });

  test("formatMinutes pads and wraps around midnight", () => {
    expect(formatMinutes(0)).toBe("00:00");
    expect(formatMinutes(365)).toBe("06:05");
    expect(formatMinutes(1440)).toBe("00:00");
    expect(formatMinutes(-15)).toBe("23:45");
  });
});
