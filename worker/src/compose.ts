import {
  cellsToPath,
  GRID,
  measurePixelTextCells,
  renderIconLayers,
  renderPixelText,
  type Cell,
  type IconKind,
} from "./pixel-font.ts";
import type { Phase, WeatherCondition } from "./types.ts";

export interface ComposeOptions {
  baseSvg: string;
  phase: Phase;
  weather: WeatherCondition;
  hhmm: string;
  tempC: number | null;
  showHud: boolean;
}

interface HudPalette {
  bg: string;
  bgOpacity: string;
  border: string;
  trim: string;
  text: string;
  muted: string;
  accent: string;
  cloud: string;
  drop: string;
}

const HUD_PALETTES: Record<Phase, HudPalette> = {
  morning: {
    bg: "#1f2f54",
    bgOpacity: ".72",
    border: "#8cb4e8",
    trim: "#dceaff",
    text: "#f6f9ff",
    muted: "#b8d2f2",
    accent: "#ffd77a",
    cloud: "#eef4ff",
    drop: "#84d2ff",
  },
  day: {
    bg: "#183a5c",
    bgOpacity: ".70",
    border: "#8ecbf5",
    trim: "#e6f6ff",
    text: "#f7fbff",
    muted: "#bae0f8",
    accent: "#ffe26a",
    cloud: "#f2f9ff",
    drop: "#7dd6ff",
  },
  golden: {
    bg: "#351f3d",
    bgOpacity: ".76",
    border: "#d98d6c",
    trim: "#ffd4a8",
    text: "#fff4e2",
    muted: "#e3b597",
    accent: "#ffbe5c",
    cloud: "#ffead6",
    drop: "#9ad6ff",
  },
  night: {
    bg: "#101930",
    bgOpacity: ".78",
    border: "#506b9c",
    trim: "#9db8e6",
    text: "#eef4ff",
    muted: "#92acd4",
    accent: "#ffe07d",
    cloud: "#d8e5f8",
    drop: "#89cbff",
  },
};

const WASH_STYLES: Record<Phase, Record<Exclude<WeatherCondition, "clear">, { fill: string; opacity: string }>> = {
  morning: {
    cloudy: { fill: "#283959", opacity: ".12" },
    drizzle: { fill: "#1e2e4a", opacity: ".20" },
    rain: { fill: "#182742", opacity: ".28" },
    storm: { fill: "#0f192d", opacity: ".40" },
  },
  day: {
    cloudy: { fill: "#2e4663", opacity: ".12" },
    drizzle: { fill: "#223752", opacity: ".22" },
    rain: { fill: "#1a2b42", opacity: ".30" },
    storm: { fill: "#101c2e", opacity: ".42" },
  },
  golden: {
    cloudy: { fill: "#38243b", opacity: ".12" },
    drizzle: { fill: "#2d1d33", opacity: ".20" },
    rain: { fill: "#221629", opacity: ".28" },
    storm: { fill: "#140e1f", opacity: ".38" },
  },
  night: {
    cloudy: { fill: "#0d1629", opacity: ".14" },
    drizzle: { fill: "#0b1324", opacity: ".20" },
    rain: { fill: "#080f1f", opacity: ".26" },
    storm: { fill: "#050914", opacity: ".34" },
  },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildRainStreaks(
  count: number,
  streakCells: number,
  seed: number,
): string {
  const rng = mulberry32(seed);
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    // Spread across the 420-cell canvas with a slight rightward buffer for diagonal drift.
    const cx = Math.floor(rng() * 440);
    const cy = Math.floor(rng() * 146) - 20;
    const h = streakCells * GRID;
    parts.push(`M${cx * GRID} ${cy * GRID}h${GRID}v${h}h-${GRID}z`);
  }
  return parts.join("");
}

function buildRipples(count: number, seed: number): string {
  const rng = mulberry32(seed);
  const cells: Cell[] = [];
  for (let i = 0; i < count; i += 1) {
    // River lies within roughly x=[318..406] (cells 159..203), y=[220..294] (cells 110..147).
    const cx = 160 + Math.floor(rng() * 38);
    const cy = 112 + Math.floor(rng() * 32);
    cells.push([cx, cy], [cx + 2, cy], [cx - 1, cy + 1], [cx + 3, cy + 1], [cx + 1, cy + 2]);
  }
  return cellsToPath(cells);
}

function buildLightningBolt(): string {
  // Crisp 2px pixel zigzag bolt in the open upper-left sky (x=214..242, y=12..88).
  const segments: Array<[number, number, number]> = [
    [118, 6, 2],
    [117, 7, 2],
    [116, 8, 2],
    [115, 9, 2],
    [114, 10, 2],
    [113, 11, 2],
    [112, 12, 3],
    [111, 13, 4],
    [110, 14, 5],
    [113, 15, 3],
    [112, 16, 3],
    [111, 17, 3],
    [110, 18, 3],
    [109, 19, 3],
    [108, 20, 4],
    [107, 21, 5],
    [110, 22, 3],
    [109, 23, 3],
    [108, 24, 3],
    [107, 25, 2],
    [106, 26, 2],
    [105, 27, 2],
    [104, 28, 2],
    [103, 29, 2],
    [102, 30, 1],
    [101, 31, 1],
    [100, 32, 1],
  ];
  const cells: Cell[] = [];
  for (const [cx, cy, w] of segments) {
    for (let dx = 0; dx < w; dx += 1) {
      cells.push([cx + dx, cy]);
    }
  }
  return cellsToPath(cells);
}

function buildWeatherLayer(
  phase: Phase,
  weather: WeatherCondition,
): { css: string; svg: string } {
  if (weather === "clear") {
    return { css: "", svg: "" };
  }

  const wash = WASH_STYLES[phase][weather];
  const layers: string[] = [
    `<path fill="${wash.fill}" opacity="${wash.opacity}" d="M0 0h840v304h-840z"/>`,
  ];
  const cssParts: string[] = [];

  if (weather === "drizzle" || weather === "rain" || weather === "storm") {
    const config =
      weather === "drizzle"
        ? { countA: 14, countB: 14, lenA: 3, lenB: 2, opA: ".36", opB: ".24", durA: "1.6s", durB: "2.1s", rip: 3 }
        : weather === "rain"
          ? { countA: 30, countB: 26, lenA: 5, lenB: 4, opA: ".54", opB: ".36", durA: "1.1s", durB: "1.45s", rip: 5 }
          : { countA: 44, countB: 36, lenA: 6, lenB: 5, opA: ".66", opB: ".46", durA: "0.85s", durB: "1.15s", rip: 6 };

    const dropColor = phase === "golden" ? "#d6e6ff" : "#b8e2ff";
    const ripColor = phase === "night" ? "#c2dfff" : "#eef7ff";

    const dropsA = buildRainStreaks(config.countA, config.lenA, 1001);
    const dropsB = buildRainStreaks(config.countB, config.lenB, 2002);
    const ripA = buildRipples(config.rip, 3003);
    const ripB = buildRipples(config.rip, 4004);

    layers.push(
      `<g class="rn-a" opacity="${config.opA}"><path fill="${dropColor}" d="${dropsA}"/></g>`,
      `<g class="rn-b" opacity="${config.opB}"><path fill="${dropColor}" d="${dropsB}"/></g>`,
      `<g clip-path="url(#water)"><g class="rip-a"><path fill="${ripColor}" d="${ripA}"/></g><g class="rip-b"><path fill="${ripColor}" d="${ripB}"/></g></g>`,
    );

    cssParts.push(
      `.rn-a{animation:rnfall ${config.durA} steps(20) infinite}`,
      `.rn-b{animation:rnfall ${config.durB} steps(20) infinite;animation-delay:-0.55s}`,
      `@keyframes rnfall{0%{transform:translate(0,-120px);opacity:0}10%{opacity:1}90%{opacity:1}100%{transform:translate(-40px,320px);opacity:0}}`,
      `.rip-a{animation:ripflash 1.4s steps(1,end) infinite}`,
      `.rip-b{opacity:0;animation:ripflash 1.4s steps(1,end) infinite;animation-delay:-0.7s}`,
      `@keyframes ripflash{0%{opacity:0}15%{opacity:.65}45%{opacity:.25}55%{opacity:0}}`,
    );
  }

  if (weather === "storm") {
    const bolt = buildLightningBolt();
    layers.push(
      `<g class="lgt-flash"><path fill="#eaf3ff" d="M0 0h840v304h-840z"/></g>`,
      `<g class="lgt-bolt"><path fill="#fffbe0" d="${bolt}"/></g>`,
    );
    cssParts.push(
      `.lgt-flash{opacity:0;animation:lgtflash 7.5s steps(1,end) infinite}`,
      `@keyframes lgtflash{0%,86%{opacity:0}87%{opacity:.22}89%{opacity:0}91%{opacity:.14}93%,100%{opacity:0}}`,
      `.lgt-bolt{opacity:0;animation:lgtbolt 7.5s steps(1,end) infinite}`,
      `@keyframes lgtbolt{0%,86%{opacity:0}87%{opacity:1}89%{opacity:0}91%{opacity:.85}93%,100%{opacity:0}}`,
    );
  }

  if (cssParts.length > 0) {
    cssParts.push(
      `@media (prefers-reduced-motion:reduce){.rn-a,.rn-b,.rip-a,.rip-b,.lgt-flash,.lgt-bolt{animation:none!important}.rn-b,.rip-b,.lgt-flash,.lgt-bolt{opacity:0}.rn-a{opacity:.45}.rip-a{opacity:.35}}`,
    );
  }

  return { css: cssParts.join(""), svg: layers.join("") };
}

function resolveIconKind(phase: Phase, weather: WeatherCondition): IconKind {
  if (weather === "cloudy") return "cloud";
  if (weather !== "clear") return weather;
  if (phase === "night") return "moon";
  if (phase === "golden") return "sunset";
  return "sun";
}

function buildHudLayer(
  phase: Phase,
  weather: WeatherCondition,
  hhmm: string,
  tempC: number | null,
): string {
  const pal = HUD_PALETTES[phase];
  const originX = 7; // x = 14px
  const originY = 6; // y = 12px
  const heightCells = 13; // height = 26px
  const padX = 4; // 8px
  const iconSize = 7; // 14px
  const gap = 3; // 6px

  const tempLabel = tempC !== null ? `${Math.round(tempC)}°C` : null;
  const timeWidth = measurePixelTextCells(hhmm);
  const sepText = tempLabel ? " · " : "";
  const sepWidth = tempLabel ? measurePixelTextCells(sepText) : 0;
  const tempWidth = tempLabel ? measurePixelTextCells(tempLabel) : 0;

  const contentWidth = iconSize + gap + timeWidth + sepWidth + tempWidth;
  const totalWidth = padX + contentWidth + padX;

  // Chamfered 2px pixel pill paths.
  const x0 = originX;
  const y0 = originY;
  const x1 = x0 + totalWidth;
  const y1 = y0 + heightCells;

  const bgPath =
    `M${(x0 + 1) * GRID} ${y0 * GRID}h${(totalWidth - 2) * GRID}` +
    `v${GRID}h${GRID}v${(heightCells - 2) * GRID}h-${GRID}v${GRID}` +
    `h-${(totalWidth - 2) * GRID}v-${GRID}h-${GRID}v-${(heightCells - 2) * GRID}` +
    `h${GRID}z`;

  const borderCells: Cell[] = [];
  for (let cx = x0 + 1; cx < x1 - 1; cx += 1) {
    borderCells.push([cx, y0], [cx, y1 - 1]);
  }
  for (let cy = y0 + 1; cy < y1 - 1; cy += 1) {
    borderCells.push([x0, cy], [x1 - 1, cy]);
  }
  const trimCells: Cell[] = [];
  for (let cx = x0 + 2; cx < x1 - 2; cx += 1) {
    trimCells.push([cx, y0 + 1]);
  }

  const iconX = x0 + padX;
  const iconY = y0 + 3; // centered in 13 cells: 3 + 7 + 3
  const textY = y0 + 4; // centered in 13 cells: 4 + 5 + 4
  const timeX = iconX + iconSize + gap;

  const iconKind = resolveIconKind(phase, weather);
  const iconPaths = renderIconLayers(iconKind, iconX, iconY).map((layer) => {
    const color =
      layer.colorRole === "accent"
        ? pal.accent
        : layer.colorRole === "cloud"
          ? pal.cloud
          : layer.colorRole === "drop"
            ? pal.drop
            : pal.muted;
    return `<path fill="${color}" d="${layer.d}"/>`;
  });

  const timeRender = renderPixelText(hhmm, timeX, textY);
  const parts: string[] = [
    `<g>`,
    `<path fill="${pal.bg}" opacity="${pal.bgOpacity}" d="${bgPath}"/>`,
    `<path fill="${pal.border}" opacity=".85" d="${cellsToPath(borderCells)}"/>`,
    `<path fill="${pal.trim}" opacity=".28" d="${cellsToPath(trimCells)}"/>`,
    ...iconPaths,
    `<path fill="${pal.text}" d="${cellsToPath(timeRender.cells)}"/>`,
  ];

  if (tempLabel) {
    const sepRender = renderPixelText(sepText, timeX + timeRender.widthCells + 1, textY);
    const tempRender = renderPixelText(
      tempLabel,
      timeX + timeRender.widthCells + 1 + sepRender.widthCells + 1,
      textY,
    );
    parts.push(
      `<path fill="${pal.muted}" d="${cellsToPath(sepRender.cells)}"/>`,
      `<path fill="${pal.text}" d="${cellsToPath(tempRender.cells)}"/>`,
    );
  }

  parts.push(`</g>`);
  return parts.join("");
}

export function composeScene(opts: ComposeOptions): string {
  const weatherLayer = buildWeatherLayer(opts.phase, opts.weather);
  const hudLayer = opts.showHud
    ? buildHudLayer(opts.phase, opts.weather, opts.hhmm, opts.tempC)
    : "";

  let out = opts.baseSvg;

  if (weatherLayer.css) {
    if (!out.includes("</style>")) {
      throw new Error("Base SVG is missing a </style> element");
    }
    out = out.replace("</style>", `${weatherLayer.css}</style>`);
  }

  const extraSvg = weatherLayer.svg + hudLayer;
  if (extraSvg) {
    const tail = /<\/g>(\s*(?:<rect\b[^>]*\/>\s*)?<\/svg>\s*)$/;
    if (!tail.test(out)) {
      throw new Error("Base SVG is missing closing </g> before </svg>");
    }
    out = out.replace(tail, `${extraSvg}</g>$1`);
  }

  return out;
}
