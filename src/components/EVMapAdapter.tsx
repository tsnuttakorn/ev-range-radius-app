import React, { useRef, useState, useEffect, useMemo, useCallback, forwardRef, useImperativeHandle } from 'react';
import { StyleSheet, View, TouchableOpacity, Text, Alert, Animated, ActivityIndicator, useWindowDimensions, AppState, AppStateStatus, Vibration } from 'react-native';
import { FontAwesome, Ionicons } from '@expo/vector-icons';
import MapView, { Marker, Polygon, Callout, Polyline, PROVIDER_DEFAULT, Region } from 'react-native-maps';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { MapCoordinates } from '../types/ev';
import { RangeCalculator } from '../utils/RangeCalculator';
import { generateMockStations, ChargingStation, getDistanceKm, haversineDistanceKm, withinRadiusOf } from '../utils/StationGenerator';
import { getAllRealStations, getAppleMapsStations, getRealStations, getGooglePlacesStations, getCorridorStations, mergeStationSources } from '../utils/StationService';
import { matchStationProvider } from '../constants/chargingProviders';
import {
  selectVisibleMapStations,
  capStationsAroundCenter,
  MAX_STORED_STATIONS,
} from '../utils/MapViewportUtils';
import { useEVStore } from '../store/useEVStore';
import {
  fetchRealRoute,
  fetchRealRouteWithWaypoints,
  fetchRangeBoundaryPolygons,
  getCachedRangeBoundaryPolygons,
} from '../utils/RouteService';
import { getTheme, mapColors, radius, spacing, elevation } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { TripPlannerService } from '../features/tripPlanner/TripPlannerService';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { openDirections } from '../utils/NavigationService';

/**
 * Decoupled interface props to easily swap mapping SDK providers (e.g., Google Maps, Mapbox, OSM) in the future.
 */
export interface IMapProviderProps {
  /** The center point location of the user/EV */
  center: MapCoordinates;
  /** Safe reachable range in kilometers */
  safeRadiusKm: number;
  /** Maximum theoretical range in kilometers */
  maxRadiusKm: number;
  /** Optional callback when user changes map region or center */
  onCenterChange?: (coords: MapCoordinates) => void;
  selectedStation: ChargingStation | null;
  onSelectStation: (station: ChargingStation | null) => void;
  destination: MapCoordinates | null;
  /** Tapping the map always sets the destination — there's no separate "trip planning mode" to enable first. */
  onSelectDestination: (coords: MapCoordinates | null) => void;
  /** Fires whenever the smart multi-stop trip plan is (re)calculated for the current destination. */
  onTripPlanChange?: (state: { plan: SmartTripPlan | null; isCalculating: boolean }) => void;
  /** id of the station currently being compared — kept for backwards compatibility */
  comparingStationId?: string | null;
  /** Which suggested plan is currently highlighted on the map (0 = Plan 1, 1 = Plan 2). */
  activePlanIndex?: 0 | 1;
  /** When true, hides the unchosen alternative route so only the confirmed plan stays on the map. */
  isPlanConfirmed?: boolean;
  /** When true, continuously follows the device's live GPS position via `watchPositionAsync`
   * instead of only updating on an explicit recenter/drag/search action. */
  isLiveTracking?: boolean;
  /** Fired when the user manually overrides the pin position (dragging it) while live tracking
   * is active — the parent should turn tracking off so the next GPS update doesn't immediately
   * fight the manual placement. */
  onLiveTrackingInterrupted?: () => void;
  /** Fires when station loading state changes (true = fetching, false = idle) */
  onLoadingStationsChange?: (loading: boolean) => void;
  /** Emits the latest stations & road-accurate range polygons so CarPlay / Car Mode HUD stays in sync */
  onMapDataSnapshot?: (snapshot: {
    stations: ChargingStation[];
    safePolygon: MapCoordinates[];
    maxPolygon: MapCoordinates[];
  }) => void;
}

export interface IMapRef {
  recenter: () => void;
  /** Pans the camera to the given coordinates without touching GPS/`onCenterChange` — for when the
   * center has already been set explicitly (e.g. picking a custom start point), where `recenter`
   * would wrongly re-fetch and snap back to the device's live GPS location. */
  panTo: (coords: MapCoordinates) => void;
}

// Regional radius large enough for intercity trip planning without fetching multi-MB cross-country payloads.
const COUNTRY_SEARCH_RADIUS_KM = 350;
const FAST_LOCAL_RADIUS_KM = 50;
const FAST_LOCAL_MAX_RESULTS = 60;
const COUNTRY_MAX_RESULTS = 150;

interface StationMarkerProps {
  station: ChargingStation;
  clusterCount: number;
  isPreferred?: boolean;
  hasPreferredInCluster?: boolean;
  providerBadge?: string;
  providerColor?: string;
  zoomTier?: 'far' | 'mid' | 'close';
  onSelect: (station: ChargingStation) => void;
  onPressCluster: (coords: MapCoordinates) => void;
}

/**
 * Seamless, Apple-Maps-style branded EV charging pin or spatial cluster badge.
 *
 * Uses pure native Views + crisp brand monogram badges (`PluZ`, `PEA`, `EleX`, `RÊV`, `EVL`, `MG`)
 * with zero external image fetches, zero Callout hierarchies, and single-shot `tracksViewChanges`
 * bitmap caching so 60–85 pins render effortlessly at 60–120 FPS.
 */
const StationMarker = React.memo<StationMarkerProps>(
  ({
    station,
    clusterCount,
    isPreferred = false,
    hasPreferredInCluster = false,
    providerBadge,
    providerColor,
    zoomTier = 'far',
    onSelect,
    onPressCluster,
  }) => {
    const [tracksViewChanges, setTracksViewChanges] = useState(true);
    const isCluster = clusterCount > 1;
    const showGold = isCluster ? hasPreferredInCluster : isPreferred;

    useEffect(() => {
      setTracksViewChanges(true);
      const timeout = setTimeout(() => setTracksViewChanges(false), 220);
      return () => clearTimeout(timeout);
    }, [
      clusterCount,
      showGold,
      providerBadge,
      providerColor,
      station.type,
      station.status,
      station.powerKW,
      station.slots,
      zoomTier,
    ]);

    const handlePress = useCallback(() => {
      if (isCluster) {
        onPressCluster({ latitude: station.latitude, longitude: station.longitude });
      } else {
        onSelect(station);
      }
    }, [isCluster, onPressCluster, onSelect, station]);

    const statusDotColor =
      station.status === 'AVAILABLE'
        ? '#30D158'
        : station.status === 'OCCUPIED'
        ? '#FF9F0A'
        : '#8E8E93';

    const availabilityLabel =
      station.status === 'AVAILABLE'
        ? station.slots && station.slots > 0
          ? `${station.slots} Free`
          : 'Free'
        : station.status === 'OCCUPIED'
        ? 'Busy'
        : 'Maint';

    const powerLabel = `${Math.round(station.powerKW)}kW`;

    return (
      <Marker
        coordinate={{ latitude: station.latitude, longitude: station.longitude }}
        onPress={handlePress}
        tracksViewChanges={tracksViewChanges}
        zIndex={showGold ? 15 : isCluster ? 10 : 5}
      >
        {isCluster ? (
          <View
            style={[
              styles.stationClusterMarker,
              showGold && styles.clusterPreferredBorder,
            ]}
          >
            <View
              style={[
                styles.clusterBrandDot,
                {
                  backgroundColor: showGold
                    ? '#FACC15'
                    : providerColor || (station.type === 'DC' ? mapColors.chargerDC : mapColors.chargerAC),
                },
              ]}
            />
            <Text style={styles.clusterCountText}>{clusterCount}</Text>
          </View>
        ) : providerBadge && providerColor ? (
          <View
            style={[
              styles.brandPinPill,
              { backgroundColor: providerColor },
              showGold && styles.brandPinPreferred,
            ]}
          >
            {showGold && (
              <FontAwesome name="star" size={7.5} color="#FDE047" style={{ marginRight: 2 }} />
            )}
            <View style={styles.brandLogoBadge}>
              <Text style={[styles.brandLogoBadgeText, { color: providerColor }]} numberOfLines={1}>
                {providerBadge}
              </Text>
            </View>
            {zoomTier !== 'far' && (
              <Text style={styles.brandPinMetaText} numberOfLines={1}>
                {powerLabel}
              </Text>
            )}
            {zoomTier === 'close' && (
              <View style={styles.brandPinAvailPill}>
                <View style={[styles.brandStatusPip, { backgroundColor: statusDotColor, marginLeft: 0 }]} />
                <Text style={styles.brandPinAvailText} numberOfLines={1}>
                  {availabilityLabel}
                </Text>
              </View>
            )}
            {zoomTier !== 'close' && (
              <View style={[styles.brandStatusPip, { backgroundColor: statusDotColor }]} />
            )}
          </View>
        ) : (
          <View
            style={[
              styles.genericPinCircle,
              station.type === 'DC' ? styles.genericPinDC : styles.genericPinAC,
              showGold && styles.brandPinPreferred,
            ]}
          >
            <FontAwesome
              name={station.type === 'DC' ? 'bolt' : 'plug'}
              size={9.5}
              color="#FFFFFF"
            />
            {zoomTier !== 'far' && (
              <Text style={[styles.brandPinMetaText, { marginLeft: 3 }]} numberOfLines={1}>
                {powerLabel}
              </Text>
            )}
            {zoomTier === 'close' ? (
              <View style={[styles.brandPinAvailPill, { marginLeft: 4 }]}>
                <View style={[styles.brandStatusPip, { backgroundColor: statusDotColor, marginLeft: 0 }]} />
                <Text style={styles.brandPinAvailText} numberOfLines={1}>
                  {availabilityLabel}
                </Text>
              </View>
            ) : (
              <View style={[styles.brandStatusPip, { backgroundColor: statusDotColor }]} />
            )}
          </View>
        )}
      </Marker>
    );
  }
);
StationMarker.displayName = 'StationMarker';

/**
 * Settling marker wrapper for custom trip pins (stop badges, backup badges, destination flag)
 * so react-native-maps stops re-snapshotting them on every frame once mounted.
 */
const StaticPinMarker: React.FC<{
  coordinate: MapCoordinates;
  anchor?: { x: number; y: number };
  zIndex?: number;
  title?: string;
  description?: string;
  visualKey: string;
  children: React.ReactNode;
}> = React.memo(({ coordinate, anchor, zIndex, title, description, visualKey, children }) => {
  const [tracksViewChanges, setTracksViewChanges] = useState(true);

  useEffect(() => {
    setTracksViewChanges(true);
    const timeout = setTimeout(() => setTracksViewChanges(false), 220);
    return () => clearTimeout(timeout);
  }, [visualKey]);

  return (
    <Marker
      coordinate={coordinate}
      anchor={anchor}
      zIndex={zIndex}
      title={title}
      description={description}
      tracksViewChanges={tracksViewChanges}
    >
      {children}
    </Marker>
  );
});
StaticPinMarker.displayName = 'StaticPinMarker';

interface CurrentLocationMarkerProps {
  coordinate: MapCoordinates;
  draggable?: boolean;
  onDragEnd?: (coords: MapCoordinates) => void;
  /** Circle fill — themed (white in light mode, dark surface in dark mode) rather than the
   * fixed dark `mapColors` palette the rest of the map uses, so it reads as part of the app's
   * chrome rather than a map overlay. */
  backgroundColor: string;
  borderColor: string;
  carColor: string;
}

/**
 * The user/EV's current (or manually-picked) location pin — a custom-crafted EV silhouette
 * painted in the user's chosen `vehicleColor` inside a themed halo badge, so it reads clearly
 * as "this is your car" without relying on system emoji.
 *
 * Same `tracksViewChanges` mount-then-settle pattern as `StationMarker` (see its comment) —
 * needed here too since this is also a custom child view, not react-native-maps' built-in pin.
 */
const CurrentLocationMarker = React.memo<CurrentLocationMarkerProps>(
  ({ coordinate, draggable, onDragEnd, backgroundColor, borderColor, carColor }) => {
    const [tracksViewChanges, setTracksViewChanges] = useState(true);
    const upperCar = carColor.toUpperCase();
    const isLightCar = upperCar === '#F8FAFC';
    const isDarkCar = upperCar === '#1E293B';
    // Solid high-contrast puck fill in the user's car color (or Cobalt/Slate accent when white)
    // paired with a crisp white border, white car icon, and glowing outer beacon ring so
    // Your EV is always unmistakably visible above dense station pins.
    const puckFillColor = isLightCar ? '#0042CC' : carColor;
    const beaconRingColor = isDarkCar || isLightCar ? '#3B7BFF' : carColor;

    // Re-arm on every color change (theme or user-selected vehicleColor), not just on mount —
    // otherwise react-native-maps never re-snapshots the native marker bitmap after initial render.
    useEffect(() => {
      setTracksViewChanges(true);
      const timeout = setTimeout(() => setTracksViewChanges(false), 300);
      return () => clearTimeout(timeout);
    }, [backgroundColor, borderColor, carColor]);

    return (
      <Marker
        coordinate={coordinate}
        draggable={draggable}
        onDragEnd={(e) => onDragEnd?.(e.nativeEvent.coordinate)}
        title="Your EV Location"
        description="Drag pin to recalculate range from a new location"
        anchor={{ x: 0.5, y: 0.5 }}
        zIndex={999}
        tracksViewChanges={tracksViewChanges}
      >
        <View
          style={[
            styles.currentLocationHalo,
            {
              backgroundColor: `${beaconRingColor}30`,
              borderColor: `${beaconRingColor}88`,
            },
          ]}
        >
          <View
            style={[
              styles.currentLocationMarker,
              {
                backgroundColor: puckFillColor,
                borderColor: '#FFFFFF',
              },
            ]}
          >
            <Ionicons name="car-sport" size={20} color="#FFFFFF" />
          </View>
        </View>
      </Marker>
    );
  }
);
CurrentLocationMarker.displayName = 'CurrentLocationMarker';

export const EVMapAdapter = forwardRef<IMapRef, IMapProviderProps>(({
  center,
  safeRadiusKm,
  maxRadiusKm,
  onCenterChange,
  selectedStation,
  onSelectStation,
  destination,
  onSelectDestination,
  onTripPlanChange,
  comparingStationId,
  activePlanIndex = 0,
  isPlanConfirmed = false,
  isLiveTracking,
  onLiveTrackingInterrupted,
  onLoadingStationsChange,
  onMapDataSnapshot,
}, ref) => {
  const mapRef = useRef<MapView>(null);
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompactLandscape = viewportWidth > viewportHeight && Math.min(viewportWidth, viewportHeight) < 600;
  // `useShallow` keeps this subscribed to only these 6 fields — a bare `useEVStore()` would
  // re-render this whole map (MapView + all markers/polygons) on *any* store change, including
  // unrelated ones like a recent-search being saved elsewhere.
  const {
    activeVehicle,
    currentSoC,
    targetReserveSoC,
    preferredMaxChargeSoC,
    isAirConActive,
    drivingMode,
    preferredProviders,
    strictPreferredProviders,
    chargerTypeFilter,
    vehicleColor,
    setRangeBoundarySource,
  } = useEVStore(
    useShallow((state) => ({
      activeVehicle: state.activeVehicle,
      currentSoC: state.currentSoC,
      targetReserveSoC: state.targetReserveSoC,
      preferredMaxChargeSoC: state.preferredMaxChargeSoC,
      isAirConActive: state.isAirConActive,
      drivingMode: state.drivingMode,
      preferredProviders: state.preferredProviders,
      strictPreferredProviders: state.strictPreferredProviders,
      chargerTypeFilter: state.chargerTypeFilter,
      vehicleColor: state.vehicleColor,
      setRangeBoundarySource: state.setRangeBoundarySource,
    }))
  );
  const themeMode = useResolvedThemeMode();

  useImperativeHandle(ref, () => ({
    recenter: handleLocateAndRecenter,
    panTo: (coords: MapCoordinates) => {
      if (mapRef.current) {
        mapRef.current.animateToRegion(
          { ...coords, latitudeDelta: 0.15, longitudeDelta: 0.15 },
          1000
        );
      }
    },
  }));

  // Pause GPS polling, station fetches, and snapshot sync whenever the app leaves foreground
  // so zero background JS/location churn accumulates while minimized or locked.
  const [isAppActive, setIsAppActive] = useState<boolean>(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  // Track the visible map region — drives viewport culling & spatial clustering grid size
  const [region, setRegion] = useState<Region>({
    latitude: center.latitude,
    longitude: center.longitude,
    latitudeDelta: 0.2,
    longitudeDelta: 0.2,
  });

  // Only resync region center when the EV jumps significantly (>2 km, e.g. initial GPS lock or
  // choosing a new start city) — never overwrite zoom deltas on minor GPS jitter.
  const lastSyncedCenterRef = useRef<MapCoordinates>(center);
  useEffect(() => {
    const movedKm = haversineDistanceKm(lastSyncedCenterRef.current, center);
    if (movedKm > 2) {
      lastSyncedCenterRef.current = center;
      setRegion((prev) => ({
        ...prev,
        latitude: center.latitude,
        longitude: center.longitude,
      }));
    }
  }, [center.latitude, center.longitude]);

  const destinationRef = useRef(destination);
  destinationRef.current = destination;
  const maxRadiusKmRef = useRef(maxRadiusKm);
  maxRadiusKmRef.current = maxRadiusKm;

  // One-time GPS correction on mount: `center` starts out at whatever the store's userLocation
  // default is (a fixed fallback coordinate, not the device's actual location, and not persisted
  // across sessions).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') return;
        const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (cancelled) return;
        const coords = { latitude: location.coords.latitude, longitude: location.coords.longitude };
        onCenterChange?.(coords);
        mapRef.current?.animateToRegion({ ...coords, latitudeDelta: 0.15, longitudeDelta: 0.15 }, 800);
      } catch {
        // Keep the fallback location if GPS is unavailable/denied.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live GPS tracking: runs ONLY while foregrounded (`isAppActive`) and uses a 50 m / 10 s
  // deadband so indoor GPS jitter never triggers camera-fighting loops or repeated route re-fetches.
  const lastLiveCoordsRef = useRef<MapCoordinates | null>(null);
  useEffect(() => {
    if (!isLiveTracking || !isAppActive) return;

    let subscription: Location.LocationSubscription | null = null;
    let cancelled = false;

    const startWatching = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') return;

        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, timeInterval: 10000, distanceInterval: 50 },
          (location) => {
            const coords = { latitude: location.coords.latitude, longitude: location.coords.longitude };
            const prev = lastLiveCoordsRef.current;
            if (prev && haversineDistanceKm(prev, coords) < 0.05) {
              return;
            }
            lastLiveCoordsRef.current = coords;
            if (onCenterChange) onCenterChange(coords);
            // Don't hijack camera while the user is inspecting a planned trip route
            if (!destinationRef.current) {
              mapRef.current?.animateToRegion(
                { ...coords, latitudeDelta: 0.15, longitudeDelta: 0.15 },
                600
              );
            }
          }
        );
      } catch (error) {
        console.warn('[EVMapAdapter] Failed to start live GPS tracking:', error);
      }
    };
    startWatching();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [isLiveTracking, isAppActive, onCenterChange]);

  // Bounded country-wide station list (hard-capped at MAX_STORED_STATIONS = 600) that feeds
  // both the trip planner and viewport-culled map pins.
  const [countryStations, setCountryStations] = useState<ChargingStation[]>([]);
  const [countryStationsLoaded, setCountryStationsLoaded] = useState(false);

  useEffect(() => {
    onLoadingStationsChange?.(!countryStationsLoaded);
  }, [countryStationsLoaded, onLoadingStationsChange]);

  // The full smart multi-stop trip plan (drive legs + charging stops) for the active destination
  const [tripPlan, setTripPlan] = useState<SmartTripPlan | null>(null);

  const pinnedStationIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedStation) ids.add(selectedStation.id);
    if (tripPlan) {
      for (const s of tripPlan.stops) ids.add(s.station.id);
      if (tripPlan.alternative) {
        for (const s of tripPlan.alternative.stops) ids.add(s.station.id);
      }
    }
    return ids;
  }, [selectedStation, tripPlan]);

  const pinnedStationIdsRef = useRef(pinnedStationIds);
  pinnedStationIdsRef.current = pinnedStationIds;

  const lastQueryCenterRef = useRef<MapCoordinates | null>(null);

  // Fetch stations around the panned map region center (25 km movement threshold + 600 ms debounce).
  // Deliberately independent of `maxRadiusKm` so dragging the battery SoC slider never triggers
  // network fetches!
  useEffect(() => {
    if (!isAppActive) return;
    let cancelled = false;

    const lastQueryCenter = lastQueryCenterRef.current;
    const distanceMoved = lastQueryCenter
      ? getDistanceKm(lastQueryCenter, { latitude: region.latitude, longitude: region.longitude })
      : Infinity;

    if (distanceMoved < 25) {
      return;
    }

    const timer = setTimeout(async () => {
      setCountryStationsLoaded(false);
      const queryCenter = { latitude: region.latitude, longitude: region.longitude };
      lastQueryCenterRef.current = queryCenter;

      const mockFallbackRadiusKm = Math.max(maxRadiusKmRef.current, 20);
      const mockFallback = generateMockStations(queryCenter, mockFallbackRadiusKm);

      try {
        // Fast local-first fetch (50 km) so nearby chargers appear within < 1s on Android & iOS,
        // then widen to regional radius in the background if still on this viewport.
        const fastLocal = await getAllRealStations(
          queryCenter,
          FAST_LOCAL_RADIUS_KM,
          mockFallback,
          FAST_LOCAL_MAX_RESULTS
        );
        if (cancelled) return;
        setCountryStations((prev) =>
          capStationsAroundCenter(
            mergeStationSources(prev, fastLocal, MAX_STORED_STATIONS),
            queryCenter,
            MAX_STORED_STATIONS,
            pinnedStationIdsRef.current
          )
        );
        setCountryStationsLoaded(true);

        const fetched = await getAllRealStations(
          queryCenter,
          COUNTRY_SEARCH_RADIUS_KM,
          fastLocal.length > 0 ? fastLocal : mockFallback,
          COUNTRY_MAX_RESULTS
        );
        if (cancelled) return;
        setCountryStations((prev) =>
          capStationsAroundCenter(
            mergeStationSources(prev, fetched, MAX_STORED_STATIONS),
            queryCenter,
            MAX_STORED_STATIONS,
            pinnedStationIdsRef.current
          )
        );
      } catch (error) {
        console.warn('[EVMapAdapter] Station fetch failed unexpectedly:', error);
        if (cancelled) return;
        setCountryStations((prev) =>
          capStationsAroundCenter(
            mergeStationSources(prev, mockFallback, MAX_STORED_STATIONS),
            queryCenter,
            MAX_STORED_STATIONS,
            pinnedStationIdsRef.current
          )
        );
      } finally {
        if (!cancelled) setCountryStationsLoaded(true);
      }
    }, 600);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [region.latitude, region.longitude, isAppActive]);

  const queriedRegions = useRef<MapCoordinates[]>([]);
  const lastDestination = useRef<string | null>(null);
  const countryStationsRef = useRef(countryStations);

  useEffect(() => {
    countryStationsRef.current = countryStations;
  }, [countryStations]);

  // Quantize origin to ~300 m grid so tiny GPS drift never spawns redundant Directions + corridor fetches
  const quantizedOriginLat = Math.round(center.latitude * 333) / 333;
  const quantizedOriginLng = Math.round(center.longitude * 333) / 333;

  useEffect(() => {
    if (!isAppActive && destination) return;
    let cancelled = false;

    if (!destination) {
      setTripPlan(null);
      if (onTripPlanChange) onTripPlanChange({ plan: null, isCalculating: false });
      return;
    }
    if (!countryStationsLoaded) {
      if (onTripPlanChange) onTripPlanChange({ plan: null, isCalculating: true });
      return;
    }

    if (onTripPlanChange) onTripPlanChange({ plan: null, isCalculating: true });

    const planTrip = async () => {
      // Reset queried regions ONLY if the destination has actually changed
      const destKey = `${destination.latitude}_${destination.longitude}`;
      if (lastDestination.current !== destKey) {
        queriedRegions.current = [];
        lastDestination.current = destKey;
      }
      const newGoogleStations: ChargingStation[] = [];
      let sessionStations = [...countryStationsRef.current];

      const routeResult =
        (await fetchRealRoute(center, destination)) ?? (await fetchRealRoute(center, destination));
      if (cancelled) return;

      const plannedRoute = routeResult ?? {
        coordinates: [center, destination],
        distanceKm: getDistanceKm(center, destination),
      };

      if (!cancelled) {
        try {
          const corridorStations = await getCorridorStations(
            plannedRoute.coordinates,
            undefined,
            preferredProviders
          );
          if (!cancelled && corridorStations.length > 0) {
            // NEVER truncate the trip-planner's local `sessionStations` — Bangkok has 500+
            // stations that would otherwise evict highway corridor chargers (e.g. Hua Hin /
            // Pranburi / Kui Buri) before `planSmartTrip` ever sees them!
            sessionStations = mergeStationSources(
              corridorStations,
              sessionStations,
              corridorStations.length + sessionStations.length
            );
            setCountryStations((prev) =>
              capStationsAroundCenter(
                mergeStationSources(corridorStations, prev, corridorStations.length + prev.length),
                center,
                MAX_STORED_STATIONS,
                pinnedStationIdsRef.current
              )
            );
          }
        } catch (error) {
          console.warn('[EVMapAdapter] Corridor station fetch failed:', error);
        }
      }

      if (cancelled) return;

      const plan = await TripPlannerService.planSmartTrip({
        origin: center,
        destination,
        vehicle: activeVehicle,
        currentSoC,
        targetReserveSoC,
        preferredMaxChargeSoC,
        airConActive: isAirConActive,
        drivingMode,
        preferredProviders,
        strictPreferredProviders,
        fetchRoute: async () => plannedRoute,
        fetchWaypointsRoute: fetchRealRouteWithWaypoints,
        fetchStations: async (searchCenter, radiusKm) => {
          const alreadyQueried = queriedRegions.current.some(
            (c) => getDistanceKm(c, searchCenter) < 25
          );

          const localMatch = withinRadiusOf(sessionStations, searchCenter, radiusKm);

          if (alreadyQueried) {
            return localMatch;
          }

          queriedRegions.current.push(searchCenter);
          // Query FREE on-device Apple MapKit + OpenChargeMap + Google Places in parallel for
          // every hop probe so no highway stretch has blind spots.
          const [appleHop, ocmHop, googleHop] = await Promise.all([
            getAppleMapsStations(searchCenter, radiusKm, preferredProviders),
            getRealStations(searchCenter, radiusKm, [], 40),
            getGooglePlacesStations(searchCenter, radiusKm),
          ]);
          let hopDiscovered = mergeStationSources(appleHop, ocmHop, appleHop.length + ocmHop.length);
          hopDiscovered = mergeStationSources(hopDiscovered, googleHop, hopDiscovered.length + googleHop.length);
          if (hopDiscovered.length > 0) {
            newGoogleStations.push(...hopDiscovered);
            sessionStations = mergeStationSources(
              hopDiscovered,
              sessionStations,
              hopDiscovered.length + sessionStations.length
            );
            return mergeStationSources(localMatch, hopDiscovered, localMatch.length + hopDiscovered.length);
          }
          return localMatch;
        },
      });

      if (cancelled) return;

      if (newGoogleStations.length > 0 || plan.stops.length > 0) {
        const planPinnedIds = new Set<string>(pinnedStationIdsRef.current);
        for (const s of plan.stops) planPinnedIds.add(s.station.id);
        if (plan.alternative) {
          for (const s of plan.alternative.stops) planPinnedIds.add(s.station.id);
        }
        const extraStations = [
          ...plan.stops.map((s) => s.station),
          ...(plan.alternative?.stops.map((s) => s.station) ?? []),
          ...newGoogleStations,
        ];
        if (extraStations.length > 0) {
          setCountryStations((prev) =>
            capStationsAroundCenter(
              mergeStationSources(extraStations, prev, extraStations.length + prev.length),
              center,
              MAX_STORED_STATIONS,
              planPinnedIds
            )
          );
        }
      }

      setTripPlan(plan);
      if (onTripPlanChange) onTripPlanChange({ plan, isCalculating: false });
    };

    // Debounce 250 ms so rapid SoC slider or provider-chip taps coalesce into one clean plan
    const debounceTimer = setTimeout(() => {
      if (!cancelled) {
        void planTrip();
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(debounceTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    destination,
    quantizedOriginLat,
    quantizedOriginLng,
    activeVehicle,
    currentSoC,
    targetReserveSoC,
    preferredMaxChargeSoC,
    isAirConActive,
    drivingMode,
    preferredProviders,
    strictPreferredProviders,
    countryStationsLoaded,
    isAppActive,
  ]);

  // Theme support
  const t = getTheme(themeMode);
  const cardBg = t.surfaceGlass;
  const cardBorder = t.border;
  const textColor = t.textPrimary;
  const subTextColor = t.textSecondary;
  const labelColor = t.textTertiary;

  // Animation values for smooth entry/exit of the station details card
  const cardAnim = useRef(new Animated.Value(0)).current;
  const [renderedStation, setRenderedStation] = useState<ChargingStation | null>(null);

  useEffect(() => {
    if (selectedStation) {
      setRenderedStation(selectedStation);
      Animated.spring(cardAnim, {
        toValue: 1,
        useNativeDriver: true,
        damping: 18,
        stiffness: 140,
      }).start();
    } else {
      Animated.timing(cardAnim, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start(() => {
        setRenderedStation(null);
      });
    }
  }, [selectedStation]);

  // 3-tier road-accurate range boundary polygons:
  //   1. ORS street-level isochrone (when API key is set & range <= 120 km)
  //   2. OSRM 20-bearing real-road radial probing with coastline clamping + instant cache on slider drags
  //   3. Smooth driving-mode-aware offline fallback when offline
  const [safeRangePolygonCoords, setSafeRangePolygonCoords] = useState<MapCoordinates[]>([]);
  const [maxRangePolygonCoords, setMaxRangePolygonCoords] = useState<MapCoordinates[]>([]);

  useEffect(() => {
    let cancelled = false;

    if (maxRadiusKm <= 0) {
      setSafeRangePolygonCoords([]);
      setMaxRangePolygonCoords([]);
      return;
    }

    // Fast path: if a valid OSRM radial profile is already cached for this location,
    // update both polygons synchronously (0 ms lag on slider drags!).
    const cached = getCachedRangeBoundaryPolygons(center, safeRadiusKm, maxRadiusKm);
    if (cached) {
      setSafeRangePolygonCoords(cached.safePolygon);
      setMaxRangePolygonCoords(cached.maxPolygon);
      setRangeBoundarySource(cached.source);
      return;
    }

    // Seed an immediate placeholder on first empty render so the map is never blank while OSRM/ORS resolves.
    setSafeRangePolygonCoords((prev) =>
      safeRadiusKm <= 0
        ? []
        : prev.length > 0
        ? prev
        : RangeCalculator.generateRoadRangePolygon(center, safeRadiusKm, 72, drivingMode)
    );
    setMaxRangePolygonCoords((prev) =>
      prev.length > 0
        ? prev
        : RangeCalculator.generateRoadRangePolygon(center, maxRadiusKm, 72, drivingMode)
    );

    const timer = setTimeout(async () => {
      const result = await fetchRangeBoundaryPolygons(center, safeRadiusKm, maxRadiusKm, drivingMode);
      if (cancelled) return;

      setSafeRangePolygonCoords(result.safePolygon);
      setMaxRangePolygonCoords(result.maxPolygon);
      setRangeBoundarySource(result.source);
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [center.latitude, center.longitude, safeRadiusKm, maxRadiusKm, drivingMode, setRangeBoundarySource]);

  // Share live stations & road-accurate range polygons upstream for Apple CarPlay & Car Mode HUD
  // Debounced & paused in background so slider drags never hammer upstream serialization.
  useEffect(() => {
    if (!isAppActive || !onMapDataSnapshot) return;
    const timer = setTimeout(() => {
      onMapDataSnapshot({
        stations: countryStations,
        safePolygon: safeRangePolygonCoords,
        maxPolygon: maxRangePolygonCoords,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [countryStations, safeRangePolygonCoords, maxRangePolygonCoords, onMapDataSnapshot, isAppActive]);

  const zoomTier: 'far' | 'mid' | 'close' =
    region.latitudeDelta <= 0.045 ? 'close' : region.latitudeDelta <= 0.14 ? 'mid' : 'far';

  // Viewport-culled & spatially clustered stations (max 60 zoomed out / 85 zoomed in) — keeps
  // iOS MapKit fast and responsive even when 600+ stations are cached across Thailand.
  const visibleMapStations = useMemo(() => {
    const typeFiltered =
      chargerTypeFilter === 'ALL'
        ? countryStations
        : countryStations.filter((s) => s.type === chargerTypeFilter);
    return selectVisibleMapStations(typeFiltered, region, {
      preferredProviders,
      strictPreferredProviders,
      pinnedStationIds,
    });
  }, [countryStations, chargerTypeFilter, region, preferredProviders, strictPreferredProviders, pinnedStationIds]);

  // Fetches current GPS location to update center pin, or re-centers on existing pin coordinates
  const handleLocateAndRecenter = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      
      // Fallback: If GPS permission denied, simply re-center on the current active pin location
      if (status !== 'granted') {
        if (mapRef.current) {
          mapRef.current.animateToRegion({
            latitude: center.latitude,
            longitude: center.longitude,
            latitudeDelta: 0.15,
            longitudeDelta: 0.15,
          }, 1000);
        }
        return;
      }

      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      const coords = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };

      if (onCenterChange) {
        onCenterChange(coords);
      }

      if (mapRef.current) {
        mapRef.current.animateToRegion({
          ...coords,
          latitudeDelta: 0.15,
          longitudeDelta: 0.15,
        }, 1000);
      }
    } catch (error) {
      // If GPS fetch fails, fallback to simple re-center on existing pin
      if (mapRef.current) {
        mapRef.current.animateToRegion({
          latitude: center.latitude,
          longitude: center.longitude,
          latitudeDelta: 0.15,
          longitudeDelta: 0.15,
        }, 1000);
      }
    }
  };

  const regionRef = useRef(region);
  regionRef.current = region;

  // Tapping a spatial cluster smoothly zooms into that area instead of randomly opening one pin
  const handlePressCluster = useCallback((coords: MapCoordinates) => {
    const cur = regionRef.current;
    const nextLatDelta = Math.max(0.025, cur.latitudeDelta * 0.42);
    const nextLngDelta = Math.max(0.025, cur.longitudeDelta * 0.42);
    mapRef.current?.animateToRegion(
      {
        latitude: coords.latitude,
        longitude: coords.longitude,
        latitudeDelta: nextLatDelta,
        longitudeDelta: nextLngDelta,
      },
      380
    );
  }, []);

  // Intentional long-press (~0.5s) drops a destination pin — stray single taps never hijack the trip!
  const handleMapLongPress = useCallback(
    (coords: MapCoordinates) => {
      Vibration.vibrate(15);
      onSelectStation(null);
      onSelectDestination(coords);
    },
    [onSelectDestination, onSelectStation]
  );

  // Plain single tap on empty map only dismisses an open station detail card
  const handleMapTap = useCallback(() => {
    if (selectedStation) {
      onSelectStation(null);
    }
  }, [selectedStation, onSelectStation]);

  const mapInitialRegion = useMemo(() => {
    return {
      latitude: center.latitude,
      longitude: center.longitude,
      latitudeDelta: 0.2,
      longitudeDelta: 0.2,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        provider={PROVIDER_DEFAULT}
        userInterfaceStyle={themeMode}
        initialRegion={mapInitialRegion}
        onRegionChangeComplete={(nextRegion) => {
          // Only update state if the center panned or delta changed by a significant threshold
          // to prevent React Native Maps native-to-JS recursive render loop locks.
          const latDiff = Math.abs(region.latitude - nextRegion.latitude);
          const lngDiff = Math.abs(region.longitude - nextRegion.longitude);
          const latDeltaDiff = Math.abs(region.latitudeDelta - nextRegion.latitudeDelta);
          const lngDeltaDiff = Math.abs(region.longitudeDelta - nextRegion.longitudeDelta);

          if (latDiff > 0.001 || lngDiff > 0.001 || latDeltaDiff > 0.001 || lngDeltaDiff > 0.001) {
            setRegion(nextRegion);
          }
        }}
        onPress={handleMapTap}
        onLongPress={(e) => handleMapLongPress(e.nativeEvent.coordinate)}
      >
        {/* User EV Current Location Marker */}
        <CurrentLocationMarker
          draggable
          coordinate={{
            latitude: center.latitude,
            longitude: center.longitude,
          }}
          onDragEnd={(coords) => {
            if (isLiveTracking) onLiveTrackingInterrupted?.();
            onCenterChange?.(coords);
          }}
          backgroundColor={t.surface}
          borderColor={vehicleColor || t.brand}
          carColor={vehicleColor || t.brand}
        />

        {/* Outer Polygon: Max Range (0% SoC theoretical outer boundary) */}
        {maxRangePolygonCoords.length > 0 && (
          <Polygon
            coordinates={maxRangePolygonCoords}
            strokeColor={mapColors.maxStroke}
            strokeWidth={1.8}
            fillColor={mapColors.maxFill}
            lineDashPattern={[6, 6]}
            lineJoin="round"
            lineCap="round"
          />
        )}

        {/* Inner Polygon: Safe Range (Target Reserve SoC) */}
        {safeRangePolygonCoords.length > 0 && (
          <Polygon
            coordinates={safeRangePolygonCoords}
            strokeColor={mapColors.safeStroke}
            strokeWidth={2.2}
            fillColor={mapColors.safeFill}
            lineJoin="round"
            lineCap="round"
          />
        )}

        {/* Viewport-culled & spatially clustered Branded EV Charging Stations (capped at 60-85 native pins) */}
        {visibleMapStations.map((item) => (
          <StationMarker
            key={item.station.id}
            station={item.station}
            clusterCount={item.clusterCount}
            isPreferred={item.isPreferred}
            hasPreferredInCluster={item.hasPreferredInCluster}
            providerBadge={item.providerBadge}
            providerColor={item.providerColor}
            zoomTier={zoomTier}
            onSelect={onSelectStation}
            onPressCluster={handlePressCluster}
          />
        ))}

        {/* Background (non-focused) suggested plan — drawn muted dashed underneath while comparing
            Plan 1 ↔ Plan 2, and hidden cleanly once the user confirms a plan! */}
        {(() => {
          if (!destination || !tripPlan) return null;
          const hasAlt = Boolean(tripPlan.alternative?.reachable);
          const isViewingAlt = hasAlt && activePlanIndex === 1;
          const focusedPlan = isViewingAlt ? tripPlan.alternative! : tripPlan;
          const backgroundPlan = !isPlanConfirmed && hasAlt ? (isViewingAlt ? tripPlan : tripPlan.alternative!) : null;
          const bgPlanNumber = isViewingAlt ? 1 : 2;
          const focusedPlanNumber = isViewingAlt ? 2 : 1;

          return (
            <>
              {backgroundPlan &&
                backgroundPlan.legs.map((leg, index) => (
                  <Polyline
                    key={`bg-leg-${bgPlanNumber}-${index}`}
                    coordinates={leg.coordinates}
                    strokeColor={t.textTertiary}
                    strokeWidth={3}
                    lineDashPattern={[4, 6]}
                    lineJoin="round"
                    lineCap="round"
                    zIndex={1}
                  />
                ))}

              {backgroundPlan &&
                backgroundPlan.stops.map((stop, index) => (
                  <StaticPinMarker
                    key={`bg-stop-${bgPlanNumber}-${stop.station.id}`}
                    coordinate={{ latitude: stop.station.latitude, longitude: stop.station.longitude }}
                    anchor={{ x: 0.5, y: 1.4 }}
                    zIndex={38}
                    visualKey={`bg-${bgPlanNumber}-${stop.station.id}-${themeMode}`}
                  >
                    <View
                      style={[
                        styles.altStopBadge,
                        {
                          borderColor: t.textTertiary,
                          backgroundColor: t.bg,
                        },
                      ]}
                    >
                      <Text style={[styles.altStopBadgeText, { color: t.textTertiary }]}>
                        P{bgPlanNumber}
                      </Text>
                    </View>
                    <Callout tooltip>
                      <View style={styles.calloutContainer}>
                        <Text style={styles.calloutTitle}>
                          Plan {bgPlanNumber} · Stop {index + 1} · {stop.station.name}
                        </Text>
                        <Text style={styles.calloutDetails}>
                          {stop.station.powerKW} kW {stop.station.type} · {stop.arrivalSoC}% → {stop.departureSoC}%
                        </Text>
                      </View>
                    </Callout>
                  </StaticPinMarker>
                ))}

              {/* Focused / Confirmed Smart Trip Routing Polylines */}
              {focusedPlan.legs.map((leg, index) => {
                const isFinalLeg = index === focusedPlan.legs.length - 1;
                const isSafeSegment = focusedPlan.reachable && isFinalLeg;
                return (
                  <Polyline
                    key={`focused-leg-${focusedPlanNumber}-${index}`}
                    coordinates={leg.coordinates}
                    strokeColor={focusedPlan.reachable ? (isSafeSegment ? t.success : t.brand) : t.danger}
                    strokeWidth={5}
                    lineDashPattern={focusedPlan.reachable ? undefined : [6, 6]}
                    lineJoin="round"
                    lineCap="round"
                    zIndex={3}
                  />
                );
              })}

              {/* Total route failure fallback straight indicator line */}
              {!focusedPlan.reachable && focusedPlan.legs.length === 0 && (
                <Polyline
                  coordinates={[center, destination]}
                  strokeColor={t.danger}
                  strokeWidth={5}
                  lineDashPattern={[6, 6]}
                />
              )}

              {/* Numbered Charging Stop Markers along the focused / confirmed plan */}
              {focusedPlan.stops.map((stop, index) => {
                const brand = matchStationProvider(stop.station);
                return (
                  <StaticPinMarker
                    key={`focused-stop-${focusedPlanNumber}-${stop.station.id}`}
                    coordinate={{ latitude: stop.station.latitude, longitude: stop.station.longitude }}
                    anchor={{ x: 0.5, y: 1.4 }}
                    zIndex={50}
                    visualKey={`focused-${focusedPlanNumber}-${stop.station.id}-${index}-${themeMode}`}
                  >
                    <View
                      style={[
                        styles.stopBadge,
                        { borderColor: t.bg, backgroundColor: brand?.color || mapColors.chargerAC },
                      ]}
                    >
                      <Text style={styles.stopBadgeText}>{index + 1}</Text>
                    </View>
                    <Callout tooltip>
                      <View style={styles.calloutContainer}>
                        <Text style={styles.calloutTitle}>
                          Plan {focusedPlanNumber} · Stop {index + 1} · {stop.station.name}
                        </Text>
                        <View style={styles.calloutBadgeRow}>
                          <View style={[styles.calloutBadge, stop.station.type === 'DC' ? styles.badgeDC : styles.badgeAC]}>
                            <Text style={styles.calloutBadgeText}>{stop.station.powerKW} kW {stop.station.type}</Text>
                          </View>
                        </View>
                        <Text style={styles.calloutDetails}>
                          Charge {stop.arrivalSoC}% → {stop.departureSoC}% (+{stop.energyAddedKWh} kWh)
                        </Text>
                        <Text style={styles.calloutDetails}>
                          ~{Math.round(stop.chargeTimeMinutes)} min charging stop
                        </Text>
                      </View>
                    </Callout>
                  </StaticPinMarker>
                );
              })}
            </>
          );
        })()}

        {/* Destination Marker */}
        {destination && (
          <StaticPinMarker
            coordinate={destination}
            title="Destination"
            description={
              !tripPlan || tripPlan.directRoute
                ? 'Reachable directly'
                : tripPlan.reachable
                ? `${tripPlan.stops.length} charging stop${tripPlan.stops.length > 1 ? 's' : ''} required`
                : 'Out of range — no viable charging route found'
            }
            visualKey="destination-flag"
          >
            <View style={styles.destinationMarker}>
              <FontAwesome name="flag" size={12} color="#ffffff" />
            </View>
          </StaticPinMarker>
        )}
      </MapView>


      {/* Floating Station Detail Card (Smooth Slide-up & Fade-in animated) */}
      {renderedStation && (
        <Animated.View
          style={[
            styles.detailCard,
            elevation(themeMode, 'medium'),
            isCompactLandscape
              ? {
                  bottom: Math.max(12, insets.bottom),
                  width: Math.min(360, viewportWidth - insets.left - insets.right - 32),
                  maxHeight: viewportHeight - Math.max(insets.top, 12) - Math.max(insets.bottom, 12) - 16,
                }
              : null,
            {
              opacity: cardAnim,
              backgroundColor: cardBg,
              borderColor: cardBorder,
              transform: [
                {
                  translateY: cardAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [60, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.detailCardHeader}>
            <Text style={[styles.detailCardTitle, { color: textColor }]}>{renderedStation.name}</Text>
            <TouchableOpacity
              onPress={() => onSelectStation(null)}
              style={[styles.closeButton, { backgroundColor: t.surfaceRaised }]}
            >
              <FontAwesome name="close" size={12} color={subTextColor} />
            </TouchableOpacity>
          </View>
          
          <View style={styles.detailBadgeRow}>
            {(() => {
              const brand = matchStationProvider(renderedStation);
              return brand ? (
                <View style={[styles.detailBadge, { backgroundColor: brand.color }]}>
                  <Text style={styles.detailBadgeText}>{brand.shortName}</Text>
                </View>
              ) : null;
            })()}
            <View style={[styles.detailBadge, renderedStation.type === 'DC' ? styles.badgeDC : styles.badgeAC]}>
              <Text style={styles.detailBadgeText}>
                <FontAwesome name={renderedStation.type === 'DC' ? 'bolt' : 'plug'} size={10} color="#fff" />{' '}
                {renderedStation.type === 'DC' ? 'DC Fast' : 'AC Charge'}
              </Text>
            </View>
            <Text style={[styles.detailPower, { color: textColor }]}>{renderedStation.powerKW} kW</Text>
            {renderedStation.isTeslaOnly && (
              <View style={[styles.detailBadge, styles.badgeTeslaOnly]}>
                <Text style={styles.detailBadgeText}>Tesla Only</Text>
              </View>
            )}
            {renderedStation.isSimulated && (
              <View style={[styles.detailBadge, styles.badgeSimulated]}>
                <Text style={styles.detailBadgeText}>Simulated</Text>
              </View>
            )}
            {renderedStation.slots && (
              <Text style={[styles.detailDistance, { color: subTextColor }]}>
                <FontAwesome name="cube" size={10} color={subTextColor} /> {renderedStation.slots} {renderedStation.slots > 1 ? 'slots' : 'slot'}
              </Text>
            )}
            <Text style={[styles.detailDistance, { color: subTextColor }]}>
              <FontAwesome name="map-marker" size={10} color={subTextColor} /> {renderedStation.distanceKm.toFixed(1)} km
            </Text>
          </View>

          {renderedStation.operator && (
            <Text style={[styles.detailInfoText, { color: subTextColor }]}>
              <FontAwesome name="building-o" size={11} color={labelColor} /> <Text style={[styles.infoLabel, { color: labelColor }]}>Network: </Text>{renderedStation.operator}
            </Text>
          )}

          {renderedStation.address && (
            <Text style={[styles.detailInfoText, { color: subTextColor }]} numberOfLines={3}>
              <FontAwesome name="map-o" size={11} color={labelColor} /> <Text style={[styles.infoLabel, { color: labelColor }]}>Address: </Text>{renderedStation.address}
            </Text>
          )}

          {renderedStation.phone && (
            <Text style={[styles.detailInfoText, { color: subTextColor }]}>
              <FontAwesome name="phone" size={11} color={labelColor} /> <Text style={[styles.infoLabel, { color: labelColor }]}>Tel: </Text>{renderedStation.phone}
            </Text>
          )}

          {(() => {
            // When the card is showing a backup route's charging stop (see "View on map to
            // compare"), directions should run from the suggested/primary stop it's backing up
            // — not from the device's current GPS location — since that's the actual comparison
            // being made: "how do I get from my planned stop to this backup one".
            const isBackupStop = !!tripPlan?.alternative?.stops.some((s) => s.station.id === renderedStation.id);
            const primaryStop = tripPlan?.stops[0]?.station;
            const directionsOrigin = isBackupStop && primaryStop
              ? { latitude: primaryStop.latitude, longitude: primaryStop.longitude }
              : undefined;

            const launchStationDirections = () => {
              void openDirections(
                { latitude: renderedStation.latitude, longitude: renderedStation.longitude },
                {
                  origin: directionsOrigin,
                  destinationLabel: renderedStation.name,
                }
              );
            };

            return (
              <TouchableOpacity
                style={styles.directionsButton}
                onPress={() => {
                  // See `isSimulated` on `ChargingStation` — a synthetic placeholder location,
                  // not a confirmed real charger, so navigation apps may fail to route there at all.
                  if (renderedStation.isSimulated) {
                    Alert.alert(
                      'Estimated Charging Location',
                      "This is a simulated placeholder location, not a confirmed real-world station — your maps app may not be able to find a route to it. Continue anyway?",
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Continue', onPress: launchStationDirections },
                      ]
                    );
                    return;
                  }
                  launchStationDirections();
                }}
              >
                <Text style={styles.directionsButtonText} numberOfLines={1} ellipsizeMode="tail">
                  <FontAwesome name="location-arrow" size={12} color="#fff" />{' '}
                  {directionsOrigin ? 'Directions from Suggested Stop' : 'Navigate to Station'}
                </Text>
              </TouchableOpacity>
            );
          })()}
        </Animated.View>
      )}


    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  map: {
    ...StyleSheet.absoluteFill,
  },
  floatingControls: {
    position: 'absolute',
    top: 120, // Relocated below header buttons on the top right
    right: 16,
    flexDirection: 'column',
    gap: 8,
    alignItems: 'flex-end',
  },
  floatingButton: {
    backgroundColor: mapColors.surfaceRaised,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  buttonText: {
    color: mapColors.textPrimary,
    fontWeight: '600',
    fontSize: 12,
  },
  stationMarker: {
    padding: 6,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: '#ffffff', // Fixed white ring — a map-marker convention independent of theme
    backgroundColor: mapColors.surfaceRaised,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1.41,
    elevation: 2,
  },
  stationDotMarker: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: '#ffffff',
    backgroundColor: mapColors.surfaceRaised,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationClusterMarker: {
    paddingHorizontal: 7.5,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.92)',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  clusterPreferredBorder: {
    borderColor: '#FDE047',
  },
  clusterBrandDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  clusterCountText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  brandPinPill: {
    paddingHorizontal: 6.5,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandPinPreferred: {
    borderColor: '#FDE047',
    borderWidth: 1.8,
  },
  brandPinText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  brandLogoBadge: {
    backgroundColor: '#FFFFFF',
    borderRadius: radius.pill,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
  },
  brandLogoBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  brandPinMetaText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#FFFFFF',
    marginLeft: 4,
  },
  brandPinAvailPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    borderRadius: radius.pill,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    marginLeft: 4,
  },
  brandPinAvailText: {
    fontSize: 8.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  brandStatusPip: {
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
    marginLeft: 3.5,
    borderWidth: 0.75,
    borderColor: 'rgba(255, 255, 255, 0.85)',
  },
  genericPinCircle: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.9)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  genericPinDC: {
    backgroundColor: 'rgba(217, 119, 6, 0.92)',
  },
  genericPinAC: {
    backgroundColor: 'rgba(13, 148, 136, 0.92)',
  },
  compactStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginLeft: 3,
  },
  dotSlotsText: {
    fontSize: 8,
    fontWeight: 'bold',
    color: mapColors.textPrimary,
    marginLeft: 2,
  },
  markerDC: {
    borderColor: mapColors.chargerDC,
  },
  markerAC: {
    borderColor: mapColors.chargerAC,
  },
  markerPreferred: {
    borderColor: '#FACC15',
    borderWidth: 2,
  },
  markerEmoji: {
    fontSize: 12,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: 4,
  },
  innerStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusAvailable: {
    backgroundColor: mapColors.statusAvailable,
  },
  statusOccupied: {
    backgroundColor: mapColors.statusOccupied,
  },
  statusMaintenance: {
    backgroundColor: mapColors.statusMaintenance,
  },
  calloutContainer: {
    backgroundColor: mapColors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    width: 200,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  calloutTitle: {
    color: mapColors.textPrimary,
    fontWeight: '700',
    fontSize: 13,
    marginBottom: 6,
  },
  calloutBadgeRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 6,
  },
  calloutBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.xs,
  },
  calloutBadgeText: {
    color: mapColors.textPrimary,
    fontSize: 9,
    fontWeight: '700',
  },
  badgeDC: {
    backgroundColor: mapColors.chargerDC,
  },
  badgeAC: {
    backgroundColor: mapColors.chargerAC,
  },
  badgeTeslaOnly: {
    backgroundColor: mapColors.routeNeedsCharge, // amber — "restricted", same caution meaning it carries elsewhere in the app
  },
  badgeSimulated: {
    backgroundColor: mapColors.textTertiary, // neutral gray — "not a confirmed real station"
  },
  badgeAvailable: {
    backgroundColor: mapColors.statusAvailable,
  },
  badgeOccupied: {
    backgroundColor: mapColors.statusOccupied,
  },
  badgeMaintenance: {
    backgroundColor: mapColors.statusMaintenance,
  },
  calloutDetails: {
    color: mapColors.textSecondary,
    fontSize: 10,
    marginTop: 2,
  },
  calloutSubDetails: {
    color: mapColors.textTertiary,
    fontSize: 9,
    marginTop: 3,
  },
  detailCard: {
    position: 'absolute',
    bottom: 320, // Raised slightly to clear the floating car panel margins
    alignSelf: 'center',
    width: '90%',
    maxWidth: 450,
    backgroundColor: mapColors.surface,
    borderRadius: radius.xl,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: mapColors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
    zIndex: 20,
  },
  detailCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  detailCardTitle: {
    color: mapColors.textPrimary,
    fontWeight: '700',
    fontSize: 15,
    flex: 1,
    marginRight: 8,
  },
  closeButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    color: mapColors.textSecondary,
    fontSize: 16,
    fontWeight: '700',
  },
  detailBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  detailBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  detailBadgeText: {
    color: mapColors.textPrimary,
    fontSize: 10,
    fontWeight: '700',
  },
  detailPower: {
    color: mapColors.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  detailDistance: {
    color: mapColors.textSecondary,
    fontSize: 11,
  },
  detailInfoText: {
    color: mapColors.textSecondary,
    fontSize: 11.5,
    marginTop: 4,
    lineHeight: 16,
  },
  infoLabel: {
    color: mapColors.textTertiary,
    fontWeight: '600',
  },
  directionsButton: {
    backgroundColor: '#007AFF',
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  directionsButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  stopBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: mapColors.chargerAC,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
    elevation: 4,
  },
  stopBadgeText: {
    color: mapColors.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  altStopBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 3,
  },
  altStopBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  currentLocationHalo: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentLocationMarker: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 7,
  },
  destinationMarker: {
    backgroundColor: mapColors.statusOccupied,
    padding: 6,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
    elevation: 4,
  },
  loadingPill: {
    position: 'absolute',
    top: 70,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
    zIndex: 100,
  },
  loadingPillText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  recenterButton: {
    position: 'absolute',
    right: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
    zIndex: 15,
  },
});
