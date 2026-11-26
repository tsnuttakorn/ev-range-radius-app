import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { FontAwesome, MaterialCommunityIcons } from '@expo/vector-icons';
import { DrivingMode, RangeBoundarySource } from '../types/ev';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { radius } from '../theme/tokens';
import { formatCompactDriveTime } from '../utils/LiveActivityService';
import { formatMinutes } from '../utils/formatMinutes';

export interface DynamicIslandPillProps {
  vehicleName: string;
  currentSoC: number;
  targetReserveSoC: number;
  safeRangeKm: number;
  maxBufferRangeKm: number;
  usableBatteryKWh: number;
  consumptionWhPerKm: number;
  drivingMode: DrivingMode;
  boundarySource: RangeBoundarySource;
  isPlanningTrip: boolean;
  isLoadingStations: boolean;
  tripPlan: SmartTripPlan | null;
  estimatedDriveTimeMinutes: number;
  /** Pauses all animations whenever the app moves to background so zero CPU ticks run idle. */
  isAppActive?: boolean;
  /** True when the real native iOS ActivityKit Live Activity is armed for Lock Screen / Home Screen. */
  nativeLiveActivityActive?: boolean;
  /** User-selected EV paint color for the car & Dynamic Island accent. */
  vehicleColor?: string;
  onOpenVehiclePicker: () => void;
  onNavigateTrip?: () => void;
}

const MODE_LABELS: Record<DrivingMode, string> = {
  CITY: 'City',
  MIXED: 'Mixed',
  HIGHWAY: 'Highway',
};

/**
 * Cute, compact, animated Dynamic Island pill & expandable Live Activity card:
 * - Left: Cute animated EV car with speed streaks & headlight driving right toward the battery
 * - Center: Crisp distance (km) + travel time over a subtle animated dashed road track
 * - Right: Cute glowing rounded battery capsule with live liquid fill + percentage
 *
 * Automatically suspends its animation loop whenever `isAppActive` is false to eliminate
 * background CPU/battery load.
 */
export const DynamicIslandPill: React.FC<DynamicIslandPillProps> = ({
  vehicleName,
  currentSoC,
  targetReserveSoC,
  safeRangeKm,
  maxBufferRangeKm,
  usableBatteryKWh,
  consumptionWhPerKm,
  drivingMode,
  boundarySource,
  isPlanningTrip,
  isLoadingStations,
  tripPlan,
  estimatedDriveTimeMinutes,
  isAppActive = true,
  nativeLiveActivityActive = false,
  vehicleColor = '#FF8ABF',
  onOpenVehiclePicker,
  onNavigateTrip,
}) => {
  const [expanded, setExpanded] = useState(false);
  const expandAnim = useRef(new Animated.Value(0)).current;
  const driveAnim = useRef(new Animated.Value(0)).current;
  const roadDashAnim = useRef(new Animated.Value(0)).current;

  // Smooth continuous cute driving bob + road-dash scroll while foregrounded ONLY
  useEffect(() => {
    if (!isAppActive) {
      driveAnim.stopAnimation();
      roadDashAnim.stopAnimation();
      return;
    }

    const carLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(driveAnim, {
          toValue: 1,
          duration: 950,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(driveAnim, {
          toValue: 0,
          duration: 950,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    const roadLoop = Animated.loop(
      Animated.timing(roadDashAnim, {
        toValue: 1,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );

    carLoop.start();
    roadLoop.start();
    return () => {
      carLoop.stop();
      roadLoop.stop();
    };
  }, [isAppActive, driveAnim, roadDashAnim]);

  useEffect(() => {
    Animated.spring(expandAnim, {
      toValue: expanded ? 1 : 0,
      useNativeDriver: true,
      damping: 18,
      stiffness: 210,
    }).start();
  }, [expanded, expandAnim]);

  const isLiveRoads = boundarySource !== 'OFFLINE';
  const hasTrip = !!tripPlan || isPlanningTrip;
  const firstStop = tripPlan?.stops[0];

  const isWarning =
    (tripPlan && !tripPlan.reachable) || currentSoC <= targetReserveSoC;
  const isChargingTrip = Boolean(tripPlan && tripPlan.reachable && !tripPlan.directRoute);

  const accentColor = isPlanningTrip
    ? vehicleColor
    : isWarning
    ? '#FF453A'
    : isChargingTrip
    ? '#FF9F0A'
    : vehicleColor;

  const batteryFillColor =
    currentSoC <= 18 || isWarning
      ? '#FF453A'
      : currentSoC <= 35
      ? '#FF9F0A'
      : '#30D158';

  const socPct = Math.max(0, Math.min(100, Math.round(currentSoC)));
  const reservePct = Math.max(0, Math.min(100, targetReserveSoC));
  const reserveFillPct = Math.min(socPct, reservePct);
  const usableFillPct = Math.max(0, socPct - reservePct);

  // Proximity-to-battery energy trail: calm emerald far from battery, warm amber midway, danger red near battery
  const trailColor =
    socPct <= 25 || socPct <= reservePct
      ? '#FF453A'
      : socPct <= 55
      ? '#F59E0B'
      : '#34D399';

  const displayDistanceKm =
    tripPlan && tripPlan.reachable
      ? Math.max(1, Math.round(tripPlan.totalDistanceKm))
      : Math.max(0, Math.round(safeRangeKm));

  const displayTimeText = isPlanningTrip
    ? 'Routing…'
    : tripPlan && !tripPlan.reachable
    ? 'Low'
    : formatCompactDriveTime(estimatedDriveTimeMinutes);

  // Cute car glides gently forward-back toward the battery + slight engine bounce
  const carTranslateX = driveAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-2.5, 4.5],
  });
  const carBounceY = driveAnim.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, -1, 0],
  });
  const streakOpacity = driveAnim.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.35, 1, 0.45],
  });
  // Road dashes scroll right-to-left under the car to create the illusion of driving right!
  const roadScrollX = roadDashAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -12],
  });

  // In expanded track, position car along the road based on battery used (full = left, low = near battery)
  const expandedTrackFraction = Math.max(0.04, Math.min(0.68, (100 - socPct) / 100 * 0.64 + 0.04));

  const toggleExpanded = () => setExpanded((prev) => !prev);

  const renderCuteBatteryIcon = (large = false) => {
    const w = large ? 28 : 22;
    const h = large ? 14 : 11.5;
    const fillW = Math.max(3, ((w - 4) * Math.max(4, socPct)) / 100);
    return (
      <View style={styles.batteryIconRow}>
        <View style={[styles.batteryBody, { width: w, height: h, borderRadius: large ? 4.5 : 3.5 }]}>
          <View
            style={[
              styles.batteryFill,
              {
                width: fillW,
                height: h - 4,
                borderRadius: large ? 2.5 : 2,
                backgroundColor: batteryFillColor,
              },
            ]}
          />
          <FontAwesome
            name="bolt"
            size={large ? 8 : 6.5}
            color="#FFFFFF"
            style={styles.batteryBoltOverlay}
          />
        </View>
        <View style={[styles.batteryNub, { height: large ? 6 : 5 }]} />
      </View>
    );
  };

  if (!expanded) {
    return (
      <View style={styles.pillCenterWrap} pointerEvents="box-none">
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={toggleExpanded}
          style={[styles.compactPill, { borderColor: `${accentColor}48` }]}
          accessibilityRole="button"
          accessibilityLabel="Expand EV Dynamic Island"
        >
          {/* LEFT: Cute animated EV car driving toward the battery on the right */}
          <View style={styles.compactCarZone}>
            {isPlanningTrip || isLoadingStations ? (
              <ActivityIndicator size="small" color={accentColor} style={{ transform: [{ scale: 0.68 }] }} />
            ) : (
              <Animated.View
                style={[
                  styles.animatedCarGroup,
                  { transform: [{ translateX: carTranslateX }, { translateY: carBounceY }] },
                ]}
              >
                <Animated.View style={[styles.speedStreaks, { opacity: streakOpacity }]}>
                  <View style={[styles.streakLine, { width: 5, backgroundColor: trailColor }]} />
                  <View style={[styles.streakLine, { width: 8, backgroundColor: trailColor, opacity: 0.7 }]} />
                  <View style={[styles.streakLine, { width: 4, backgroundColor: trailColor, opacity: 0.45 }]} />
                </Animated.View>
                <MaterialCommunityIcons name="car-side" size={16} color={vehicleColor} />
                <View style={[styles.headlightDot, { backgroundColor: '#FFF3B0' }]} />
              </Animated.View>
            )}
          </View>

          {/* CENTER: Crisp km + travel time above cute moving mini road dashes */}
          <View style={styles.compactCenterCol}>
            <View style={styles.compactTelemetryRow}>
              <Text style={styles.compactKmText} numberOfLines={1}>
                {displayDistanceKm} km
              </Text>
              <Text style={styles.compactDotSep}>·</Text>
              <Text style={[styles.compactTimeText, { color: accentColor }]} numberOfLines={1}>
                {displayTimeText}
              </Text>
            </View>
            <View style={styles.miniRoadClip}>
              <Animated.View
                style={[styles.miniRoadDashStrip, { transform: [{ translateX: roadScrollX }] }]}
              >
                {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((idx) => (
                  <View
                    key={idx}
                    style={[styles.miniRoadDash, { backgroundColor: `${trailColor}77` }]}
                  />
                ))}
              </Animated.View>
            </View>
          </View>

          {/* RIGHT: Cute glowing battery capsule + SoC % */}
          <View style={styles.compactBatteryZone}>
            {renderCuteBatteryIcon(false)}
            <Text style={[styles.compactSocText, { color: batteryFillColor }]}>{socPct}%</Text>
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.expandedCenterWrap} pointerEvents="box-none">
      <Animated.View
        style={[
          styles.expandedCard,
          {
            borderColor: `${accentColor}48`,
            opacity: expandAnim.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }),
            transform: [
              {
                scale: expandAnim.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }),
              },
            ],
          },
        ]}
      >
        {/* Top Row: Vehicle & Collapse */}
        <View style={styles.expHeader}>
          <View style={styles.expBrandRow}>
            <View style={[styles.expIconBadge, { backgroundColor: `${accentColor}24` }]}>
              <FontAwesome name="car" size={12} color={accentColor} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.expVehicleName} numberOfLines={1}>
                {vehicleName}
              </Text>
              <View style={styles.expSubMetaRow}>
                <Text style={styles.expSubMeta}>
                  {MODE_LABELS[drivingMode]}
                  {consumptionWhPerKm > 0 ? ` · ${consumptionWhPerKm} Wh/km` : ''}
                </Text>
                <View style={styles.expLiveTag}>
                  <View
                    style={[
                      styles.expLiveDot,
                      { backgroundColor: nativeLiveActivityActive || isLiveRoads ? '#30D158' : '#8E8E93' },
                    ]}
                  />
                  <Text style={styles.expLiveTagText}>
                    {nativeLiveActivityActive
                      ? 'Island Live'
                      : boundarySource === 'ORS'
                      ? 'ORS'
                      : boundarySource === 'OSRM'
                      ? 'Live Roads'
                      : 'Offline'}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          <TouchableOpacity
            onPress={toggleExpanded}
            style={styles.expCloseBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <FontAwesome name="chevron-up" size={11} color="#AEAEB2" />
          </TouchableOpacity>
        </View>

        {/* Hero Animated Road Track: Car driving from left toward battery on right */}
        <View style={styles.heroRoadSection}>
          <View style={styles.heroTopMetrics}>
            <View style={styles.heroKmWrap}>
              <Text style={styles.batteryBigNum}>{displayDistanceKm}</Text>
              <Text style={styles.batteryBigUnit}> km</Text>
            </View>
            <View style={[styles.heroTimePill, { borderColor: `${accentColor}40` }]}>
              <FontAwesome name="clock-o" size={11} color={accentColor} />
              <Text style={[styles.heroTimePillText, { color: accentColor }]}>{displayTimeText}</Text>
            </View>
          </View>

          <View style={styles.heroTrackRow}>
            <View style={styles.heroRoadLane}>
              {/* Animated scrolling highway dashes */}
              <View style={styles.heroDashClip}>
                <Animated.View
                  style={[styles.heroDashStrip, { transform: [{ translateX: roadScrollX }] }]}
                >
                  {Array.from({ length: 24 }).map((_, idx) => (
                    <View key={idx} style={styles.heroDashBit} />
                  ))}
                </Animated.View>
              </View>

              {/* Glowing energy trail behind car (calm green far from battery -> amber -> red close to battery) */}
              <View
                style={[
                  styles.heroTrailFill,
                  {
                    width: `${Math.round(expandedTrackFraction * 100 + 8)}%` as `${number}%`,
                    backgroundColor: `${trailColor}4D`,
                  },
                ]}
              />

              {/* Cute animated EV car gliding toward the battery */}
              <Animated.View
                style={[
                  styles.heroCarAnchor,
                  {
                    left: `${Math.round(expandedTrackFraction * 100)}%` as `${number}%`,
                    transform: [{ translateX: carTranslateX }, { translateY: carBounceY }],
                  },
                ]}
              >
                <Animated.View style={[styles.speedStreaks, { opacity: streakOpacity }]}>
                  <View style={[styles.streakLine, { width: 6, backgroundColor: trailColor }]} />
                  <View style={[styles.streakLine, { width: 10, backgroundColor: trailColor, opacity: 0.7 }]} />
                  <View style={[styles.streakLine, { width: 5, backgroundColor: trailColor, opacity: 0.4 }]} />
                </Animated.View>
                <MaterialCommunityIcons name="car-side" size={19} color={vehicleColor} />
                <View style={[styles.headlightDotLarge, { backgroundColor: '#FFF3B0' }]} />
              </Animated.View>
            </View>

            {/* Right-side Destination Battery */}
            <View style={styles.heroBatteryEnd}>
              {renderCuteBatteryIcon(true)}
              <Text style={[styles.heroBatteryPct, { color: batteryFillColor }]}>{socPct}%</Text>
            </View>
          </View>

          {/* Compact Reserve vs Usable SoC Bar */}
          <View style={styles.barTrack}>
            {reserveFillPct > 0 && (
              <View style={[styles.barReserveFill, { width: `${reserveFillPct}%` as `${number}%` }]} />
            )}
            {usableFillPct > 0 && (
              <View style={[styles.barUsableFill, { width: `${usableFillPct}%` as `${number}%` }]} />
            )}
          </View>
        </View>

        {/* Contextual Body: Active Trip Live Telemetry OR Range Snapshot */}
        {hasTrip && tripPlan && tripPlan.reachable ? (
          <View style={styles.tripLiveBox}>
            <View style={{ flex: 1 }}>
              <Text style={styles.tripLiveLabel}>
                {tripPlan.directRoute ? 'DIRECT ARRIVAL' : 'NEXT CHARGING STOP'}
              </Text>
              <Text style={styles.tripLiveTitle} numberOfLines={1}>
                {tripPlan.directRoute
                  ? `${tripPlan.totalDistanceKm.toFixed(0)} km · ~${formatMinutes(tripPlan.totalDriveTimeMinutes)}`
                  : firstStop?.station.name}
              </Text>
              <Text style={styles.tripLiveSub} numberOfLines={1}>
                {tripPlan.directRoute
                  ? `Arrive with ~${tripPlan.finalArrivalSoC}% battery`
                  : firstStop
                  ? `${firstStop.station.powerKW} kW ${firstStop.station.type} · ${firstStop.arrivalSoC}% → ${firstStop.departureSoC}% (${formatMinutes(firstStop.chargeTimeMinutes)})`
                  : ''}
              </Text>
            </View>
            {onNavigateTrip && (
              <TouchableOpacity
                style={styles.islandActionBtn}
                onPress={() => {
                  setExpanded(false);
                  onNavigateTrip();
                }}
                activeOpacity={0.85}
              >
                <FontAwesome name="location-arrow" size={11} color="#000000" />
                <Text style={styles.islandActionBtnText}>Go</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={styles.statsFooterRow}>
            <View style={styles.statCell}>
              <Text style={styles.statCellLabel}>Usable</Text>
              <Text style={styles.statCellVal}>{usableBatteryKWh} kWh</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statCell}>
              <Text style={styles.statCellLabel}>Full Safe</Text>
              <Text style={styles.statCellVal}>{maxBufferRangeKm} km</Text>
            </View>
            <TouchableOpacity
              style={styles.switchEvPill}
              onPress={() => {
                setExpanded(false);
                onOpenVehiclePicker();
              }}
              activeOpacity={0.85}
            >
              <FontAwesome name="exchange" size={10} color="#FF8ABF" />
              <Text style={styles.switchEvText}>Switch EV</Text>
            </TouchableOpacity>
          </View>
        )}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  pillCenterWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  compactPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#090C12',
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingVertical: 5,
    paddingHorizontal: 11,
    height: 35,
    minWidth: 224,
    maxWidth: 288,
    gap: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: Platform.OS === 'ios' ? 0.3 : 0.36,
    shadowRadius: 12,
    elevation: 8,
  },
  compactCarZone: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 34,
  },
  animatedCarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  speedStreaks: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 1.5,
    marginRight: 1,
  },
  streakLine: {
    height: 1.5,
    borderRadius: 1,
  },
  headlightDot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
    opacity: 0.9,
  },
  headlightDotLarge: {
    width: 5,
    height: 4,
    borderRadius: 2.5,
    opacity: 0.9,
  },
  compactCenterCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  compactTelemetryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  compactKmText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  compactDotSep: {
    color: 'rgba(255, 255, 255, 0.38)',
    fontSize: 11,
    fontWeight: '700',
  },
  compactTimeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  miniRoadClip: {
    width: '92%',
    height: 2,
    overflow: 'hidden',
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  miniRoadDashStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    width: 140,
  },
  miniRoadDash: {
    width: 6,
    height: 2,
    borderRadius: 1,
  },
  compactBatteryZone: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  batteryIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1.5,
  },
  batteryBody: {
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.45)',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    padding: 1.5,
    justifyContent: 'center',
    position: 'relative',
  },
  batteryFill: {
    alignSelf: 'flex-start',
  },
  batteryBoltOverlay: {
    position: 'absolute',
    alignSelf: 'center',
  },
  batteryNub: {
    width: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
  },
  compactSocText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: -0.2,
  },

  // Expanded Dynamic Island Live Activity Card
  expandedCenterWrap: {
    alignItems: 'center',
    marginBottom: 8,
  },
  expandedCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#0A0D14',
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 15,
    paddingVertical: 13,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.4,
    shadowRadius: 24,
    elevation: 12,
  },
  expHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  expBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  expIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expVehicleName: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  expSubMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 2,
  },
  expSubMeta: {
    color: '#98A0B3',
    fontSize: 10.5,
    fontWeight: '500',
  },
  expLiveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  expLiveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  expLiveTagText: {
    color: '#D1D5E0',
    fontSize: 9.5,
    fontWeight: '600',
  },
  expCloseBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroRoadSection: {
    marginTop: 11,
  },
  heroTopMetrics: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  heroKmWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  batteryBigNum: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  batteryBigUnit: {
    color: '#8E95A8',
    fontSize: 12,
    fontWeight: '600',
  },
  heroTimePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  heroTimePillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  heroTrackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 9,
  },
  heroRoadLane: {
    flex: 1,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  heroDashClip: {
    position: 'absolute',
    left: 6,
    right: 6,
    height: 2,
    overflow: 'hidden',
  },
  heroDashStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    width: 340,
  },
  heroDashBit: {
    width: 6,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  heroTrailFill: {
    position: 'absolute',
    left: 0,
    top: 4,
    bottom: 4,
    borderRadius: 9,
  },
  heroCarAnchor: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  heroBatteryEnd: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  heroBatteryPct: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  barTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  barReserveFill: {
    height: '100%',
    backgroundColor: '#FF9F0A',
  },
  barUsableFill: {
    height: '100%',
    backgroundColor: '#FF8ABF',
  },
  tripLiveBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 11,
    padding: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  tripLiveLabel: {
    color: '#FF8ABF',
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  tripLiveTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  tripLiveSub: {
    color: '#A8B0C2',
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  islandActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FF8ABF',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  islandActionBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
  },
  statsFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 11,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.10)',
  },
  statCell: {
    flex: 1,
  },
  statCellLabel: {
    color: '#7E869B',
    fontSize: 10,
    fontWeight: '600',
  },
  statCellVal: {
    color: '#F5F7FA',
    fontSize: 12.5,
    fontWeight: '700',
    marginTop: 1,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginHorizontal: 10,
  },
  switchEvPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(52, 211, 197, 0.16)',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  switchEvText: {
    color: '#FF8ABF',
    fontSize: 11.5,
    fontWeight: '700',
  },
});
