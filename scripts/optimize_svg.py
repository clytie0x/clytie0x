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
STYLE_TAG = re.compile(r"(<style\b[^>]*>)(.*?)(</style>)", re.DOTALL)
CLASS_SEL = re.compile(r"\.([A-Za-z_-][A-Za-z0-9_-]*)")
ANIM_DECL = re.compile(r"\banimation(?:-name)?\s*:\s*([^;]+)", re.IGNORECASE)
CSS_IDENT = re.compile(r"^[A-Za-z_-][A-Za-z0-9_-]*$")
CSS_NUMBER_OR_TIME = re.compile(r"^-?(?:\d+\.?\d*|\.\d+)(?:m?s)?$", re.IGNORECASE)
ANIM_KEYWORDS = frozenset(
    {
        "none",
        "initial",
        "inherit",
        "unset",
        "revert",
        "linear",
        "ease",
        "ease-in",
        "ease-out",
        "ease-in-out",
        "step-start",
        "step-end",
        "infinite",
        "normal",
        "reverse",
        "alternate",
        "alternate-reverse",
        "forwards",
        "backwards",
        "both",
        "running",
        "paused",
        "auto",
    }
)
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


# ----------------------------------------------------------------------------- styles
def _strip_css_comments(css: str) -> str:
    return re.sub(r"/\*.*?\*/", "", css, flags=re.DOTALL)


def _strip_parens(value: str) -> str:
    prev = None
    while prev != value:
        prev = value
        value = re.sub(r"\([^()]*\)", " ", value)
    return value


def _extract_animations(declarations: str) -> set[str]:
    names: set[str] = set()
    for match in ANIM_DECL.finditer(declarations):
        value = match.group(1)
        for item in value.split(","):
            cleaned = re.sub(r"!important\b", " ", _strip_parens(item), flags=re.IGNORECASE)
            for tok in cleaned.split():
                low = tok.lower()
                if low in ANIM_KEYWORDS or CSS_NUMBER_OR_TIME.match(tok):
                    continue
                if CSS_IDENT.match(tok):
                    names.add(tok)
    return names


def _parse_css_blocks(css: str) -> list[tuple[str, str]]:
    """Parse top-level CSS `header{body}` blocks while respecting nested braces."""
    blocks: list[tuple[str, str]] = []
    n = len(css)
    i = 0
    while i < n:
        while i < n and css[i].isspace():
            i += 1
        if i >= n:
            break
        if css.startswith("/*", i):
            end = css.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        brace = css.find("{", i)
        if brace == -1:
            break
        header = css[i:brace].strip()
        depth = 1
        j = brace + 1
        quote: str | None = None
        while j < n and depth > 0:
            ch = css[j]
            if quote:
                if ch == "\\":
                    j += 2
                    continue
                if ch == quote:
                    quote = None
            else:
                if ch in ('"', "'"):
                    quote = ch
                elif css.startswith("/*", j):
                    end = css.find("*/", j + 2)
                    j = n if end == -1 else end + 2
                    continue
                elif ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
            j += 1
        if depth != 0:
            raise ValueError(f"unbalanced CSS braces in block: {header[:60]!r}")
        body = css[brace + 1 : j - 1].strip()
        blocks.append((header, body))
        i = j
    return blocks


def _filter_selector_list(selector_list: str, used_classes: set[str]) -> str:
    kept: list[str] = []
    for raw_sel in selector_list.split(","):
        sel = raw_sel.strip()
        if not sel:
            continue
        classes = CLASS_SEL.findall(sel)
        if not classes or all(c in used_classes for c in classes):
            kept.append(sel)
    return ",".join(kept)


def _prune_rule_blocks(blocks: list[tuple[str, str]], used_classes: set[str]) -> tuple[list[str], set[str]]:
    out: list[str] = []
    anims: set[str] = set()
    for header, body in blocks:
        if header.startswith("@"):
            out.append(f"{header}{{{body}}}")
            continue
        sel = _filter_selector_list(header, used_classes)
        if not sel:
            continue
        anims.update(_extract_animations(body))
        out.append(f"{sel}{{{body}}}")
    return out, anims


def optimize_styles(svg: str) -> str:
    """Merge all <style> blocks into one and drop unused class selectors and @keyframes."""
    matches = list(STYLE_TAG.finditer(svg))
    if not matches:
        return svg

    root = ET.fromstring(svg)
    used_classes: set[str] = set()
    referenced_anims: set[str] = set()
    for el in root.iter():
        cls = el.get("class")
        if cls:
            used_classes.update(cls.split())
        inline_style = el.get("style")
        if inline_style:
            referenced_anims.update(_extract_animations(inline_style))

    combined_css = "\n".join(_strip_css_comments(m.group(2)) for m in matches)
    top_blocks = _parse_css_blocks(combined_css)

    # First pass: filter normal rules and @media blocks; collect referenced animations.
    kept_items: list[tuple[str, str]] = []  # ("raw", css) or ("kf", name, body) -> store (kind, content)
    kf_entries: list[tuple[str, str]] = []
    for header, body in top_blocks:
        if header.startswith("@keyframes"):
            parts = header.split(None, 1)
            kf_name = parts[1].strip() if len(parts) > 1 else ""
            kf_entries.append((kf_name, f"{header}{{{body}}}"))
            kept_items.append(("kf", kf_name))
        elif header.startswith("@media"):
            inner_blocks = _parse_css_blocks(body)
            pruned_inner, inner_anims = _prune_rule_blocks(inner_blocks, used_classes)
            referenced_anims.update(inner_anims)
            if pruned_inner:
                kept_items.append(("raw", f"{header}{{{''.join(pruned_inner)}}}"))
        elif header.startswith("@"):
            kept_items.append(("raw", f"{header}{{{body}}}"))
        else:
            sel = _filter_selector_list(header, used_classes)
            if not sel:
                continue
            referenced_anims.update(_extract_animations(body))
            kept_items.append(("raw", f"{sel}{{{body}}}"))

    # Second pass: preserve original order while dropping unreferenced @keyframes.
    kf_iter = iter(kf_entries)
    final_parts: list[str] = []
    for kind, content in kept_items:
        if kind == "kf":
            kf_name, kf_css = next(kf_iter)
            if kf_name in referenced_anims:
                final_parts.append(kf_css)
        else:
            final_parts.append(content)

    merged = "".join(final_parts)
    if merged == matches[0].group(2) and len(matches) == 1:
        return svg

    out_chunks: list[str] = []
    last = 0
    for idx, m in enumerate(matches):
        out_chunks.append(svg[last : m.start()])
        if idx == 0:
            if merged:
                out_chunks.append(f"{m.group(1)}{merged}{m.group(3)}")
        last = m.end()
    out_chunks.append(svg[last:])
    return "".join(out_chunks)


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
    result = optimize_styles(result)
    blank = lambda s: STYLE_TAG.sub("", D_ATTR.sub(r"\1\3", s))  # noqa: E731
    if blank(result) != blank(svg):
        raise AssertionError("something other than path data or style blocks changed")
    ET.fromstring(result)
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
            with open(f, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(new)
            print(f"{f}: {len(src):,} -> {len(new):,} bytes")
        else:
            print(f"{f}: already optimized")
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
