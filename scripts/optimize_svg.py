#!/usr/bin/env python3
"""Losslessly shrink the pixel-art banner SVGs.

Each <path> in the banners draws every horizontal run of same-coloured pixels as its own
absolute rectangle ("M650 0h8v2h-8zM686 0h4v2h-4z...").  This tool replaces each path's
`d` with the traced outline of the same set of pixels and changes nothing else: element
order, groups, CSS, animations and colours stay byte-for-byte identical.

Before anything is written, every rewritten path is checked against the original by an
independent rasteriser (`fill_cells`) that interprets both `d` strings under the SVG
nonzero fill rule.  If a single pixel differs, or anything outside d="..." changed, it
aborts without writing.

Usage:
    python3 scripts/optimize_svg.py assets/room-*.svg          # rewrite in place
    python3 scripts/optimize_svg.py --check assets/room-*.svg  # exit 1 if not optimized
"""
from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict

GRID = 2  # pixel-art cell size, in SVG user units
SVG_NS = "{http://www.w3.org/2000/svg}"
D_ATTR = re.compile(r'(<path\b[^>]*?\sd=")([^"]*)(")')
TOKEN = re.compile(r"[MmHhVvZz]|-?\d+")

Cells = frozenset  # of (cx, cy) grid-cell coordinates


# ----------------------------------------------------------------------------- rasterise
def path_edges(d: str) -> list[tuple[int, int, int]]:
    """Vertical edges (x, y_from, y_to) of a path using only M m H h V v Z z.

    Horizontal edges are dropped: they never cross a horizontal ray, so they do not affect
    the winding number.  Any other command, a malformed number, or a diagonal edge
    (including an implicit diagonal close) raises ValueError instead of being guessed at.
    """
    if re.sub(r"[\s,]", "", TOKEN.sub("", d)):
        raise ValueError(f"unsupported path data: {d[:60]!r}")
    toks = TOKEN.findall(d)
    if toks and toks[0] not in "Mm":
        raise ValueError("path data must start with a moveto")
    edges: list[tuple[int, int, int]] = []
    x = y = sx = sy = 0
    cmd = None
    i = 0

    def close() -> None:  # the (explicit or implicit) closing segment of a subpath
        if x == sx and y != sy:
            edges.append((x, y, sy))
        elif x != sx and y != sy:
            raise ValueError("diagonal closing segment not supported")

    while i < len(toks):
        if toks[i].isalpha():
            cmd = toks[i]
            i += 1
            if cmd in "Zz":
                close()
                x, y = sx, sy
            continue
        if cmd is None or cmd in "Zz":
            raise ValueError("number without a command")
        if i + (2 if cmd in "Mm" else 1) > len(toks) or any(
            t.isalpha() for t in toks[i : i + (2 if cmd in "Mm" else 1)]
        ):
            raise ValueError("missing argument")
        if cmd in "Mm":
            nx, ny = int(toks[i]), int(toks[i + 1])
            i += 2
            if cmd == "m":
                nx, ny = x + nx, y + ny
            close()
            x, y = sx, sy = nx, ny
            cmd = "L"  # further numbers would be an implicit (possibly diagonal) lineto
        elif cmd in "Hh":
            v = int(toks[i])
            i += 1
            x = v if cmd == "H" else x + v
        elif cmd in "Vv":
            v = int(toks[i])
            i += 1
            ny = v if cmd == "V" else y + v
            edges.append((x, y, ny))
            y = ny
        else:
            raise ValueError(f"unsupported command {cmd!r}")
    close()
    return edges


def fill_cells(d: str) -> Cells:
    """Exactly which grid cells the path fills under the nonzero rule."""
    edges = path_edges(d)
    if any(v % GRID for e in edges for v in e):
        raise ValueError("path is not aligned to the pixel grid")
    rows: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))
    for ex, y0, y1 in edges:
        sign = 1 if y1 > y0 else -1
        for cy in range(min(y0, y1) // GRID, max(y0, y1) // GRID):
            rows[cy][ex // GRID] += sign
    cells = set()
    for cy, xs in rows.items():
        winding = 0
        keys = sorted(xs)
        for a, b in zip(keys, keys[1:]):
            winding += xs[a]
            if winding:
                cells.update((cx, cy) for cx in range(a, b))
    return frozenset(cells)


# ----------------------------------------------------------------------------- encode
def trace(cells: Cells, close: bool = True) -> str:
    """Outline `cells` as closed loops with the filled side on the right (clockwise).

    The directed boundary of a set of cells has winding number 1 on each cell of the set
    and 0 everywhere else, however its edges are split into loops, so this fills exactly
    `cells` under the nonzero rule.  `optimize` still re-checks it with `fill_cells`.

    With close=False the trailing "z" of each loop is left out.  A fill closes open
    subpaths by itself (SVG 1.1 section 11.3), so this only differs from close=True
    where a stroke is drawn, and `optimize` only uses it when no stroke can apply.
    """
    out: dict[tuple[int, int], list[tuple[int, int]]] = defaultdict(list)
    for cx, cy in cells:
        if (cx, cy - 1) not in cells:
            out[(cx, cy)].append((cx + 1, cy))
        if (cx + 1, cy) not in cells:
            out[(cx + 1, cy)].append((cx + 1, cy + 1))
        if (cx, cy + 1) not in cells:
            out[(cx + 1, cy + 1)].append((cx, cy + 1))
        if (cx - 1, cy) not in cells:
            out[(cx, cy + 1)].append((cx, cy))

    # Every vertex has as many outgoing as incoming edges, so a walk can only end where it
    # started.  At a saddle (two outgoing edges) turn right to keep loops simple.
    loops = []
    while out:
        start = v = min(out)
        loop, heading = [], None
        while True:
            loop.append(v)
            choices = out[v]
            nxt = choices[0]
            if heading and len(choices) > 1:
                right = (-heading[1], heading[0])
                nxt = next((c for c in choices if (c[0] - v[0], c[1] - v[1]) == right), nxt)
            choices.remove(nxt)
            if not choices:
                del out[v]
            heading = (nxt[0] - v[0], nxt[1] - v[1])
            v = nxt
            if v == start:
                break
        n = len(loop)
        loops.append(
            [
                loop[k]
                for k in range(n)
                if not (loop[k - 1][0] == loop[k][0] == loop[(k + 1) % n][0]
                        or loop[k - 1][1] == loop[k][1] == loop[(k + 1) % n][1])
            ]
        )

    parts: list[str] = []
    px = py = 0
    for corners in loops:
        sx, sy = corners[0][0] * GRID, corners[0][1] * GRID
        absolute = "M" + _pair(sx, sy)
        relative = "m" + _pair(sx - px, sy - py)  # relative to the current point
        seg = [absolute if not parts else min(relative, absolute, key=len)]
        x, y = sx, sy
        for cx, cy in corners[1:]:  # the edge back to the start is implied by closing
            nx, ny = cx * GRID, cy * GRID
            seg.append(f"h{nx - x}" if ny == y else f"v{ny - y}")
            x, y = nx, ny
        if close:
            seg.append("z")
            x, y = sx, sy  # after "z" the current point is the subpath's start
        parts.append("".join(seg))
        px, py = x, y
    return "".join(parts)


def _pair(a: int, b: int) -> str:
    return f"{a}{'' if b < 0 else ' '}{b}"


# ----------------------------------------------------------------------------- driver
def stroke_can_reach_a_path(svg: str) -> bool:
    """True if any <path> could be stroked: stroke is inherited, so check ancestors too."""
    root = ET.fromstring(svg)
    for style in root.iter(SVG_NS + "style"):
        if "stroke" in (style.text or ""):
            return True
    has_path = {id(e) for e in root.iter() if any(c.tag == SVG_NS + "path" for c in e.iter())}
    return any(
        id(e) in has_path and any("stroke" in k or "stroke" in v for k, v in e.attrib.items())
        for e in root.iter()
    )


def optimize(svg: str) -> str:
    close = stroke_can_reach_a_path(svg)

    def repl(m: re.Match) -> str:
        old = m.group(2)
        cells = fill_cells(old)
        new = trace(cells, close=close)
        if len(new) >= len(old):
            new = old
        if fill_cells(new) != cells:
            raise AssertionError(f"re-encoded path differs from original: {old[:60]!r}")
        return m.group(1) + new + m.group(3)

    result = D_ATTR.sub(repl, svg)
    blank = lambda s: D_ATTR.sub(r"\1\3", s)  # noqa: E731
    if blank(result) != blank(svg):
        raise AssertionError("something other than path data changed")
    return result


def main(argv: list[str]) -> int:
    check = "--check" in argv
    files = [a for a in argv if a != "--check"]
    if not files:
        print(__doc__)
        return 2
    status = 0
    for f in files:
        with open(f, encoding="utf-8") as fh:
            src = fh.read()
        new = optimize(src)
        if check:
            if new != src:
                print(f"{f}: not optimized; run: python3 scripts/optimize_svg.py {f}")
                status = 1
        elif new != src:
            with open(f, "w", encoding="utf-8") as fh:
                fh.write(new)
            print(f"{f}: {len(src):,} -> {len(new):,} bytes")
        else:
            print(f"{f}: already optimized")
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
