import { describe, expect, test } from "bun:test";
import { handleRequest } from "../src/index.ts";
import type { Env } from "../src/types.ts";

const TEST_ENV: Env = {
  DEFAULT_LAT: "7.0086",
  DEFAULT_LON: "100.4747",
  DEFAULT_LOCATION: "Hat Yai, TH",
  UTC_OFFSET_MINUTES: "420",
  WEATHER_CACHE_SECONDS: "600",
};

const FIXED_NOW = () => new Date("2026-12-27T10:40:00Z"); // 17:40 Hat Yai (golden hour)

const MOCK_WEATHER_FETCH = (async () =>
  new Response(
    JSON.stringify({
      current: {
        temperature_2m: 28.6,
        weather_code: 3,
        cloud_cover: 82,
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  )) as unknown as typeof fetch;

describe("worker HTTP router", () => {
  test("serves live SVG on /, /room.svg, and supports ETag 304 + HEAD", async () => {
    const res = await handleRequest(new Request("https://banner.example/room.svg"), TEST_ENV, undefined, {
      now: FIXED_NOW,
      fetchImpl: MOCK_WEATHER_FETCH,
      cache: null,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(res.headers.get("X-Banner-Phase")).toBe("golden");
    expect(res.headers.get("X-Banner-Weather")).toBe("cloudy");
    expect(res.headers.get("X-Banner-Time")).toBe("17:40");
    expect(res.headers.get("X-Banner-Location")).toBe("Hat Yai, TH");
    const etag = res.headers.get("ETag");
    expect(etag).toBeTruthy();
    const body = await res.text();
    expect(body).toContain("<svg ");

    // Conditional GET returns 304 with empty body.
    const notMod = await handleRequest(
      new Request("https://banner.example/room.svg", {
        headers: { "If-None-Match": etag! },
      }),
      TEST_ENV,
      undefined,
      { now: FIXED_NOW, fetchImpl: MOCK_WEATHER_FETCH, cache: null },
    );
    expect(notMod.status).toBe(304);
    expect(await notMod.text()).toBe("");

    // HEAD returns headers without body.
    const head = await handleRequest(
      new Request("https://banner.example/", { method: "HEAD" }),
      TEST_ENV,
      undefined,
      { now: FIXED_NOW, fetchImpl: MOCK_WEATHER_FETCH, cache: null },
    );
    expect(head.status).toBe(200);
    expect(head.headers.get("ETag")).toBe(etag);
    expect(await head.text()).toBe("");
  });

  test("honors explicit query overrides without hitting weather API", async () => {
    let called = false;
    const failFetch = (async () => {
      called = true;
      throw new Error("should not be called");
    }) as unknown as typeof fetch;

    const res = await handleRequest(
      new Request("https://banner.example/room.svg?phase=night&weather=storm&temp=24&time=23:15&hud=1"),
      TEST_ENV,
      undefined,
      { now: FIXED_NOW, fetchImpl: failFetch, cache: null },
    );
    expect(res.status).toBe(200);
    expect(called).toBe(false);
    expect(res.headers.get("X-Banner-Phase")).toBe("night");
    expect(res.headers.get("X-Banner-Weather")).toBe("storm");
    expect(res.headers.get("X-Banner-Time")).toBe("23:15");
    expect(await res.text()).toContain("lgt-bolt");
  });

  test("rejects invalid query overrides with 400", async () => {
    const badUrls = [
      "https://banner.example/room.svg?phase=bogus",
      "https://banner.example/room.svg?weather=lava",
      "https://banner.example/room.svg?time=99:99",
      "https://banner.example/room.svg?mode=moon",
      "https://banner.example/room.svg?hud=yes",
      "https://banner.example/room.svg?temp=999",
    ];
    for (const url of badUrls) {
      const res = await handleRequest(new Request(url), TEST_ENV, undefined, {
        now: FIXED_NOW,
        fetchImpl: MOCK_WEATHER_FETCH,
        cache: null,
      });
      expect(res.status, url).toBe(400);
    }
  });

  test("serves /status.json and /preview, handles 404 and 405", async () => {
    const status = await handleRequest(new Request("https://banner.example/status.json"), TEST_ENV, undefined, {
      now: FIXED_NOW,
      fetchImpl: MOCK_WEATHER_FETCH,
      cache: null,
    });
    expect(status.status).toBe(200);
    const json = (await status.json()) as {
      location: string;
      phase: string;
      weather: { condition: string; tempC: number };
      solar: { sunrise: string; sunset: string };
    };
    expect(json.location).toBe("Hat Yai, TH");
    expect(json.phase).toBe("golden");
    expect(json.weather.condition).toBe("cloudy");
    expect(json.weather.tempC).toBe(28.6);
    expect(json.solar.sunrise).toMatch(/^\d{2}:\d{2}$/);
    expect(json.solar.sunset).toMatch(/^\d{2}:\d{2}$/);

    const preview = await handleRequest(new Request("https://banner.example/preview"), TEST_ENV, undefined, {
      now: FIXED_NOW,
      fetchImpl: MOCK_WEATHER_FETCH,
      cache: null,
    });
    expect(preview.status).toBe(200);
    expect(await preview.text()).toContain("clytie0x Dynamic Banner Preview");

    const notFound = await handleRequest(new Request("https://banner.example/nope"), TEST_ENV, undefined, {
      now: FIXED_NOW,
      fetchImpl: MOCK_WEATHER_FETCH,
      cache: null,
    });
    expect(notFound.status).toBe(404);

    const notAllowed = await handleRequest(
      new Request("https://banner.example/room.svg", { method: "POST" }),
      TEST_ENV,
      undefined,
      { now: FIXED_NOW, fetchImpl: MOCK_WEATHER_FETCH, cache: null },
    );
    expect(notAllowed.status).toBe(405);
    expect(notAllowed.headers.get("Allow")).toBe("GET, HEAD");
  });
});
