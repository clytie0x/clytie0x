export type Phase = "morning" | "day" | "golden" | "night";
export type ScheduleMode = "solar" | "fixed";
export type WeatherCondition = "clear" | "cloudy" | "drizzle" | "rain" | "storm";

export const PHASES: readonly Phase[] = ["morning", "day", "golden", "night"];
export const WEATHER_CONDITIONS: readonly WeatherCondition[] = [
  "clear",
  "cloudy",
  "drizzle",
  "rain",
  "storm",
];

export interface Env {
  DEFAULT_LAT?: string;
  DEFAULT_LON?: string;
  DEFAULT_LOCATION?: string;
  UTC_OFFSET_MINUTES?: string;
  WEATHER_CACHE_SECONDS?: string;
}

export interface SolarSchedule {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  minuteOfDay: number;
  hhmm: string;
  elevationDeg: number;
  sunriseMin: number;
  sunsetMin: number;
  morningStartMin: number;
  goldenStartMin: number;
  nightStartMin: number;
  phase: Phase;
  mode: ScheduleMode;
}

export interface WeatherState {
  condition: WeatherCondition;
  tempC: number | null;
  weatherCode: number | null;
  cloudCover: number | null;
  degraded: boolean;
}
