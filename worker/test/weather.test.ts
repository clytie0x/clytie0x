import { describe, expect, test } from "bun:test";
import { fetchWeather, mapWmoCodeToCondition } from "../src/weather.ts";

describe("weather mapping and client", () => {
  test("maps WMO weather codes and cloud cover accurately", () => {
    expect(mapWmoCodeToCondition(0, 10)).toBe("clear");
    expect(mapWmoCodeToCondition(1, 30)).toBe("clear");
    expect(mapWmoCodeToCondition(0, 80)).toBe("cloudy");
    expect(mapWmoCodeToCondition(2, 20)).toBe("cloudy");
    expect(mapWmoCodeToCondition(3, 95)).toBe("cloudy");
    expect(mapWmoCodeToCondition(45, 100)).toBe("cloudy");
    expect(mapWmoCodeToCondition(51, 90)).toBe("drizzle");
    expect(mapWmoCodeToCondition(57, 90)).toBe("drizzle");
    expect(mapWmoCodeToCondition(61, 90)).toBe("rain");
    expect(mapWmoCodeToCondition(65, 100)).toBe("rain");
    expect(mapWmoCodeToCondition(80, 90)).toBe("rain");
    expect(mapWmoCodeToCondition(95, 100)).toBe("storm");
    expect(mapWmoCodeToCondition(99, 100)).toBe("storm");
  });

  test("parses Open-Meteo response and caches subsequent requests", async () => {
    const store = new Map<string, Response>();
    const fakeCache = {
      async match(req: RequestInfo | URL) {
        const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
        return store.get(key)?.clone() ?? undefined;
      },
      async put(req: RequestInfo | URL, res: Response) {
        const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
        store.set(key, res.clone());
      },
      async delete() {
        return false;
      },
    } as unknown as Cache;

    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 29.44,
            weather_code: 61,
            cloud_cover: 88,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const first = await fetchWeather({
      lat: 7.0086,
      lon: 100.4747,
      cacheSeconds: 600,
      fetchImpl: mockFetch,
      cache: fakeCache,
    });
    const second = await fetchWeather({
      lat: 7.0086,
      lon: 100.4747,
      cacheSeconds: 600,
      fetchImpl: mockFetch,
      cache: fakeCache,
    });

    expect(calls).toBe(1);
    expect(first).toEqual({
      condition: "rain",
      tempC: 29.4,
      weatherCode: 61,
      cloudCover: 88,
      degraded: false,
    });
    expect(second).toEqual(first);
  });

  test("falls back gracefully on network failure, HTTP 500, and malformed JSON", async () => {
    const throwingFetch = (async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    const errFetch = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    const badJsonFetch = (async () =>
      new Response(JSON.stringify({ current: { weather_code: "bad" } }), { status: 200 })) as unknown as typeof fetch;

    for (const impl of [throwingFetch, errFetch, badJsonFetch]) {
      const state = await fetchWeather({
        lat: 7.0086,
        lon: 100.4747,
        fetchImpl: impl,
        cache: null,
      });
      expect(state.condition).toBe("clear");
      expect(state.tempC).toBeNull();
      expect(state.degraded).toBe(true);
    }
  });
});
