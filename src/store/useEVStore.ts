import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  UserEVProfile,
  MapCoordinates,
  RangeCalculationResultWithTime,
  RecentSearchItem,
  DrivingMode,
  RangeBoundarySource,
} from '../types/ev';
import { PRESET_VEHICLES, presetToUserProfile } from '../constants/presetVehicles';
import { RangeCalculator } from '../utils/RangeCalculator';
import { TripPlannerService } from '../features/tripPlanner/TripPlannerService';
import type { ElevationProfile, WeatherSnapshot } from '../utils/EnvironmentService';
import type { AppLanguage } from '../i18n/translations';

const MAX_RECENT_SEARCHES = 8;
const MAX_RECENT_VEHICLES = 5;
const PERSIST_DEBOUNCE_MS = 500;

const debouncedAsyncStorage = {
  getItem: AsyncStorage.getItem,
  removeItem: AsyncStorage.removeItem,
  setItem: (() => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let pending: { name: string; value: string } | null = null;
    return (name: string, value: string) => {
      pending = { name, value };
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (pending) AsyncStorage.setItem(pending.name, pending.value);
        pending = null;
        timeout = null;
      }, PERSIST_DEBOUNCE_MS);
      return Promise.resolve();
    };
  })(),
};

const PRESET_ID_SET = new Set(PRESET_VEHICLES.map((v) => v.id));

const getProfileFromPreset = (id: string): UserEVProfile => {
  const preset = PRESET_VEHICLES.find((v) => v.id === id) || PRESET_VEHICLES[0];
  return presetToUserProfile(preset);
};

interface EVStoreState {
  activeVehicle: UserEVProfile;
  currentSoC: number;
  targetReserveSoC: number;
  preferredMaxChargeSoC: number;
  isAirConActive: boolean;
  drivingMode: DrivingMode;
  userLocation: MapCoordinates;
  /** User's custom-added vehicles (catalog presets are read live from `PRESET_VEHICLES`). */
  savedVehicles: UserEVProfile[];
  /** Recently selected vehicle IDs for 1-tap switching in VehicleSelectModal. */
  recentVehicleIds: string[];
  /** Live source of the range radius polygon currently displayed on the map. */
  rangeBoundarySource: RangeBoundarySource;
  /** User's preferred EV charging network IDs (empty = any provider). */
  preferredProviders: string[];
  /** When true (and preferredProviders is non-empty), filters map pins & prioritizes preferred networks exclusively when reachable. */
  strictPreferredProviders: boolean;
  themeMode: 'dark' | 'light' | 'system';
  recentSearches: RecentSearchItem[];
  hasCompletedOnboarding: boolean;
  /** User-chosen paint color for their EV (shown in Dynamic Island, Live Activity & vehicle badge). */
  vehicleColor: string;
  /** Quick map filter for charger current type. */
  chargerTypeFilter: 'ALL' | 'DC' | 'AC';
  /** Live ambient weather snapshot at vehicle location (from Open-Meteo). */
  weatherSnapshot: WeatherSnapshot | null;
  /** Live elevation profile for the active planned route. */
  routeElevation: ElevationProfile | null;
  /** App UI language ('en' default, or 'th'). */
  language: AppLanguage;
  /** Optional user-entered real-world consumption override in Wh/km (null = auto by mode/weather). */
  customConsumptionWhPerKm: number | null;
}

interface EVStoreActions {
  setActiveVehicle: (vehicle: UserEVProfile) => void;
  setCurrentSoC: (soc: number) => void;
  setTargetReserveSoC: (reserve: number) => void;
  setPreferredMaxChargeSoC: (limit: number) => void;
  toggleAirCon: () => void;
  setDrivingMode: (mode: DrivingMode) => void;
  setUserLocation: (coords: MapCoordinates) => void;
  setRangeBoundarySource: (source: RangeBoundarySource) => void;
  togglePreferredProvider: (providerId: string) => void;
  setPreferredProviders: (providerIds: string[]) => void;
  clearPreferredProviders: () => void;
  setStrictPreferredProviders: (strict: boolean) => void;
  addCustomVehicle: (vehicle: UserEVProfile) => void;
  updateVehicle: (vehicle: UserEVProfile) => void;
  deleteVehicle: (id: string) => void;
  getCalculationResult: () => RangeCalculationResultWithTime;
  toggleThemeMode: () => void;
  addRecentSearch: (item: RecentSearchItem) => void;
  removeRecentSearch: (id: string) => void;
  clearRecentSearches: () => void;
  completeOnboarding: () => void;
  setVehicleColor: (color: string) => void;
  setChargerTypeFilter: (filter: 'ALL' | 'DC' | 'AC') => void;
  setWeatherSnapshot: (snapshot: WeatherSnapshot | null) => void;
  setRouteElevation: (elevation: ElevationProfile | null) => void;
  setLanguage: (language: AppLanguage) => void;
  setCustomConsumptionWhPerKm: (whPerKm: number | null) => void;
}

export type EVStore = EVStoreState & EVStoreActions;

export const useEVStore = create<EVStore>()(
  persist(
    (set, get) => ({
      // --- Default State ---
      activeVehicle: getProfileFromPreset('byd-atto3-ext'),
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      isAirConActive: true,
      drivingMode: 'MIXED',
      userLocation: {
        latitude: 13.7563,
        longitude: 100.5018, // Bangkok
      },
      savedVehicles: [],
      recentVehicleIds: ['byd-atto3-ext', 'tesla-modely-rwd'],
      rangeBoundarySource: 'OFFLINE',
      preferredProviders: [],
      strictPreferredProviders: false,
      themeMode: 'system',
      recentSearches: [],
      hasCompletedOnboarding: false,
      vehicleColor: '#FF8ABF',
      chargerTypeFilter: 'ALL',
      weatherSnapshot: null,
      routeElevation: null,
      language: 'en',
      customConsumptionWhPerKm: null,

      // --- Actions ---
      setActiveVehicle: (vehicle) =>
        set((state) => {
          const filtered = state.recentVehicleIds.filter((id) => id !== vehicle.id);
          return {
            activeVehicle: vehicle,
            customConsumptionWhPerKm: null,
            recentVehicleIds: [vehicle.id, ...filtered].slice(0, MAX_RECENT_VEHICLES),
          };
        }),
      setCurrentSoC: (soc) => set({ currentSoC: Math.max(0, Math.min(100, soc)) }),
      setTargetReserveSoC: (reserve) => set({ targetReserveSoC: Math.max(0, Math.min(100, reserve)) }),
      setPreferredMaxChargeSoC: (limit) => set({ preferredMaxChargeSoC: Math.max(20, Math.min(100, limit)) }),
      toggleAirCon: () => set((state) => ({ isAirConActive: !state.isAirConActive })),
      setDrivingMode: (mode) => set({ drivingMode: mode }),
      setUserLocation: (coords) => set({ userLocation: coords }),
      setRangeBoundarySource: (source) => set({ rangeBoundarySource: source }),
      togglePreferredProvider: (providerId) =>
        set((state) => {
          const exists = state.preferredProviders.includes(providerId);
          const next = exists
            ? state.preferredProviders.filter((id) => id !== providerId)
            : [...state.preferredProviders, providerId];
          return {
            preferredProviders: next,
            strictPreferredProviders: next.length === 0 ? false : state.strictPreferredProviders,
          };
        }),
      setPreferredProviders: (providerIds) =>
        set((state) => ({
          preferredProviders: providerIds,
          strictPreferredProviders: providerIds.length === 0 ? false : state.strictPreferredProviders,
        })),
      clearPreferredProviders: () => set({ preferredProviders: [], strictPreferredProviders: false }),
      setStrictPreferredProviders: (strict) => set({ strictPreferredProviders: strict }),
      addCustomVehicle: (vehicle) =>
        set((state) => ({
          savedVehicles: [...state.savedVehicles.filter((v) => v.id !== vehicle.id), vehicle],
        })),
      updateVehicle: (vehicle) =>
        set((state) => ({
          savedVehicles: state.savedVehicles.map((v) => (v.id === vehicle.id ? vehicle : v)),
          activeVehicle: state.activeVehicle.id === vehicle.id ? vehicle : state.activeVehicle,
        })),
      deleteVehicle: (id) =>
        set((state) => {
          const savedVehicles = state.savedVehicles.filter((v) => v.id !== id);
          const recentVehicleIds = state.recentVehicleIds.filter((rid) => rid !== id);
          const activeVehicle =
            state.activeVehicle.id === id
              ? savedVehicles[0] ?? getProfileFromPreset('byd-atto3-ext')
              : state.activeVehicle;
          return { savedVehicles, recentVehicleIds, activeVehicle };
        }),
      toggleThemeMode: () =>
        set((state) => ({
          themeMode:
            state.themeMode === 'system' ? 'light' : state.themeMode === 'light' ? 'dark' : 'system',
        })),
      addRecentSearch: (item) =>
        set((state) => {
          const withoutDuplicate = state.recentSearches.filter((r) => r.id !== item.id);
          return { recentSearches: [item, ...withoutDuplicate].slice(0, MAX_RECENT_SEARCHES) };
        }),
      removeRecentSearch: (id) =>
        set((state) => ({ recentSearches: state.recentSearches.filter((r) => r.id !== id) })),
      clearRecentSearches: () => set({ recentSearches: [] }),
      completeOnboarding: () => set({ hasCompletedOnboarding: true }),
      setVehicleColor: (color) => set({ vehicleColor: color }),
      setChargerTypeFilter: (chargerTypeFilter) => set({ chargerTypeFilter }),
      setWeatherSnapshot: (weatherSnapshot) => set({ weatherSnapshot }),
      setRouteElevation: (routeElevation) => set({ routeElevation }),
      setLanguage: (language) => set({ language }),
      setCustomConsumptionWhPerKm: (whPerKm) =>
        set({
          customConsumptionWhPerKm:
            whPerKm === null || !Number.isFinite(whPerKm)
              ? null
              : Math.max(80, Math.min(350, Math.round(whPerKm))),
        }),

      // --- Computed Selector ---
      getCalculationResult: () => {
        const {
          activeVehicle,
          currentSoC,
          targetReserveSoC,
          preferredMaxChargeSoC,
          isAirConActive,
          drivingMode,
          weatherSnapshot,
          customConsumptionWhPerKm,
        } = get();
        const usableKWh = RangeCalculator.getUsableCapacityKWh(activeVehicle);

        let result;
        if (customConsumptionWhPerKm !== null && customConsumptionWhPerKm > 0) {
          const usablePct = Math.max(0, currentSoC - targetReserveSoC) / 100;
          const totalPct = Math.max(0, currentSoC) / 100;
          const usableEnergyKWh = usableKWh * usablePct;
          const totalEnergyKWh = usableKWh * totalPct;
          result = {
            safeRangeKm: Math.round(((usableEnergyKWh * 1000) / customConsumptionWhPerKm) * 10) / 10,
            maxRangeKm: Math.round(((usableKWh * 1000) / customConsumptionWhPerKm) * 10) / 10,
            maxBufferRangeKm: Math.round(((totalEnergyKWh * 1000) / customConsumptionWhPerKm) * 10) / 10,
            usableBatteryKWh: Math.round(usableEnergyKWh * 100) / 100,
            estimatedEfficiencyKWhPerKm: Math.round((1000 / customConsumptionWhPerKm) * 100) / 100,
            consumptionWhPerKm: Math.round(customConsumptionWhPerKm),
            hvacImpactKm: 0,
          };
        } else {
          const raw = RangeCalculator.calculate({
            vehicle: activeVehicle,
            currentSoC,
            targetReserveSoC,
            airConActive: isAirConActive,
            drivingMode,
          });
          const wf = weatherSnapshot?.rangeMultiplier ?? 1;
          result =
            wf === 1
              ? raw
              : {
                  ...raw,
                  safeRangeKm: Math.round(raw.safeRangeKm * wf * 10) / 10,
                  maxRangeKm: Math.round(raw.maxRangeKm * wf * 10) / 10,
                  maxBufferRangeKm: Math.round(raw.maxBufferRangeKm * wf * 10) / 10,
                  consumptionWhPerKm:
                    raw.consumptionWhPerKm > 0 ? Math.round(raw.consumptionWhPerKm / wf) : 0,
                };
        }

        const avgSpeedKmH = RangeCalculator.getAvgSpeedKmH(drivingMode);
        const estimatedDriveTimeMinutes = (result.safeRangeKm / avgSpeedKmH) * 60;
        const estimatedChargeTimeMinutes = TripPlannerService.estimateChargeTimeMinutes(
          usableKWh,
          activeVehicle.maxDcChargeKW,
          'DC',
          targetReserveSoC,
          preferredMaxChargeSoC,
          activeVehicle.maxDcChargeKW
        );

        const roundedDriveMin = Math.round(estimatedDriveTimeMinutes);
        const roundedChargeMin = Math.round(estimatedChargeTimeMinutes);
        return {
          ...result,
          estimatedDriveTimeMinutes: roundedDriveMin,
          estimatedChargeTimeMinutes: roundedChargeMin,
          estimatedTotalTravelTimeMinutes: roundedDriveMin + roundedChargeMin,
        };
      },
    }),
    {
      name: 'ev-range-store',
      storage: createJSONStorage(() => debouncedAsyncStorage),
      partialize: (state) => ({
        activeVehicle: state.activeVehicle,
        currentSoC: state.currentSoC,
        savedVehicles: state.savedVehicles,
        recentVehicleIds: state.recentVehicleIds,
        targetReserveSoC: state.targetReserveSoC,
        preferredMaxChargeSoC: state.preferredMaxChargeSoC,
        themeMode: state.themeMode,
        drivingMode: state.drivingMode,
        preferredProviders: state.preferredProviders,
        strictPreferredProviders: state.strictPreferredProviders,
        recentSearches: state.recentSearches,
        hasCompletedOnboarding: state.hasCompletedOnboarding,
        vehicleColor: state.vehicleColor,
        chargerTypeFilter: state.chargerTypeFilter,
        language: state.language,
      }),
      // Strip legacy preset duplicates from savedVehicles when migrating from v1 storage,
      // while keeping all user-created custom vehicles intact.
      merge: (persistedState: any, currentState) => {
        if (!persistedState || typeof persistedState !== 'object') return currentState;
        const rawSaved: UserEVProfile[] = Array.isArray(persistedState.savedVehicles)
          ? persistedState.savedVehicles
          : [];
        const customOnly = rawSaved.filter((v) => v && v.id && !PRESET_ID_SET.has(v.id));
        return {
          ...currentState,
          ...persistedState,
          savedVehicles: customOnly,
        };
      },
    }
  )
);
