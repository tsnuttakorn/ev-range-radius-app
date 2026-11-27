import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  Alert,
  AppState,
  AppStateStatus,
  LayoutAnimation,
  StyleSheet,
  View,
  StatusBar,
  TouchableOpacity,
  Text,
  Modal,
  Platform,
  useWindowDimensions,
  ActivityIndicator,
} from 'react-native';
import { FontAwesome, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EVMapAdapter, IMapRef } from '../components/EVMapAdapter';
import { DynamicIslandPill } from '../components/DynamicIslandPill';
import { RangeControlPanel } from '../components/RangeControlPanel';
import { LocationSearchField } from '../components/LocationSearchField';
import { ActiveTripSummaryCard, TripItinerary } from '../components/TripItinerary';
import { CarPlayModeModal } from '../components/CarPlayModeModal';
import { ReportBugModal } from '../components/ReportBugModal';
import { SettingsModal } from '../components/SettingsModal';
import { NearbyChargersModal } from '../components/NearbyChargersModal';
import { fetchLiveWeather, fetchRouteElevationProfile } from '../utils/EnvironmentService';
import { appTranslations } from '../i18n/translations';
import { VehicleSelectModal } from './VehicleSelectModal';
import { useShallow } from 'zustand/react/shallow';
import { useEVStore } from '../store/useEVStore';
import { ChargingStation } from '../utils/StationGenerator';
import { MapCoordinates } from '../types/ev';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { getTheme, radius, elevation } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { openDirections } from '../utils/NavigationService';
import { RangeCalculator } from '../utils/RangeCalculator';
import {
  endNativeLiveActivity,
  hasHardwareDynamicIsland,
  syncNativeLiveActivity,
} from '../utils/LiveActivityService';
import {
  buildCarPlayPayload,
  CarPlayConnectionStatus,
  computeResponsiveLayout,
  getCarPlayConnectionStatus,
  isNativeCarPlayBridgeAvailable,
  syncCarPlayTelemetry,
} from '../utils/CarPlayService';

const TypedStatusBar = StatusBar as any;

export const HomeScreen: React.FC = () => {
  const {
    userLocation,
    setUserLocation,
    activeVehicle,
    currentSoC,
    targetReserveSoC,
    isAirConActive,
    drivingMode,
    rangeBoundarySource,
    setCurrentSoC,
    setDrivingMode,
    toggleAirCon,
    getCalculationResult,
    themeMode: themePreference,
    toggleThemeMode,
    vehicleColor,
    chargerTypeFilter,
    setChargerTypeFilter,
    setWeatherSnapshot,
    setRouteElevation,
    language,
    setLanguage,
  } = useEVStore(
    useShallow((state) => ({
      userLocation: state.userLocation,
      setUserLocation: state.setUserLocation,
      activeVehicle: state.activeVehicle,
      getCalculationResult: state.getCalculationResult,
      themeMode: state.themeMode,
      toggleThemeMode: state.toggleThemeMode,
      vehicleColor: state.vehicleColor,
      chargerTypeFilter: state.chargerTypeFilter,
      setChargerTypeFilter: state.setChargerTypeFilter,
      setWeatherSnapshot: state.setWeatherSnapshot,
      setRouteElevation: state.setRouteElevation,
      language: state.language,
      setLanguage: state.setLanguage,
      currentSoC: state.currentSoC,
      targetReserveSoC: state.targetReserveSoC,
      preferredMaxChargeSoC: state.preferredMaxChargeSoC,
      isAirConActive: state.isAirConActive,
      drivingMode: state.drivingMode,
      rangeBoundarySource: state.rangeBoundarySource,
      setCurrentSoC: state.setCurrentSoC,
      setDrivingMode: state.setDrivingMode,
      toggleAirCon: state.toggleAirCon,
    }))
  );
  const themeMode = useResolvedThemeMode();
  const str = appTranslations[language].home;
  const insets = useSafeAreaInsets();
  const [isAppActive, setIsAppActive] = useState<boolean>(AppState.currentState === 'active');
  const [reportBugVisible, setReportBugVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [nearbyModalVisible, setNearbyModalVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchLiveWeather(userLocation, isAirConActive).then((snap) => {
      if (!cancelled) setWeatherSnapshot(snap);
    });
    return () => {
      cancelled = true;
    };
  }, [userLocation.latitude, userLocation.longitude, isAirConActive, setWeatherSnapshot]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  const {
    safeRangeKm,
    maxRangeKm,
    maxBufferRangeKm,
    consumptionWhPerKm,
  } = useMemo(
    () => getCalculationResult(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeVehicle, currentSoC, targetReserveSoC, isAirConActive, drivingMode, getCalculationResult]
  );

  const [vehicleModalVisible, setVehicleModalVisible] = useState(false);
  const [carModeVisible, setCarModeVisible] = useState(false);
  const [selectedStation, setSelectedStation] = useState<ChargingStation | null>(null);
  const [destination, setDestination] = useState<MapCoordinates | null>(null);
  const [startQuery, setStartQuery] = useState('');
  const [destQuery, setDestQuery] = useState('');
  const [tripPlan, setTripPlan] = useState<SmartTripPlan | null>(null);
  const [isPlanningTrip, setIsPlanningTrip] = useState(false);
  const [isTripItineraryMinimized, setIsTripItineraryMinimized] = useState(false);
  const [collapsePanelTrigger, setCollapsePanelTrigger] = useState(0);
  // Preview index (0 = Plan 1, 1 = Plan 2) while swiping/comparing options before selecting
  const [previewPlanIndex, setPreviewPlanIndex] = useState<0 | 1>(0);
  // Confirmed plan index (null until user explicitly taps "Select Plan 1/2") — gates Dynamic Island
  // and switches HomeScreen into the compact Active Trip Summary card.
  const [confirmedPlanIndex, setConfirmedPlanIndex] = useState<0 | 1 | null>(null);
  const [isLoadingStations, setIsLoadingStations] = useState(false);
  const [isLiveTracking, setIsLiveTracking] = useState(true);
  const [mapSnapshot, setMapSnapshot] = useState<{
    stations: ChargingStation[];
    safePolygon: MapCoordinates[];
    maxPolygon: MapCoordinates[];
  }>({ stations: [], safePolygon: [], maxPolygon: [] });
  const [carPlayStatus, setCarPlayStatus] = useState<CarPlayConnectionStatus>({
    available: false,
    connected: false,
    orientation: 'landscape',
    width: 0,
    height: 0,
    interfaceStyle: 'unspecified',
  });

  const mapRef = useRef<IMapRef>(null);

  const { width, height } = useWindowDimensions();
  const layout = useMemo(
    () => computeResponsiveLayout(width, height, insets),
    [width, height, insets.top, insets.bottom, insets.left, insets.right]
  );

  const hasHardwareIsland = hasHardwareDynamicIsland(insets.top);
  const topClearance = Math.max(insets.top + (hasHardwareIsland && !layout.isLandscape ? 6 : 6), 14);

  const confirmedTripPlan = useMemo<SmartTripPlan | null>(() => {
    if (confirmedPlanIndex === null || !tripPlan || !tripPlan.reachable) return null;
    if (confirmedPlanIndex === 1 && tripPlan.alternative?.reachable) {
      return tripPlan.alternative;
    }
    return tripPlan;
  }, [confirmedPlanIndex, tripPlan]);

  const activeMapPlanIndex: 0 | 1 =
    confirmedPlanIndex !== null ? confirmedPlanIndex : previewPlanIndex;

  // Dynamic Island shows the confirmed active trip ONLY after the user taps "Select Plan";
  // while idle or still comparing Plan 1 vs Plan 2, Dynamic Island shows normal safe range time.
  const estimatedDriveTimeMinutes = useMemo(() => {
    if (confirmedTripPlan && confirmedTripPlan.reachable) {
      return Math.round(
        confirmedTripPlan.directRoute
          ? confirmedTripPlan.totalDriveTimeMinutes
          : confirmedTripPlan.totalTripTimeMinutes
      );
    }
    if (safeRangeKm <= 0) return 0;
    const avgSpeed = RangeCalculator.getAvgSpeedKmH(drivingMode);
    return Math.max(1, Math.round((safeRangeKm / avgSpeed) * 60));
  }, [confirmedTripPlan, safeRangeKm, drivingMode]);

  const handleMapDataSnapshot = useCallback(
    (snapshot: {
      stations: ChargingStation[];
      safePolygon: MapCoordinates[];
      maxPolygon: MapCoordinates[];
    }) => {
      setMapSnapshot(snapshot);
    },
    []
  );

  const shouldBuildCarPlayPayload =
    carModeVisible || carPlayStatus.connected || isNativeCarPlayBridgeAvailable();

  const carPlayPayload = useMemo(() => {
    if (!shouldBuildCarPlayPayload) return null;
    return buildCarPlayPayload({
      vehicleName: activeVehicle.modelName,
      batteryCapacityKWh: activeVehicle.batteryCapacityKWh,
      currentSoC,
      targetReserveSoC,
      safeRangeKm,
      maxRangeKm,
      consumptionWhPerKm,
      drivingMode,
      boundarySource: rangeBoundarySource,
      userLocation,
      safeRangePolygon: mapSnapshot.safePolygon,
      maxRangePolygon: mapSnapshot.maxPolygon,
      stations: mapSnapshot.stations,
      tripPlan: confirmedTripPlan ?? tripPlan,
      destinationName: destQuery,
      destination,
    });
  }, [
    shouldBuildCarPlayPayload,
    activeVehicle.modelName,
    activeVehicle.batteryCapacityKWh,
    currentSoC,
    targetReserveSoC,
    safeRangeKm,
    maxRangeKm,
    consumptionWhPerKm,
    drivingMode,
    rangeBoundarySource,
    userLocation,
    mapSnapshot,
    confirmedTripPlan,
    tripPlan,
    destQuery,
    destination,
  ]);

  // Sync live EV range polygons, nearby DC/AC stations, and same-lane trip stops to native Apple
  // CarPlay — throttled and paused when backgrounded so zero JSON serialization runs idle.
  useEffect(() => {
    if (!isAppActive || !carPlayPayload) return;
    if (!carPlayStatus.connected && !carPlayStatus.available) return;
    const timer = setTimeout(() => {
      syncCarPlayTelemetry(carPlayPayload);
    }, 800);
    return () => clearTimeout(timer);
  }, [carPlayPayload, carPlayStatus.connected, carPlayStatus.available, isAppActive]);

  // Poll native Apple CarPlay connection & orientation status (no-op in Expo Go / Android)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await getCarPlayConnectionStatus();
      if (!cancelled) {
        setCarPlayStatus(status);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [carModeVisible]);

  // Sync telemetry to the REAL iOS ActivityKit Dynamic Island & Lock Screen Live Activity.
  // ONLY runs while the user has an explicitly confirmed active trip ("Select Plan 1 / 2").
  // When idle, comparing plans, or after ending/switching a trip, immediately dismisses any
  // active or orphaned Live Activity so Dynamic Island never stays stuck.
  useEffect(() => {
    if (!isAppActive) return;
    if (!confirmedTripPlan) {
      void endNativeLiveActivity();
      return;
    }
    const timer = setTimeout(() => {
      void syncNativeLiveActivity({
        vehicleName: activeVehicle.modelName,
        currentSoC,
        targetReserveSoC,
        safeRangeKm,
        consumptionWhPerKm,
        drivingMode,
        boundarySource: rangeBoundarySource,
        isPlanningTrip: false,
        tripPlan: confirmedTripPlan,
        estimatedDriveTimeMinutes,
        vehicleColor,
      });
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [
    activeVehicle.modelName,
    currentSoC,
    targetReserveSoC,
    safeRangeKm,
    consumptionWhPerKm,
    drivingMode,
    rangeBoundarySource,
    confirmedTripPlan,
    estimatedDriveTimeMinutes,
    vehicleColor,
    isAppActive,
  ]);

  useEffect(() => {
    return () => {
      void endNativeLiveActivity();
    };
  }, []);

  const t = getTheme(themeMode);
  const isLight = themeMode === 'light';

  const clearTrip = () => {
    setDestination(null);
    setDestQuery('');
    setStartQuery('');
    setTripPlan(null);
    setConfirmedPlanIndex(null);
    setPreviewPlanIndex(0);
    setIsTripItineraryMinimized(false);
    void endNativeLiveActivity();
  };

  const handleSelectNewDestination = useCallback((coords: MapCoordinates | null) => {
    setDestination(coords);
    setConfirmedPlanIndex(null);
    setPreviewPlanIndex(0);
    if (!coords) {
      setTripPlan(null);
    }
  }, []);

  const handleNavigateActiveTrip = () => {
    const navPlan = confirmedTripPlan ?? tripPlan;
    if (!navPlan || !navPlan.reachable || navPlan.legs.length === 0) return;
    const launch = () => {
      const origin = navPlan.legs[0].from;
      const dest = navPlan.legs[navPlan.legs.length - 1].to;
      const waypoints = navPlan.stops.map((stop) => ({
        latitude: stop.station.latitude,
        longitude: stop.station.longitude,
      }));
      void openDirections(dest, {
        origin,
        waypoints,
        destinationLabel: destQuery.trim() || undefined,
      });
    };

    if (navPlan.stops.some((s) => s.station.isSimulated)) {
      Alert.alert(
        'Estimated Charging Location',
        'This route includes a simulated charging stop that isn\'t a confirmed real-world station. Continue anyway?',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue', onPress: launch },
        ]
      );
      return;
    }
    launch();
  };

  const tripBorderColor = !destination
    ? t.border
    : confirmedTripPlan
    ? confirmedTripPlan.directRoute
      ? t.success
      : t.brand
    : !tripPlan || isPlanningTrip
    ? t.brand
    : !tripPlan.reachable
    ? t.danger
    : tripPlan.directRoute
    ? t.success
    : t.reserve;

  const renderTripCard = () => {
    // Once the user confirms Plan 1 or Plan 2, collapse the tall search/compare sheet into a
    // sleek, compact Active Trip Summary Card with 1-tap Navigate, next stop, and Live Island sync.
    if (destination && confirmedTripPlan) {
      const activeNumber: 1 | 2 =
        confirmedPlanIndex === 1 && tripPlan?.alternative?.reachable ? 2 : 1;
      return (
        <View
          style={[
            styles.tripCard,
            {
              backgroundColor: t.surfaceGlass,
              borderColor: tripPlan && !tripPlan.reachable ? t.danger : t.borderSubtle,
            },
            elevation(themeMode, 'medium'),
          ]}
        >
          <ActiveTripSummaryCard
            plan={confirmedTripPlan}
            planNumber={activeNumber}
            destinationLabel={destQuery.trim() || undefined}
            theme={t}
            maxStopsHeight={Math.max(160, layout.maxItineraryHeight - 40)}
            onChangePlan={() => {
              setPreviewPlanIndex(activeNumber === 2 ? 1 : 0);
              setConfirmedPlanIndex(null);
              setIsTripItineraryMinimized(false);
              void endNativeLiveActivity();
            }}
            onEndTrip={clearTrip}
          />
        </View>
      );
    }

    if (!destination) {
      return (
        <View>
          <View
            style={[
              styles.searchOnlyWrap,
              elevation(themeMode, 'medium'),
            ]}
          >
            <LocationSearchField
              theme={t}
              size="compact"
              icon="search"
              placeholder={str.searchPlaceholder}
              emptyHint={str.searchHint}
              value={destQuery}
              onChangeText={setDestQuery}
              onSelect={(item) => {
                const coords = { latitude: parseFloat(item.lat), longitude: parseFloat(item.lon) };
                handleSelectNewDestination(coords);
                setDestQuery(item.display_name.split(',')[0]);
              }}
            />
          </View>
          <View style={styles.chargerFilterRow}>
            {(['ALL', 'DC', 'AC'] as const).map((filterKey) => {
              const active = chargerTypeFilter === filterKey;
              const label = filterKey === 'ALL' ? str.allChargers : filterKey === 'DC' ? str.dcFast : str.ac;
              const activeBg = t.brand;
              return (
                <TouchableOpacity
                  key={filterKey}
                  activeOpacity={0.8}
                  onPress={() => setChargerTypeFilter(filterKey)}
                  style={[
                    styles.chargerFilterChip,
                    {
                      backgroundColor: active ? activeBg : t.surfaceGlass,
                      borderColor: active ? activeBg : t.border,
                    },
                    elevation(themeMode, 'soft'),
                  ]}
                >
                  {filterKey !== 'ALL' && (
                    <FontAwesome
                      name={filterKey === 'DC' ? 'bolt' : 'plug'}
                      size={10.5}
                      color={
                        filterKey === 'DC'
                          ? '#FF8ABF'
                          : active
                          ? '#FFFFFF'
                          : t.brand
                      }
                      style={{ marginRight: 5 }}
                    />
                  )}
                  <Text
                    style={[
                      styles.chargerFilterText,
                      {
                        color: active ? '#FFFFFF' : t.textSecondary,
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      );
    }

    return (
      <View
        style={[
          styles.tripCard,
          {
            backgroundColor: t.surfaceGlass,
            borderColor: tripPlan && !tripPlan.reachable ? t.danger : t.borderSubtle,
          },
          elevation(themeMode, 'medium'),
          isTripItineraryMinimized && { paddingBottom: 10 },
        ]}
      >
        <View style={styles.destRow}>
          <View style={{ flex: 1 }}>
            <LocationSearchField
              theme={t}
              size="compact"
              variant="inset"
              icon="search"
              placeholder={str.searchPlaceholder}
              emptyHint={str.searchHint}
              value={destQuery}
              onChangeText={setDestQuery}
              onSelect={(item) => {
                const coords = { latitude: parseFloat(item.lat), longitude: parseFloat(item.lon) };
                handleSelectNewDestination(coords);
                setDestQuery(item.display_name.split(',')[0]);
              }}
            />
          </View>
          <TouchableOpacity
            onPress={clearTrip}
            style={[styles.clearIconButton, { backgroundColor: t.surfaceRaised }]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <FontAwesome name="close" size={13} color={t.textSecondary} />
          </TouchableOpacity>
        </View>

        {destination && (
          <>
            <View style={styles.startRow}>
              <Text style={[styles.startLabel, { color: t.textTertiary }]}>{str.fromLabel}</Text>
              <View style={{ flex: 1 }}>
                <LocationSearchField
                  theme={t}
                  size="compact"
                  variant="inset"
                  icon="circle"
                  placeholder={str.currentLocation}
                  value={startQuery}
                  onChangeText={setStartQuery}
                  onSelect={(item) => {
                    const coords = { latitude: parseFloat(item.lat), longitude: parseFloat(item.lon) };
                    setIsLiveTracking(false);
                    setUserLocation(coords);
                    setStartQuery(item.display_name.split(',')[0]);
                    mapRef.current?.panTo(coords);
                  }}
                />
              </View>
              {startQuery.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setStartQuery('');
                    setIsLiveTracking(true);
                    mapRef.current?.recenter();
                  }}
                  style={[styles.useCurrentButton, { backgroundColor: t.infoDim }]}
                >
                  <FontAwesome name="location-arrow" size={10} color={t.info} />
                  <Text style={[styles.useCurrentText, { color: t.info }]}>Current</Text>
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                const nextMinimized = !isTripItineraryMinimized;
                setIsTripItineraryMinimized(nextMinimized);
                if (!nextMinimized) {
                  setCollapsePanelTrigger((n) => n + 1);
                }
              }}
              style={[styles.itineraryHeader, isTripItineraryMinimized && { paddingBottom: 2 }]}
            >
              <View style={styles.itineraryHeaderLeft}>
                <FontAwesome name="map-signs" size={12} color={t.brand} style={{ marginRight: 6 }} />
                <Text style={[styles.itineraryHeaderText, { color: t.textSecondary }]}>
                  {isTripItineraryMinimized
                    ? 'Show Suggested Plans'
                    : tripPlan?.alternative?.reachable
                    ? 'Suggested Plans (1 & 2)'
                    : 'Suggested Plan'}
                </Text>
              </View>
              <FontAwesome name={isTripItineraryMinimized ? 'chevron-down' : 'chevron-up'} size={12} color={t.textTertiary} />
            </TouchableOpacity>

            {!isTripItineraryMinimized && (
              <>
                <View style={[styles.dividerLine, { backgroundColor: t.borderSubtle }]} />
                <TripItinerary
                  plan={tripPlan}
                  isCalculating={isPlanningTrip}
                  theme={t}
                  destinationLabel={destQuery.trim() || undefined}
                  maxBodyHeight={Math.max(160, layout.maxItineraryHeight - 95)}
                  previewPlanIndex={previewPlanIndex}
                  onPreviewPlanIndexChange={setPreviewPlanIndex}
                  onConfirmPlan={(idx) => {
                    setPreviewPlanIndex(idx);
                    setConfirmedPlanIndex(idx);
                  }}
                />
              </>
            )}
          </>
        )}

        {isLoadingStations && (
          <View style={[styles.cardLoadingRow, { borderTopColor: t.borderSubtle }]}>
            <ActivityIndicator size="small" color={t.brand} style={{ marginRight: 6 }} />
            <Text style={[styles.cardLoadingText, { color: t.textSecondary }]}>
              Updating nearby chargers…
            </Text>
          </View>
        )}
      </View>
    );
  };

  const renderHeaderActions = () => (
    <View style={styles.actionRow} pointerEvents="box-none">
      <TouchableOpacity
        style={[
          styles.vehicleButton,
          { backgroundColor: t.surfaceGlass, borderColor: t.border },
          elevation(themeMode, 'soft'),
        ]}
        onPress={() => setVehicleModalVisible(true)}
        activeOpacity={0.85}
      >
        <View style={[styles.vehicleIconWrap, { backgroundColor: t.brandDim }]}>
          <FontAwesome name="car" size={12} color={t.brand} />
        </View>
        <Text style={[styles.buttonText, { color: t.textPrimary }]} numberOfLines={1}>
          {activeVehicle.modelName}
        </Text>
        <FontAwesome name="angle-down" size={14} color={t.textTertiary} />
      </TouchableOpacity>

      <View style={styles.headerIconsGroup}>
        <TouchableOpacity
          style={[
            styles.iconButton,
            { backgroundColor: t.surfaceGlass, borderColor: t.border },
            elevation(themeMode, 'soft'),
          ]}
          onPress={() => setNearbyModalVisible(true)}
          activeOpacity={0.85}
          accessibilityLabel="Open nearby chargers list"
        >
          <MaterialCommunityIcons name="ev-station" size={17} color="#FF8ABF" />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.iconButton,
            {
              backgroundColor: carPlayStatus.connected ? t.brandDim : t.surfaceGlass,
              borderColor: carPlayStatus.connected ? t.brand : t.border,
            },
            elevation(themeMode, 'soft'),
          ]}
          onPress={() => setCarModeVisible(true)}
          activeOpacity={0.85}
          accessibilityLabel="Open CarPlay / Car Mode HUD"
        >
          <MaterialCommunityIcons name="car-connected" size={17} color={t.brand} />
          {carPlayStatus.connected && <View style={styles.carPlayConnectedDot} />}
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.iconButton,
            { backgroundColor: t.surfaceGlass, borderColor: t.border },
            elevation(themeMode, 'soft'),
          ]}
          onPress={() => mapRef.current?.panTo(userLocation)}
          activeOpacity={0.85}
          accessibilityLabel="Recenter map on EV"
        >
          <FontAwesome name="location-arrow" size={15} color={t.info} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.iconButton,
            { backgroundColor: t.surfaceGlass, borderColor: t.border },
            elevation(themeMode, 'soft'),
          ]}
          onPress={() => setSettingsVisible(true)}
          activeOpacity={0.85}
          accessibilityLabel="Open app settings"
        >
          <FontAwesome name="cog" size={16} color={t.textPrimary} />
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <TypedStatusBar barStyle={t.statusBarStyle} />

      <EVMapAdapter
        ref={mapRef}
        center={userLocation}
        safeRadiusKm={safeRangeKm}
        maxRadiusKm={maxRangeKm}
        onCenterChange={setUserLocation}
        selectedStation={selectedStation}
        onSelectStation={(station) => {
          setSelectedStation(station);
          if (station) {
            setCollapsePanelTrigger((n) => n + 1);
          }
        }}
        destination={destination}
        onSelectDestination={handleSelectNewDestination}
        comparingStationId={selectedStation?.id ?? null}
        activePlanIndex={activeMapPlanIndex}
        isPlanConfirmed={confirmedTripPlan !== null}
        isLiveTracking={isLiveTracking}
        onLiveTrackingInterrupted={() => setIsLiveTracking(false)}
        onTripPlanChange={({ plan, isCalculating }) => {
          setTripPlan(plan);
          setIsPlanningTrip(isCalculating);
          if (!isCalculating && plan && plan.reachable) {
            setIsTripItineraryMinimized(false);
            if (!plan.alternative?.reachable) {
              setPreviewPlanIndex(0);
              setConfirmedPlanIndex((prev) => (prev === 1 ? 0 : prev));
            }
            const poly = plan.legs.flatMap((leg) => leg.coordinates);
            void fetchRouteElevationProfile(poly).then((elev) => {
              setRouteElevation(elev);
            });
          } else if (!plan) {
            setRouteElevation(null);
          }
        }}
        onLoadingStationsChange={setIsLoadingStations}
        onMapDataSnapshot={handleMapDataSnapshot}
      />

      {layout.useSplitLayout ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.wideOverlayContainer,
            {
              paddingTop: layout.verticalSafePaddingTop,
              paddingBottom: layout.verticalSafePaddingBottom,
              paddingLeft: layout.horizontalSafePaddingLeft,
              paddingRight: layout.horizontalSafePaddingRight,
            },
          ]}
        >
          <View style={[styles.wideLeftColumn, { width: layout.columnWidth }]} pointerEvents="box-none">
            {renderHeaderActions()}
            {renderTripCard()}
          </View>

          <View style={[styles.wideRightColumn, { width: layout.columnWidth }]} pointerEvents="box-none">
            <RangeControlPanel
              isWide={true}
              isCompactLandscape={layout.isCompactLandscape}
              maxPanelHeight={layout.maxPanelHeight}
              isPlanning={!!destination}
              onMaximize={() => setSelectedStation(null)}
            />
          </View>
        </View>
      ) : (
        <>
          <View
            pointerEvents="box-none"
            style={[styles.headerContainer, { paddingTop: topClearance }]}
          >
            {Platform.OS === 'android' && (
              <View pointerEvents="box-none" style={{ alignItems: 'center', marginBottom: 8 }}>
                <DynamicIslandPill
                  vehicleName={activeVehicle.modelName}
                  currentSoC={currentSoC}
                  targetReserveSoC={targetReserveSoC}
                  safeRangeKm={safeRangeKm}
                  maxBufferRangeKm={maxBufferRangeKm}
                  usableBatteryKWh={activeVehicle.batteryCapacityKWh}
                  consumptionWhPerKm={consumptionWhPerKm}
                  drivingMode={drivingMode}
                  boundarySource={rangeBoundarySource}
                  isPlanningTrip={Boolean(confirmedTripPlan)}
                  isLoadingStations={Boolean(destination && !tripPlan)}
                  tripPlan={confirmedTripPlan}
                  estimatedDriveTimeMinutes={estimatedDriveTimeMinutes}
                  isAppActive={isAppActive}
                  nativeLiveActivityActive={Boolean(confirmedTripPlan)}
                  vehicleColor={vehicleColor}
                  onOpenVehiclePicker={() => setVehicleModalVisible(true)}
                  onNavigateTrip={confirmedTripPlan?.reachable ? handleNavigateActiveTrip : undefined}
                />
              </View>
            )}
            {renderHeaderActions()}
            {renderTripCard()}
          </View>

          <RangeControlPanel
            isPlanning={!!destination}
            maxPanelHeight={layout.maxPanelHeight}
            collapseTrigger={collapsePanelTrigger}
            onMaximize={() => {
              setSelectedStation(null);
              if (destination && !isTripItineraryMinimized) {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setIsTripItineraryMinimized(true);
              }
            }}
          />
        </>
      )}

      <Modal
        visible={vehicleModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
        onRequestClose={() => setVehicleModalVisible(false)}
      >
        <VehicleSelectModal onClose={() => setVehicleModalVisible(false)} />
      </Modal>

      <Modal
        visible={carModeVisible}
        animationType="fade"
        presentationStyle="fullScreen"
        supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
        onRequestClose={() => setCarModeVisible(false)}
      >
        <CarPlayModeModal
          vehicleName={activeVehicle.modelName}
          currentSoC={currentSoC}
          targetReserveSoC={targetReserveSoC}
          safeRangeKm={safeRangeKm}
          maxBufferRangeKm={maxBufferRangeKm}
          consumptionWhPerKm={consumptionWhPerKm}
          drivingMode={drivingMode}
          isAirConActive={isAirConActive}
          tripPlan={confirmedTripPlan ?? tripPlan}
          nearbyStations={carPlayPayload?.nearbyStations ?? []}
          carPlayStatus={carPlayStatus}
          onChangeSoC={setCurrentSoC}
          onChangeDrivingMode={setDrivingMode}
          onToggleAirCon={toggleAirCon}
          onOpenVehiclePicker={() => {
            setCarModeVisible(false);
            setVehicleModalVisible(true);
          }}
          onNavigateActiveTrip={tripPlan?.reachable ? handleNavigateActiveTrip : undefined}
          onClose={() => setCarModeVisible(false)}
        />
      </Modal>

      <SettingsModal
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
        onOpenReportBug={() => setReportBugVisible(true)}
      />

      <ReportBugModal
        visible={reportBugVisible}
        onClose={() => setReportBugVisible(false)}
      />

      <NearbyChargersModal
        visible={nearbyModalVisible}
        stations={mapSnapshot.stations}
        userLocation={userLocation}
        onSelectStation={(station) => {
          setSelectedStation(station);
          mapRef.current?.panTo({ latitude: station.latitude, longitude: station.longitude });
        }}
        onClose={() => setNearbyModalVisible(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    zIndex: 20,
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerIconsGroup: {
    flexDirection: 'row',
    gap: 10,
  },
  vehicleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingVertical: 7,
    paddingHorizontal: 10,
    paddingRight: 14,
    flexShrink: 1,
    marginRight: 8,
  },
  vehicleIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    position: 'relative',
  },
  carPlayConnectedDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#65A30D',
  },
  buttonText: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  searchOnlyWrap: {
    marginTop: 8,
    borderRadius: 999,
  },
  chargerFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  chargerFilterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  chargerFilterText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tripCard: {
    borderRadius: 24,
    padding: 14,
    marginTop: 10,
    borderWidth: 1,
  },
  destRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clearIconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  startLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    width: 34,
  },
  useCurrentButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  useCurrentText: {
    fontSize: 11,
    fontWeight: '600',
  },
  itineraryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 4,
    marginTop: 4,
  },
  itineraryHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itineraryHeaderText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  cardLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
    marginTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  cardLoadingText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  dividerLine: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 8,
  },
  wideOverlayContainer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 20,
  },
  wideLeftColumn: {
    height: '100%',
  },
  wideRightColumn: {
    height: '100%',
    justifyContent: 'flex-end',
  },
});

export default HomeScreen;
