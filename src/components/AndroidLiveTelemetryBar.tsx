import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontAwesome, MaterialCommunityIcons } from '@expo/vector-icons';
import { DrivingMode } from '../types/ev';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { getTheme, radius, elevation } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { formatCompactDriveTime } from '../utils/LiveActivityService';
import { useEVStore } from '../store/useEVStore';

export interface AndroidLiveTelemetryBarProps {
  vehicleName: string;
  currentSoC: number;
  safeRangeKm: number;
  drivingMode: DrivingMode;
  estimatedDriveTimeMinutes: number;
  tripPlan: SmartTripPlan | null;
  vehicleColor?: string;
  onOpenVehiclePicker: () => void;
  onNavigateTrip?: () => void;
}

/**
 * Android-native live telemetry strip placed cleanly below the search/filter bar
 * (away from the punch-hole camera cutout) instead of mimicking iOS Dynamic Island.
 */
export const AndroidLiveTelemetryBar: React.FC<AndroidLiveTelemetryBarProps> = ({
  vehicleName,
  currentSoC,
  safeRangeKm,
  drivingMode,
  estimatedDriveTimeMinutes,
  tripPlan,
  vehicleColor = '#0042CC',
  onOpenVehiclePicker,
  onNavigateTrip,
}) => {
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);
  const language = useEVStore((s) => s.language);
  const customConsumptionWhPerKm = useEVStore((s) => s.customConsumptionWhPerKm);
  const isTh = language === 'th';

  const nextStop = tripPlan?.reachable && !tripPlan.directRoute ? tripPlan.stops[0] : null;
  const roundedKm = Math.round(safeRangeKm);
  const timeText = formatCompactDriveTime(estimatedDriveTimeMinutes);

  return (
    <TouchableOpacity
      activeOpacity={0.86}
      onPress={tripPlan?.reachable && onNavigateTrip ? onNavigateTrip : onOpenVehiclePicker}
      style={[
        styles.bar,
        {
          backgroundColor: t.surfaceGlass,
          borderColor: t.border,
        },
        elevation(themeMode, 'soft'),
      ]}
    >
      <View style={[styles.carBadge, { backgroundColor: vehicleColor || t.brand }]}>
        <MaterialCommunityIcons name="car-electric" size={14} color="#FFFFFF" />
      </View>

      <View style={styles.midCol}>
        <View style={styles.topLine}>
          <Text style={[styles.vehicleText, { color: t.textPrimary }]} numberOfLines={1}>
            {vehicleName}
          </Text>
          {customConsumptionWhPerKm !== null && (
            <View style={[styles.customChip, { backgroundColor: t.brandDim }]}>
              <Text style={[styles.customChipText, { color: t.brand }]}>Custom</Text>
            </View>
          )}
        </View>
        <Text style={[styles.subText, { color: t.textSecondary }]} numberOfLines={1}>
          {nextStop
            ? isTh
              ? `แวะชาร์จ: ${nextStop.station.name}`
              : `Next stop: ${nextStop.station.name}`
            : `${roundedKm} km · ${timeText} · ${drivingMode}`}
        </Text>
      </View>

      <View style={[styles.socPill, { backgroundColor: currentSoC <= 20 ? t.danger : t.brandDim }]}>
        <FontAwesome
          name="bolt"
          size={10}
          color={currentSoC <= 20 ? '#FFFFFF' : '#FF8ABF'}
        />
        <Text style={[styles.socText, { color: currentSoC <= 20 ? '#FFFFFF' : t.brand }]}>
          {currentSoC}%
        </Text>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  carBadge: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  midCol: {
    flex: 1,
    minWidth: 0,
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  vehicleText: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  customChip: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  customChipText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  subText: {
    fontSize: 11,
    marginTop: 1,
  },
  socPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  socText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
});
