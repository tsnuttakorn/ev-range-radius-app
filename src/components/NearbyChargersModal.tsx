import React, { useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  FlatList,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome, MaterialCommunityIcons } from '@expo/vector-icons';
import { ChargingStation, haversineDistanceKm } from '../utils/StationGenerator';
import { MapCoordinates } from '../types/ev';
import { matchStationProvider } from '../constants/chargingProviders';
import { openDirections } from '../utils/NavigationService';
import { getTheme, radius, spacing } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { useEVStore } from '../store/useEVStore';

interface NearbyChargersModalProps {
  visible: boolean;
  stations: ChargingStation[];
  userLocation: MapCoordinates;
  onSelectStation: (station: ChargingStation) => void;
  onClose: () => void;
}

export const NearbyChargersModal: React.FC<NearbyChargersModalProps> = ({
  visible,
  stations,
  userLocation,
  onSelectStation,
  onClose,
}) => {
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);
  const language = useEVStore((s) => s.language);
  const isTh = language === 'th';

  const [typeFilter, setTypeFilter] = useState<'ALL' | 'DC' | 'AC'>('ALL');
  const [availableOnly, setAvailableOnly] = useState(false);

  const sortedStations = useMemo(() => {
    return stations
      .map((s) => ({
        station: s,
        distKm: haversineDistanceKm(userLocation, {
          latitude: s.latitude,
          longitude: s.longitude,
        }),
      }))
      .filter(({ station }) => {
        if (typeFilter !== 'ALL' && station.type !== typeFilter) return false;
        if (availableOnly && station.status !== 'AVAILABLE') return false;
        return true;
      })
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 40);
  }, [stations, userLocation, typeFilter, availableOnly]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={[styles.root, { backgroundColor: t.bg }]} edges={['top', 'bottom', 'left', 'right']}>
        <View style={[styles.header, { borderBottomColor: t.borderSubtle }]}>
          <View style={styles.headerLeft}>
            <View style={[styles.iconBadge, { backgroundColor: t.indigoDim }]}>
              <MaterialCommunityIcons name="ev-station" size={18} color="#FF8ABF" />
            </View>
            <View>
              <Text style={[styles.title, { color: t.textPrimary }]}>
                {isTh ? 'สถานีชาร์จใกล้เคียง' : 'Nearby Chargers'}
              </Text>
              <Text style={[styles.sub, { color: t.textTertiary }]}>
                {sortedStations.length} {isTh ? 'สถานีเรียงตามระยะทาง' : 'stations sorted by distance'}
              </Text>
            </View>
          </View>
          <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: t.surfaceRaised }]}>
            <FontAwesome name="close" size={14} color={t.textSecondary} />
          </TouchableOpacity>
        </View>

        {/* Quick Filter Bar */}
        <View style={styles.filterRow}>
          {(['ALL', 'DC', 'AC'] as const).map((key) => {
            const active = typeFilter === key;
            const label =
              key === 'ALL'
                ? isTh
                  ? 'ทั้งหมด'
                  : 'All'
                : key === 'DC'
                ? 'DC Fast'
                : 'AC';
            return (
              <TouchableOpacity
                key={key}
                onPress={() => setTypeFilter(key)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? t.brand : t.surfaceRaised,
                    borderColor: active ? t.brand : t.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.filterText, { color: active ? '#FFFFFF' : t.textSecondary }]}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            onPress={() => setAvailableOnly((v) => !v)}
            style={[
              styles.filterChip,
              {
                backgroundColor: availableOnly ? t.successDim : t.surfaceRaised,
                borderColor: availableOnly ? t.success : t.borderSubtle,
                marginLeft: 'auto',
              },
            ]}
          >
            <Text style={[styles.filterText, { color: availableOnly ? t.success : t.textSecondary }]}>
              {isTh ? 'ว่างเท่านั้น' : 'Free Only'}
            </Text>
          </TouchableOpacity>
        </View>

        <FlatList
          data={sortedStations}
          keyExtractor={({ station }) => station.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={[styles.emptyText, { color: t.textTertiary }]}>
                {isTh ? 'ไม่พบสถานีชาร์จที่ตรงกับตัวกรอง' : 'No chargers match your filter.'}
              </Text>
            </View>
          }
          renderItem={({ item: { station, distKm } }) => {
            const provider = matchStationProvider(station);
            const isAvailable = station.status === 'AVAILABLE';
            const badgeColor = provider?.color ?? (station.type === 'DC' ? '#FF8ABF' : t.brand);

            return (
              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => {
                  onSelectStation(station);
                  onClose();
                }}
                style={[styles.stationCard, { backgroundColor: t.surfaceRaised, borderColor: t.borderSubtle }]}
              >
                <View style={[styles.brandPill, { backgroundColor: badgeColor }]}>
                  <Text style={styles.brandPillText} numberOfLines={1}>
                    {provider?.badgeText ?? station.type}
                  </Text>
                </View>

                <View style={styles.stationInfo}>
                  <Text style={[styles.stationName, { color: t.textPrimary }]} numberOfLines={1}>
                    {station.name}
                  </Text>
                  <View style={styles.metaRow}>
                    <Text style={[styles.metaText, { color: t.textSecondary }]}>
                      {Math.round(station.powerKW)} kW {station.type} · {distKm.toFixed(1)} km
                    </Text>
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: isAvailable ? t.successDim : t.reserveDim },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusText,
                          { color: isAvailable ? t.success : t.reserve },
                        ]}
                      >
                        {isAvailable ? (isTh ? 'ว่าง' : 'Free') : isTh ? 'ไม่ว่าง' : 'Busy'}
                      </Text>
                    </View>
                  </View>
                </View>

                <TouchableOpacity
                  onPress={() =>
                    void openDirections(
                      { latitude: station.latitude, longitude: station.longitude },
                      { origin: userLocation, destinationLabel: station.name }
                    )
                  }
                  style={[styles.goBtn, { backgroundColor: t.brandDim }]}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <FontAwesome name="location-arrow" size={13} color={t.brand} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 16, fontWeight: '700' },
  sub: { fontSize: 12, fontWeight: '500' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  filterText: { fontSize: 12, fontWeight: '700' },
  listContent: { paddingHorizontal: spacing.lg, paddingBottom: 28, gap: 10 },
  stationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  brandPill: {
    minWidth: 42,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  brandPillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  stationInfo: { flex: 1 },
  stationName: { fontSize: 14, fontWeight: '700', marginBottom: 3 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaText: { fontSize: 12, fontWeight: '500' },
  statusBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill },
  statusText: { fontSize: 10.5, fontWeight: '700' },
  goBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyWrap: { paddingVertical: 48, alignItems: 'center' },
  emptyText: { fontSize: 14 },
});
