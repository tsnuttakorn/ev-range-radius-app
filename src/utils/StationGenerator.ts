import { MapCoordinates } from '../types/ev';

export interface ChargingStation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  type: 'AC' | 'DC';
  powerKW: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE';
  distanceKm: number;
  address?: string;
  operator?: string;
  phone?: string;
  slots?: number;
  /** True when every connector this station reports is Tesla's proprietary plug (NACS/Tesla
   * Supercharger) with no CCS/CHAdeMO/Type 2 alternative present at the same location. */
  isTeslaOnly?: boolean;
  /** True for a station synthesized by `generateMockStations` rather than sourced from a real
   * charging-station database (OCM/OSM/Google). */
  isSimulated?: boolean;
}

export type RoadSide = 'LEFT' | 'RIGHT' | 'ON_ROUTE';

export interface PolylineProjection {
  /** Distance from start of the polyline to the projected foot, in km (normalized to totalRouteKm when provided). */
  distanceAlongKm: number;
  /** Pure spherical perpendicular distance from the polyline to the point, in km. */
  perpendicularKm: number;
  /** Index of the starting vertex of the closest segment. */
  segmentIndex: number;
  /** Fractional position [0, 1] along segment [segmentIndex, segmentIndex + 1]. */
  segmentFraction: number;
  /** Closest point lying on the polyline itself. */
  projectedPoint: MapCoordinates;
  /**
   * Which side of the travel direction vector this point lies on:
   * - LEFT: same carriageway / easy left pull-in in Thailand (left-hand traffic, zero U-turn)
   * - RIGHT: opposite carriageway in Thailand (typically requires a U-turn on divided highways)
   * - ON_ROUTE: within ~20m of the road centerline (e.g. highway service area / median)
   */
  roadSide: RoadSide;
}

/**
 * Best-effort Tesla-only detection from free-text station info.
 * A station only counts as Tesla-only when the text mentions Tesla/NACS AND mentions no
 * open standard (CCS, CHAdeMO, Type 2, Combo, J1772, GB/T).
 */
export function inferIsTeslaOnly(text: string): boolean {
  const t = text.toLowerCase();
  const mentionsTesla = /\btesla\b|\bnacs\b/.test(t);
  const mentionsOpenConnector = /ccs|chademo|type\s*2|type2|combo|j1772|gb\/?t/.test(t);
  return mentionsTesla && !mentionsOpenConnector;
}

/** Whether a vehicle (by its display name or brand) is a Tesla. */
export function isTeslaVehicle(modelName: string): boolean {
  return /tesla/i.test(modelName);
}

/**
 * Pure great-circle (Haversine) straight-line distance in kilometers between two coordinates,
 * with NO road-circuity multiplier. Use this for measuring already-routed polylines,
 * perpendicular detours, and station deduplication.
 */
export function haversineDistanceKm(c1: MapCoordinates, c2: MapCoordinates): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((c2.latitude - c1.latitude) * Math.PI) / 180;
  const dLng = ((c2.longitude - c1.longitude) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((c1.latitude * Math.PI) / 180) *
      Math.cos((c2.latitude * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/** Standard road-network circuity factor (average real driving distance vs straight-line). */
export const ROAD_CIRCUITY_FACTOR = 1.24;

/**
 * Calculates the estimated real-world driving road distance in kilometers between two raw GPS
 * coordinates (straight-line Haversine × road circuity factor).
 */
export function getDistanceKm(c1: MapCoordinates, c2: MapCoordinates): number {
  return haversineDistanceKm(c1, c2) * ROAD_CIRCUITY_FACTOR;
}

/**
 * Builds a cumulative distance array along a polyline (length === coordinates.length).
 * Uses pure Haversine along segments — never inflating an already-curved road polyline by a
 * circuity factor — and optionally scales smoothly so `cumDist[last] === targetTotalKm`
 * (matching the authoritative distance reported by Google Directions or OSRM).
 */
export function buildCumulativeDistances(
  coordinates: MapCoordinates[],
  targetTotalKm?: number
): number[] {
  if (coordinates.length === 0) return [];
  const raw: number[] = [0];
  let acc = 0;
  for (let i = 0; i < coordinates.length - 1; i++) {
    acc += haversineDistanceKm(coordinates[i], coordinates[i + 1]);
    raw.push(acc);
  }
  if (targetTotalKm && targetTotalKm > 0 && acc > 0) {
    const scale = targetTotalKm / acc;
    return raw.map((d) => d * scale);
  }
  return raw;
}

/**
 * Projects a GPS point orthogonally onto the closest segment of a route polyline.
 * Works accurately on BOTH dense Google/OSRM polylines (thousands of vertices) AND sparse
 * 2-point fallback routes, avoiding vertex-snapping artifacts.
 */
export function projectPointOntoPolyline(
  coordinates: MapCoordinates[],
  point: MapCoordinates,
  cumulativeDistancesKm?: number[]
): PolylineProjection {
  if (coordinates.length === 0) {
    return {
      distanceAlongKm: 0,
      perpendicularKm: 0,
      segmentIndex: 0,
      segmentFraction: 0,
      projectedPoint: point,
      roadSide: 'ON_ROUTE',
    };
  }
  if (coordinates.length === 1) {
    return {
      distanceAlongKm: 0,
      perpendicularKm: haversineDistanceKm(point, coordinates[0]),
      segmentIndex: 0,
      segmentFraction: 0,
      projectedPoint: coordinates[0],
      roadSide: 'ON_ROUTE',
    };
  }

  const cumDist = cumulativeDistancesKm ?? buildCumulativeDistances(coordinates);
  const cosLat = Math.cos((point.latitude * Math.PI) / 180);
  const kx = 111.32 * cosLat;
  const ky = 110.574;

  let bestPerpKm = Infinity;
  let bestAlongKm = 0;
  let bestSegIdx = 0;
  let bestT = 0;
  let bestProj: MapCoordinates = coordinates[0];
  let bestCross = 0;

  for (let i = 0; i < coordinates.length - 1; i++) {
    const a = coordinates[i];
    const b = coordinates[i + 1];
    const ax = (a.longitude - point.longitude) * kx;
    const ay = (a.latitude - point.latitude) * ky;
    const bx = (b.longitude - point.longitude) * kx;
    const by = (b.latitude - point.latitude) * ky;

    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;

    let t = 0;
    if (segLenSq > 1e-12) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / segLenSq));
    }

    const px = ax + t * dx;
    const py = ay + t * dy;
    const approxDistSq = px * px + py * py;

    if (approxDistSq < bestPerpKm * bestPerpKm) {
      const projectedPoint: MapCoordinates = {
        latitude: a.latitude + t * (b.latitude - a.latitude),
        longitude: a.longitude + t * (b.longitude - a.longitude),
      };
      const perpKm = haversineDistanceKm(point, projectedPoint);
      if (perpKm < bestPerpKm) {
        bestPerpKm = perpKm;
        bestSegIdx = i;
        bestT = t;
        bestProj = projectedPoint;
        bestAlongKm = cumDist[i] + t * (cumDist[i + 1] - cumDist[i]);
        // Vector from projected foot P to point S is (-px, -py); segment heading is (dx, dy).
        // 2D cross product (heading x offset): > 0 => LEFT of heading, < 0 => RIGHT of heading.
        bestCross = dx * -py - dy * -px;
      }
    }
  }

  const roadSide: RoadSide =
    bestPerpKm < 0.02 || Math.abs(bestCross) < 1e-9
      ? 'ON_ROUTE'
      : bestCross > 0
      ? 'LEFT'
      : 'RIGHT';

  return {
    distanceAlongKm: bestAlongKm,
    perpendicularKm: bestPerpKm,
    segmentIndex: bestSegIdx,
    segmentFraction: bestT,
    projectedPoint: bestProj,
    roadSide,
  };
}

/**
 * Returns the interpolated coordinate at `targetDistanceKm` along a route polyline.
 */
export function interpolatePointAlongPolyline(
  coordinates: MapCoordinates[],
  cumulativeDistancesKm: number[],
  targetDistanceKm: number
): MapCoordinates {
  if (coordinates.length === 0) return { latitude: 0, longitude: 0 };
  if (coordinates.length === 1 || targetDistanceKm <= 0) return coordinates[0];

  const totalKm = cumulativeDistancesKm[cumulativeDistancesKm.length - 1] ?? 0;
  if (targetDistanceKm >= totalKm) return coordinates[coordinates.length - 1];

  for (let i = 0; i < coordinates.length - 1; i++) {
    const d0 = cumulativeDistancesKm[i];
    const d1 = cumulativeDistancesKm[i + 1];
    if (targetDistanceKm >= d0 && targetDistanceKm <= d1) {
      const span = d1 - d0;
      const ratio = span > 1e-9 ? (targetDistanceKm - d0) / span : 0;
      const p1 = coordinates[i];
      const p2 = coordinates[i + 1];
      return {
        latitude: p1.latitude + (p2.latitude - p1.latitude) * ratio,
        longitude: p1.longitude + (p2.longitude - p1.longitude) * ratio,
      };
    }
  }
  return coordinates[coordinates.length - 1];
}

/**
 * Recomputes each station's `distanceKm` relative to an arbitrary reference point and
 * filters to those within range.
 */
export function withinRadiusOf(
  stations: ChargingStation[],
  point: MapCoordinates,
  maxRadiusKm: number
): ChargingStation[] {
  return stations
    .map((station) => ({
      ...station,
      distanceKm: getDistanceKm(point, { latitude: station.latitude, longitude: station.longitude }),
    }))
    .filter((station) => station.distanceKm <= maxRadiusKm);
}

/**
 * Picks waypoints spaced roughly `intervalKm` apart along a route polyline (always including the
 * start and end), capped at `maxSamples` points. Uses pure Haversine along the route geometry so
 * spacing reflects true polyline distance rather than inflated circuity.
 */
export function samplePointsAlongRoute(
  coordinates: MapCoordinates[],
  intervalKm: number,
  maxSamples: number
): MapCoordinates[] {
  if (coordinates.length === 0 || maxSamples <= 0) return [];
  if (coordinates.length === 1 || maxSamples === 1) return [coordinates[0]];

  const cumDist = buildCumulativeDistances(coordinates);
  const totalKm = cumDist[cumDist.length - 1];
  if (totalKm <= 0) return [coordinates[0]];

  // Compute how many samples fit naturally; ensure even coverage all the way to the destination
  const desiredCount = Math.min(maxSamples, Math.max(2, Math.ceil(totalKm / intervalKm) + 1));
  const stepKm = totalKm / (desiredCount - 1);

  const points: MapCoordinates[] = [coordinates[0]];
  for (let i = 1; i < desiredCount - 1; i++) {
    points.push(interpolatePointAlongPolyline(coordinates, cumDist, i * stepKm));
  }

  const last = coordinates[coordinates.length - 1];
  if (haversineDistanceKm(points[points.length - 1], last) > 0.5) {
    points.push(last);
  }

  return points;
}

/**
 * Deterministically generates mock EV charging stations around a given coordinate.
 * Uses math coordinate offsets so the same pin location always yields the same nearby stations.
 */
export function generateMockStations(center: MapCoordinates, maxRadiusKm: number): ChargingStation[] {
  const stations: ChargingStation[] = [];

  const stationTemplates = [
    { name: 'PEA Volta Supercharger', type: 'DC' as const, powerKW: 120, status: 'AVAILABLE' as const, angle: 30, distFrac: 0.25 },
    { name: 'EA Anywhere Charging Station', type: 'AC' as const, powerKW: 22, status: 'OCCUPIED' as const, angle: 120, distFrac: 0.4 },
    { name: 'Tesla Supercharger V4', type: 'DC' as const, powerKW: 250, status: 'AVAILABLE' as const, angle: 210, distFrac: 0.15, isTeslaOnly: true },
    { name: 'MG Super Charge', type: 'DC' as const, powerKW: 120, status: 'MAINTENANCE' as const, angle: 285, distFrac: 0.6 },
    { name: 'PTT EV Station PluZ', type: 'DC' as const, powerKW: 120, status: 'AVAILABLE' as const, angle: 75, distFrac: 0.55 },
    { name: 'Shell Recharge Hub', type: 'DC' as const, powerKW: 180, status: 'AVAILABLE' as const, angle: 160, distFrac: 0.45 },
    { name: 'Evolt Charging Station', type: 'AC' as const, powerKW: 11, status: 'OCCUPIED' as const, angle: 340, distFrac: 0.35 },
    { name: 'EleX by EGAT Supercharger', type: 'DC' as const, powerKW: 150, status: 'AVAILABLE' as const, angle: 245, distFrac: 0.7 },
  ];

  const earthRadius = 6371;
  const latRad = (center.latitude * Math.PI) / 180;
  const lngRad = (center.longitude * Math.PI) / 180;

  stationTemplates.forEach((template, index) => {
    const targetDistanceKm = (maxRadiusKm / ROAD_CIRCUITY_FACTOR) * template.distFrac;
    const bearingRad = (template.angle * Math.PI) / 180;
    const distRatio = targetDistanceKm / earthRadius;

    const destLatRad = Math.asin(
      Math.sin(latRad) * Math.cos(distRatio) +
        Math.cos(latRad) * Math.sin(distRatio) * Math.cos(bearingRad)
    );
    const destLngRad =
      lngRad +
      Math.atan2(
        Math.sin(bearingRad) * Math.sin(distRatio) * Math.cos(latRad),
        Math.cos(distRatio) - Math.sin(latRad) * Math.sin(destLatRad)
      );

    const latitude = (destLatRad * 180) / Math.PI;
    const longitude = (destLngRad * 180) / Math.PI;

    stations.push({
      id: `station-${index}-${center.latitude.toFixed(4)}-${center.longitude.toFixed(4)}`,
      name: template.name,
      latitude,
      longitude,
      type: template.type,
      powerKW: template.powerKW,
      status: template.status,
      distanceKm: getDistanceKm(center, { latitude, longitude }),
      isTeslaOnly: 'isTeslaOnly' in template ? template.isTeslaOnly : undefined,
      isSimulated: true,
    });
  });

  return stations.filter((station) => station.distanceKm <= maxRadiusKm);
}
