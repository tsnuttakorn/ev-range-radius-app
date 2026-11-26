import { NativeModules, Platform } from 'react-native';
import { DrivingMode, MapCoordinates, RangeBoundarySource } from '../types/ev';
import { ChargingStation, getDistanceKm } from './StationGenerator';
import { SmartTripPlan } from '../features/tripPlanner/types';

export type CarScreenOrientation = 'portrait' | 'landscape';

export interface CarPlayStationSummary {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  type: 'DC' | 'AC';
  powerKW: number;
  distanceKm: number;
  operator?: string;
  address?: string;
  status: 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE';
  isSameLane?: boolean;
  isDeepSoi?: boolean;
  detourKm?: number;
  isPlannedStop?: boolean;
}

export interface CarPlayTripStopSummary {
  index: number;
  stationId: string;
  name: string;
  latitude: number;
  longitude: number;
  powerKW: number;
  type: 'DC' | 'AC';
  arrivalSoC: number;
  departureSoC: number;
  chargeTimeMinutes: number;
  isSameLane: boolean;
  isDeepSoi: boolean;
  detourKm: number;
}

export interface CarPlayTripSummary {
  reachable: boolean;
  directRoute: boolean;
  totalDistanceKm: number;
  totalDriveTimeMinutes: number;
  totalChargeTimeMinutes: number;
  totalTripTimeMinutes: number;
  finalArrivalSoC: number;
  destinationName?: string;
  destination?: MapCoordinates;
  routePolyline: MapCoordinates[];
  stops: CarPlayTripStopSummary[];
}

export interface CarPlayTelemetryPayload {
  updatedAt: number;
  vehicleName: string;
  batteryCapacityKWh: number;
  currentSoC: number;
  targetReserveSoC: number;
  safeRangeKm: number;
  maxRangeKm: number;
  consumptionWhPerKm: number;
  drivingMode: DrivingMode;
  boundarySource: RangeBoundarySource;
  userLocation: MapCoordinates;
  safeRangePolygon: MapCoordinates[];
  maxRangePolygon: MapCoordinates[];
  nearbyStations: CarPlayStationSummary[];
  trip: CarPlayTripSummary | null;
}

export interface CarPlayConnectionStatus {
  available: boolean;
  connected: boolean;
  orientation: CarScreenOrientation;
  width: number;
  height: number;
  interfaceStyle: 'light' | 'dark' | 'unspecified';
}

export interface ResponsiveScreenLayout {
  orientation: CarScreenOrientation;
  isLandscape: boolean;
  isTablet: boolean;
  isCompactLandscape: boolean;
  useSplitLayout: boolean;
  columnWidth: number;
  horizontalSafePaddingLeft: number;
  horizontalSafePaddingRight: number;
  verticalSafePaddingTop: number;
  verticalSafePaddingBottom: number;
  maxPanelHeight: number;
  maxItineraryHeight: number;
}

interface EVCarPlayNativeBridge {
  updateCarPlayData?: (jsonString: string) => void;
  getCarPlayStatus?: () => Promise<{
    connected?: boolean;
    orientation?: string;
    width?: number;
    height?: number;
    interfaceStyle?: string;
  }>;
}

const MAX_POLYGON_POINTS = 64;
const MAX_ROUTE_POINTS = 120;
const MAX_CARPLAY_STATIONS = 12;

let lastSyncedSignature: string | null = null;

function getNativeCarPlayBridge(): EVCarPlayNativeBridge | null {
  if (Platform.OS !== 'ios') return null;
  try {
    const bridge = (NativeModules as Record<string, unknown>)?.EVCarPlayBridge as
      | EVCarPlayNativeBridge
      | undefined;
    if (bridge && typeof bridge.updateCarPlayData === 'function') {
      return bridge;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Returns true when running inside a native iOS build compiled with the `withCarPlay` plugin.
 * Safely returns false in Expo Go, Android, Web, and Jest without throwing.
 */
export function isNativeCarPlayBridgeAvailable(): boolean {
  return getNativeCarPlayBridge() !== null;
}

/**
 * Downsamples a coordinate ring or polyline evenly so CarPlay IPC payloads stay lightweight
 * while preserving the visual shape on both portrait and landscape CarPlay maps.
 */
export function downsampleCoordinates(
  coords: MapCoordinates[],
  maxPoints: number
): MapCoordinates[] {
  if (!coords || coords.length <= maxPoints) {
    return coords.map((c) => ({
      latitude: Number(c.latitude.toFixed(5)),
      longitude: Number(c.longitude.toFixed(5)),
    }));
  }
  if (maxPoints < 2) {
    return coords.slice(0, maxPoints);
  }
  const result: MapCoordinates[] = [];
  const step = (coords.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = i === maxPoints - 1 ? coords.length - 1 : Math.round(i * step);
    const point = coords[idx];
    result.push({
      latitude: Number(point.latitude.toFixed(5)),
      longitude: Number(point.longitude.toFixed(5)),
    });
  }
  return result;
}

/**
 * Computes responsive layout metrics for Portrait, Compact Landscape (rotated iPhones with
 * side Dynamic Island), iPads, and vertical/horizontal Car displays.
 */
export function computeResponsiveLayout(
  width: number,
  height: number,
  insets: { top: number; bottom: number; left: number; right: number }
): ResponsiveScreenLayout {
  const isLandscape = width > height;
  const orientation: CarScreenOrientation = isLandscape ? 'landscape' : 'portrait';
  const shortEdge = Math.min(width, height);
  const isTablet = shortEdge >= 600;
  const useSplitLayout = isTablet || isLandscape;
  const isCompactLandscape = isLandscape && !isTablet;

  // Respect left/right safe-area cutouts (critical on iPhone 14 Pro–17 rotated to landscape
  // where the Dynamic Island sits along the left or right edge).
  const horizontalSafePaddingLeft = Math.max(insets.left + (isCompactLandscape ? 6 : 0), isTablet ? 16 : 12);
  const horizontalSafePaddingRight = Math.max(insets.right + (isCompactLandscape ? 6 : 0), isTablet ? 16 : 12);
  const verticalSafePaddingTop = Math.max(insets.top, isCompactLandscape ? 8 : 14);
  const verticalSafePaddingBottom = Math.max(insets.bottom, isCompactLandscape ? 8 : 14);

  const usableWidth = Math.max(240, width - horizontalSafePaddingLeft - horizontalSafePaddingRight);
  const usableHeight = Math.max(220, height - verticalSafePaddingTop - verticalSafePaddingBottom);

  const columnWidth = isTablet
    ? Math.min(370, Math.floor(usableWidth * 0.4))
    : isCompactLandscape
    ? Math.min(310, Math.max(230, Math.floor((usableWidth - 20) * 0.43)))
    : Math.min(420, usableWidth);

  const maxPanelHeight = Math.max(180, usableHeight - (isCompactLandscape ? 12 : 24));
  const maxItineraryHeight = isCompactLandscape
    ? Math.max(96, usableHeight - 175)
    : isTablet
    ? Math.floor(height * 0.46)
    : Math.floor(height * 0.38);

  return {
    orientation,
    isLandscape,
    isTablet,
    isCompactLandscape,
    useSplitLayout,
    columnWidth,
    horizontalSafePaddingLeft,
    horizontalSafePaddingRight,
    verticalSafePaddingTop,
    verticalSafePaddingBottom,
    maxPanelHeight,
    maxItineraryHeight,
  };
}

/**
 * Selects and sorts top stations for CarPlay's POI / List templates:
 * planned same-lane stops first, then fastest & nearest DC chargers, then AC fallback.
 */
export function selectStationsForCarPlay(
  stations: ChargingStation[],
  userLocation: MapCoordinates,
  tripPlan: SmartTripPlan | null,
  limit = MAX_CARPLAY_STATIONS
): CarPlayStationSummary[] {
  const stopMap = new Map(
    (tripPlan?.stops ?? []).map((stop) => [stop.station.id, stop])
  );

  const enriched: CarPlayStationSummary[] = stations.map((st) => {
    const plannedStop = stopMap.get(st.id);
    const liveDistanceKm = getDistanceKm(userLocation, {
      latitude: st.latitude,
      longitude: st.longitude,
    });
    return {
      id: st.id,
      name: st.name,
      latitude: Number(st.latitude.toFixed(5)),
      longitude: Number(st.longitude.toFixed(5)),
      type: st.type,
      powerKW: st.powerKW,
      distanceKm: Number(liveDistanceKm.toFixed(1)),
      operator: st.operator,
      address: st.address,
      status: st.status,
      isSameLane: plannedStop?.isSameLane,
      isDeepSoi: plannedStop?.isDeepSoi,
      detourKm:
        plannedStop?.detourKm !== undefined ? Number(plannedStop.detourKm.toFixed(2)) : undefined,
      isPlannedStop: Boolean(plannedStop),
    };
  });

  // Ensure any planned stop not yet in `stations` still appears at the top of CarPlay.
  for (const stop of tripPlan?.stops ?? []) {
    if (!enriched.some((s) => s.id === stop.station.id)) {
      enriched.push({
        id: stop.station.id,
        name: stop.station.name,
        latitude: Number(stop.station.latitude.toFixed(5)),
        longitude: Number(stop.station.longitude.toFixed(5)),
        type: stop.station.type,
        powerKW: stop.station.powerKW,
        distanceKm: Number(
          getDistanceKm(userLocation, {
            latitude: stop.station.latitude,
            longitude: stop.station.longitude,
          }).toFixed(1)
        ),
        operator: stop.station.operator,
        address: stop.station.address,
        status: stop.station.status,
        isSameLane: stop.isSameLane,
        isDeepSoi: stop.isDeepSoi,
        detourKm: stop.detourKm !== undefined ? Number(stop.detourKm.toFixed(2)) : undefined,
        isPlannedStop: true,
      });
    }
  }

  enriched.sort((a, b) => {
    if (a.isPlannedStop !== b.isPlannedStop) return a.isPlannedStop ? -1 : 1;
    if (a.type !== b.type && Math.abs(a.distanceKm - b.distanceKm) < 15) {
      return a.type === 'DC' ? -1 : 1;
    }
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    return b.powerKW - a.powerKW;
  });

  return enriched.slice(0, limit);
}

/**
 * Builds the serialized payload synced to the native iOS CarPlay scene (`CarPlaySceneDelegate`).
 */
export function buildCarPlayPayload(params: {
  vehicleName: string;
  batteryCapacityKWh: number;
  currentSoC: number;
  targetReserveSoC: number;
  safeRangeKm: number;
  maxRangeKm: number;
  consumptionWhPerKm: number;
  drivingMode: DrivingMode;
  boundarySource: RangeBoundarySource;
  userLocation: MapCoordinates;
  safeRangePolygon: MapCoordinates[];
  maxRangePolygon: MapCoordinates[];
  stations: ChargingStation[];
  tripPlan: SmartTripPlan | null;
  destinationName?: string;
  destination?: MapCoordinates | null;
}): CarPlayTelemetryPayload {
  const trip: CarPlayTripSummary | null = params.tripPlan
    ? {
        reachable: params.tripPlan.reachable,
        directRoute: params.tripPlan.directRoute,
        totalDistanceKm: Number(params.tripPlan.totalDistanceKm.toFixed(1)),
        totalDriveTimeMinutes: Math.round(params.tripPlan.totalDriveTimeMinutes),
        totalChargeTimeMinutes: Math.round(params.tripPlan.totalChargeTimeMinutes),
        totalTripTimeMinutes: Math.round(params.tripPlan.totalTripTimeMinutes),
        finalArrivalSoC: Math.round(params.tripPlan.finalArrivalSoC),
        destinationName: params.destinationName?.trim() || undefined,
        destination: params.destination
          ? {
              latitude: Number(params.destination.latitude.toFixed(5)),
              longitude: Number(params.destination.longitude.toFixed(5)),
            }
          : undefined,
        routePolyline: downsampleCoordinates(
          params.tripPlan.legs.flatMap((leg) => leg.coordinates),
          MAX_ROUTE_POINTS
        ),
        stops: params.tripPlan.stops.map((stop, idx) => ({
          index: idx + 1,
          stationId: stop.station.id,
          name: stop.station.name,
          latitude: Number(stop.station.latitude.toFixed(5)),
          longitude: Number(stop.station.longitude.toFixed(5)),
          powerKW: stop.station.powerKW,
          type: stop.station.type,
          arrivalSoC: Math.round(stop.arrivalSoC),
          departureSoC: Math.round(stop.departureSoC),
          chargeTimeMinutes: Math.round(stop.chargeTimeMinutes),
          isSameLane: Boolean(stop.isSameLane),
          isDeepSoi: Boolean(stop.isDeepSoi),
          detourKm: Number((stop.detourKm ?? 0).toFixed(2)),
        })),
      }
    : null;

  return {
    updatedAt: Date.now(),
    vehicleName: params.vehicleName,
    batteryCapacityKWh: params.batteryCapacityKWh,
    currentSoC: Math.round(params.currentSoC),
    targetReserveSoC: Math.round(params.targetReserveSoC),
    safeRangeKm: Number(params.safeRangeKm.toFixed(1)),
    maxRangeKm: Number(params.maxRangeKm.toFixed(1)),
    consumptionWhPerKm: Math.round(params.consumptionWhPerKm),
    drivingMode: params.drivingMode,
    boundarySource: params.boundarySource,
    userLocation: {
      latitude: Number(params.userLocation.latitude.toFixed(5)),
      longitude: Number(params.userLocation.longitude.toFixed(5)),
    },
    safeRangePolygon: downsampleCoordinates(params.safeRangePolygon, MAX_POLYGON_POINTS),
    maxRangePolygon: downsampleCoordinates(params.maxRangePolygon, MAX_POLYGON_POINTS),
    nearbyStations: selectStationsForCarPlay(
      params.stations,
      params.userLocation,
      params.tripPlan
    ),
    trip,
  };
}

/**
 * Syncs live EV state, road-accurate range polygons, nearby chargers, and active trip stops
 * to the native Apple CarPlay bridge (`EVCarPlayBridge`). No-ops safely in Expo Go / Android / Web.
 */
export function syncCarPlayTelemetry(payload: CarPlayTelemetryPayload): boolean {
  const bridge = getNativeCarPlayBridge();
  if (!bridge?.updateCarPlayData) {
    return false;
  }

  try {
    // Strip volatile timestamp when comparing for changes, and avoid double JSON.stringify work
    // by inserting `updatedAt` directly into the already-serialized payload string.
    const { updatedAt, ...stablePayload } = payload;
    const stableJson = JSON.stringify(stablePayload);
    if (stableJson === lastSyncedSignature) {
      return true;
    }

    const wireJson = `{"updatedAt":${updatedAt},${stableJson.slice(1)}`;
    bridge.updateCarPlayData(wireJson);
    lastSyncedSignature = stableJson;
    return true;
  } catch (error) {
    console.warn('[CarPlayService] Failed to sync CarPlay payload:', error);
    return false;
  }
}

/**
 * Queries whether an Apple CarPlay screen (portrait or landscape) is currently connected.
 */
export async function getCarPlayConnectionStatus(): Promise<CarPlayConnectionStatus> {
  const bridge = getNativeCarPlayBridge();
  if (!bridge?.getCarPlayStatus) {
    return {
      available: false,
      connected: false,
      orientation: 'landscape',
      width: 0,
      height: 0,
      interfaceStyle: 'unspecified',
    };
  }

  try {
    const raw = await bridge.getCarPlayStatus();
    const width = Number(raw?.width ?? 0);
    const height = Number(raw?.height ?? 0);
    const orientation: CarScreenOrientation =
      raw?.orientation === 'portrait' || (height > width && width > 0)
        ? 'portrait'
        : 'landscape';
    const style =
      raw?.interfaceStyle === 'light' || raw?.interfaceStyle === 'dark'
        ? raw.interfaceStyle
        : 'unspecified';

    return {
      available: true,
      connected: Boolean(raw?.connected),
      orientation,
      width,
      height,
      interfaceStyle: style,
    };
  } catch {
    return {
      available: true,
      connected: false,
      orientation: 'landscape',
      width: 0,
      height: 0,
      interfaceStyle: 'unspecified',
    };
  }
}

/**
 * Resets cached sync signature (useful for tests).
 */
export function resetCarPlaySyncCache(): void {
  lastSyncedSignature = null;
}
