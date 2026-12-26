# clytie0x Dynamic Banner Worker

Cloudflare Worker that serves the `clytie0x` pixel-art profile banner dynamically with:

- **Astronomical solar schedule** for Hat Yai, Thailand (`7.0086° N, 100.4747° E`, UTC+7) — golden hour tracks the real sunset every day instead of waiting on delayed GitHub Actions crons.
- **Live Open-Meteo weather** (cached 10 minutes at the edge) — overlays crisp 2px pixel-art overcast wash, drizzle/rain/storm streaks, river ripples, and periodic lightning.
- **Crisp 2px pixel HUD** — subtle top-left pill showing weather icon, local time (`HH:MM`), and temperature (`°C`) using pure SVG `<path>` geometry (no `<text>`, no external fonts).
- **Zero bot commits** — no more scheduled commits rewriting `assets/room.svg` every day.

## Local development

Uses [Bun](https://bun.sh/) and Wrangler:

```sh
cd worker
bun install --frozen-lockfile
bun run check     # sync scenes, typecheck, run tests, wrangler dry-run bundle
bun run dev       # open http://127.0.0.1:8787/preview to inspect all 4×5 variants
```

## Endpoints

| Path | Description |
|---|---|
| `/`, `/room.svg`, `/banner.svg` | Live SVG banner (`ETag` + `304`, `CDN-Cache-Control: public, max-age=60`) |
| `/status.json`, `/health` | Current JSON schedule, solar elevation, sunrise/sunset, and weather |
| `/preview` | Local gallery showing all 4 phases × 5 weather conditions |

Optional query overrides on `/room.svg`:

- `phase`: `morning` | `day` | `golden` | `night`
- `weather`: `clear` | `cloudy` | `drizzle` | `rain` | `storm`
- `time`: `HH:MM` (local time)
- `temp`: numeric °C (`-50` to `65`)
- `hud`: `0` | `1`
- `mode`: `solar` (default) | `fixed` (matches `scripts/set-banner.sh`)

## Deploy & cutover

1. Deploy the Worker (after authenticating with `bunx wrangler login`):

   ```sh
   cd worker
   bunx wrangler deploy
   ```

   Optionally attach a custom domain by uncommenting `routes` in `wrangler.toml` (for example `banner.teerapat.codes/*`).

2. Switch `README.md` to point at your live Worker URL:

   ```html
   <a><img src="https://<your-worker-url>/room.svg" width="100%" alt="..."></a>
   ```

   If you do this, also update `tests/test_banner.py` (`Readme.test_readme_shows_the_file_the_workflow_updates`) if you remove `./assets/room.svg` from `README.md`, and disable the `schedule:` trigger in `.github/workflows/time-of-day.yml` to stop daily bot commits.
