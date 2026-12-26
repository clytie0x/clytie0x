import { composeScene } from "./compose.ts";
import { SCENES } from "./scenes.generated.ts";
import { computeSolarSchedule, formatMinutes } from "./solar.ts";
import {
  PHASES,
  WEATHER_CONDITIONS,
  type Env,
  type Phase,
  type ScheduleMode,
  type WeatherCondition,
  type WeatherState,
} from "./types.ts";
import { fetchWeather } from "./weather.ts";

const DEFAULT_LAT = 7.0086;
const DEFAULT_LON = 100.4747;
const DEFAULT_LOCATION = "Hat Yai, TH";
const DEFAULT_UTC_OFFSET_MIN = 420;
const DEFAULT_WEATHER_CACHE_SEC = 600;

function parseFinite(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function isPhase(value: string): value is Phase {
  return (PHASES as readonly string[]).includes(value);
}

function isWeather(value: string): value is WeatherCondition {
  return (WEATHER_CONDITIONS as readonly string[]).includes(value);
}

function parseTimeOverride(raw: string, baseDate: Date, utcOffsetMinutes: number): Date | null {
  const m = /^(\d{2}):(\d{2})$/.exec(raw);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const local = new Date(baseDate.getTime() + utcOffsetMinutes * 60000);
  const y = local.getUTCFullYear();
  const mo = local.getUTCMonth();
  const d = local.getUTCDate();
  return new Date(Date.UTC(y, mo, d, hh, mm, 0) - utcOffsetMinutes * 60000);
}

function computeEtag(key: string): string {
  // Deterministic FNV-1a 64-bit tag for lightweight conditional GETs.
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < key.length; i += 1) {
    h ^= BigInt(key.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `"b-${h.toString(16)}"`;
}

function buildPreviewHtml(): string {
  const rows = PHASES.map((phase) => {
    const cards = WEATHER_CONDITIONS.map(
      (weather) =>
        `<figure><img src="/room.svg?phase=${phase}&amp;weather=${weather}&amp;time=${
          phase === "morning" ? "07:30" : phase === "day" ? "13:15" : phase === "golden" ? "17:40" : "22:05"
        }&amp;temp=29" width="420" height="152" alt="${phase} ${weather}"><figcaption>${phase} · ${weather}</figcaption></figure>`,
    ).join("");
    return `<section><h2>${phase}</h2><div class="grid">${cards}</div></section>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>clytie0x Banner Preview</title>
<style>
  body{margin:0;padding:24px;background:#0f1420;color:#e6edf7;font:14px/1.5 system-ui,sans-serif}
  h1{margin:0 0 8px;font-size:20px}
  p{margin:0 0 24px;color:#93a4bf}
  h2{margin:24px 0 12px;text-transform:capitalize;font-size:15px;color:#c9d7ef}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:16px}
  figure{margin:0;background:#161d2e;border:1px solid #26324a;border-radius:12px;padding:10px}
  img{display:block;width:100%;height:auto;border-radius:8px}
  figcaption{margin-top:8px;font-size:12px;color:#9eb0cc}
</style>
</head>
<body>
  <h1>clytie0x Dynamic Banner Preview</h1>
  <p>4 phases × 5 weather conditions rendered via <code>/room.svg</code>.</p>
  ${rows}
</body>
</html>`;
}

export interface HandleRequestDeps {
  now?: () => Date;
  fetchImpl?: typeof fetch;
  cache?: Cache | null;
}

export async function handleRequest(
  request: Request,
  env: Env,
  ctx?: Pick<ExecutionContext, "waitUntil">,
  deps: HandleRequestDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const lat = parseFinite(env.DEFAULT_LAT, DEFAULT_LAT);
  const lon = parseFinite(env.DEFAULT_LON, DEFAULT_LON);
  const location = env.DEFAULT_LOCATION || DEFAULT_LOCATION;
  const utcOffsetMinutes = parseFinite(env.UTC_OFFSET_MINUTES, DEFAULT_UTC_OFFSET_MIN);
  const weatherCacheSeconds = parseFinite(env.WEATHER_CACHE_SECONDS, DEFAULT_WEATHER_CACHE_SEC);

  const now = deps.now ? deps.now() : new Date();
  const modeParam = url.searchParams.get("mode");
  if (modeParam !== null && modeParam !== "solar" && modeParam !== "fixed") {
    return new Response("Invalid mode parameter (expected solar or fixed)", { status: 400 });
  }
  const mode: ScheduleMode = modeParam === "fixed" ? "fixed" : "solar";

  const timeParam = url.searchParams.get("time");
  let effectiveDate = now;
  if (timeParam !== null) {
    const parsed = parseTimeOverride(timeParam, now, utcOffsetMinutes);
    if (!parsed) {
      return new Response("Invalid time parameter (expected HH:MM)", { status: 400 });
    }
    effectiveDate = parsed;
  }

  const solar = computeSolarSchedule(effectiveDate, lat, lon, utcOffsetMinutes, mode);

  const phaseParam = url.searchParams.get("phase");
  if (phaseParam !== null && !isPhase(phaseParam)) {
    return new Response("Invalid phase parameter (expected morning, day, golden, or night)", {
      status: 400,
    });
  }
  const phase: Phase = phaseParam ?? solar.phase;

  const weatherParam = url.searchParams.get("weather");
  if (weatherParam !== null && !isWeather(weatherParam)) {
    return new Response(
      "Invalid weather parameter (expected clear, cloudy, drizzle, rain, or storm)",
      { status: 400 },
    );
  }

  const tempParam = url.searchParams.get("temp");
  let tempOverride: number | null | undefined = undefined;
  if (tempParam !== null) {
    const parsed = Number(tempParam);
    if (!Number.isFinite(parsed) || parsed < -50 || parsed > 65) {
      return new Response("Invalid temp parameter", { status: 400 });
    }
    tempOverride = Math.round(parsed * 10) / 10;
  }

  const hudParam = url.searchParams.get("hud");
  if (hudParam !== null && hudParam !== "0" && hudParam !== "1") {
    return new Response("Invalid hud parameter (expected 0 or 1)", { status: 400 });
  }
  const showHud = hudParam !== "0";

  if (url.pathname === "/preview") {
    return new Response(method === "HEAD" ? null : buildPreviewHtml(), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  }

  const needsLiveWeather = weatherParam === null || tempOverride === undefined;
  const liveWeather: WeatherState = needsLiveWeather
    ? await fetchWeather({
        lat,
        lon,
        cacheSeconds: weatherCacheSeconds,
        fetchImpl: deps.fetchImpl,
        cache: deps.cache,
        waitUntil: ctx ? (p) => ctx.waitUntil(p) : undefined,
      })
    : {
        condition: weatherParam,
        tempC: tempOverride ?? null,
        weatherCode: null,
        cloudCover: null,
        degraded: false,
      };

  const weather: WeatherState = {
    condition: weatherParam ?? liveWeather.condition,
    tempC: tempOverride !== undefined ? tempOverride : liveWeather.tempC,
    weatherCode: liveWeather.weatherCode,
    cloudCover: liveWeather.cloudCover,
    degraded: weatherParam === null ? liveWeather.degraded : false,
  };

  if (url.pathname === "/health" || url.pathname === "/status.json") {
    const body = JSON.stringify({
      location,
      mode,
      time: solar.hhmm,
      phase,
      solar: {
        sunrise: formatMinutes(solar.sunriseMin),
        sunset: formatMinutes(solar.sunsetMin),
        morningStart: formatMinutes(solar.morningStartMin),
        goldenStart: formatMinutes(solar.goldenStartMin),
        nightStart: formatMinutes(solar.nightStartMin),
        elevationDeg: solar.elevationDeg,
      },
      weather,
    });
    return new Response(method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache, max-age=0, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (
    url.pathname === "/" ||
    url.pathname === "/room.svg" ||
    url.pathname === "/banner.svg"
  ) {
    const etagKey = `${phase}|${weather.condition}|${solar.hhmm}|${weather.tempC ?? "na"}|${showHud ? "1" : "0"}|${mode}`;
    const etag = computeEtag(etagKey);
    const headers: Record<string, string> = {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "no-cache, max-age=0, must-revalidate",
      "CDN-Cache-Control": "public, max-age=60",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
      "X-Banner-Phase": phase,
      "X-Banner-Weather": weather.condition,
      "X-Banner-Time": solar.hhmm,
      "X-Banner-Location": location,
      "X-Banner-Mode": mode,
    };

    if (request.headers.get("If-None-Match") === etag) {
      return new Response(null, { status: 304, headers });
    }

    if (method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }

    const svg = composeScene({
      baseSvg: SCENES[phase],
      phase,
      weather: weather.condition,
      hhmm: solar.hhmm,
      tempC: weather.tempC,
      showHud,
    });

    return new Response(svg, { status: 200, headers });
  }

  return new Response("Not Found", { status: 404 });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    return handleRequest(request, env, ctx);
  },
};
