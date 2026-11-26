import { MapCoordinates } from '../types/ev';
import { ChargingStation } from './StationGenerator';
import { matchStationProvider } from '../constants/chargingProviders';

export interface MapViewportRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export interface VisibleMapStation {
  station: ChargingStation;
  /** Number of stations represented by this marker (1 = standalone pin, >1 = spatial cluster). */
  clusterCount: number;
  isPreferred: boolean;
  isPinned: boolean;
  hasPreferredInCluster: boolean;
  maxClusterPowerKW: number;
  /** Compact brand monogram (e.g. "PluZ", "PEA", "EleX") resolved once per visible pin. */
  providerBadge?: string;
  /** Signature brand hex color for seamless branded map pins. */
  providerColor?: string;
}

export interface SelectVisibleStationsOptions {
  preferredProviders?: string[];
  strictPreferredProviders?: boolean;
  pinnedStationIds?: ReadonlySet<string>;
  maxMarkersZoomedOut?: number;
  maxMarkersZoomedIn?: number;
}

export const DEFAULT_MAX_MARKERS_ZOOMED_OUT = 60;
export const DEFAULT_MAX_MARKERS_ZOOMED_IN = 85;
export const MAX_STORED_STATIONS = 600;

const ZOOMED_IN_DELTA_THRESHOLD = 0.12;
const VIEWPORT_PAN_MARGIN_MULTIPLIER = 0.75; // 0.5 half-viewport + 0.25 pan buffer

interface ClusterBucket {
  station: ChargingStation;
  score: number;
  isPreferred: boolean;
  clusterCount: number;
  hasPreferredInCluster: boolean;
  maxClusterPowerKW: number;
  distSqToCenter: number;
  providerBadge?: string;
  providerColor?: string;
}

function scoreStation(station: ChargingStation, isPreferred: boolean): number {
  let score = 0;
  if (isPreferred) score += 1000;
  if (station.type === 'DC') {
    score += 300 + Math.min(station.powerKW || 50, 350);
  } else {
    score += Math.min(station.powerKW || 22, 50);
  }
  if (station.status === 'AVAILABLE') score += 50;
  if (!station.isSimulated) score += 25;
  score += Math.min(station.slots ?? 1, 20);
  return score;
}

/**
 * Viewport-culls and spatially clusters charging stations so the native MapView renders
 * at most 60–85 lightweight pins regardless of how many stations (500–2,000+) are cached
 * nationwide. Runs in O(N) time (< 2 ms for 2,000 stations) to keep iOS MapKit responsive.
 */
export function selectVisibleMapStations(
  stations: ChargingStation[],
  region: MapViewportRegion,
  options: SelectVisibleStationsOptions = {}
): VisibleMapStation[] {
  if (!stations || stations.length === 0) return [];

  const preferredProviders = options.preferredProviders ?? [];
  const preferredSet = preferredProviders.length > 0 ? new Set(preferredProviders) : null;
  const strictPreferred = Boolean(options.strictPreferredProviders && preferredSet);
  const pinnedIds = options.pinnedStationIds;

  const safeLatDelta = Math.max(Math.abs(region.latitudeDelta) || 0.2, 0.005);
  const safeLngDelta = Math.max(Math.abs(region.longitudeDelta) || 0.2, 0.005);
  const isZoomedIn = safeLatDelta < ZOOMED_IN_DELTA_THRESHOLD;

  const maxMarkers = isZoomedIn
    ? options.maxMarkersZoomedIn ?? DEFAULT_MAX_MARKERS_ZOOMED_IN
    : options.maxMarkersZoomedOut ?? DEFAULT_MAX_MARKERS_ZOOMED_OUT;

  const halfLat = safeLatDelta * VIEWPORT_PAN_MARGIN_MULTIPLIER;
  const halfLng = safeLngDelta * VIEWPORT_PAN_MARGIN_MULTIPLIER;
  const minLat = region.latitude - halfLat;
  const maxLat = region.latitude + halfLat;
  const minLng = region.longitude - halfLng;
  const maxLng = region.longitude + halfLng;

  // Spatial grid cell size scales with zoom so pins never stack into solid overlapping blobs
  const gridDivisions = isZoomedIn ? 12 : 9;
  const cellLat = Math.max(safeLatDelta / gridDivisions, 0.0025);
  const cellLng = Math.max(safeLngDelta / gridDivisions, 0.0025);

  const pinnedItems: VisibleMapStation[] = [];
  const buckets = new Map<string, ClusterBucket>();

  for (let i = 0; i < stations.length; i++) {
    const station = stations[i];
    const isPinned = Boolean(pinnedIds && pinnedIds.has(station.id));

    // Fast O(1) numeric viewport reject BEFORE regex provider matching
    if (
      !isPinned &&
      (station.latitude < minLat ||
        station.latitude > maxLat ||
        station.longitude < minLng ||
        station.longitude > maxLng)
    ) {
      continue;
    }

    // Resolve Thailand provider brand ONCE for both preferred matching and branded map pins
    const matchedProvider = matchStationProvider(station);
    const isPreferred = Boolean(preferredSet && matchedProvider && preferredSet.has(matchedProvider.id));

    if (strictPreferred && !isPreferred && !isPinned) {
      continue;
    }

    if (isPinned) {
      pinnedItems.push({
        station,
        clusterCount: 1,
        isPreferred,
        isPinned: true,
        hasPreferredInCluster: isPreferred,
        maxClusterPowerKW: station.powerKW,
        providerBadge: matchedProvider?.badgeText,
        providerColor: matchedProvider?.color,
      });
      continue;
    }

    const gx = Math.floor(station.latitude / cellLat);
    const gy = Math.floor(station.longitude / cellLng);
    const key = `${gx}_${gy}`;

    const score = scoreStation(station, isPreferred);
    const dLat = station.latitude - region.latitude;
    const dLng = station.longitude - region.longitude;
    const distSq = dLat * dLat + dLng * dLng;

    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        station,
        score,
        isPreferred,
        clusterCount: 1,
        hasPreferredInCluster: isPreferred,
        maxClusterPowerKW: station.powerKW,
        distSqToCenter: distSq,
        providerBadge: matchedProvider?.badgeText,
        providerColor: matchedProvider?.color,
      });
    } else {
      existing.clusterCount += 1;
      if (isPreferred) existing.hasPreferredInCluster = true;
      if (station.powerKW > existing.maxClusterPowerKW) {
        existing.maxClusterPowerKW = station.powerKW;
      }
      if (score > existing.score || (score === existing.score && distSq < existing.distSqToCenter)) {
        existing.station = station;
        existing.score = score;
        existing.isPreferred = isPreferred;
        existing.distSqToCenter = distSq;
        existing.providerBadge = matchedProvider?.badgeText;
        existing.providerColor = matchedProvider?.color;
      }
    }
  }

  const remainingSlots = Math.max(0, maxMarkers - pinnedItems.length);
  if (remainingSlots === 0) {
    return pinnedItems;
  }

  const clustered = Array.from(buckets.values());
  if (clustered.length > remainingSlots) {
    clustered.sort((a, b) => {
      if (a.hasPreferredInCluster !== b.hasPreferredInCluster) {
        return a.hasPreferredInCluster ? -1 : 1;
      }
      if (b.score !== a.score) return b.score - a.score;
      return a.distSqToCenter - b.distSqToCenter;
    });
  }

  const limit = Math.min(clustered.length, remainingSlots);
  const result: VisibleMapStation[] = [...pinnedItems];
  for (let i = 0; i < limit; i++) {
    const b = clustered[i];
    result.push({
      station: b.station,
      clusterCount: b.clusterCount,
      isPreferred: b.isPreferred,
      isPinned: false,
      hasPreferredInCluster: b.hasPreferredInCluster,
      maxClusterPowerKW: b.maxClusterPowerKW,
      providerBadge: b.providerBadge,
      providerColor: b.providerColor,
    });
  }

  return result;
}

/**
 * Keeps the in-memory station list bounded at `maxCount` (default 600), preserving all pinned
 * stations (trip stops / selected station) plus the nearest real chargers to `center`.
 */
export function capStationsAroundCenter(
  stations: ChargingStation[],
  center: MapCoordinates,
  maxCount: number = MAX_STORED_STATIONS,
  pinnedStationIds?: ReadonlySet<string>
): ChargingStation[] {
  if (stations.length <= maxCount) return stations;

  const pinned: ChargingStation[] = [];
  const rest: Array<{ station: ChargingStation; distSq: number }> = [];

  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (pinnedStationIds?.has(s.id)) {
      pinned.push(s);
    } else {
      const dLat = s.latitude - center.latitude;
      const dLng = s.longitude - center.longitude;
      rest.push({ station: s, distSq: dLat * dLat + dLng * dLng });
    }
  }

  const budget = Math.max(0, maxCount - pinned.length);
  rest.sort((a, b) => {
    // Prefer real stations over simulated fallbacks before distance
    if (Boolean(a.station.isSimulated) !== Boolean(b.station.isSimulated)) {
      return a.station.isSimulated ? 1 : -1;
    }
    return a.distSq - b.distSq;
  });

  const capped = [...pinned];
  const take = Math.min(rest.length, budget);
  for (let i = 0; i < take; i++) {
    capped.push(rest[i].station);
  }
  return capped;
}
