import type { WeatherCondition, WeatherState } from "./types.ts";

export const DEGRADED_WEATHER: WeatherState = {
  condition: "clear",
  tempC: null,
  weatherCode: null,
  cloudCover: null,
  degraded: true,
};

export function mapWmoCodeToCondition(
  weatherCode: number,
  cloudCover: number | null = null,
): WeatherCondition {
  if (weatherCode >= 95) return "storm";
  if (
    (weatherCode >= 61 && weatherCode <= 67) ||
    (weatherCode >= 80 && weatherCode <= 82)
  ) {
    return "rain";
  }
  if (weatherCode >= 51 && weatherCode <= 57) return "drizzle";
  if (weatherCode === 2 || weatherCode === 3 || weatherCode === 45 || weatherCode === 48) {
    return "cloudy";
  }
  if (cloudCover !== null && cloudCover >= 75) return "cloudy";
  return "clear";
}

export interface FetchWeatherOptions {
  lat: number;
  lon: number;
  cacheSeconds?: number;
  fetchImpl?: typeof fetch;
  cache?: Cache | null;
  waitUntil?: (promise: Promise<unknown>) => void;
}

function getDefaultCache(): Cache | null {
  try {
    const maybeCaches = globalThis.caches as { default?: Cache } | undefined;
    return maybeCaches?.default ?? null;
  } catch {
    return null;
  }
}

export function buildOpenMeteoUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: "temperature_2m,weather_code,cloud_cover",
    timezone: "Asia/Bangkok",
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

export async function fetchWeather(
  opts: FetchWeatherOptions,
): Promise<WeatherState> {
  const cacheSeconds = Math.max(0, Math.floor(opts.cacheSeconds ?? 600));
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const cache = opts.cache === undefined ? getDefaultCache() : opts.cache;
  const url = buildOpenMeteoUrl(opts.lat, opts.lon);
  const cacheKey = new Request(url, { method: "GET" });

  if (cache && cacheSeconds > 0) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cached = (await hit.json()) as WeatherState;
        if (cached && typeof cached.condition === "string") {
          return cached;
        }
      }
    } catch {
      // Ignore cache read failures and fall through to live fetch.
    }
  }

  try {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": "clytie0x-banner/1.0 (https://github.com/clytie0x/clytie0x)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return DEGRADED_WEATHER;

    const payload = (await res.json()) as {
      current?: {
        temperature_2m?: unknown;
        weather_code?: unknown;
        cloud_cover?: unknown;
      };
    };
    const cur = payload?.current;
    if (!cur || typeof cur.weather_code !== "number" || !Number.isFinite(cur.weather_code)) {
      return DEGRADED_WEATHER;
    }

    const tempC =
      typeof cur.temperature_2m === "number" && Number.isFinite(cur.temperature_2m)
        ? Math.round(cur.temperature_2m * 10) / 10
        : null;
    const cloudCover =
      typeof cur.cloud_cover === "number" && Number.isFinite(cur.cloud_cover)
        ? Math.round(cur.cloud_cover)
        : null;
    const weatherCode = Math.round(cur.weather_code);
    const state: WeatherState = {
      condition: mapWmoCodeToCondition(weatherCode, cloudCover),
      tempC,
      weatherCode,
      cloudCover,
      degraded: false,
    };

    if (cache && cacheSeconds > 0) {
      const cachedResp = new Response(JSON.stringify(state), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${cacheSeconds}`,
        },
      });
      const writePromise = cache.put(cacheKey, cachedResp).catch(() => {});
      if (opts.waitUntil) {
        opts.waitUntil(writePromise);
      } else {
        await writePromise;
      }
    }

    return state;
  } catch {
    return DEGRADED_WEATHER;
  }
}
