"""Invariants of the time-of-day banner.  Run: python3 -m unittest discover -s tests -v

Standard library only.  Each test states the invariant it pins down; most check every
possible input (all 1440 minutes, every path in every scene) rather than samples.
"""
from __future__ import annotations

import datetime as dt
import glob
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import optimize_svg as opt  # noqa: E402

BASH = (
    r"C:\Program Files\Git\bin\bash.exe"
    if os.name == "nt" and os.path.isfile(r"C:\Program Files\Git\bin\bash.exe")
    else "bash"
)
WORKFLOW = os.path.join(ROOT, ".github", "workflows", "time-of-day.yml")
SCRIPT = os.path.join(ROOT, "scripts", "set-banner.sh")
PHASES = ("morning", "day", "golden", "night")
SCENES = {p: os.path.join(ROOT, "assets", f"room-{p}.svg") for p in PHASES}
BANNER = os.path.join(ROOT, "assets", "room.svg")
BANGKOK_UTC_OFFSET_MIN = 7 * 60
MAX_RUN_GAP_MIN = 15


def read(path: str) -> str:
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def cron_field(spec: str, lo: int, hi: int) -> set[int]:
    """Values of one cron field: *, N, A-B, any of those with /STEP, and comma lists."""
    values: set[int] = set()
    for part in spec.split(","):
        rng, slash, step = part.partition("/")
        if not re.fullmatch(r"\*|\d+(-\d+)?", rng) or (slash and not step.isdigit()):
            raise ValueError(f"unsupported cron field: {spec!r}")
        if rng == "*":
            a, b = lo, hi
        elif "-" in rng:
            a, b = map(int, rng.split("-"))
        else:
            a = int(rng)
            b = hi if slash else a  # "N/S" means N, N+S, ... up to the maximum
        n = int(step) if slash else 1
        if not (lo <= a <= b <= hi) or n < 1:
            raise ValueError(f"cron field out of range: {spec!r}")
        values.update(range(a, b + 1, n))
    return values


def expected_phase(minute_of_day: int) -> str:
    """The schedule, written independently of the shell script."""
    if 6 * 60 <= minute_of_day < 11 * 60:
        return "morning"
    if 11 * 60 <= minute_of_day < 16 * 60 + 30:
        return "day"
    if 16 * 60 + 30 <= minute_of_day < 19 * 60:
        return "golden"
    return "night"


class Sandbox:
    """A throwaway copy of the script with placeholder scenes and a fake `date`."""

    def __init__(self) -> None:
        self.dir = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.dir, "scripts"))
        os.makedirs(os.path.join(self.dir, "assets"))
        os.makedirs(os.path.join(self.dir, "bin"))
        shutil.copy(SCRIPT, os.path.join(self.dir, "scripts", "set-banner.sh"))
        for p in PHASES:
            with open(os.path.join(self.dir, "assets", f"room-{p}.svg"), "w") as fh:
                fh.write(p)
        self.banner = os.path.join(self.dir, "assets", "room.svg")
        with open(self.banner, "w") as fh:
            fh.write("previous")
        fake_date = os.path.join(self.dir, "bin", "date")
        with open(fake_date, "w", encoding="utf-8", newline="\n") as fh:  # records the TZ it was called with
            fh.write('#!/bin/sh\nprintf "%s" "$TZ" > "$(dirname "$0")/tz"\necho "$FAKE_HM"\n')
        os.chmod(fake_date, 0o755)

    def run(self, *args: str, hm: str = "1200") -> subprocess.CompletedProcess:
        bin_dir = os.path.join(self.dir, "bin")
        script_path = os.path.join(self.dir, "scripts", "set-banner.sh")
        env = dict(os.environ, FAKE_HM=hm)
        if os.name == "nt":
            env["MSYS2_ARG_CONV_EXCL"] = "*"
            posix_bin = "/" + bin_dir[0].lower() + bin_dir[2:].replace("\\", "/")
            posix_script = "/" + script_path[0].lower() + script_path[2:].replace("\\", "/")
            return subprocess.run(
                [BASH, "-c", 'export PATH="$1:$PATH"; exec bash "$2" "${@:3}"', "_", posix_bin, posix_script, *args],
                env=env, capture_output=True, text=True,
            )
        env["PATH"] = bin_dir + os.pathsep + os.environ["PATH"]
        return subprocess.run(
            [BASH, script_path, *args],
            env=env, capture_output=True, text=True,
        )

    def banner_content(self) -> str:
        return read(self.banner)

    def close(self) -> None:
        shutil.rmtree(self.dir)


# ------------------------------------------------------------------------- scene selection
class SceneSelection(unittest.TestCase):
    def setUp(self) -> None:
        self.box = Sandbox()
        self.addCleanup(self.box.close)

    def test_every_minute_of_the_day_selects_the_scheduled_scene(self) -> None:
        """Exhaustive over all 1440 minutes, including 08xx/09xx (the bash octal trap)."""
        script_path = os.path.join(self.box.dir, "scripts", "set-banner.sh")
        if os.name == "nt":
            script_path = "/" + script_path[0].lower() + script_path[2:].replace("\\", "/")
        loop = (
            'set -euo pipefail; '
            'source "$1"; '
            'for ((m=0; m<1440; m++)); do '
            'printf -v hm "%02d%02d" $((m / 60)) $((m % 60)); '
            'printf "%s=" "$hm"; '
            'phase_for_hm "$hm"; '
            'done'
        )
        r = subprocess.run([BASH, "-c", loop, "_", script_path], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stderr, "", "a right answer reached through an error still counts as a bug")
        lines = r.stdout.splitlines()
        self.assertEqual(len(lines), 1440)
        for m, line in enumerate(lines):
            hm = f"{m // 60:02d}{m % 60:02d}"
            want = expected_phase(m)
            self.assertEqual(line, f"{hm}={want}", hm)

    def test_end_to_end_boundaries_and_octal_traps(self) -> None:
        """Full script execution (including fake date, copy, stdout, stderr) at boundaries & 08xx/09xx."""
        sample_hm = (
            "0000", "0559", "0600",
            "0800", "0808", "0859",
            "0900", "0909", "0959",
            "1059", "1100", "1629", "1630", "1859", "1900", "2359",
        )
        for hm in sample_hm:
            m = int(hm[:2]) * 60 + int(hm[2:])
            want = expected_phase(m)
            r = self.box.run("auto", hm=hm)
            self.assertEqual(r.returncode, 0, f"{hm}: {r.stderr}")
            self.assertEqual(r.stderr, "", hm)
            self.assertEqual(r.stdout, f"phase={want}\n", hm)
            self.assertEqual(self.box.banner_content(), want, hm)

    def test_time_is_read_in_asia_bangkok(self) -> None:
        self.box.run(hm="1200")
        self.assertEqual(read(os.path.join(self.box.dir, "bin", "tz")), "Asia/Bangkok")

    def test_no_argument_or_empty_argument_means_auto(self) -> None:
        """Scheduled runs pass an empty workflow_dispatch input."""
        for args in ((), ("",)):
            r = self.box.run(*args, hm="1700")
            self.assertEqual(r.stdout, "phase=golden\n", args)

    def test_manual_scene_overrides_the_clock(self) -> None:
        for p in PHASES:
            r = self.box.run(p, hm="0000")
            self.assertEqual((r.returncode, r.stdout, self.box.banner_content()), (0, f"phase={p}\n", p))

    def test_unknown_scene_fails_and_leaves_banner_untouched(self) -> None:
        with open(os.path.join(self.box.dir, "assets", "room-extra.svg"), "w") as fh:
            fh.write("extra")  # only the four scenes may be shown, even if other files exist
        for bad in ("extra", "noon", "Night", "../README", "night ", "room"):
            r = self.box.run(bad)
            self.assertNotEqual(r.returncode, 0, bad)
            self.assertEqual(self.box.banner_content(), "previous", bad)

    def test_missing_scene_file_fails_and_leaves_banner_untouched(self) -> None:
        os.remove(os.path.join(self.box.dir, "assets", "room-day.svg"))
        r = self.box.run("day")
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.box.banner_content(), "previous")


# ------------------------------------------------------------------------- workflow wiring
class Workflow(unittest.TestCase):
    def setUp(self) -> None:
        self.yml = read(WORKFLOW)

    def scheduled_minutes_utc(self) -> list[int]:
        """Every minute of the day (UTC) at which a scheduled run is due."""
        crons = re.findall(r'cron:\s*"([^"]+)"', self.yml)
        self.assertTrue(crons, "no cron entries found")
        minutes: set[int] = set()
        for c in crons:
            minute, hour, dom, month, dow = c.split()
            self.assertEqual((dom, month, dow), ("*", "*", "*"), f"{c}: the banner must update every day")
            minutes |= {h * 60 + m for h in cron_field(hour, 0, 23) for m in cron_field(minute, 0, 59)}
        return sorted(minutes)

    def test_runs_are_never_more_than_15_minutes_apart(self) -> None:
        """GitHub starts scheduled runs late and may drop some; with one run per scene change
        it was 4-10 hours late and golden hour was almost never shown.  So no single run may
        matter: each one picks the scene from the clock, and the next is at most 15 min away."""
        runs = self.scheduled_minutes_utc()
        gaps = [(b - a - 1) % 1440 + 1 for a, b in zip(runs, runs[1:] + runs[:1])]
        self.assertLessEqual(max(gaps), MAX_RUN_GAP_MIN, f"longest gap between scheduled runs: {max(gaps)} min")

    def test_every_scene_change_is_picked_up_within_15_minutes(self) -> None:
        """Cron is UTC; the scenes are Bangkok time (UTC+7)."""
        runs = [(m + BANGKOK_UTC_OFFSET_MIN) % 1440 for m in self.scheduled_minutes_utc()]
        starts = [m for m in range(1440) if expected_phase(m) != expected_phase(m - 1)]
        self.assertEqual(len(starts), len(PHASES))
        for s in starts:
            lag = min((r - s) % 1440 for r in runs)
            self.assertLessEqual(lag, MAX_RUN_GAP_MIN, f"{expected_phase(s)} starts {s // 60:02d}:{s % 60:02d}; first run {lag} min later")
            self.assertEqual(expected_phase((s + lag) % 1440), expected_phase(s), "that run must still be inside the scene")

    def test_nothing_is_scheduled_on_the_hour(self) -> None:
        """The top of the hour is GitHub's documented peak, where runs are most delayed or dropped."""
        self.assertEqual([m for m in self.scheduled_minutes_utc() if m % 60 == 0], [])

    def test_cron_field_parser(self) -> None:
        self.assertEqual(cron_field("7,22,37,52", 0, 59), {7, 22, 37, 52})
        self.assertEqual(cron_field("*/15", 0, 59), {0, 15, 30, 45})
        self.assertEqual(cron_field("1-9/4", 0, 59), {1, 5, 9})
        self.assertEqual(cron_field("50/5", 0, 59), {50, 55})
        self.assertEqual(cron_field("*", 0, 23), set(range(24)))
        self.assertEqual(cron_field("23", 0, 23), {23})
        for bad in ("60", "5-1", "*/0", "a", "", "1,,2"):
            with self.assertRaises(ValueError, msg=bad):
                cron_field(bad, 0, 59)

    def test_bangkok_has_a_fixed_utc_offset(self) -> None:
        """The UTC schedule only lines up with the Bangkok scenes if Asia/Bangkok never shifts (no DST)."""
        try:
            from zoneinfo import ZoneInfo
            tz = ZoneInfo("Asia/Bangkok")
        except Exception as e:  # pragma: no cover - tzdata missing
            self.skipTest(f"no tz database: {e}")
        day = dt.datetime(2000, 1, 1, 12)
        while day.year < 2100:
            self.assertEqual(day.replace(tzinfo=tz).utcoffset(), dt.timedelta(minutes=BANGKOK_UTC_OFFSET_MIN), day)
            day += dt.timedelta(days=7)

    def test_dispatch_choices_script_scenes_and_files_agree(self) -> None:
        options = re.search(r"options:\n((?:\s+- \w+\n)+)", self.yml)
        self.assertIsNotNone(options)
        choices = set(re.findall(r"- (\w+)", options.group(1)))
        script_scenes = set(re.search(r"^\s*([\w |]+)\) ;;$", read(SCRIPT), re.M).group(1).replace(" ", "").split("|"))
        files = {os.path.basename(f)[5:-4] for f in glob.glob(os.path.join(ROOT, "assets", "room-*.svg"))}
        self.assertEqual(choices, set(PHASES) | {"auto"})
        self.assertEqual(script_scenes, set(PHASES))
        self.assertEqual(files, set(PHASES))

    def test_workflow_runs_the_tested_script_and_commits_the_banner(self) -> None:
        self.assertIn('bash scripts/set-banner.sh "$INPUT_PHASE"', self.yml)
        self.assertIn("set -o pipefail", self.yml, "without pipefail, `| tee` hides a failing script")
        self.assertIn("git add assets/room.svg", self.yml)


# ------------------------------------------------------------------------- README
class _Imgs(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.stack: list[tuple[str, dict]] = []
        self.imgs: list[tuple[dict, list[tuple[str, dict]]]] = []

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            self.imgs.append((dict(attrs), list(self.stack)))
        else:
            self.stack.append((tag, dict(attrs)))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break


class Readme(unittest.TestCase):
    def setUp(self) -> None:
        p = _Imgs()
        p.feed(read(os.path.join(ROOT, "README.md")))
        self.imgs = p.imgs
        self.assertTrue(self.imgs, "README has no images")

    def test_images_are_not_turned_into_links_to_the_file(self) -> None:
        """Regression (06664cc): GitHub links a bare <img> to its file view; an <a> without href stops it."""
        for attrs, ancestors in self.imgs:
            anchors = [a for tag, a in ancestors if tag == "a"]
            self.assertTrue(anchors, f"{attrs.get('src')} is not inside an <a>")
            self.assertNotIn("href", anchors[-1], f"{attrs.get('src')}: the wrapping <a> must not have an href")

    def test_images_have_alt_text_and_exist(self) -> None:
        for attrs, _ in self.imgs:
            self.assertTrue(attrs.get("alt", "").strip(), f"{attrs.get('src')} has no alt text")
            src = attrs["src"]
            if not re.match(r"[a-z]+:", src):
                self.assertTrue(os.path.isfile(os.path.join(ROOT, src)), f"{src} does not exist")

    def test_readme_shows_the_file_the_workflow_updates(self) -> None:
        self.assertIn("./assets/room.svg", [a.get("src") for a, _ in self.imgs])


# ------------------------------------------------------------------------- scene files
class Scenes(unittest.TestCase):
    def test_displayed_banner_is_one_of_the_scenes(self) -> None:
        banner = read(BANNER)
        self.assertIn(banner, [read(f) for f in SCENES.values()], "assets/room.svg must be a copy of a room-<scene>.svg")

    def test_all_scenes_have_the_same_canvas(self) -> None:
        """Otherwise the profile layout jumps when the scene changes."""
        canvases = {}
        for p, f in SCENES.items():
            root = opt.ET.fromstring(read(f))
            self.assertEqual(root.tag, opt.SVG_NS + "svg", p)
            canvases[p] = (root.get("width"), root.get("height"), root.get("viewBox"))
        self.assertEqual(len(set(canvases.values())), 1, canvases)

    def test_scenes_use_no_external_resources(self) -> None:
        """An SVG shown through <img> cannot load anything external; it would silently be missing."""
        for p, f in SCENES.items():
            s = read(f)
            self.assertIsNone(re.search(r'(?:href|src)\s*=\s*["\'](?!#)', s), p)
            self.assertIsNone(re.search(r"url\(\s*['\"]?(?!#)", s), p)
            self.assertNotIn("@import", s, p)

    def test_scenes_are_crisp_pixel_art_on_a_2px_grid(self) -> None:
        for p, f in SCENES.items():
            s = read(f)
            self.assertIn('shape-rendering="crispEdges"', s.split(">", 1)[0], p)
            for m in opt.D_ATTR.finditer(s):
                opt.fill_cells(m.group(2))  # raises unless axis-aligned on the grid

    def test_scenes_honour_reduced_motion(self) -> None:
        for p, f in SCENES.items():
            self.assertIn("prefers-reduced-motion:reduce", read(f), p)

    def test_scenes_are_optimized(self) -> None:
        """Re-exported art loses the size reduction; run scripts/optimize_svg.py on it."""
        for p, f in SCENES.items():
            s = read(f)
            self.assertEqual(opt.optimize(s), s, f"run: python3 scripts/optimize_svg.py assets/room-{p}.svg")

    def test_scenes_have_single_style_and_no_unused_css(self) -> None:
        for p, f in SCENES.items():
            root = opt.ET.fromstring(read(f))
            styles = list(root.iter(opt.SVG_NS + "style"))
            self.assertLessEqual(len(styles), 1, f"{p}: expected at most 1 <style> tag")
            if not styles:
                continue
            used_classes = {c for el in root.iter() for c in (el.get("class") or "").split()}
            inline_anims = set()
            for el in root.iter():
                st = el.get("style")
                if st:
                    inline_anims.update(opt._extract_animations(st))
            blocks = opt._parse_css_blocks(opt._strip_css_comments(styles[0].text or ""))
            keyframes: list[str] = []
            referenced_anims = set(inline_anims)
            for header, body in blocks:
                if header.startswith("@keyframes"):
                    keyframes.append(header.split(None, 1)[1].strip())
                elif header.startswith("@media"):
                    for ih, ib in opt._parse_css_blocks(body):
                        if ih.startswith("@"):
                            continue
                        for sel in ih.split(","):
                            for cls in opt.CLASS_SEL.findall(sel):
                                self.assertIn(cls, used_classes, f"{p}: unused class .{cls} in @media")
                        referenced_anims.update(opt._extract_animations(ib))
                elif not header.startswith("@"):
                    for sel in header.split(","):
                        for cls in opt.CLASS_SEL.findall(sel):
                            self.assertIn(cls, used_classes, f"{p}: unused class .{cls}")
                    referenced_anims.update(opt._extract_animations(body))
            for kf in keyframes:
                self.assertIn(kf, referenced_anims, f"{p}: unused @keyframes {kf}")


# ------------------------------------------------------------------------- optimizer
def rect_path(rects) -> str:
    """The original exporter's format: one absolute rectangle per run."""
    return "".join(f"M{x * 2} {y * 2}h{w * 2}v{h * 2}h-{w * 2}z" for x, y, w, h in rects)


class Optimizer(unittest.TestCase):
    rng = random.Random(20261129)  # fixed seed: failures reproduce

    def test_rasteriser_matches_naive_union_of_overlapping_rectangles(self) -> None:
        for _ in range(2000):
            rects = [tuple(self.rng.randrange(a, b) for a, b in ((0, 12), (0, 12), (1, 6), (1, 6))) for _ in range(self.rng.randrange(1, 8))]
            union = {(cx, cy) for x, y, w, h in rects for cx in range(x, x + w) for cy in range(y, y + h)}
            self.assertEqual(opt.fill_cells(rect_path(rects)), union, rects)

    def test_traced_outline_fills_exactly_the_same_cells(self) -> None:
        """Random sets at every density: dense ones produce holes, sparse ones isolated pixels."""
        for _ in range(3000):
            w, h, p = self.rng.randrange(1, 14), self.rng.randrange(1, 14), self.rng.random()
            cells = frozenset((x, y) for x in range(w) for y in range(h) if self.rng.random() < p)
            for close in (True, False):
                d = opt.trace(cells, close)
                self.assertEqual(opt.fill_cells(d), cells, (sorted(cells), close))
                # Minimal: corners only, never two moves in the same direction in a row.
                self.assertIsNone(re.search(r"h-?\d+h|v-?\d+v", d), d)

    def test_traced_outline_hard_shapes(self) -> None:
        block = lambda x0, y0, x1, y1: {(x, y) for x in range(x0, x1) for y in range(y0, y1)}  # noqa: E731
        shapes = {
            "checkerboard (every vertex a saddle)": {(x, y) for x in range(8) for y in range(8) if (x + y) % 2 == 0},
            "ring": block(0, 0, 5, 5) - {(2, 2)},
            "island in a hole": (block(0, 0, 9, 9) - block(1, 1, 8, 8)) | {(4, 4)},
            "diagonal touch": {(0, 0), (1, 1)},
            "single": {(0, 0)},
            "empty": set(),
            "full canvas": block(0, 0, 420, 152),
        }
        for name, cells in shapes.items():
            cells = frozenset(cells)
            for close in (True, False):
                self.assertEqual(opt.fill_cells(opt.trace(cells, close)), cells, name)

    def test_rejects_anything_it_cannot_verify(self) -> None:
        for bad in ("M0 0L2 2z", "M0 0 2 2", "M0 0c1 1 1 1 1 1z", "M0 0h2.5v2h-2.5z", "M0 0h1v2h-1z", "M0 0h--2z", "h2v2", "M0 0h2v2"):
            with self.assertRaises(ValueError, msg=bad):
                opt.fill_cells(bad)

    def test_open_subpaths_fill_as_if_closed(self) -> None:
        self.assertEqual(opt.fill_cells("M0 0h2v2h-2"), {(0, 0)})
        self.assertEqual(opt.fill_cells("M0 0h2v2h-2m4 0h2v2h-2"), {(0, 0), (2, 1)})

    def test_z_is_kept_whenever_a_stroke_could_reach_a_path(self) -> None:
        svg = '<svg xmlns="http://www.w3.org/2000/svg">%s</svg>'
        p = '<path fill="red" d="M0 0h2v2h-2z"/>'
        self.assertFalse(opt.stroke_can_reach_a_path(svg % (f"<g>{p}</g>" + '<rect stroke="red"/>')))
        for wrapped in (f'<g stroke="red">{p}</g>', p.replace("<path", '<path stroke-width="2"'),
                        f'<g style="stroke:red"><g>{p}</g></g>', f"<style>g{{stroke:red}}</style><g>{p}</g>"):
            self.assertTrue(opt.stroke_can_reach_a_path(svg % wrapped), wrapped)

    def test_optimize_closes_every_loop_only_when_stroked(self) -> None:
        d = rect_path([(0, 0, 3, 1), (0, 1, 3, 1), (5, 0, 1, 1), (7, 3, 2, 2)])
        for group, closed in (('<g stroke="red">', True), ("<g>", False)):
            out = opt.optimize(f'<svg xmlns="http://www.w3.org/2000/svg">{group}<path fill="red" d="{d}"/></g></svg>')
            new = opt.D_ATTR.search(out).group(2)
            moves, zs = len(re.findall("[Mm]", new)), new.count("z")
            self.assertEqual(zs, moves if closed else 0, new)
            self.assertEqual(opt.fill_cells(new), opt.fill_cells(d))

    def test_optimize_changes_only_path_data_and_is_idempotent(self) -> None:
        for _ in range(50):
            paths = []
            for _ in range(self.rng.randrange(1, 6)):
                rects = [(self.rng.randrange(0, 20), self.rng.randrange(0, 20), self.rng.randrange(1, 5), 1) for _ in range(self.rng.randrange(1, 30))]
                paths.append(f'<path fill="#{self.rng.randrange(1 << 24):06x}" d="{rect_path(rects)}"/>')
            svg = f'<svg xmlns="http://www.w3.org/2000/svg"><g class="x">{"".join(paths)}</g></svg>'
            out = opt.optimize(svg)
            self.assertEqual(opt.D_ATTR.sub(r"\1\3", out), opt.D_ATTR.sub(r"\1\3", svg))
            for a, b in zip(opt.D_ATTR.finditer(svg), opt.D_ATTR.finditer(out)):
                self.assertEqual(opt.fill_cells(a.group(2)), opt.fill_cells(b.group(2)))
            self.assertEqual(opt.optimize(out), out)

    def test_optimize_merges_styles_and_prunes_dead_css(self) -> None:
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg">'
            '<style>.used{animation:spin 2s linear infinite}.dead,.also-dead{opacity:0}'
            '@keyframes spin{to{opacity:1}}@keyframes unused_kf{to{opacity:0}}</style>'
            '<style>.used,.dead{color:red}</style>'
            '<g class="used"><path fill="red" d="M0 0h2v2h-2z"/></g></svg>'
        )
        out = opt.optimize(svg)
        root = opt.ET.fromstring(out)
        styles = list(root.iter(opt.SVG_NS + "style"))
        self.assertEqual(len(styles), 1)
        css = styles[0].text or ""
        self.assertIn(".used{animation:spin 2s linear infinite}", css)
        self.assertIn(".used{color:red}", css)
        self.assertIn("@keyframes spin", css)
        self.assertNotIn(".dead", css)
        self.assertNotIn(".also-dead", css)
        self.assertNotIn("unused_kf", css)
        self.assertEqual(opt.optimize(out), out)

    def test_optimize_keeps_shared_keyframes_and_reduced_motion(self) -> None:
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg">'
            '<style>.fa{animation:fa 1s infinite}.wa{animation:fa .5s steps(1,end) infinite}'
            '.ar{animation:6s steps(1,end) infinite}.ar{animation-name:ar_kf}'
            '@keyframes fa{0%{opacity:1}50%{opacity:0}}'
            '@keyframes ar_kf{0%{opacity:1}50%{opacity:0}}'
            '@keyframes gone{0%{opacity:0}}'
            '@media (prefers-reduced-motion:reduce){*{animation:none!important}.fa,.wa{opacity:0}.ar{opacity:1}}</style>'
            '<g class="wa"><g class="ar"><path fill="red" d="M0 0h2v2h-2z"/></g></g></svg>'
        )
        out = opt.optimize(svg)
        css = next(opt.ET.fromstring(out).iter(opt.SVG_NS + "style")).text or ""
        self.assertIn(".wa{animation:fa .5s steps(1,end) infinite}", css)
        self.assertIn("@keyframes fa", css)
        self.assertIn("@keyframes ar_kf", css)
        self.assertNotIn("@keyframes gone", css)
        self.assertNotIn(".fa", css)
        self.assertIn("@media (prefers-reduced-motion:reduce){*{animation:none!important}.wa{opacity:0}.ar{opacity:1}}", css)
        self.assertEqual(opt.optimize(out), out)

    def test_optimize_keeps_keyframes_referenced_by_inline_style(self) -> None:
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg">'
            '<style>@keyframes pulse{to{opacity:.5}}@keyframes dead{to{opacity:0}}</style>'
            '<g style="animation:pulse 1s infinite"><path fill="red" d="M0 0h2v2h-2z"/></g></svg>'
        )
        out = opt.optimize(svg)
        css = next(opt.ET.fromstring(out).iter(opt.SVG_NS + "style")).text or ""
        self.assertIn("@keyframes pulse", css)
        self.assertNotIn("@keyframes dead", css)


if __name__ == "__main__":
    unittest.main()
