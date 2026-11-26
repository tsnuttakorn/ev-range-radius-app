import { DrivingMode, MapCoordinates, RangeBoundarySource } from '../types/ev';
import { RangeCalculator } from './RangeCalculator';
import { haversineDistanceKm } from './StationGenerator';

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

export interface RouteData {
  coordinates: MapCoordinates[];
  distanceKm: number;
  /** Real road driving duration in minutes from Google Directions or OSRM (when available). */
  durationMinutes?: number;
}

export interface MultiLegRouteData {
  legs: RouteData[];
  totalDistanceKm: number;
  totalDurationMinutes?: number;
}

export interface RangeBoundariesResult {
  safePolygon: MapCoordinates[];
  maxPolygon: MapCoordinates[];
  source: RangeBoundarySource;
}

const ORS_MAX_RANGE_KM = 120;
const ORS_ISOCHRONES_URL = 'https://api.openrouteservice.org/v2/isochrones/driving-car';
const EARTH_RADIUS_KM = 6371;
// 32 compass bearings (every 11.25°) × 3 concentric rings + 1 origin = 97 coordinates
// Fits inside OSRM Table API's 100-coordinate limit in ONE single HTTP call (~1.0s).
// Ring 1 is capped near ~38 km so coastal cities (e.g. Bangkok -> Bang Pu at 29 km) always catch
// the true inner shoreline instead of jumping over a bay into open water.
const RADIAL_BEARINGS_COUNT = 32;
const RADIAL_RING_FRACTIONS = [0.22, 0.54, 0.82] as const;
const RING1_MAX_KM = 38;

let orsPermanentlyUnavailable = false;

/** Point at `distanceKm` along `bearingRad` from `center`. */
export function destinationPoint(
  center: MapCoordinates,
  bearingRad: number,
  distanceKm: number
): MapCoordinates {
  const latRad = (center.latitude * Math.PI) / 180;
  const lngRad = (center.longitude * Math.PI) / 180;
  const distRatio = distanceKm / EARTH_RADIUS_KM;

  const destLatRad = Math.asin(
    Math.sin(latRad) * Math.cos(distRatio) + Math.cos(latRad) * Math.sin(distRatio) * Math.cos(bearingRad)
  );
  const destLngRad =
    lngRad +
    Math.atan2(
      Math.sin(bearingRad) * Math.sin(distRatio) * Math.cos(latRad),
      Math.cos(distRatio) - Math.sin(latRad) * Math.sin(destLatRad)
    );

  return { latitude: (destLatRad * 180) / Math.PI, longitude: (destLngRad * 180) / Math.PI };
}

/** Initial forward bearing in radians [0, 2π) from `from` to `to`. */
export function bearingBetweenRad(from: MapCoordinates, to: MapCoordinates): number {
  const lat1 = (from.latitude * Math.PI) / 180;
  const lat2 = (to.latitude * Math.PI) / 180;
  const dLon = ((to.longitude - from.longitude) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI);
}

/** Smallest signed angular difference in radians (-π, π]. */
function angularDiffRad(a: number, b: number): number {
  let diff = (b - a + Math.PI) % (2 * Math.PI);
  if (diff < 0) diff += 2 * Math.PI;
  return diff - Math.PI;
}

/**
 * Closed-loop Chaikin corner-cutting smoothing (kept exported for backwards compatibility).
 */
export function smoothClosedPolygon(points: MapCoordinates[], iterations: number = 2): MapCoordinates[] {
  if (points.length < 3 || iterations <= 0) return points;

  let current = points;
  for (let iter = 0; iter < iterations; iter++) {
    const next: MapCoordinates[] = [];
    const n = current.length;
    for (let i = 0; i < n; i++) {
      const p0 = current[i];
      const p1 = current[(i + 1) % n];
      next.push({
        latitude: 0.75 * p0.latitude + 0.25 * p1.latitude,
        longitude: 0.75 * p0.longitude + 0.25 * p1.longitude,
      });
      next.push({
        latitude: 0.25 * p0.latitude + 0.75 * p1.latitude,
        longitude: 0.25 * p0.longitude + 0.75 * p1.longitude,
      });
    }
    current = next;
  }
  return current;
}

/**
 * Non-shrinking closed Catmull-Rom radial spline interpolation around `center`.
 * Passes EXACTLY through every measured real-road vertex (never shrinking the range radius
 * inward like Chaikin subdivision) and clamps spline overshoot near sharp coastlines/bays.
 */
export function interpolateClosedRadialSpline(
  center: MapCoordinates,
  bearingsRad: number[],
  radiiKm: number[],
  subdivisions: number = 3
): MapCoordinates[] {
  const n = bearingsRad.length;
  if (n < 3 || radiiKm.length !== n) return [];

  const result: MapCoordinates[] = [];
  const stepBearing = (2 * Math.PI) / n;

  for (let i = 0; i < n; i++) {
    const r0 = radiiKm[(i - 1 + n) % n];
    const r1 = radiiKm[i];
    const r2 = radiiKm[(i + 1) % n];
    const r3 = radiiKm[(i + 2) % n];
    const b1 = bearingsRad[i];

    const segMin = Math.min(r1, r2);
    const segMax = Math.max(r1, r2);
    // Tight anti-overshoot clamp so sharp coastline drops never bow out over water
    const lowerBound = segMin * 0.97;
    const upperBound = segMax * 1.015;

    for (let s = 0; s < subdivisions; s++) {
      const t = s / subdivisions;
      let r: number;
      if (s === 0) {
        r = r1;
      } else {
        const t2 = t * t;
        const t3 = t2 * t;
        // Standard Catmull-Rom in polar radius r(bearing)
        const catmull =
          0.5 *
          (2 * r1 +
            (-r0 + r2) * t +
            (2 * r0 - 5 * r1 + 4 * r2 - r3) * t2 +
            (-r0 + 3 * r1 - 3 * r2 + r3) * t3);
        r = Math.max(lowerBound, Math.min(upperBound, catmull));
      }
      const bearing = b1 + stepBearing * t;
      result.push(destinationPoint(center, bearing, Math.max(0.2, r)));
    }
  }

  return result;
}

/**
 * Decodes a Google Maps encoded polyline string into an array of MapCoordinates.
 */
export function decodePolyline(encoded: string): MapCoordinates[] {
  const points: MapCoordinates[] = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({
      latitude: lat / 1e5,
      longitude: lng / 1e5,
    });
  }
  return points;
}

/**
 * Lightweight perpendicular-distance simplification (Douglas-Peucker) that keeps every highway
 * curve and exit ramp accurate to `toleranceKm` (~20m) while preventing 15,000-vertex MapKit lag.
 */
function simplifyPolyline(points: MapCoordinates[], toleranceKm: number = 0.02): MapCoordinates[] {
  if (points.length <= 1500) return points;

  const cosLat = Math.cos((points[Math.floor(points.length / 2)].latitude * Math.PI) / 180);
  const kx = 111.32 * cosLat;
  const ky = 110.574;
  const tolSq = toleranceKm * toleranceKm;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end <= start + 1) continue;

    const a = points[start];
    const b = points[end];
    const dx = (b.longitude - a.longitude) * kx;
    const dy = (b.latitude - a.latitude) * ky;
    const segLenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const p = points[i];
      const px = (p.longitude - a.longitude) * kx;
      const py = (p.latitude - a.latitude) * ky;
      let t = segLenSq > 1e-12 ? (px * dx + py * dy) / segLenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = px - t * dx;
      const ey = py - t * dy;
      const distSq = ex * ex + ey * ey;
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: MapCoordinates[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

/**
 * Extracts high-resolution road coordinates for a single Google Directions leg by stitching
 * all `leg.steps[].polyline.points` (follows every highway bend and exit ramp instead of
 * Google's simplified overview chord), then simplifies gently to ~20m precision for 60fps MapKit.
 */
function extractGoogleLegCoordinates(leg: any): MapCoordinates[] {
  const steps: any[] = Array.isArray(leg?.steps) ? leg.steps : [];
  const coords: MapCoordinates[] = [];

  for (const step of steps) {
    const encoded = step?.polyline?.points;
    if (!encoded) continue;
    const decoded = decodePolyline(encoded);
    for (let i = 0; i < decoded.length; i++) {
      const pt = decoded[i];
      if (coords.length > 0) {
        const last = coords[coords.length - 1];
        if (Math.abs(last.latitude - pt.latitude) < 1e-6 && Math.abs(last.longitude - pt.longitude) < 1e-6) {
          continue;
        }
      }
      coords.push(pt);
    }
  }

  return simplifyPolyline(coords, 0.02);
}

/**
 * Fetches real street routing geometry and road distance between two points using
 * Google Directions full step-level polylines (preferred) or OSRM full geometry (fallback).
 */
export async function fetchRealRoute(
  start: MapCoordinates,
  end: MapCoordinates
): Promise<RouteData | null> {
  const apiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;

  if (apiKey && apiKey !== 'YOUR_GOOGLE_MAPS_API_KEY_HERE') {
    const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${start.latitude},${start.longitude}&destination=${end.latitude},${end.longitude}&key=${apiKey}`;
    try {
      const response = await fetchWithTimeout(url, {}, 6000);
      if (!response.ok) {
        throw new Error(`Google Directions HTTP error: ${response.status}`);
      }
      const data = await response.json();
      if (data.status === 'OK' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const legs: any[] = Array.isArray(route.legs) ? route.legs : [];
        const stepCoords: MapCoordinates[] = [];
        for (const leg of legs) {
          const legPts = extractGoogleLegCoordinates(leg);
          for (const pt of legPts) {
            if (stepCoords.length > 0) {
              const last = stepCoords[stepCoords.length - 1];
              if (Math.abs(last.latitude - pt.latitude) < 1e-6 && Math.abs(last.longitude - pt.longitude) < 1e-6) {
                continue;
              }
            }
            stepCoords.push(pt);
          }
        }
        const encodedOverview = route.overview_polyline?.points;
        const coords = stepCoords.length >= 2 ? stepCoords : encodedOverview ? decodePolyline(encodedOverview) : [];
        const distanceKm =
          legs.reduce((sum: number, leg: any) => sum + (leg.distance?.value ?? 0), 0) / 1000;
        const durationSec = legs.reduce(
          (sum: number, leg: any) =>
            sum + (leg.duration_in_traffic?.value ?? leg.duration?.value ?? 0),
          0
        );

        return {
          coordinates: coords,
          distanceKm,
          durationMinutes: durationSec > 0 ? durationSec / 60 : undefined,
        };
      }
    } catch (error) {
      console.warn('[RouteService] Google Directions failed, falling back to OSRM:', error);
    }
  }

  // Fallback to OSRM
  const url = `https://router.project-osrm.org/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson`;

  try {
    const response = await fetchWithTimeout(url, {}, 6000);
    if (!response.ok) {
      throw new Error(`OSRM HTTP error: ${response.status}`);
    }
    const data = await response.json();
    if (!data.routes || data.routes.length === 0) {
      return null;
    }
    const route = data.routes[0];
    const coords = route.geometry.coordinates.map((coord: [number, number]) => ({
      latitude: coord[1],
      longitude: coord[0],
    }));
    return {
      coordinates: coords,
      distanceKm: route.distance / 1000,
      durationMinutes: typeof route.duration === 'number' && route.duration > 0 ? route.duration / 60 : undefined,
    };
  } catch (error) {
    console.warn('[RouteService] Failed to fetch OSRM driving route:', error);
    return null;
  }
}

/**
 * Fetches exact road-following per-leg route geometry for a multi-stop EV trip
 * (`origin -> waypoint[0] -> ... -> waypoint[n-1] -> destination`) in ONE single HTTP call.
 * Eliminates straight-line jumps to off-highway charging stops and gives exact per-leg distances.
 */
export async function fetchRealRouteWithWaypoints(
  origin: MapCoordinates,
  destination: MapCoordinates,
  waypoints: MapCoordinates[]
): Promise<MultiLegRouteData | null> {
  if (waypoints.length === 0) {
    const single = await fetchRealRoute(origin, destination);
    if (!single) return null;
    return {
      legs: [single],
      totalDistanceKm: single.distanceKm,
      totalDurationMinutes: single.durationMinutes,
    };
  }

  const apiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (apiKey && apiKey !== 'YOUR_GOOGLE_MAPS_API_KEY_HERE') {
    const wpParam = waypoints.map((w) => `${w.latitude},${w.longitude}`).join('|');
    const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${origin.latitude},${origin.longitude}&destination=${destination.latitude},${destination.longitude}&waypoints=${encodeURIComponent(wpParam)}&key=${apiKey}`;

    try {
      const response = await fetchWithTimeout(url, {}, 7000);
      if (!response.ok) {
        throw new Error(`Google Directions waypoints HTTP error: ${response.status}`);
      }
      const data = await response.json();
      if (data.status === 'OK' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const rawLegs: any[] = Array.isArray(route.legs) ? route.legs : [];
        if (rawLegs.length === waypoints.length + 1) {
          const legs: RouteData[] = rawLegs.map((leg) => {
            const durSec = leg.duration_in_traffic?.value ?? leg.duration?.value ?? 0;
            return {
              coordinates: extractGoogleLegCoordinates(leg),
              distanceKm: (leg.distance?.value ?? 0) / 1000,
              durationMinutes: durSec > 0 ? durSec / 60 : undefined,
            };
          });
          if (legs.every((l) => l.coordinates.length >= 2 && l.distanceKm >= 0)) {
            const totalDistanceKm = legs.reduce((s, l) => s + l.distanceKm, 0);
            const hasAllDurations = legs.every((l) => typeof l.durationMinutes === 'number');
            const totalDurationMinutes = hasAllDurations
              ? legs.reduce((s, l) => s + (l.durationMinutes ?? 0), 0)
              : undefined;
            return { legs, totalDistanceKm, totalDurationMinutes };
          }
        }
      }
    } catch (error) {
      console.warn('[RouteService] Google Directions waypoints failed, falling back to OSRM:', error);
    }
  }

  // Fallback to OSRM multi-point route with per-leg steps geometry
  const allPts = [origin, ...waypoints, destination];
  const coordList = allPts.map((p) => `${p.longitude},${p.latitude}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coordList}?overview=false&steps=true&geometries=geojson`;

  try {
    const response = await fetchWithTimeout(url, {}, 7000);
    if (!response.ok) return null;
    const data = await response.json();
    const route = data?.routes?.[0];
    const rawLegs: any[] = Array.isArray(route?.legs) ? route.legs : [];
    if (rawLegs.length !== waypoints.length + 1) return null;

    const legs: RouteData[] = rawLegs.map((leg) => {
      const coords: MapCoordinates[] = [];
      const steps: any[] = Array.isArray(leg.steps) ? leg.steps : [];
      for (const step of steps) {
        const pts: [number, number][] = step?.geometry?.coordinates || [];
        for (const [lon, lat] of pts) {
          if (coords.length > 0) {
            const last = coords[coords.length - 1];
            if (Math.abs(last.latitude - lat) < 1e-6 && Math.abs(last.longitude - lon) < 1e-6) continue;
          }
          coords.push({ latitude: lat, longitude: lon });
        }
      }
      return {
        coordinates: coords,
        distanceKm: (leg.distance ?? 0) / 1000,
        durationMinutes: typeof leg.duration === 'number' && leg.duration > 0 ? leg.duration / 60 : undefined,
      };
    });

    if (legs.every((l) => l.coordinates.length >= 2)) {
      const hasAllDurations = legs.every((l) => typeof l.durationMinutes === 'number');
      return {
        legs,
        totalDistanceKm: legs.reduce((s, l) => s + l.distanceKm, 0),
        totalDurationMinutes: hasAllDurations
          ? legs.reduce((s, l) => s + (l.durationMinutes ?? 0), 0)
          : undefined,
      };
    }
    return null;
  } catch (error) {
    console.warn('[RouteService] OSRM waypoints route failed:', error);
    return null;
  }
}

// ============================================================================
// 3-Tier Road-Network Range Radius / Isochrone Engine
// ============================================================================

export interface RadialProbeSample {
  /** Requested straight-line probe distance from center (km). */
  requestedKm: number;
  /** Actual OSRM driving road distance (km), or null if unreachable. */
  roadKm: number | null;
  /** Distance from requested coordinate to the nearest OSRM road node (km). */
  snapOffsetKm: number;
  /** Pure straight-line distance from center to the snapped road node (km). */
  snappedStraightKm: number;
  /** Projection of snapped road node along the exact ray bearing (km). */
  projectedAlongRayKm: number;
  /** Angular deviation between ray bearing and snapped road node (degrees). */
  angularOffsetDeg: number;
  /** Exact snapped road coordinate returned by OSRM (used to lock coastal vertices onto real shoreline roads). */
  snappedPoint?: MapCoordinates;
}

export interface CoastalBridgePoint {
  point: MapCoordinates;
  roadKm: number;
  straightKm: number;
}

export interface RadialRaySample {
  bearingRad: number;
  /** Modern multi-ring probe samples (3 concentric rings). */
  samples?: RadialProbeSample[];
  /** Legacy 2-ring fields kept optional for backwards-compatible callers/tests. */
  r1StraightKm?: number;
  r1RoadKm?: number | null;
  r1SnapOffsetKm?: number;
  r1SnappedStraightKm?: number;
  r2StraightKm?: number;
  r2RoadKm?: number | null;
  r2SnapOffsetKm?: number;
  r2SnappedStraightKm?: number;
}

interface CachedRadialProfile {
  center: MapCoordinates;
  probeMaxKm: number;
  rays: RadialRaySample[];
  /** Optional OSRM-snapped coastal ray vertices keyed by ray index `i` (eliminates ocean overshoot). */
  snappedRayVertices?: Record<number, CoastalBridgePoint>;
  /** Optional OSRM-snapped shoreline bridges keyed by edge start ray index `i` (edge i -> i+1). */
  coastalBridges?: Record<number, CoastalBridgePoint[]>;
  fetchedAt: number;
}

let cachedRadialProfile: CachedRadialProfile | null = null;
const RADIAL_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** Clears the in-memory radial road cache (primarily for deterministic unit testing). */
export function clearRangeBoundaryCache(): void {
  cachedRadialProfile = null;
  orsPermanentlyUnavailable = false;
}

function isSampleWaterClamped(s: RadialProbeSample): boolean {
  if (s.roadKm === null) return false;
  return s.snapOffsetKm > Math.max(6, s.requestedKm * 0.14) || s.angularOffsetDeg > 12;
}

function normalizeRaySamples(ray: RadialRaySample): RadialProbeSample[] {
  if (Array.isArray(ray.samples) && ray.samples.length > 0) {
    return [...ray.samples].sort((a, b) => a.requestedKm - b.requestedKm);
  }
  const legacy: RadialProbeSample[] = [];
  if (typeof ray.r1StraightKm === 'number') {
    const snapped = ray.r1SnappedStraightKm ?? ray.r1StraightKm;
    legacy.push({
      requestedKm: ray.r1StraightKm,
      roadKm: ray.r1RoadKm ?? null,
      snapOffsetKm: ray.r1SnapOffsetKm ?? 0,
      snappedStraightKm: snapped,
      projectedAlongRayKm: snapped,
      angularOffsetDeg: 0,
    });
  }
  if (typeof ray.r2StraightKm === 'number') {
    const snapped = ray.r2SnappedStraightKm ?? ray.r2StraightKm;
    legacy.push({
      requestedKm: ray.r2StraightKm,
      roadKm: ray.r2RoadKm ?? null,
      snapOffsetKm: ray.r2SnapOffsetKm ?? 0,
      snappedStraightKm: snapped,
      projectedAlongRayKm: snapped,
      angularOffsetDeg: 0,
    });
  }
  return legacy.sort((a, b) => a.requestedKm - b.requestedKm);
}

/**
 * Solves the reachable straight-line radius along a single compass ray given real OSRM
 * road-distance probes at concentric rings. Uses actual snapped road coordinates (never
 * raw unsnapped probe offsets) and strictly clamps rays that fall into open water (e.g.,
 * Gulf of Thailand) or sideways-snapped borders/mountains.
 */
export function solveRayDistanceKm(ray: RadialRaySample, targetRangeKm: number): number {
  if (targetRangeKm <= 0) return 0;

  const fallbackKm = targetRangeKm * 0.8;
  const minClampKm = Math.min(targetRangeKm * 0.12, 1.5);
  const maxClampKm = targetRangeKm * 0.96;
  const clamp = (km: number) => Math.max(minClampKm, Math.min(maxClampKm, km));

  const samples = normalizeRaySamples(ray).filter((s) => s.roadKm !== null && s.roadKm > 0.2);
  if (samples.length === 0) {
    return clamp(fallbackKm);
  }

  const landSamples = samples.filter((s) => !isSampleWaterClamped(s));
  const waterSamples = samples.filter((s) => isSampleWaterClamped(s));

  // Case A: Pure open water / barrier along the entire ray (e.g. due south into Gulf of Thailand).
  // Use the innermost water-clamped probe so we stop right at the real shoreline instead of
  // projecting a distant sideways snap (e.g. Hua Hin / Sattahip) out into the middle of the sea!
  if (landSamples.length === 0) {
    const coast = waterSamples[0];
    const coastDist = Math.min(coast.requestedKm, Math.max(1, coast.projectedAlongRayKm));
    const coastRoad = coast.roadKm!;
    if (targetRangeKm >= coastRoad) {
      return clamp(coastDist);
    }
    return clamp(coastDist * (targetRangeKm / coastRoad));
  }

  // Build ordered monotonic (straightDistKm, roadKm) control points from clean land samples.
  // Always use projectedAlongRayKm (where OSRM actually measured the road distance to!).
  const controlPts: Array<{ straightKm: number; roadKm: number }> = [{ straightKm: 0, roadKm: 0 }];

  // If an inner probe hit a bay (water) before a peninsula land probe (e.g. Upper Gulf -> Pattaya),
  // keep the inner shoreline as a lower-range control point if its road distance is strictly smaller.
  const firstLand = landSamples[0];
  const innerWater = waterSamples.find((w) => w.requestedKm < firstLand.requestedKm);
  if (innerWater && innerWater.roadKm! < firstLand.roadKm! - 1) {
    const innerCoast = Math.min(innerWater.requestedKm, Math.max(1, innerWater.projectedAlongRayKm));
    if (innerCoast < firstLand.projectedAlongRayKm) {
      controlPts.push({ straightKm: innerCoast, roadKm: innerWater.roadKm! });
    }
  }

  for (const land of landSamples) {
    const prev = controlPts[controlPts.length - 1];
    const dist = Math.min(land.requestedKm * 1.05, Math.max(prev.straightKm + 0.5, land.projectedAlongRayKm));
    if (land.roadKm! > prev.roadKm + 0.5) {
      controlPts.push({ straightKm: dist, roadKm: land.roadKm! });
    }
  }

  // Check if an outer probe BEYOND our farthest land probe hit water/border — cap ray there.
  const lastLand = landSamples[landSamples.length - 1];
  const outerWater = waterSamples.find((w) => w.requestedKm > lastLand.requestedKm);
  const lastCtrl = controlPts[controlPts.length - 1];

  if (outerWater) {
    // If the outer water probe snapped sideways (> 8°) to a different distant coast (e.g. Rayong -> Koh Chang),
    // don't let its sideways projection extend far out into the sea past the last verified land probe.
    const rawOuterCoast = Math.min(
      outerWater.requestedKm,
      Math.max(lastCtrl.straightKm, outerWater.projectedAlongRayKm)
    );
    const outerCoast =
      outerWater.angularOffsetDeg > 8
        ? Math.min(rawOuterCoast, lastCtrl.straightKm + 12)
        : rawOuterCoast;

    if (outerWater.roadKm! > lastCtrl.roadKm + 0.5 && outerCoast > lastCtrl.straightKm + 0.5) {
      controlPts.push({ straightKm: outerCoast, roadKm: outerWater.roadKm! });
    }
    // Cap maximum straight-line reach at the outer shoreline/barrier
    const maxLandReach = Math.max(lastCtrl.straightKm, outerCoast);
    if (targetRangeKm >= controlPts[controlPts.length - 1].roadKm) {
      return clamp(maxLandReach);
    }
  }

  // Exact piecewise-linear interpolation along measured road control points
  for (let i = 0; i < controlPts.length - 1; i++) {
    const p0 = controlPts[i];
    const p1 = controlPts[i + 1];
    if (targetRangeKm <= p1.roadKm) {
      const span = Math.max(0.1, p1.roadKm - p0.roadKm);
      const frac = (targetRangeKm - p0.roadKm) / span;
      return clamp(p0.straightKm + frac * (p1.straightKm - p0.straightKm));
    }
  }

  // Gentle extrapolation beyond the outermost clean land probe using measured outer slope
  const pPrev = controlPts[controlPts.length - 2];
  const pLast = controlPts[controlPts.length - 1];
  const outerSlope = Math.max(
    0.45,
    Math.min(0.9, (pLast.straightKm - pPrev.straightKm) / Math.max(0.5, pLast.roadKm - pPrev.roadKm))
  );
  const extrapolated = pLast.straightKm + (targetRangeKm - pLast.roadKm) * outerSlope;
  return clamp(extrapolated);
}

function rayHasWaterClamp(ray: RadialRaySample): boolean {
  return normalizeRaySamples(ray).some((s) => isSampleWaterClamped(s));
}

function solveRayVertex(center: MapCoordinates, ray: RadialRaySample, targetRangeKm: number): MapCoordinates {
  const samples = normalizeRaySamples(ray).filter((s) => s.roadKm !== null && s.roadKm > 0.2);
  const landSamples = samples.filter((s) => !isSampleWaterClamped(s));
  const waterSamples = samples.filter((s) => isSampleWaterClamped(s));

  // For pure-sea rays reaching the shoreline, lock directly onto the OSRM-snapped shoreline road!
  if (landSamples.length === 0 && waterSamples.length > 0) {
    const coast = waterSamples[0];
    if (coast.snappedPoint && targetRangeKm >= coast.roadKm! && coast.angularOffsetDeg <= 12) {
      return coast.snappedPoint;
    }
  }

  return destinationPoint(center, ray.bearingRad, solveRayDistanceKm(ray, targetRangeKm));
}

/**
 * Reconstructs a smooth, coastline-hugging road-accurate polygon for any `targetRangeKm`
 * from a probed OSRM radial profile (splicing cached shoreline bridges across bays/gulfs
 * so edges hug real coastal roads instead of cutting diagonally across the sea).
 */
export function buildPolygonFromRadialProfile(
  center: MapCoordinates,
  profile: CachedRadialProfile,
  targetRangeKm: number
): MapCoordinates[] {
  const n = profile.rays.length;
  if (targetRangeKm <= 0 || n < 3) return [];

  const bearings = profile.rays.map((ray) => ray.bearingRad);
  const radii = profile.rays.map((ray) => solveRayDistanceKm(ray, targetRangeKm));
  const bridges = profile.coastalBridges;

  // Pure inland location (no coastal bridges): fast non-shrinking Catmull-Rom spline
  const snappedRays = profile.snappedRayVertices;
  if ((!bridges || Object.keys(bridges).length === 0) && (!snappedRays || Object.keys(snappedRays).length === 0)) {
    return interpolateClosedRadialSpline(center, bearings, radii, 3);
  }

  const vertices = profile.rays.map((ray, i) => {
    const snappedV = snappedRays?.[i];
    if (snappedV) {
      if (snappedV.roadKm <= targetRangeKm * 1.04) {
        return snappedV.point;
      }
      // Target range is shorter than the outer shoreline vertex (e.g. Safe Range vs Max Range):
      // scale along the snapped land bearing instead of reverting to an unsnapped ocean bearing!
      const snappedBearing = bearingBetweenRad(center, snappedV.point);
      const scaledDist = Math.max(1, snappedV.straightKm * (targetRangeKm / snappedV.roadKm));
      return destinationPoint(center, snappedBearing, scaledDist);
    }
    return solveRayVertex(center, ray, targetRangeKm);
  });
  const result: MapCoordinates[] = [];
  const stepBearing = (2 * Math.PI) / n;
  const pushUnique = (pt: MapCoordinates, minDistKm: number = 1.8) => {
    if (result.length === 0 || haversineDistanceKm(result[result.length - 1], pt) >= minDistKm) {
      result.push(pt);
    }
  };

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const bridge = bridges?.[i];

    if (bridge && bridge.length > 0) {
      const startPt = vertices[i];
      const endPt = vertices[j];
      const maxEdgeRadiusKm = Math.max(radii[i], radii[j]) * 1.06;

      pushUnique(startPt, 0.5);

      for (const wp of bridge) {
        if (wp.roadKm > targetRangeKm * 1.04) continue;
        if (wp.straightKm > maxEdgeRadiusKm) continue;
        if (haversineDistanceKm(wp.point, startPt) < 2.2) continue;
        if (haversineDistanceKm(wp.point, endPt) < 2.2) continue;
        // Skip tiny backward zig-zags on parallel coastal segments
        const prev = result[result.length - 1];
        if (
          prev &&
          haversineDistanceKm(prev, endPt) < haversineDistanceKm(wp.point, endPt) - 18 &&
          Math.abs(radii[j] - radii[i]) <= 25
        ) {
          continue;
        }
        pushUnique(wp.point, 2.2);
      }
    } else {
      // Normal land edge: smooth 3-subdivision non-shrinking Catmull-Rom polar curve
      const r0 = radii[(i - 1 + n) % n];
      const r1 = radii[i];
      const r2 = radii[j];
      const r3 = radii[(i + 2) % n];
      const b1 = bearings[i];
      const segMin = Math.min(r1, r2) * 0.97;
      const segMax = Math.max(r1, r2) * 1.015;

      pushUnique(vertices[i], 0.5);
      for (let s = 1; s < 3; s++) {
        const t = s / 3;
        const t2 = t * t;
        const t3 = t2 * t;
        const catmull =
          0.5 *
          (2 * r1 +
            (-r0 + r2) * t +
            (2 * r0 - 5 * r1 + 4 * r2 - r3) * t2 +
            (-r0 + 3 * r1 - 3 * r2 + r3) * t3);
        const r = Math.max(segMin, Math.min(segMax, catmull));
        pushUnique(destinationPoint(center, b1 + stepBearing * t, Math.max(0.2, r)), 0.5);
      }
    }
  }

  return result;
}

function canReuseRadialCache(center: MapCoordinates, maxRangeKm: number): boolean {
  if (!cachedRadialProfile) return false;
  const now = Date.now();
  return (
    now - cachedRadialProfile.fetchedAt < RADIAL_CACHE_TTL_MS &&
    haversineDistanceKm(cachedRadialProfile.center, center) < 2.5 &&
    maxRangeKm <= cachedRadialProfile.probeMaxKm * 1.2 &&
    maxRangeKm >= cachedRadialProfile.probeMaxKm * 0.25
  );
}

/**
 * Synchronously computes road-accurate polygons when a valid OSRM radial profile is already
 * cached for `center` — makes slider drags instant (0 ms lag).
 */
export function getCachedRangeBoundaryPolygons(
  center: MapCoordinates,
  safeRangeKm: number,
  maxRangeKm: number
): RangeBoundariesResult | null {
  if (maxRangeKm <= 0 || !canReuseRadialCache(center, maxRangeKm) || !cachedRadialProfile) {
    return null;
  }
  return {
    safePolygon: safeRangeKm > 0 ? buildPolygonFromRadialProfile(center, cachedRadialProfile, safeRangeKm) : [],
    maxPolygon: buildPolygonFromRadialProfile(center, cachedRadialProfile, maxRangeKm),
    source: 'OSRM',
  };
}

/**
 * Probes OSRM's free Table API across 32 compass bearings × 3 concentric rings (96 destinations)
 * in ONE single HTTP call to learn the real road network & coastline shape around `center`.
 */
async function fetchOsrmRadialProfile(
  center: MapCoordinates,
  probeMaxKm: number
): Promise<CachedRadialProfile | null> {
  const effectiveMaxKm = Math.max(20, probeMaxKm);
  const ringDistances = [
    Math.min(RING1_MAX_KM, effectiveMaxKm * RADIAL_RING_FRACTIONS[0]),
    effectiveMaxKm * RADIAL_RING_FRACTIONS[1],
    effectiveMaxKm * RADIAL_RING_FRACTIONS[2],
  ];

  const bearings: number[] = [];
  const probeCoords: MapCoordinates[] = [];

  for (let i = 0; i < RADIAL_BEARINGS_COUNT; i++) {
    const bearingRad = (i * 2 * Math.PI) / RADIAL_BEARINGS_COUNT;
    bearings.push(bearingRad);
    for (const rKm of ringDistances) {
      probeCoords.push(destinationPoint(center, bearingRad, rKm));
    }
  }

  const coordParts = [
    `${center.longitude.toFixed(5)},${center.latitude.toFixed(5)}`,
    ...probeCoords.map((p) => `${p.longitude.toFixed(5)},${p.latitude.toFixed(5)}`),
  ];
  const url = `https://router.project-osrm.org/table/v1/driving/${coordParts.join(';')}?sources=0&annotations=distance`;

  try {
    const response = await fetchWithTimeout(url, {}, 6500);
    if (!response.ok) return null;

    const data = await response.json();
    if (data.code !== 'Ok' || !Array.isArray(data.distances?.[0]) || !Array.isArray(data.destinations)) {
      return null;
    }

    const row: Array<number | null> = data.distances[0];
    const dests: Array<{ location?: [number, number]; distance?: number }> = data.destinations;
    const ringsPerRay = ringDistances.length;

    const rays: RadialRaySample[] = [];
    let validRayCount = 0;

    for (let i = 0; i < RADIAL_BEARINGS_COUNT; i++) {
      const bearingRad = bearings[i];
      const samples: RadialProbeSample[] = [];
      let rayHasValid = false;

      for (let rIdx = 0; rIdx < ringsPerRay; rIdx++) {
        const destIdx = 1 + i * ringsPerRay + rIdx;
        const requestedKm = ringDistances[rIdx];
        const rawDist = row[destIdx];
        const dest = dests[destIdx];

        const roadKm = typeof rawDist === 'number' && rawDist > 0 ? rawDist / 1000 : null;
        if (roadKm !== null) rayHasValid = true;

        const snapped = dest?.location ? { latitude: dest.location[1], longitude: dest.location[0] } : null;
        const snappedStraightKm = snapped ? haversineDistanceKm(center, snapped) : requestedKm;
        const angDiff = snapped ? angularDiffRad(bearingRad, bearingBetweenRad(center, snapped)) : 0;
        const projectedAlongRayKm = Math.max(0, snappedStraightKm * Math.cos(angDiff));

        samples.push({
          requestedKm,
          roadKm,
          snapOffsetKm: typeof dest?.distance === 'number' ? dest.distance / 1000 : 0,
          snappedStraightKm,
          projectedAlongRayKm,
          angularOffsetDeg: (Math.abs(angDiff) * 180) / Math.PI,
          snappedPoint: snapped ?? undefined,
        });
      }

      if (rayHasValid) validRayCount++;
      rays.push({ bearingRad, samples });
    }

    if (validRayCount < RADIAL_BEARINGS_COUNT / 2) return null;

    // Pass 2 (Coastal / Bay Refinement): when any ray hits water (e.g. Gulf of Thailand, Andaman Sea),
    // snap coastal ray endpoints onto real shoreline roads AND trace shoreline bridges across sea-crossing
    // edges in ONE extra OSRM Table call (~0.6s).
    const { coastalBridges, snappedRayVertices } = await fetchCoastalBridges(center, rays, effectiveMaxKm);

    const profile: CachedRadialProfile = {
      center,
      probeMaxKm: effectiveMaxKm,
      rays,
      snappedRayVertices,
      coastalBridges,
      fetchedAt: Date.now(),
    };
    cachedRadialProfile = profile;
    return profile;
  } catch (error) {
    console.warn('[RouteService] OSRM radial isochrone probe failed:', error);
    return null;
  }
}

/**
 * Pass 2 OSRM Table probe: snaps every water-clamped ray vertex onto real shoreline roads AND
 * samples shoreline-hugging L-bend curves across every coastal/bay edge `(i -> i+1)` so OSRM snaps
 * sea probes onto real coastal roads (e.g. Rayong -> Pattaya -> Chon Buri -> Bang Pu -> Samut Sakhon
 * -> Samut Songkhram -> Cha-am -> Hua Hin). Runs in ONE single HTTP call (~0.6s) and skips completely
 * (0 extra calls) for inland cities.
 */
async function fetchCoastalBridges(
  center: MapCoordinates,
  rays: RadialRaySample[],
  probeMaxKm: number
): Promise<{
  coastalBridges: Record<number, CoastalBridgePoint[]>;
  snappedRayVertices: Record<number, CoastalBridgePoint>;
}> {
  const n = rays.length;
  const radii = rays.map((r) => solveRayDistanceKm(r, probeMaxKm));
  const vertices = rays.map((r) => solveRayVertex(center, r, probeMaxKm));
  const hasWater = rays.map((r) => rayHasWaterClamp(r));
  const stepAngle = (2 * Math.PI) / n;

  interface EdgeJob {
    edgeIdx: number;
    nextIdx: number;
    edgeLenKm: number;
    rStart: number;
    rEnd: number;
    bStart: number;
    bEnd: number;
    probes: MapCoordinates[];
  }

  const jobs: EdgeJob[] = [];
  const waterRayIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (hasWater[i]) waterRayIndices.push(i);
    const j = (i + 1) % n;
    if (!hasWater[i] && !hasWater[j]) continue;
    const edgeLenKm = haversineDistanceKm(vertices[i], vertices[j]);
    const radialJumpKm = Math.abs(radii[j] - radii[i]);
    if (edgeLenKm <= 18 && radialJumpKm <= 20) continue;

    jobs.push({
      edgeIdx: i,
      nextIdx: j,
      edgeLenKm,
      rStart: radii[i],
      rEnd: radii[j],
      bStart: rays[i].bearingRad,
      bEnd: rays[i].bearingRad + stepAngle,
      probes: [],
    });
  }

  if (jobs.length === 0 && waterRayIndices.length === 0) {
    return { coastalBridges: {}, snappedRayVertices: {} };
  }

  // Reserve slots for snapping the water-clamped ray vertices themselves, then distribute remaining
  // slots (up to 94 total destinations) across all coastal edges proportionally by length.
  const flatProbes: MapCoordinates[] = [];
  const rayVertexSlots: Array<{ rayIdx: number; flatIdx: number }> = [];
  for (const rayIdx of waterRayIndices) {
    rayVertexSlots.push({ rayIdx, flatIdx: flatProbes.length });
    flatProbes.push(vertices[rayIdx]);
  }

  const MAX_BRIDGE_PROBES = Math.max(24, 94 - flatProbes.length);
  const totalLen = jobs.reduce((s, job) => s + Math.max(job.edgeLenKm, Math.abs(job.rEnd - job.rStart)), 0);
  const jobRanges: Array<{ job: EdgeJob; startIdx: number; count: number }> = [];

  for (const job of jobs) {
    const weight = Math.max(job.edgeLenKm, Math.abs(job.rEnd - job.rStart)) / Math.max(1, totalLen);
    const budget = Math.max(4, Math.min(18, Math.round(weight * MAX_BRIDGE_PROBES)));
    const probes: MapCoordinates[] = [];
    const deltaR = job.rEnd - job.rStart;

    if (deltaR < -25) {
      // Bay Drop (e.g., Sattahip/Rayong -> Bang Pu): walk inward along the land side hugging
      // the inner shoreline (curving gently toward land neighbor), then sweep across the bay head.
      const radialCount = Math.max(3, Math.round(budget * 0.75));
      const sweepCount = Math.max(1, budget - radialCount);
      const rMin = Math.max(job.rEnd + 6, job.rStart * 0.22);

      for (let k = 1; k <= radialCount; k++) {
        const u = k / (radialCount + 1);
        const r = job.rStart * 0.96 - u * (job.rStart * 0.96 - rMin);
        // Curve gently toward the land-side neighbor to catch inner bay corners (e.g. Chon Buri)
        const b = job.bStart - 0.85 * stepAngle * Math.sin(Math.PI * u);
        probes.push(destinationPoint(center, b, r));
      }
      for (let k = 1; k <= sweepCount; k++) {
        const u = k / (sweepCount + 1);
        const b = job.bStart + u * stepAngle;
        probes.push(destinationPoint(center, b, job.rEnd + 8));
      }
    } else if (deltaR > 25) {
      // Bay Rise (e.g., Bang Pu -> Hua Hin): sweep across the bay head first, then walk outward
      // hugging the western shoreline (curving gently toward land neighbor to catch Samut Songkhram).
      const sweepCount = Math.max(1, Math.round(budget * 0.25));
      const radialCount = Math.max(3, budget - sweepCount);
      const rMin = Math.max(job.rStart + 6, job.rEnd * 0.22);

      for (let k = 1; k <= sweepCount; k++) {
        const u = k / (sweepCount + 1);
        const b = job.bStart + u * stepAngle;
        probes.push(destinationPoint(center, b, job.rStart + 8));
      }
      for (let k = 1; k <= radialCount; k++) {
        const u = k / (radialCount + 1);
        const r = rMin + u * (job.rEnd * 0.96 - rMin);
        const b = job.bEnd + 0.85 * stepAngle * Math.sin(Math.PI * u);
        probes.push(destinationPoint(center, b, r));
      }
    } else {
      // Parallel coastline edge (e.g., Rayong south coast): probe slightly seaward along the arc
      // so OSRM snaps cleanly back onto the outer shoreline road.
      for (let k = 1; k <= budget; k++) {
        const u = k / (budget + 1);
        const b = job.bStart + u * stepAngle;
        const r = (job.rStart + u * (job.rEnd - job.rStart)) * 1.04;
        probes.push(destinationPoint(center, b, r));
      }
    }

    const startIdx = flatProbes.length;
    flatProbes.push(...probes);
    jobRanges.push({ job, startIdx, count: probes.length });
  }

  if (flatProbes.length === 0) return { coastalBridges: {}, snappedRayVertices: {} };

  const coordParts = [
    `${center.longitude.toFixed(5)},${center.latitude.toFixed(5)}`,
    ...flatProbes.map((p) => `${p.longitude.toFixed(5)},${p.latitude.toFixed(5)}`),
  ];
  const url = `https://router.project-osrm.org/table/v1/driving/${coordParts.join(';')}?sources=0&annotations=distance`;

  try {
    const response = await fetchWithTimeout(url, {}, 6500);
    if (!response.ok) return { coastalBridges: {}, snappedRayVertices: {} };

    const data = await response.json();
    if (data.code !== 'Ok' || !Array.isArray(data.distances?.[0]) || !Array.isArray(data.destinations)) {
      return { coastalBridges: {}, snappedRayVertices: {} };
    }

    const row: Array<number | null> = data.distances[0];
    const dests: Array<{ location?: [number, number]; distance?: number }> = data.destinations;
    const snappedRayVertices: Record<number, CoastalBridgePoint> = {};
    const coastalBridges: Record<number, CoastalBridgePoint[]> = {};

    // Snap any coastal ray vertex that fell into water (> 2 km off a road) onto its exact shoreline road
    for (const { rayIdx, flatIdx } of rayVertexSlots) {
      const idx = 1 + flatIdx;
      const rawDist = row[idx];
      const dest = dests[idx];
      if (typeof rawDist !== 'number' || rawDist <= 0 || !dest?.location) continue;
      const snapKm = typeof dest.distance === 'number' ? dest.distance / 1000 : 0;
      if (snapKm < 2.0) continue; // Already cleanly on a real land road!
      const pt: MapCoordinates = { latitude: dest.location[1], longitude: dest.location[0] };
      const angDev = Math.abs(angularDiffRad(rays[rayIdx].bearingRad, bearingBetweenRad(center, pt)));
      if (angDev <= (22 * Math.PI) / 180) {
        snappedRayVertices[rayIdx] = {
          point: pt,
          roadKm: rawDist / 1000,
          straightKm: haversineDistanceKm(center, pt),
        };
      }
    }

    for (const { job, startIdx, count } of jobRanges) {
      const points: CoastalBridgePoint[] = [];
      const sectorMid = (job.bStart + job.bEnd) / 2;
      const maxSectorDevRad = (34 * Math.PI) / 180;

      for (let k = 0; k < count; k++) {
        const idx = 1 + startIdx + k;
        const rawDist = row[idx];
        const dest = dests[idx];
        if (typeof rawDist !== 'number' || rawDist <= 0 || !dest?.location) continue;

        const pt: MapCoordinates = { latitude: dest.location[1], longitude: dest.location[0] };
        const ptBearing = bearingBetweenRad(center, pt);
        if (Math.abs(angularDiffRad(sectorMid, ptBearing)) > maxSectorDevRad) continue;

        const straightKm = haversineDistanceKm(center, pt);
        if (points.length > 0 && haversineDistanceKm(points[points.length - 1].point, pt) < 2.0) {
          continue;
        }
        points.push({ point: pt, roadKm: rawDist / 1000, straightKm });
      }

      if (points.length > 0) {
        coastalBridges[job.edgeIdx] = points;
      }
    }

    return { coastalBridges, snappedRayVertices };
  } catch (error) {
    console.warn('[RouteService] Coastal bridge pass skipped:', error);
    return { coastalBridges: {}, snappedRayVertices: {} };
  }
}

/**
 * Fetches exact street-level distance isochrones from OpenRouteService for ranges <= 120 km
 * (automatically skipped for the session if the configured key/endpoint returns 401/403/410).
 */
async function fetchOrsIsochronePair(
  center: MapCoordinates,
  safeRangeKm: number,
  maxRangeKm: number
): Promise<{ safePolygon: MapCoordinates[]; maxPolygon: MapCoordinates[] } | null> {
  if (orsPermanentlyUnavailable) return null;
  const apiKey = process.env.EXPO_PUBLIC_ORS_API_KEY;
  if (!apiKey || apiKey === 'YOUR_ORS_API_KEY_HERE') return null;
  if (maxRangeKm <= 0 || maxRangeKm > ORS_MAX_RANGE_KM) return null;

  const rangesMeters: number[] = [];
  if (safeRangeKm > 0 && Math.abs(maxRangeKm - safeRangeKm) > 1) {
    rangesMeters.push(Math.round(safeRangeKm * 1000));
  }
  rangesMeters.push(Math.round(maxRangeKm * 1000));

  try {
    const response = await fetchWithTimeout(
      ORS_ISOCHRONES_URL,
      {
        method: 'POST',
        headers: {
          Authorization: apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          locations: [[center.longitude, center.latitude]],
          range: rangesMeters,
          range_type: 'distance',
          smoothing: 8,
        }),
      },
      5000
    );
    if (!response.ok) {
      if (response.status === 401 || response.status === 403 || response.status === 410) {
        orsPermanentlyUnavailable = true;
      }
      return null;
    }

    const data = await response.json();
    const features: any[] = Array.isArray(data?.features) ? data.features : [];
    if (features.length === 0) return null;

    const extractRing = (geometry: any): MapCoordinates[] => {
      if (!geometry) return [];
      let ring: [number, number][] | undefined;
      if (geometry.type === 'Polygon') {
        ring = geometry.coordinates?.[0];
      } else if (geometry.type === 'MultiPolygon') {
        ring = [...geometry.coordinates]
          .map((polygon: [number, number][][]) => polygon[0])
          .sort((a: [number, number][], b: [number, number][]) => b.length - a.length)[0];
      }
      return Array.isArray(ring) ? ring.map(([lon, lat]) => ({ latitude: lat, longitude: lon })) : [];
    };

    const sorted = [...features].sort(
      (a, b) => (a?.properties?.value ?? 0) - (b?.properties?.value ?? 0)
    );

    if (sorted.length >= 2) {
      const safePolygon = extractRing(sorted[0]?.geometry);
      const maxPolygon = extractRing(sorted[sorted.length - 1]?.geometry);
      if (safePolygon.length >= 3 && maxPolygon.length >= 3) {
        return { safePolygon, maxPolygon };
      }
    } else if (sorted.length === 1) {
      const maxPolygon = extractRing(sorted[0]?.geometry);
      if (maxPolygon.length >= 3) {
        return {
          safePolygon: safeRangeKm > 0 ? maxPolygon : [],
          maxPolygon,
        };
      }
    }
    return null;
  } catch (error) {
    console.warn('[RouteService] ORS isochrone fetch failed:', error);
    return null;
  }
}

/**
 * Computes BOTH the safe-range and max-range drivable boundary polygons using a 3-tier
 * real-road-network hierarchy:
 *   1. OpenRouteService exact street-level isochrone (when active & range <= 120 km)
 *   2. OSRM 32-bearing × 3-ring real-road radial probing with angular coastline clamping,
 *      non-shrinking Catmull-Rom spline, and instant in-memory cache on slider drags
 *   3. Clean driving-mode-aware offline circuity circle when offline
 */
export async function fetchRangeBoundaryPolygons(
  center: MapCoordinates,
  safeRangeKm: number,
  maxRangeKm: number,
  drivingMode: DrivingMode = 'MIXED'
): Promise<RangeBoundariesResult> {
  if (maxRangeKm <= 0) {
    return { safePolygon: [], maxPolygon: [], source: 'OFFLINE' };
  }

  // Tier 1: Exact ORS street-level isochrone for <= 120 km when available
  if (maxRangeKm <= ORS_MAX_RANGE_KM) {
    const orsResult = await fetchOrsIsochronePair(center, safeRangeKm, maxRangeKm);
    if (orsResult) {
      return { ...orsResult, source: 'ORS' };
    }
  }

  // Tier 2: OSRM 32-bearing × 3-ring real-road radial probing (instant on cached slider drags!)
  const cached = getCachedRangeBoundaryPolygons(center, safeRangeKm, maxRangeKm);
  if (cached) {
    return cached;
  }

  const profile = await fetchOsrmRadialProfile(center, maxRangeKm);
  if (profile) {
    return {
      safePolygon: safeRangeKm > 0 ? buildPolygonFromRadialProfile(center, profile, safeRangeKm) : [],
      maxPolygon: buildPolygonFromRadialProfile(center, profile, maxRangeKm),
      source: 'OSRM',
    };
  }

  // Tier 3: Clean mode-aware offline fallback
  return {
    safePolygon: safeRangeKm > 0 ? RangeCalculator.generateRoadRangePolygon(center, safeRangeKm, 72, drivingMode) : [],
    maxPolygon: RangeCalculator.generateRoadRangePolygon(center, maxRangeKm, 72, drivingMode),
    source: 'OFFLINE',
  };
}

/**
 * Backwards-compatible single-range isochrone helper.
 */
export async function fetchIsochronePolygon(
  center: MapCoordinates,
  rangeKm: number
): Promise<MapCoordinates[] | null> {
  if (rangeKm <= 0) return null;
  const result = await fetchRangeBoundaryPolygons(center, rangeKm, rangeKm, 'MIXED');
  return result.source === 'OFFLINE' ? null : result.maxPolygon;
}

/**
 * Searches for coordinates by text input using OpenStreetMap's Nominatim geocoding engine.
 */
export async function searchLocations(query: string): Promise<any[]> {
  if (!query || query.trim().length < 2) return [];
  const trimmed = query.trim();
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(trimmed)}&format=json&limit=6&addressdetails=1`;

  try {
    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          'User-Agent': 'EV-Range-Trip-Planner/2.0',
          'Accept-Language': 'th,en',
        },
      },
      5500
    );
    if (!response.ok) {
      throw new Error(`Geocoding HTTP error: ${response.status}`);
    }
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.warn('[RouteService] Nominatim geocoding failed:', error);
    return [];
  }
}
