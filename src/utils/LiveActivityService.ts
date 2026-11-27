import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import * as ExpoLiveActivity from 'expo-live-activity';
import { DrivingMode, RangeBoundarySource } from '../types/ev';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { RangeCalculator } from './RangeCalculator';

const ACTIVE_ACTIVITY_STORAGE_KEY = '@ev_active_live_activity_id_v1';

export interface EVLiveActivityPayload {
  vehicleName: string;
  currentSoC: number;
  targetReserveSoC: number;
  safeRangeKm: number;
  consumptionWhPerKm: number;
  drivingMode: DrivingMode;
  boundarySource: RangeBoundarySource;
  isPlanningTrip: boolean;
  tripPlan: SmartTripPlan | null;
  /** Optional pre-computed travel duration (minutes) shown alongside distance in km. */
  estimatedDriveTimeMinutes?: number;
  /** Optional user-selected car paint color used to tint the Live Activity / Dynamic Island. */
  vehicleColor?: string;
}

const MODE_LABELS: Record<DrivingMode, string> = {
  CITY: 'City',
  MIXED: 'Mixed',
  HIGHWAY: 'Highway',
};

let activeActivityId: string | null = null;
let lastSignature: string | null = null;
let stateListenerAttached = false;
let androidPermissionChecked = false;
let androidPermissionGranted = false;

interface KilowLiveNotificationNative {
  showOrUpdate: (title: string, subtitle: string, progressPercent: number, accentHex?: string) => void;
  dismiss: () => void;
}

function getAndroidLiveNotificationModule(): KilowLiveNotificationNative | null {
  if (Platform.OS !== 'android') return null;
  const mod = NativeModules.KilowLiveNotification as KilowLiveNotificationNative | undefined;
  return mod && typeof mod.showOrUpdate === 'function' ? mod : null;
}

async function ensureAndroidNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  if (typeof Platform.Version === 'number' && Platform.Version < 33) return true;
  if (androidPermissionChecked) return androidPermissionGranted;
  androidPermissionChecked = true;
  try {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    androidPermissionGranted = result === PermissionsAndroid.RESULTS.GRANTED;
    return androidPermissionGranted;
  } catch {
    androidPermissionGranted = false;
    return false;
  }
}

/**
 * Formats travel time compactly for Dynamic Island & Live Activity pills (e.g. "2h 53m", "45m").
 */
export function formatCompactDriveTime(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded}m`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hrs}h` : `${hrs}h ${mins}m`;
}

/**
 * Estimates travel duration in minutes for either an active trip or the current safe range.
 */
export function resolveLiveActivityDurationMinutes(payload: EVLiveActivityPayload): number {
  if (typeof payload.estimatedDriveTimeMinutes === 'number' && payload.estimatedDriveTimeMinutes >= 0) {
    return Math.round(payload.estimatedDriveTimeMinutes);
  }
  if (payload.tripPlan && payload.tripPlan.reachable) {
    return Math.round(
      payload.tripPlan.directRoute
        ? payload.tripPlan.totalDriveTimeMinutes
        : payload.tripPlan.totalTripTimeMinutes
    );
  }
  if (payload.safeRangeKm <= 0) return 0;
  const avgSpeed = RangeCalculator.getAvgSpeedKmH(payload.drivingMode);
  return Math.max(1, Math.round((payload.safeRangeKm / avgSpeed) * 60));
}

function shortenVehicleName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 20) return trimmed;
  return `${trimmed.slice(0, 19).trim()}…`;
}

/**
 * Detects whether this iPhone has a physical Dynamic Island cutout (iPhone 14 Pro / 15 / 16 / 17+).
 */
export function hasHardwareDynamicIsland(safeAreaTop: number): boolean {
  return Platform.OS === 'ios' && safeAreaTop >= 54;
}

/**
 * Checks whether the native iOS ActivityKit Live Activity module (`ExpoLiveActivity`) is
 * compiled into the current binary. Returns `true` in native iOS Development / Production builds
 * and safely returns `false` inside Expo Go, Android, or Web without throwing.
 */
export function isNativeLiveActivityAvailable(): boolean {
  if (Platform.OS !== 'ios') return false;
  try {
    return Boolean(requireOptionalNativeModule('ExpoLiveActivity'));
  } catch {
    return false;
  }
}

/**
 * Builds the `LiveActivityState` consumed by `ios/LiveActivity/LiveActivityWidget.swift` and
 * `LiveActivityView.swift`.
 *
 * `title` always uses the crisp `"<distance> km · <time>"` convention so SwiftUI can cleanly
 * display the distance next to the left-side EV car and travel time next to the right-side
 * battery gauge inside Apple's compact Dynamic Island, while remaining completely human-readable.
 */
export function buildNativeLiveActivityState(payload: EVLiveActivityPayload): ExpoLiveActivity.LiveActivityState {
  const progress = Math.max(0.02, Math.min(1, payload.currentSoC / 100));
  const modeLabel = MODE_LABELS[payload.drivingMode];
  const shortVehicle = shortenVehicleName(payload.vehicleName);
  const { tripPlan, isPlanningTrip } = payload;

  const durationMinutes = resolveLiveActivityDurationMinutes(payload);
  const timeText = formatCompactDriveTime(durationMinutes);
  const safeKm = Math.max(0, Math.round(payload.safeRangeKm));

  if (isPlanningTrip) {
    return {
      title: `${safeKm} km · Routing`,
      subtitle: `Planning · ${shortVehicle}`,
      progressBar: { progress },
    };
  }

  if (tripPlan && tripPlan.reachable) {
    const tripKm = Math.max(1, Math.round(tripPlan.totalDistanceKm));
    if (tripPlan.directRoute) {
      return {
        title: `${tripKm} km · ${timeText}`,
        subtitle: `Direct · Arrive ${Math.round(tripPlan.finalArrivalSoC)}% · ${shortVehicle}`,
        progressBar: { progress },
      };
    }
    const nextStop = tripPlan.stops[0];
    const stopCountLabel = `${tripPlan.stops.length} stop${tripPlan.stops.length > 1 ? 's' : ''}`;
    const nextName = nextStop ? shortenVehicleName(nextStop.station.name) : shortVehicle;
    return {
      title: `${tripKm} km · ${timeText}`,
      subtitle: `${stopCountLabel} · ${nextName}`,
      progressBar: { progress },
    };
  }

  if (tripPlan && !tripPlan.reachable) {
    return {
      title: `${safeKm} km · Low range`,
      subtitle: `Out of range · ${shortVehicle}`,
      progressBar: { progress },
    };
  }

  return {
    title: `${safeKm} km · ${timeText}`,
    subtitle: `${shortVehicle} · ${modeLabel}`,
    progressBar: { progress },
  };
}

export function buildNativeLiveActivityConfig(payload: EVLiveActivityPayload): ExpoLiveActivity.LiveActivityConfig {
  const isWarning =
    (payload.tripPlan && !payload.tripPlan.reachable) ||
    payload.currentSoC <= payload.targetReserveSoC;
  const isChargingTrip = Boolean(payload.tripPlan && payload.tripPlan.reachable && !payload.tripPlan.directRoute);

  const defaultTint = payload.vehicleColor || '#FF8ABF';
  const tint = isWarning ? '#FF453A' : isChargingTrip ? '#FF9F0A' : defaultTint;

  return {
    backgroundColor: '#000000',
    titleColor: '#FFFFFF',
    subtitleColor: '#D2D2D2',
    progressViewTint: tint,
    progressViewLabelColor: defaultTint,
    deepLinkUrl: 'home',
    padding: 14,
  };
}

/**
 * Starts or updates the REAL native iOS Dynamic Island & Lock Screen Live Activity via ActivityKit.
 *
 * Returns `true` when the native system Live Activity is actively running, or `false` when running
 * in an unsupported environment (Expo Go, Android, older iOS, or Live Activities disabled in Settings)
 * so the caller can seamlessly display the custom in-app Dynamic Island fallback.
 */
export async function syncNativeLiveActivity(payload: EVLiveActivityPayload): Promise<boolean> {
  if (Platform.OS === 'android') {
    const androidMod = getAndroidLiveNotificationModule();
    if (!androidMod) return false;
    const granted = await ensureAndroidNotificationPermission();
    if (!granted) return false;
    try {
      const state = buildNativeLiveActivityState(payload);
      const progressPct = Math.round((state.progressBar?.progress ?? payload.currentSoC / 100) * 100);
      const signature = `${state.title}|${state.subtitle ?? ''}|${progressPct}`;
      if (signature === lastSignature) return true;
      androidMod.showOrUpdate(state.title, state.subtitle ?? '', progressPct, payload.vehicleColor ?? '#0042CC');
      lastSignature = signature;
      return true;
    } catch (error) {
      console.warn('[LiveActivityService] Android live notification failed:', error);
      return false;
    }
  }

  if (!isNativeLiveActivityAvailable()) {
    return false;
  }

  try {
    if (!stateListenerAttached) {
      stateListenerAttached = true;
      ExpoLiveActivity.addActivityUpdatesListener((event) => {
        if (event.activityID === activeActivityId && (event.activityState === 'dismissed' || event.activityState === 'ended')) {
          activeActivityId = null;
          lastSignature = null;
        }
      });
    }

    const state = buildNativeLiveActivityState(payload);
    const signature = `${state.title}|${state.subtitle ?? ''}|${state.progressBar?.progress?.toFixed(2) ?? ''}`;

    if (activeActivityId && signature === lastSignature) {
      return true;
    }

    if (!activeActivityId) {
      const config = buildNativeLiveActivityConfig(payload);
      const id = ExpoLiveActivity.startActivity(state, config);
      if (typeof id === 'string' && id.length > 0) {
        activeActivityId = id;
        lastSignature = signature;
        AsyncStorage.setItem(ACTIVE_ACTIVITY_STORAGE_KEY, id).catch(() => {});
        return true;
      }
      return false;
    }

    ExpoLiveActivity.updateActivity(activeActivityId, state);
    lastSignature = signature;
    return true;
  } catch (error) {
    console.warn('[LiveActivityService] Falling back to in-app Dynamic Island:', error);
    activeActivityId = null;
    lastSignature = null;
    AsyncStorage.removeItem(ACTIVE_ACTIVITY_STORAGE_KEY).catch(() => {});
    return false;
  }
}

/**
 * Ends EVERY active or orphaned native iOS Live Activity immediately (`dismissalPolicy: .immediate`),
 * including activities left over from a prior force-quit or crash whose ID is no longer in JS memory.
 */
export async function endNativeLiveActivity(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      getAndroidLiveNotificationModule()?.dismiss();
    } catch {
      // Ignore cleanup errors
    }
    activeActivityId = null;
    lastSignature = null;
    return;
  }

  if (!isNativeLiveActivityAvailable()) {
    activeActivityId = null;
    lastSignature = null;
    return;
  }

  let persistedId: string | null = null;
  try {
    persistedId = await AsyncStorage.getItem(ACTIVE_ACTIVITY_STORAGE_KEY);
  } catch {
    persistedId = null;
  }

  try {
    const nativeModule = requireOptionalNativeModule<{
      stopAllActivities?: () => number;
    }>('ExpoLiveActivity');

    if (typeof nativeModule?.stopAllActivities === 'function') {
      nativeModule.stopAllActivities();
    } else {
      const targetId = activeActivityId ?? persistedId;
      if (targetId) {
        ExpoLiveActivity.stopActivity(targetId, {
          title: 'Kilow',
          subtitle: 'Session ended',
        });
      }
    }
  } catch {
    // Ignore cleanup errors if the activity already expired
  } finally {
    activeActivityId = null;
    lastSignature = null;
    AsyncStorage.removeItem(ACTIVE_ACTIVITY_STORAGE_KEY).catch(() => {});
  }
}
