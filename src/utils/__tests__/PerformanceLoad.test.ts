const mockStorage = new Map<string, string>();
const mockGetItem = jest.fn(async (key: string) => mockStorage.get(key) ?? null);
const mockSetItem = jest.fn(async (key: string, value: string) => {
  mockStorage.set(key, value);
});

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Alert: { alert: jest.fn() },
  NativeModules: {},
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: mockGetItem,
    setItem: mockSetItem,
    removeItem: jest.fn(async (key: string) => {
      mockStorage.delete(key);
    }),
  },
}));

jest.mock('expo', () => ({
  requireOptionalNativeModule: jest.fn(() => null),
}));

jest.mock('expo-live-activity', () => ({
  startActivity: jest.fn(),
  updateActivity: jest.fn(),
  stopActivity: jest.fn(),
  addActivityUpdatesListener: jest.fn(),
}));

import {
  selectVisibleMapStations,
  capStationsAroundCenter,
  DEFAULT_MAX_MARKERS_ZOOMED_OUT,
  DEFAULT_MAX_MARKERS_ZOOMED_IN,
  MAX_STORED_STATIONS,
  MapViewportRegion,
} from '../MapViewportUtils';
import {
  saveOfflineStations,
  loadOfflineStations,
  flushOfflineStationWrites,
  resetStationServiceMemoryCache,
  MAX_OFFLINE_STATIONS,
} from '../StationService';
import {
  buildNativeLiveActivityState,
  buildNativeLiveActivityConfig,
  formatCompactDriveTime,
} from '../LiveActivityService';
import { RangeCalculator } from '../RangeCalculator';
import { ChargingStation, getDistanceKm } from '../StationGenerator';
import { UserEVProfile } from '../../types/ev';
import { SmartTripPlan } from '../../features/tripPlanner/types';

const BANGKOK = { latitude: 13.7563, longitude: 100.5018 };

function buildThailandStations(count: number): ChargingStation[] {
  const operators = [
    'PTT EV Station PluZ',
    'EleX by EGAT',
    'PEA VOLTA',
    'Evolt',
    'RÊVERSHARGER',
    'EA Anywhere',
    'Shell Recharge',
    'Generic Local Charger',
  ];
  const stations: ChargingStation[] = [];
  for (let i = 0; i < count; i++) {
    // Spread deterministically across Thailand (lat 7..20, lng 98..105) with denser cluster near Bangkok
    const isBkk = i % 3 === 0;
    const lat = isBkk
      ? BANGKOK.latitude + (((i * 73) % 1000) / 1000 - 0.5) * 0.8
      : 7.5 + (((i * 97) % 1000) / 1000) * 12.2;
    const lng = isBkk
      ? BANGKOK.longitude + (((i * 131) % 1000) / 1000 - 0.5) * 0.8
      : 98.4 + (((i * 157) % 1000) / 1000) * 6.4;
    const operator = operators[i % operators.length];
    const isDC = i % 4 !== 0;

    stations.push({
      id: `st-${i}`,
      name: `${operator} #${i}`,
      latitude: lat,
      longitude: lng,
      type: isDC ? 'DC' : 'AC',
      powerKW: isDC ? (i % 5 === 0 ? 180 : 120) : 22,
      status: i % 11 === 0 ? 'OCCUPIED' : 'AVAILABLE',
      distanceKm: getDistanceKm(BANGKOK, { latitude: lat, longitude: lng }),
      operator,
      slots: (i % 6) + 1,
      isSimulated: i % 20 === 0,
    });
  }
  return stations;
}

const TEST_EV: UserEVProfile = {
  id: 'jaecoo-5-ev-max',
  brand: 'OMODA & JAECOO',
  modelName: 'JAECOO 5 EV Max+',
  batteryCapacityKWh: 50.6,
  officialRangeKm: 400,
  ratingStandard: 'NEDC',
  customEfficiencyFactor: 1.0,
  maxDcChargeKW: 80,
  maxAcChargeKW: 11,
  bodyType: 'SUV',
};

describe('Load & Performance Stress Tests (Anti-Freeze Guarantees)', () => {
  it('culls & clusters 2,000 nationwide stations down to <= 60 zoomed-out and <= 85 zoomed-in within 30ms', () => {
    const stations = buildThailandStations(2000);
    const pinnedStop = stations[1999];
    const pinnedIds = new Set<string>([pinnedStop.id]);

    const zoomedOutRegion: MapViewportRegion = {
      latitude: BANGKOK.latitude,
      longitude: BANGKOK.longitude,
      latitudeDelta: 3.5,
      longitudeDelta: 3.5,
    };

    const zoomedInRegion: MapViewportRegion = {
      latitude: BANGKOK.latitude,
      longitude: BANGKOK.longitude,
      latitudeDelta: 0.08,
      longitudeDelta: 0.08,
    };

    // Warm up JIT
    selectVisibleMapStations(stations.slice(0, 100), zoomedOutRegion);

    const t0 = Date.now();
    const outMarkers = selectVisibleMapStations(stations, zoomedOutRegion, {
      preferredProviders: ['ptt-pluz', 'elex-egat'],
      pinnedStationIds: pinnedIds,
    });
    const outMs = Date.now() - t0;

    const t1 = Date.now();
    const inMarkers = selectVisibleMapStations(stations, zoomedInRegion, {
      preferredProviders: ['ptt-pluz'],
      strictPreferredProviders: true,
      pinnedStationIds: pinnedIds,
    });
    const inMs = Date.now() - t1;

    expect(outMarkers.length).toBeLessThanOrEqual(DEFAULT_MAX_MARKERS_ZOOMED_OUT);
    expect(outMarkers.length).toBeGreaterThan(5);
    expect(outMarkers.some((m) => m.station.id === pinnedStop.id && m.isPinned)).toBe(true);
    expect(outMarkers.some((m) => m.clusterCount > 1)).toBe(true);
    expect(outMs).toBeLessThan(30);

    expect(inMarkers.length).toBeLessThanOrEqual(DEFAULT_MAX_MARKERS_ZOOMED_IN);
    // Strict mode keeps preferred providers AND always preserves pinned trip stops even if non-preferred
    expect(inMarkers.some((m) => m.station.id === pinnedStop.id)).toBe(true);
    for (const item of inMarkers) {
      expect(item.isPinned || item.isPreferred).toBe(true);
    }
    expect(inMs).toBeLessThan(30);
  });

  it('handles 200 rapid consecutive pan/zoom viewport updates over 1,500 stations in under 400ms', () => {
    const stations = buildThailandStations(1500);
    // Warm up JIT before timing steady-state frame cost
    selectVisibleMapStations(stations.slice(0, 200), {
      latitude: BANGKOK.latitude,
      longitude: BANGKOK.longitude,
      latitudeDelta: 0.5,
      longitudeDelta: 0.5,
    });
    const start = Date.now();

    let totalRendered = 0;
    for (let frame = 0; frame < 200; frame++) {
      const region: MapViewportRegion = {
        latitude: 12.5 + (frame % 40) * 0.12,
        longitude: 99.8 + (frame % 25) * 0.08,
        latitudeDelta: frame % 2 === 0 ? 0.09 : 1.4,
        longitudeDelta: frame % 2 === 0 ? 0.09 : 1.4,
      };
      const visible = selectVisibleMapStations(stations, region, {
        preferredProviders: ['ptt-pluz', 'pea-volta'],
      });
      expect(visible.length).toBeLessThanOrEqual(DEFAULT_MAX_MARKERS_ZOOMED_IN);
      totalRendered += visible.length;
    }

    const elapsedMs = Date.now() - start;
    expect(totalRendered).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(400);
  });

  it('hard-caps stored country stations at MAX_STORED_STATIONS (600) while keeping pinned stops and real chargers', () => {
    const stations = buildThailandStations(2000);
    const pinnedIds = new Set<string>(['st-1998', 'st-1999']);

    const capped = capStationsAroundCenter(stations, BANGKOK, MAX_STORED_STATIONS, pinnedIds);
    expect(capped).toHaveLength(MAX_STORED_STATIONS);
    expect(capped.some((s) => s.id === 'st-1998')).toBe(true);
    expect(capped.some((s) => s.id === 'st-1999')).toBe(true);
    // Real stations should take priority over simulated fallbacks
    const realCount = capped.filter((s) => !s.isSimulated).length;
    expect(realCount).toBeGreaterThan(MAX_STORED_STATIONS - 5);
  });

  it('coalesces 20 concurrent offline station saves into <= 1 AsyncStorage read and 1 write while capping cache at 600', async () => {
    mockStorage.clear();
    mockGetItem.mockClear();
    mockSetItem.mockClear();
    resetStationServiceMemoryCache();

    const batches: ChargingStation[][] = [];
    for (let b = 0; b < 20; b++) {
      const batch: ChargingStation[] = [];
      for (let i = 0; i < 100; i++) {
        const idx = b * 100 + i;
        batch.push({
          id: `real-${idx}`,
          name: `PTT PluZ #${idx}`,
          latitude: 13.7 + (idx % 100) * 0.01,
          longitude: 100.5 + Math.floor(idx / 100) * 0.05,
          type: 'DC',
          powerKW: 120,
          status: 'AVAILABLE',
          distanceKm: 10,
          isSimulated: false,
        });
      }
      batches.push(batch);
    }

    // Fire all 20 parallel corridor saves at once
    await Promise.all(batches.map((batch) => saveOfflineStations(batch)));
    await flushOfflineStationWrites();

    const loaded = await loadOfflineStations();
    expect(loaded).toHaveLength(MAX_OFFLINE_STATIONS);
    // In-memory cache + coalesced writer: only 1 initial read and 1 coalesced write (not 20!)
    expect(mockGetItem).toHaveBeenCalledTimes(1);
    expect(mockSetItem).toHaveBeenCalledTimes(1);

    resetStationServiceMemoryCache();
  });

  it('completes 120 rapid SoC slider range + polygon recalculations within 120ms', () => {
    const start = Date.now();
    for (let step = 0; step < 120; step++) {
      const soc = 10 + (step % 91);
      const calc = RangeCalculator.calculate({
        vehicle: TEST_EV,
        currentSoC: soc,
        targetReserveSoC: 15,
        airConActive: step % 2 === 0,
        drivingMode: step % 3 === 0 ? 'HIGHWAY' : 'MIXED',
      });
      if (calc.safeRangeKm > 0) {
        const poly = RangeCalculator.generateRoadRangePolygon(BANGKOK, calc.safeRangeKm, 72, 'MIXED');
        expect(poly).toHaveLength(72);
      }
    }
    expect(Date.now() - start).toBeLessThan(120);
  });
});

describe('LiveActivityService & Dynamic Island Telemetry Payload', () => {
  it('formats compact drive time cleanly for minutes, exact hours, and hours+minutes', () => {
    expect(formatCompactDriveTime(0)).toBe('0m');
    expect(formatCompactDriveTime(42)).toBe('42m');
    expect(formatCompactDriveTime(120)).toBe('2h');
    expect(formatCompactDriveTime(173)).toBe('2h 53m');
  });

  it('builds structured "<km> km · <time>" title and exact SoC progress for idle range', () => {
    const state = buildNativeLiveActivityState({
      vehicleName: 'JAECOO 5 EV Max+',
      currentSoC: 80,
      targetReserveSoC: 15,
      safeRangeKm: 231,
      consumptionWhPerKm: 167,
      drivingMode: 'MIXED',
      boundarySource: 'OSRM',
      isPlanningTrip: false,
      tripPlan: null,
      estimatedDriveTimeMinutes: 173,
    });

    expect(state.title).toBe('231 km · 2h 53m');
    expect(state.subtitle).toBe('JAECOO 5 EV Max+ · Mixed');
    expect(state.progressBar?.progress).toBeCloseTo(0.8, 2);

    const config = buildNativeLiveActivityConfig({
      vehicleName: 'JAECOO 5 EV Max+',
      currentSoC: 80,
      targetReserveSoC: 15,
      safeRangeKm: 231,
      consumptionWhPerKm: 167,
      drivingMode: 'MIXED',
      boundarySource: 'OSRM',
      isPlanningTrip: false,
      tripPlan: null,
    });
    expect(config.progressViewTint).toBe('#FF8ABF');
    expect(config.deepLinkUrl).toBe('home');
  });

  it('builds multi-stop trip payload with total distance, total time, next stop, and amber tint', () => {
    const mockTrip: SmartTripPlan = {
      reachable: true,
      directRoute: false,
      totalDistanceKm: 412,
      totalDriveTimeMinutes: 295,
      totalChargeTimeMinutes: 28,
      totalTripTimeMinutes: 323,
      finalArrivalSoC: 22,
      legs: [],
      stops: [
        {
          station: {
            id: 'ptt-1',
            name: 'PTT EV PluZ Cha-am',
            latitude: 12.8,
            longitude: 99.96,
            type: 'DC',
            powerKW: 120,
            status: 'AVAILABLE',
            distanceKm: 175,
          },
          arrivalSoC: 18,
          departureSoC: 80,
          energyAddedKWh: 31,
          chargeTimeMinutes: 28,
          exceededPreferredLimit: false,
          isSameLane: true,
          isDeepSoi: false,
          detourKm: 0.1,
        },
      ],
    };

    const payload = {
      vehicleName: 'BYD Atto 3',
      currentSoC: 76,
      targetReserveSoC: 15,
      safeRangeKm: 240,
      consumptionWhPerKm: 160,
      drivingMode: 'HIGHWAY' as const,
      boundarySource: 'OSRM' as const,
      isPlanningTrip: false,
      tripPlan: mockTrip,
    };

    const state = buildNativeLiveActivityState(payload);
    const config = buildNativeLiveActivityConfig(payload);

    expect(state.title).toBe('412 km · 5h 23m');
    expect(state.subtitle).toContain('1 stop');
    expect(state.subtitle).toContain('PTT EV PluZ Cha-am');
    expect(config.progressViewTint).toBe('#FF9F0A');
  });

  it('switches to warning state and coral-red tint when battery is at/below reserve or out of range', () => {
    const payload = {
      vehicleName: 'BYD Atto 3',
      currentSoC: 12,
      targetReserveSoC: 15,
      safeRangeKm: 0,
      consumptionWhPerKm: 160,
      drivingMode: 'MIXED' as const,
      boundarySource: 'OSRM' as const,
      isPlanningTrip: false,
      tripPlan: {
        reachable: false,
        directRoute: false,
        totalDistanceKm: 500,
        totalDriveTimeMinutes: 360,
        totalChargeTimeMinutes: 0,
        totalTripTimeMinutes: 360,
        finalArrivalSoC: 0,
        legs: [],
        stops: [],
      },
    };

    const state = buildNativeLiveActivityState(payload);
    const config = buildNativeLiveActivityConfig(payload);

    expect(state.title).toContain('Low range');
    expect(state.subtitle).toContain('Out of range');
    expect(config.progressViewTint).toBe('#FF453A');
  });
});
