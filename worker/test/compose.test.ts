import { describe, expect, test } from "bun:test";
import { composeScene } from "../src/compose.ts";
import { SCENES } from "../src/scenes.generated.ts";
import { PHASES, WEATHER_CONDITIONS } from "../src/types.ts";

const PATH_D = /<path\b[^>]*?\sd="([^"]*)"/g;
const NUM_TOKEN = /-?\d+/g;

function assertEvenGridCoords(svg: string, label: string): void {
  let pathCount = 0;
  for (const match of svg.matchAll(PATH_D)) {
    pathCount += 1;
    const d = match[1]!;
    if (d.length === 0) {
      throw new Error(`${label}: empty path`);
    }
    for (const tok of d.matchAll(NUM_TOKEN)) {
      const n = Number(tok[0]);
      if (n % 2 !== 0) {
        throw new Error(`${label}: off-grid value ${n} in ${d.slice(0, 60)}`);
      }
    }
  }
  expect(pathCount).toBeGreaterThan(0);
}

describe("scene composer", () => {
  test("composes all 40 phase x weather x hud variants safely on the 2px grid", () => {
    for (const phase of PHASES) {
      for (const weather of WEATHER_CONDITIONS) {
        for (const showHud of [true, false]) {
          const label = `${phase}/${weather}/hud=${showHud}`;
          const svg = composeScene({
            baseSvg: SCENES[phase],
            phase,
            weather,
            hhmm: "17:42",
            tempC: 29,
            showHud,
          });

          expect(svg.startsWith("<svg "), label).toBe(true);
          expect(svg.trimEnd().endsWith("</svg>"), label).toBe(true);
          expect(svg, label).toContain('clip-path="url(#card)"');
          expect(svg, label).toContain('width="840" height="304" viewBox="0 0 840 304"');
          expect(svg, label).toContain('shape-rendering="crispEdges"');
          expect(svg, label).toContain("prefers-reduced-motion:reduce");
          expect(svg, label).not.toContain("<text");
          expect(svg, label).not.toMatch(/(?:href|src)\s*=\s*["'](?!#)/);
          expect(svg, label).not.toMatch(/url\(\s*['"]?(?!#)/);
          expect(svg, label).not.toContain("@import");

          assertEvenGridCoords(svg, label);

          if (weather === "storm") {
            expect(svg, label).toContain("lgt-bolt");
            expect(svg, label).toContain("lgt-flash");
          }
          if (weather === "rain" || weather === "drizzle" || weather === "storm") {
            expect(svg, label).toContain("rn-a");
            expect(svg, label).toContain("rip-a");
          }
        }
      }
    }
  });

  test("handles null temperature cleanly in HUD", () => {
    const svg = composeScene({
      baseSvg: SCENES.night,
      phase: "night",
      weather: "clear",
      hhmm: "22:05",
      tempC: null,
      showHud: true,
    });
    assertEvenGridCoords(svg, "night/clear/null-temp");
    expect(svg).not.toContain("<text");
  });

  test("clear + hud=false returns the base scene untouched", () => {
    const out = composeScene({
      baseSvg: SCENES.day,
      phase: "day",
      weather: "clear",
      hhmm: "12:00",
      tempC: 32,
      showHud: false,
    });
    expect(out).toBe(SCENES.day);
  });
});
