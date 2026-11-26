import React, { useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DrivingMode } from '../types/ev';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { CarPlayConnectionStatus, CarPlayStationSummary } from '../utils/CarPlayService';
import { formatMinutes } from '../utils/formatMinutes';
import { openDirections } from '../utils/NavigationService';
import { getTheme, radius } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';

export interface CarPlayModeModalProps {
  vehicleName: string;
  currentSoC: number;
  targetReserveSoC: number;
  safeRangeKm: number;
  maxBufferRangeKm: number;
  consumptionWhPerKm: number;
  drivingMode: DrivingMode;
  isAirConActive: boolean;
  tripPlan: SmartTripPlan | null;
  nearbyStations: CarPlayStationSummary[];
  carPlayStatus: CarPlayConnectionStatus;
  onChangeSoC: (nextSoC: number) => void;
  onChangeDrivingMode: (mode: DrivingMode) => void;
  onToggleAirCon: () => void;
  onOpenVehiclePicker: () => void;
  onNavigateActiveTrip?: () => void;
  onClose: () => void;
}

const DRIVING_MODES: {
  mode: DrivingMode;
  label: string;
  icon: React.ComponentProps<typeof FontAwesome>['name'];
}[] = [
  { mode: 'CITY', label: 'City', icon: 'building-o' },
  { mode: 'MIXED', label: 'Mixed', icon: 'road' },
  { mode: 'HIGHWAY', label: 'Highway', icon: 'tachometer' },
];

function formatClock(date: Date): string {
  const h = date.getHours().toString().padStart(2, '0');
  const m = date.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * High-contrast, glanceable Apple CarPlay-style driving HUD that adapts seamlessly between
 * Portrait (vertical car displays / upright phone mounts) and Landscape / Ultrawide displays
 * (horizontal head units / rotated phones), with full Dynamic Island safe-area clearance.
 */
export const CarPlayModeModal: React.FC<CarPlayModeModalProps> = ({
  vehicleName,
  currentSoC,
  targetReserveSoC,
  safeRangeKm,
  maxBufferRangeKm,
  consumptionWhPerKm,
  drivingMode,
  isAirConActive,
  tripPlan,
  nearbyStations,
  carPlayStatus,
  onChangeSoC,
  onChangeDrivingMode,
  onToggleAirCon,
  onOpenVehiclePicker,
  onNavigateActiveTrip,
  onClose,
}) => {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);
  const isLight = themeMode === 'light';
  const isLandscape = width > height;
  const isUltrawide = isLandscape && width / Math.max(height, 1) >= 2.05;
  const [clockText, setClockText] = useState(() => formatClock(new Date()));

  useEffect(() => {
    const timer = setInterval(() => setClockText(formatClock(new Date())), 30_000);
    return () => clearInterval(timer);
  }, []);

  const padTop = Math.max(insets.top + (Platform.OS === 'ios' && !isLandscape ? 6 : 2), 12);
  const padBottom = Math.max(insets.bottom, 12);
  const padLeft = Math.max(insets.left + (isLandscape ? 8 : 0), 14);
  const padRight = Math.max(insets.right + (isLandscape ? 8 : 0), 14);

  const soc = Math.round(currentSoC);
  const reserve = Math.round(targetReserveSoC);
  const isLowBattery = soc <= reserve;
  const accentColor = isLowBattery ? t.danger : t.brand;
  const reserveFillPct = Math.min(soc, reserve);
  const usableFillPct = Math.max(0, soc - reserve);

  const nextStop = tripPlan?.stops[0];

  const handleNavigateStation = (station: CarPlayStationSummary) => {
    void openDirections(
      { latitude: station.latitude, longitude: station.longitude },
      { destinationLabel: station.name }
    );
  };

  const renderDock = () => (
    <View
      style={[
        styles.dock,
        isLandscape ? styles.dockVertical : styles.dockHorizontal,
        { backgroundColor: t.surface, borderColor: t.border },
      ]}
    >
      <View style={[styles.dockClockWrap, isLandscape && { alignItems: 'center' }]}>
        <Text style={[styles.dockClock, { color: t.textPrimary }]}>{clockText}</Text>
        <View style={[styles.orientationChip, { backgroundColor: t.surfaceSunken }]}>
          <View
            style={[
              styles.liveDot,
              { backgroundColor: carPlayStatus.connected ? t.success : t.brand },
            ]}
          />
          <Text style={[styles.orientationChipText, { color: t.textSecondary }]}>
            {carPlayStatus.connected ? 'CarPlay' : isLandscape ? 'Land' : 'Port'}
          </Text>
        </View>
      </View>

      <View style={[styles.dockButtons, isLandscape ? styles.dockButtonsCol : styles.dockButtonsRow]}>
        <TouchableOpacity
          style={[styles.dockBtn, { backgroundColor: t.surfaceSunken }]}
          onPress={onOpenVehiclePicker}
          activeOpacity={0.8}
          accessibilityLabel="Switch EV"
        >
          <FontAwesome name="car" size={18} color={t.brand} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.dockBtn,
            { backgroundColor: isAirConActive ? t.brandDim : t.surfaceSunken },
          ]}
          onPress={onToggleAirCon}
          activeOpacity={0.8}
          accessibilityLabel="Toggle Air Conditioning"
        >
          <FontAwesome name="snowflake-o" size={18} color={isAirConActive ? t.brand : t.textTertiary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.dockBtn, { backgroundColor: t.dangerDim }]}
          onPress={onClose}
          activeOpacity={0.8}
          accessibilityLabel="Exit Car Mode"
        >
          <FontAwesome name="times" size={18} color={t.danger} />
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderTelemetryCard = () => (
    <View style={[styles.carCard, { backgroundColor: t.surface, borderColor: t.border }]}>
      <View style={styles.cardTopMeta}>
        <View style={styles.vehicleRow}>
          <FontAwesome name="bolt" size={14} color={accentColor} />
          <Text style={[styles.vehicleTitle, { color: t.textPrimary }]} numberOfLines={1}>
            {vehicleName}
          </Text>
        </View>
        <Text style={[styles.whBadge, { color: t.textSecondary }]}>
          {consumptionWhPerKm > 0 ? `${consumptionWhPerKm} Wh/km` : 'EV'}
        </Text>
      </View>

      <View style={styles.bigMetricsRow}>
        <View>
          <Text style={[styles.metricCaption, { color: accentColor }]}>SAFE RANGE</Text>
          <View style={styles.metricValueLine}>
            <Text style={[styles.bigRangeNum, { color: t.textPrimary }]}>{Math.round(safeRangeKm)}</Text>
            <Text style={[styles.bigRangeUnit, { color: t.textTertiary }]}>km</Text>
          </View>
          <Text style={[styles.subRangeHint, { color: t.textTertiary }]}>Full safe: {Math.round(maxBufferRangeKm)} km</Text>
        </View>

        <View style={styles.socControlBlock}>
          <Text style={[styles.bigSocNum, { color: accentColor }]}>{soc}%</Text>
          <View style={styles.socStepperRow}>
            <TouchableOpacity
              style={[styles.socStepBtn, { backgroundColor: t.surfaceSunken }]}
              onPress={() => onChangeSoC(Math.max(0, soc - 5))}
              activeOpacity={0.8}
            >
              <Text style={[styles.socStepText, { color: t.textPrimary }]}>−5%</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.socStepBtn, { backgroundColor: t.surfaceSunken }]}
              onPress={() => onChangeSoC(Math.min(100, soc + 5))}
              activeOpacity={0.8}
            >
              <Text style={[styles.socStepText, { color: t.textPrimary }]}>+5%</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Battery bar */}
      <View style={[styles.batteryBarTrack, { backgroundColor: t.surfaceSunken }]}>
        {reserveFillPct > 0 && (
          <View style={[styles.barReserve, { width: `${reserveFillPct}%` as `${number}%`, backgroundColor: '#FF8ABF' }]} />
        )}
        {usableFillPct > 0 && (
          <View style={[styles.barUsable, { width: `${usableFillPct}%` as `${number}%`, backgroundColor: t.brand }]} />
        )}
      </View>

      {/* Large CarPlay-friendly Driving Mode buttons */}
      <View style={styles.modeGrid}>
        {DRIVING_MODES.map(({ mode, label, icon }) => {
          const active = drivingMode === mode;
          return (
            <TouchableOpacity
              key={mode}
              style={[
                styles.modePill,
                { backgroundColor: active ? t.brand : t.surfaceSunken },
              ]}
              onPress={() => onChangeDrivingMode(mode)}
              activeOpacity={0.82}
            >
              <FontAwesome name={icon} size={15} color={active ? t.brandText : t.textSecondary} />
              <Text style={[styles.modePillText, { color: active ? t.brandText : t.textSecondary }]}>
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderTripCard = () => {
    if (!tripPlan) return null;

    const borderTint = !tripPlan.reachable
      ? t.danger
      : tripPlan.directRoute
      ? t.success
      : t.reserve;

    return (
      <View style={[styles.carCard, { backgroundColor: t.surface, borderColor: borderTint }]}>
        <View style={styles.tripHeaderRow}>
          <Text
            style={[
              styles.tripTag,
              {
                color: !tripPlan.reachable
                  ? t.danger
                  : tripPlan.directRoute
                  ? t.success
                  : t.reserve,
              },
            ]}
          >
            {!tripPlan.reachable
              ? 'OUT OF RANGE'
              : tripPlan.directRoute
              ? 'DIRECT ROUTE'
              : `NEXT STOP · ${tripPlan.stops.length} STOP${tripPlan.stops.length > 1 ? 'S' : ''}`}
          </Text>
          {tripPlan.reachable && (
            <Text style={[styles.tripEtaText, { color: t.textSecondary }]}>
              {formatMinutes(tripPlan.totalTripTimeMinutes)} · Arrive {tripPlan.finalArrivalSoC}%
            </Text>
          )}
        </View>

        {nextStop ? (
          <View style={styles.nextStopBody}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.nextStopName, { color: t.textPrimary }]} numberOfLines={1}>
                {nextStop.station.name}
              </Text>
              <Text style={[styles.nextStopDetail, { color: t.textSecondary }]} numberOfLines={2}>
                {nextStop.station.powerKW} kW {nextStop.station.type} · {nextStop.arrivalSoC}% →{' '}
                {nextStop.departureSoC}% ({formatMinutes(nextStop.chargeTimeMinutes)})
                {nextStop.isSameLane && !nextStop.isDeepSoi
                  ? ' · Same lane'
                  : nextStop.isDeepSoi
                  ? ' · Side road'
                  : ' · U-turn'}
              </Text>
            </View>
            {onNavigateActiveTrip && (
              <TouchableOpacity
                style={[styles.goBigButton, { backgroundColor: t.brand }]}
                onPress={onNavigateActiveTrip}
                activeOpacity={0.85}
              >
                <FontAwesome name="location-arrow" size={16} color={t.brandText} />
                <Text style={[styles.goBigButtonText, { color: t.brandText }]}>GO</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={styles.nextStopBody}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.nextStopName, { color: t.textPrimary }]}>
                {tripPlan.totalDistanceKm.toFixed(0)} km · {formatMinutes(tripPlan.totalDriveTimeMinutes)}
              </Text>
              <Text style={[styles.nextStopDetail, { color: t.textSecondary }]}>
                {tripPlan.reachable
                  ? `No charging stop needed · Arrive ~${tripPlan.finalArrivalSoC}%`
                  : 'Increase charge level or choose a closer waypoint.'}
              </Text>
            </View>
            {tripPlan.reachable && onNavigateActiveTrip && (
              <TouchableOpacity
                style={[styles.goBigButton, { backgroundColor: t.brand }]}
                onPress={onNavigateActiveTrip}
                activeOpacity={0.85}
              >
                <FontAwesome name="location-arrow" size={16} color={t.brandText} />
                <Text style={[styles.goBigButtonText, { color: t.brandText }]}>GO</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  const renderChargersList = () => (
    <View style={[styles.carCard, styles.chargersCard, { backgroundColor: t.surface, borderColor: t.border }]}>
      <View style={styles.chargersHeader}>
        <Text style={[styles.sectionTitle, { color: t.textTertiary }]}>NEARBY EV CHARGERS</Text>
        <Text style={[styles.sectionSub, { color: t.textTertiary }]}>{nearbyStations.length} stations</Text>
      </View>

      {nearbyStations.length === 0 ? (
        <Text style={[styles.emptyText, { color: t.textSecondary }]}>
          Searching for DC & AC charging stations around your EV…
        </Text>
      ) : (
        nearbyStations.slice(0, 8).map((station) => (
          <TouchableOpacity
            key={station.id}
            style={[styles.stationRow, { backgroundColor: t.surfaceSunken }]}
            onPress={() => handleNavigateStation(station)}
            activeOpacity={0.82}
          >
            <View
              style={[
                styles.stationIconBadge,
                {
                  backgroundColor: station.isPlannedStop
                    ? t.successDim
                    : station.type === 'DC'
                    ? t.reserveDim
                    : t.brandDim,
                },
              ]}
            >
              <FontAwesome
                name={station.type === 'DC' ? 'bolt' : 'plug'}
                size={16}
                color={
                  station.isPlannedStop
                    ? t.success
                    : station.type === 'DC'
                    ? t.reserve
                    : t.brand
                }
              />
            </View>

            <View style={{ flex: 1 }}>
              <Text style={[styles.stationName, { color: t.textPrimary }]} numberOfLines={1}>
                {station.name}
              </Text>
              <View style={styles.stationMetaLine}>
                <Text style={[styles.stationMetaText, { color: t.textSecondary }]}>
                  {station.powerKW} kW {station.type} · {station.distanceKm.toFixed(1)} km
                </Text>
                {station.isSameLane && !station.isDeepSoi && (
                  <View style={[styles.sameLanePill, { backgroundColor: t.successDim }]}>
                    <Text style={[styles.sameLaneText, { color: t.success }]}>Same lane</Text>
                  </View>
                )}
              </View>
            </View>

            <View style={[styles.stationGoChip, { backgroundColor: t.brandDim }]}>
              <FontAwesome name="location-arrow" size={14} color={t.brand} />
            </View>
          </TouchableOpacity>
        ))
      )}
    </View>
  );

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: isLight ? '#F2F2F2' : t.bg,
          paddingTop: padTop,
          paddingBottom: padBottom,
          paddingLeft: padLeft,
          paddingRight: padRight,
        },
      ]}
    >
      {isLandscape ? (
        <View style={styles.landscapeShell}>
          {/* Left Apple CarPlay Dock */}
          {renderDock()}

          {/* 2-Column Landscape / Ultrawide CarPlay Dashboard */}
          <View style={[styles.landscapeColumns, isUltrawide && { gap: 16 }]}>
            <ScrollView
              style={styles.landscapeLeftCol}
              contentContainerStyle={styles.colContent}
              showsVerticalScrollIndicator={false}
            >
              {renderTelemetryCard()}
              {renderTripCard()}
            </ScrollView>

            <ScrollView
              style={styles.landscapeRightCol}
              contentContainerStyle={styles.colContent}
              showsVerticalScrollIndicator={false}
            >
              {renderChargersList()}
            </ScrollView>
          </View>
        </View>
      ) : (
        <View style={styles.portraitShell}>
          {/* Top CarPlay Dock for Portrait (Vertical Car Displays & Upright Phone Mounts) */}
          {renderDock()}

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.portraitContent}
            showsVerticalScrollIndicator={false}
          >
            {renderTelemetryCard()}
            {renderTripCard()}
            {renderChargersList()}
          </ScrollView>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#070A10',
  },
  portraitShell: {
    flex: 1,
    gap: 12,
  },
  portraitContent: {
    gap: 12,
    paddingBottom: 16,
  },
  landscapeShell: {
    flex: 1,
    flexDirection: 'row',
    gap: 12,
  },
  landscapeColumns: {
    flex: 1,
    flexDirection: 'row',
    gap: 12,
  },
  landscapeLeftCol: {
    flex: 1.05,
  },
  landscapeRightCol: {
    flex: 1,
  },
  colContent: {
    gap: 12,
    paddingBottom: 8,
  },

  // CarPlay Dock
  dock: {
    backgroundColor: '#121722',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dockHorizontal: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  dockVertical: {
    width: 72,
    flexDirection: 'column',
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  dockClockWrap: {
    gap: 4,
  },
  dockClock: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  orientationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  orientationChipText: {
    color: '#D2D8E6',
    fontSize: 10,
    fontWeight: '700',
  },
  dockButtons: {
    gap: 10,
  },
  dockButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dockButtonsCol: {
    flexDirection: 'column',
    alignItems: 'center',
  },
  dockBtn: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockBtnActive: {
    backgroundColor: 'rgba(90, 200, 250, 0.22)',
  },
  dockExitBtn: {
    backgroundColor: 'rgba(255, 69, 58, 0.25)',
  },

  // CarPlay Cards
  carCard: {
    backgroundColor: '#121824',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    padding: 16,
  },
  cardTopMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  vehicleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  vehicleTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  whBadge: {
    color: '#9BA5BA',
    fontSize: 12,
    fontWeight: '600',
  },
  bigMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginTop: 12,
  },
  metricCaption: {
    color: '#34D3C5',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  metricValueLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  bigRangeNum: {
    color: '#FFFFFF',
    fontSize: 44,
    fontWeight: '800',
    letterSpacing: -1.5,
  },
  bigRangeUnit: {
    color: '#8E95A8',
    fontSize: 18,
    fontWeight: '600',
  },
  subRangeHint: {
    color: '#8E95A8',
    fontSize: 12,
    fontWeight: '500',
  },
  socControlBlock: {
    alignItems: 'flex-end',
    gap: 6,
  },
  bigSocNum: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  socStepperRow: {
    flexDirection: 'row',
    gap: 6,
  },
  socStepBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    minWidth: 50,
    alignItems: 'center',
  },
  socStepText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  batteryBarTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    flexDirection: 'row',
    overflow: 'hidden',
    marginTop: 14,
  },
  barReserve: {
    height: '100%',
    backgroundColor: '#FF9F0A',
  },
  barUsable: {
    height: '100%',
    backgroundColor: '#34D3C5',
  },
  modeGrid: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  modePill: {
    flex: 1,
    minHeight: 46,
    borderRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 8,
  },
  modePillActive: {
    backgroundColor: '#34D3C5',
  },
  modePillText: {
    color: '#D1D7E6',
    fontSize: 13.5,
    fontWeight: '700',
  },
  modePillTextActive: {
    color: '#061214',
  },

  // Active Trip Card
  tripHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  tripTag: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  tripEtaText: {
    color: '#C7CFDF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  nextStopBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  nextStopName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  nextStopDetail: {
    color: '#9BA5BA',
    fontSize: 13,
    fontWeight: '500',
    marginTop: 3,
    lineHeight: 18,
  },
  goBigButton: {
    backgroundColor: '#34D3C5',
    minWidth: 74,
    minHeight: 54,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  goBigButtonText: {
    color: '#061214',
    fontSize: 15,
    fontWeight: '800',
  },

  // Nearby Chargers List
  chargersCard: {
    flex: 1,
  },
  chargersHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: {
    color: '#8E95A8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  sectionSub: {
    color: '#6E768A',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyText: {
    color: '#8E95A8',
    fontSize: 14,
    paddingVertical: 14,
  },
  stationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 58,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    marginBottom: 8,
  },
  stationIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationName: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  stationMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 3,
  },
  stationMetaText: {
    color: '#9BA5BA',
    fontSize: 12.5,
    fontWeight: '500',
  },
  sameLanePill: {
    backgroundColor: 'rgba(48, 209, 88, 0.20)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  sameLaneText: {
    color: '#30D158',
    fontSize: 10.5,
    fontWeight: '700',
  },
  stationGoChip: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: 'rgba(52, 211, 197, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
