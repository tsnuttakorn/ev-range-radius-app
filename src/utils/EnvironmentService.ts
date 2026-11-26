import { MapCoordinates } from '../types/ev';

export interface WeatherSnapshot {
  temperatureC: number;
  precipitationMm: number;
  windSpeedKmh: number;
  conditionLabel: string;
  rangeMultiplier: number;
  isLive: boolean;
  fetchedAt: number;
}

export interface ElevationProfile {
  totalAscentM: number;
  totalDescentM: number;
  netElevationChangeM: number;
  /** Positive = extra kWh consumed climbing; negative = net regen energy gained downhill. */
  netEnergyDeltaKwh: number;
  isLive: boolean;
}

const WEATHER_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, WeatherSnapshot>();
const elevationCache = new Map<string, ElevationProfile>();

/**
 * Computes an empirical real-world range multiplier from ambient weather:
 * - Hot weather (> 32 °C) with A/C active increases compressor draw
 * - Cold weather (< 15 °C) increases battery internal resistance & cabin heating
 * - Wet roads (precipitation > 0.2 mm) add ~5-7% rolling resistance
 * - Strong winds (> 25 km/h) increase aerodynamic drag
 */
export function computeWeatherRangeMultiplier(
  temperatureC: number,
  precipitationMm: number,
  windSpeedKmh: number,
  airConActive: boolean = true
): number {
  let penalty = 0;

  if (airConActive && temperatureC > 32) {
    penalty += Math.min(0.08, ((temperatureC - 32) / 3) * 0.015);
  } else if (temperatureC < 15) {
    penalty += Math.min(0.14, ((15 - temperatureC) / 5) * 0.035);
  }

  if (precipitationMm >= 2.0) {
    penalty += 0.07;
  } else if (precipitationMm >= 0.2) {
    penalty += 0.045;
  }

  if (windSpeedKmh >= 35) {
    penalty += 0.05;
  } else if (windSpeedKmh >= 22) {
    penalty += 0.025;
  }

  return Math.max(0.75, Math.min(1.03, Number((1 - penalty).toFixed(3))));
}

/**
 * Estimates net propulsion energy delta (kWh) from sampled elevation points (m),
 * factoring ~85% drivetrain climbing efficiency and ~58% downhill regen recovery.
 */
export function computeElevationEnergyDeltaKwh(
  elevationsM: number[],
  vehicleMassKg: number = 1900
): { totalAscentM: number; totalDescentM: number; netElevationChangeM: number; netEnergyDeltaKwh: number } {
  if (elevationsM.length < 2) {
    return { totalAscentM: 0, totalDescentM: 0, netElevationChangeM: 0, netEnergyDeltaKwh: 0 };
  }

  let totalAscentM = 0;
  let totalDescentM = 0;

  for (let i = 1; i < elevationsM.length; i++) {
    const diff = elevationsM[i] - elevationsM[i - 1];
    // Ignore tiny GPS/DEM jitter < 2m
    if (diff > 2) totalAscentM += diff;
    else if (diff < -2) totalDescentM += Math.abs(diff);
  }

  const netElevationChangeM = elevationsM[elevationsM.length - 1] - elevationsM[0];
  const g = 9.81;
  const kwhPerMeter = (vehicleMassKg * g) / 3_600_000;
  const climbKwh = (totalAscentM * kwhPerMeter) / 0.85;
  const regenKwh = totalDescentM * kwhPerMeter * 0.58;

  return {
    totalAscentM: Math.round(totalAscentM),
    totalDescentM: Math.round(totalDescentM),
    netElevationChangeM: Math.round(netElevationChangeM),
    netEnergyDeltaKwh: Number((climbKwh - regenKwh).toFixed(2)),
  };
}

function describeWeather(tempC: number, precipMm: number, windKmh: number): string {
  if (precipMm >= 0.2) return 'Wet Road';
  if (windKmh >= 30) return 'Windy';
  if (tempC >= 35) return 'Hot';
  if (tempC <= 18) return 'Cool';
  return 'Clear';
}

export async function fetchLiveWeather(
  coords: MapCoordinates,
  airConActive: boolean = true
): Promise<WeatherSnapshot> {
  const cellKey = `${coords.latitude.toFixed(1)},${coords.longitude.toFixed(1)},${airConActive ? 1 : 0}`;
  const cached = weatherCache.get(cellKey);
  if (cached && Date.now() - cached.fetchedAt < WEATHER_TTL_MS) {
    return cached;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${coords.latitude.toFixed(4)}` +
      `&longitude=${coords.longitude.toFixed(4)}&current=temperature_2m,precipitation,wind_speed_10m`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Weather HTTP ${res.status}`);
    const data = await res.json();
    const cur = data?.current;
    const tempC = typeof cur?.temperature_2m === 'number' ? cur.temperature_2m : 32;
    const precipMm = typeof cur?.precipitation === 'number' ? cur.precipitation : 0;
    const windKmh = typeof cur?.wind_speed_10m === 'number' ? cur.wind_speed_10m : 8;

    const snapshot: WeatherSnapshot = {
      temperatureC: Math.round(tempC),
      precipitationMm: precipMm,
      windSpeedKmh: Math.round(windKmh),
      conditionLabel: describeWeather(tempC, precipMm, windKmh),
      rangeMultiplier: computeWeatherRangeMultiplier(tempC, precipMm, windKmh, airConActive),
      isLive: true,
      fetchedAt: Date.now(),
    };
    weatherCache.set(cellKey, snapshot);
    return snapshot;
  } catch {
    return {
      temperatureC: 32,
      precipitationMm: 0,
      windSpeedKmh: 8,
      conditionLabel: 'Standard',
      rangeMultiplier: 1,
      isLive: false,
      fetchedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRouteElevationProfile(
  polyline: MapCoordinates[],
  vehicleMassKg: number = 1900
): Promise<ElevationProfile | null> {
  if (!polyline || polyline.length < 2) return null;

  // Sample up to 16 evenly spaced points along the route
  const maxSamples = 16;
  const sampled: MapCoordinates[] = [];
  if (polyline.length <= maxSamples) {
    sampled.push(...polyline);
  } else {
    for (let i = 0; i < maxSamples; i++) {
      const idx = Math.round((i / (maxSamples - 1)) * (polyline.length - 1));
      sampled.push(polyline[idx]);
    }
  }

  const key = sampled.map((p) => `${p.latitude.toFixed(2)},${p.longitude.toFixed(2)}`).join('|');
  const cached = elevationCache.get(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const lats = sampled.map((p) => p.latitude.toFixed(4)).join(',');
    const lngs = sampled.map((p) => p.longitude.toFixed(4)).join(',');
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Elevation HTTP ${res.status}`);
    const data = await res.json();
    const elevations: number[] = Array.isArray(data?.elevation) ? data.elevation : [];
    if (elevations.length < 2) return null;

    const computed = computeElevationEnergyDeltaKwh(elevations, vehicleMassKg);
    const profile: ElevationProfile = { ...computed, isLive: true };
    elevationCache.set(key, profile);
    return profile;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
