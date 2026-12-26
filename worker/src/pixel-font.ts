export const GRID = 2;

export type Cell = readonly [number, number];

export function cellsToPath(cells: readonly Cell[]): string {
  if (cells.length === 0) return "";
  const byRow = new Map<number, number[]>();
  for (const [cx, cy] of cells) {
    let row = byRow.get(cy);
    if (!row) {
      row = [];
      byRow.set(cy, row);
    }
    row.push(cx);
  }
  const ys = Array.from(byRow.keys()).sort((a, b) => a - b);
  const parts: string[] = [];
  for (const cy of ys) {
    const xs = Array.from(new Set(byRow.get(cy)!)).sort((a, b) => a - b);
    let i = 0;
    while (i < xs.length) {
      const start = xs[i]!;
      let end = start;
      while (i + 1 < xs.length && xs[i + 1] === end + 1) {
        i += 1;
        end = xs[i]!;
      }
      const w = (end - start + 1) * GRID;
      parts.push(`M${start * GRID} ${cy * GRID}h${w}v${GRID}h-${w}z`);
      i += 1;
    }
  }
  return parts.join("");
}

function bitmapToCells(
  rows: readonly string[],
  offsetX: number,
  offsetY: number,
): Cell[] {
  const cells: Cell[] = [];
  for (let r = 0; r < rows.length; r += 1) {
    const line = rows[r]!;
    for (let c = 0; c < line.length; c += 1) {
      if (line[c] === "#") {
        cells.push([offsetX + c, offsetY + r]);
      }
    }
  }
  return cells;
}

const GLYPHS: Record<string, readonly string[]> = {
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "3": ["###", "..#", ".##", "..#", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"],
  "6": ["###", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", "..#", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "###"],
  A: [".#.", "#.#", "###", "#.#", "#.#"],
  B: ["##.", "#.#", "##.", "#.#", "##."],
  C: ["###", "#..", "#..", "#..", "###"],
  D: ["##.", "#.#", "#.#", "#.#", "##."],
  E: ["###", "#..", "##.", "#..", "###"],
  F: ["###", "#..", "##.", "#..", "#.."],
  G: ["###", "#..", "#.#", "#.#", "###"],
  H: ["#.#", "#.#", "###", "#.#", "#.#"],
  I: ["###", ".#.", ".#.", ".#.", "###"],
  J: ["..#", "..#", "..#", "#.#", "###"],
  K: ["#.#", "#.#", "##.", "#.#", "#.#"],
  L: ["#..", "#..", "#..", "#..", "###"],
  M: ["#.#", "###", "###", "#.#", "#.#"],
  N: ["###", "#.#", "#.#", "#.#", "#.#"],
  O: [".#.", "#.#", "#.#", "#.#", ".#."],
  P: ["##.", "#.#", "##.", "#..", "#.."],
  Q: ["###", "#.#", "#.#", "###", "..#"],
  R: ["##.", "#.#", "##.", "#.#", "#.#"],
  S: ["###", "#..", "###", "..#", "###"],
  T: ["###", ".#.", ".#.", ".#.", ".#."],
  U: ["#.#", "#.#", "#.#", "#.#", "###"],
  V: ["#.#", "#.#", "#.#", "#.#", ".#."],
  W: ["#.#", "#.#", "###", "###", "#.#"],
  X: ["#.#", "#.#", ".#.", "#.#", "#.#"],
  Y: ["#.#", "#.#", ".#.", ".#.", ".#."],
  Z: ["###", "..#", ".#.", "#..", "###"],
  ":": [".", "#", ".", "#", "."],
  ".": [".", ".", ".", ".", "#"],
  "-": ["...", "...", "###", "...", "..."],
  "°": ["##", "##", "..", "..", ".."],
  "·": [".", ".", "#", ".", "."],
  " ": ["..", "..", "..", "..", ".."],
};

export interface PixelTextResult {
  cells: Cell[];
  widthCells: number;
}

export function renderPixelText(
  text: string,
  originCellX: number,
  originCellY: number,
): PixelTextResult {
  const upper = text.toUpperCase();
  const cells: Cell[] = [];
  let cursor = originCellX;
  for (let i = 0; i < upper.length; i += 1) {
    const ch = upper[i]!;
    const glyph = GLYPHS[ch] ?? GLYPHS[" "]!;
    cells.push(...bitmapToCells(glyph, cursor, originCellY));
    const width = glyph[0]?.length ?? 2;
    cursor += width;
    if (i < upper.length - 1) {
      cursor += 1;
    }
  }
  return { cells, widthCells: cursor - originCellX };
}

export function measurePixelTextCells(text: string): number {
  const upper = text.toUpperCase();
  let width = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const glyph = GLYPHS[upper[i]!] ?? GLYPHS[" "]!;
    width += glyph[0]?.length ?? 2;
    if (i < upper.length - 1) width += 1;
  }
  return width;
}

export type IconKind =
  | "sun"
  | "moon"
  | "sunset"
  | "cloud"
  | "drizzle"
  | "rain"
  | "storm";

interface IconLayer {
  colorRole: "accent" | "cloud" | "drop" | "muted";
  rows: readonly string[];
}

const ICONS: Record<IconKind, readonly IconLayer[]> = {
  sun: [
    {
      colorRole: "accent",
      rows: [
        "...#...",
        ".#...#.",
        "..###..",
        "#.###.#",
        "..###..",
        ".#...#.",
        "...#...",
      ],
    },
  ],
  moon: [
    {
      colorRole: "accent",
      rows: [
        "..###..",
        ".##....",
        "###....",
        "###....",
        ".###...",
        "..####.",
        ".......",
      ],
    },
  ],
  sunset: [
    {
      colorRole: "accent",
      rows: [
        "...#...",
        ".#...#.",
        "..###..",
        ".#####.",
        ".......",
        ".......",
        ".......",
      ],
    },
    {
      colorRole: "muted",
      rows: [
        ".......",
        ".......",
        ".......",
        ".......",
        "#######",
        "..###..",
        ".......",
      ],
    },
  ],
  cloud: [
    {
      colorRole: "cloud",
      rows: [
        ".......",
        "..###..",
        ".#####.",
        "#######",
        "#######",
        ".#####.",
        ".......",
      ],
    },
  ],
  drizzle: [
    {
      colorRole: "cloud",
      rows: [
        "..###..",
        ".#####.",
        "#######",
        "#######",
        ".......",
        ".......",
        ".......",
      ],
    },
    {
      colorRole: "drop",
      rows: [
        ".......",
        ".......",
        ".......",
        ".......",
        ".#...#.",
        "..#...#",
        ".......",
      ],
    },
  ],
  rain: [
    {
      colorRole: "cloud",
      rows: [
        "..###..",
        ".#####.",
        "#######",
        "#######",
        ".......",
        ".......",
        ".......",
      ],
    },
    {
      colorRole: "drop",
      rows: [
        ".......",
        ".......",
        ".......",
        ".......",
        ".#.#.#.",
        "#.#.#..",
        ".#.#...",
      ],
    },
  ],
  storm: [
    {
      colorRole: "cloud",
      rows: [
        "..###..",
        ".#####.",
        "#######",
        "#######",
        ".......",
        ".......",
        ".......",
      ],
    },
    {
      colorRole: "accent",
      rows: [
        ".......",
        ".......",
        ".......",
        ".......",
        "...##..",
        "..###..",
        "...#...",
      ],
    },
  ],
};

export function renderIconLayers(
  kind: IconKind,
  originCellX: number,
  originCellY: number,
): Array<{ colorRole: IconLayer["colorRole"]; d: string }> {
  return ICONS[kind].map((layer) => ({
    colorRole: layer.colorRole,
    d: cellsToPath(bitmapToCells(layer.rows, originCellX, originCellY)),
  }));
}
