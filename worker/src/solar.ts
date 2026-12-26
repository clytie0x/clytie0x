import type { Phase, ScheduleMode, SolarSchedule } from "./types.ts";

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const DAY_START_MIN = 11 * 60; // 11:00 local time
const DAWN_LEAD_MIN = 15; // civil dawn (~-2 deg elevation)
const GOLDEN_LEAD_MIN = 95; // ~1.5h before sunset
const DUSK_TRAIL_MIN = 20; // twilight after sunset

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function norm360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function norm1440(min: number): number {
  return ((min % 1440) + 1440) % 1440;
}

export function formatMinutes(min: number): string {
  const wrapped = norm1440(Math.round(min));
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

interface SolarElements {
  declDeg: number;
  eqTimeMin: number;
}

function solarElementsAtJd(jd: number): SolarElements {
  const t = (jd - 2451545.0) / 36525.0;
  const l0 = norm360(280.46646 + t * (36000.76983 + 0.0003032 * t));
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);

  const c =
    Math.sin(m * DEG) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m * DEG) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * m * DEG) * 0.000289;

  const trueLong = l0 + c;
  const omega = 125.04 - 1934.136 * t;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG);

  const eps0 =
    23 +
    (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * DEG);

  const declDeg =
    Math.asin(clamp(Math.sin(eps * DEG) * Math.sin(lambda * DEG), -1, 1)) * RAD;

  const y = Math.tan((eps / 2) * DEG) ** 2;
  const eqTimeMin =
    4 *
    RAD *
    (y * Math.sin(2 * l0 * DEG) -
      2 * e * Math.sin(m * DEG) +
      4 * e * y * Math.sin(m * DEG) * Math.cos(2 * l0 * DEG) -
      0.5 * y * y * Math.sin(4 * l0 * DEG) -
      1.25 * e * e * Math.sin(2 * m * DEG));

  return { declDeg, eqTimeMin };
}

function jdFromUtcMs(ms: number): number {
  return ms / 86400000 + 2440587.5;
}

export function fixedPhaseForMinute(minuteOfDay: number): Phase {
  const m = norm1440(Math.floor(minuteOfDay));
  if (m >= 6 * 60 && m < 11 * 60) return "morning";
  if (m >= 11 * 60 && m < 16 * 60 + 30) return "day";
  if (m >= 16 * 60 + 30 && m < 19 * 60) return "golden";
  return "night";
}

export function computeSolarSchedule(
  date: Date,
  lat: number,
  lon: number,
  utcOffsetMinutes: number,
  mode: ScheduleMode = "solar",
): SolarSchedule {
  const localMs = date.getTime() + utcOffsetMinutes * 60000;
  const localDate = new Date(localMs);
  const year = localDate.getUTCFullYear();
  const month = localDate.getUTCMonth() + 1;
  const day = localDate.getUTCDate();
  const hour = localDate.getUTCHours();
  const minute = localDate.getUTCMinutes();
  const second = localDate.getUTCSeconds();
  const minuteOfDay = hour * 60 + minute;
  const hhmm = formatMinutes(minuteOfDay);

  // Instantaneous solar elevation at `date`.
  const nowEls = solarElementsAtJd(jdFromUtcMs(date.getTime()));
  const utcMinutes =
    date.getUTCHours() * 60 + date.getUTCMinutes() + second / 60;
  const trueSolarTime = norm1440(utcMinutes + nowEls.eqTimeMin + 4 * lon);
  const hourAngle =
    trueSolarTime / 4 < 0 ? trueSolarTime / 4 + 180 : trueSolarTime / 4 - 180;
  const cosZenith =
    Math.sin(lat * DEG) * Math.sin(nowEls.declDeg * DEG) +
    Math.cos(lat * DEG) *
      Math.cos(nowEls.declDeg * DEG) *
      Math.cos(hourAngle * DEG);
  const elevationDeg = 90 - Math.acos(clamp(cosZenith, -1, 1)) * RAD;

  // Sunrise & sunset computed at local solar noon for the local calendar date.
  const localNoonUtcMs =
    Date.UTC(year, month - 1, day, 12, 0, 0) - utcOffsetMinutes * 60000;
  const noonEls = solarElementsAtJd(jdFromUtcMs(localNoonUtcMs));
  const cosHa =
    Math.cos(90.833 * DEG) / (Math.cos(lat * DEG) * Math.cos(noonEls.declDeg * DEG)) -
    Math.tan(lat * DEG) * Math.tan(noonEls.declDeg * DEG);
  const haDeg = Math.acos(clamp(cosHa, -1, 1)) * RAD;
  const solarNoonMin = 720 - 4 * lon - noonEls.eqTimeMin + utcOffsetMinutes;

  const sunriseMin = Math.round(solarNoonMin - 4 * haDeg);
  const sunsetMin = Math.round(solarNoonMin + 4 * haDeg);

  let morningStartMin: number;
  let goldenStartMin: number;
  let nightStartMin: number;
  let phase: Phase;

  if (mode === "fixed") {
    morningStartMin = 6 * 60;
    goldenStartMin = 16 * 60 + 30;
    nightStartMin = 19 * 60;
    phase = fixedPhaseForMinute(minuteOfDay);
  } else {
    morningStartMin = sunriseMin - DAWN_LEAD_MIN;
    goldenStartMin = sunsetMin - GOLDEN_LEAD_MIN;
    nightStartMin = sunsetMin + DUSK_TRAIL_MIN;
    if (minuteOfDay >= morningStartMin && minuteOfDay < DAY_START_MIN) {
      phase = "morning";
    } else if (minuteOfDay >= DAY_START_MIN && minuteOfDay < goldenStartMin) {
      phase = "day";
    } else if (minuteOfDay >= goldenStartMin && minuteOfDay < nightStartMin) {
      phase = "golden";
    } else {
      phase = "night";
    }
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    minuteOfDay,
    hhmm,
    elevationDeg: Math.round(elevationDeg * 10) / 10,
    sunriseMin,
    sunsetMin,
    morningStartMin,
    goldenStartMin,
    nightStartMin,
    phase,
    mode,
  };
}
