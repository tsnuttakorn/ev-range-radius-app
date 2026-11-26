jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  NativeModules: {},
}));

import { NativeModules, Platform } from 'react-native';
import {
  buildCarPlayPayload,
  computeResponsiveLayout,
  downsampleCoordinates,
  getCarPlayConnectionStatus,
  isNativeCarPlayBridgeAvailable,
  resetCarPlaySyncCache,
  selectStationsForCarPlay,
  syncCarPlayTelemetry,
} from '../CarPlayService';
import { ChargingStation } from '../StationGenerator';
import { SmartTripPlan } from '../../features/tripPlanner/types';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const withCarPlay = require('../../../plugins/withCarPlay');

const BANGKOK = { latitude: 13.7563, longitude: 100.5018 };

function makeStation(overrides: Partial<ChargingStation> = {}): ChargingStation {
  return {
    id: overrides.id ?? 'st-1',
    name: overrides.name ?? 'PTT EV Station PluZ',
    latitude: overrides.latitude ?? 13.765,
    longitude: overrides.longitude ?? 100.51,
    type: overrides.type ?? 'DC',
    powerKW: overrides.powerKW ?? 120,
    status: overrides.status ?? 'AVAILABLE',
    distanceKm: overrides.distanceKm ?? 1.2,
    operator: overrides.operator ?? 'EV Station PluZ',
    address: overrides.address ?? 'Vibhavadi Rangsit Rd',
    slots: overrides.slots ?? 4,
  };
}

describe('CarPlayService & Responsive Portrait/Landscape Layout', () => {
  beforeEach(() => {
    resetCarPlaySyncCache();
    (Platform as { OS: string }).OS = 'ios';
    delete (NativeModules as Record<string, unknown>).EVCarPlayBridge;
  });

  it('computes Portrait phone layout (single column) on iPhone 16 Pro upright', () => {
    const layout = computeResponsiveLayout(393, 852, {
      top: 59,
      bottom: 34,
      left: 0,
      right: 0,
    });
    expect(layout.orientation).toBe('portrait');
    expect(layout.isLandscape).toBe(false);
    expect(layout.isTablet).toBe(false);
    expect(layout.useSplitLayout).toBe(false);
    expect(layout.isCompactLandscape).toBe(false);
  });

  it('computes Compact Landscape layout with horizontal Dynamic Island clearance on rotated iPhone', () => {
    const layout = computeResponsiveLayout(852, 393, {
      top: 0,
      bottom: 21,
      left: 59,
      right: 59,
    });
    expect(layout.orientation).toBe('landscape');
    expect(layout.isLandscape).toBe(true);
    expect(layout.isTablet).toBe(false);
    expect(layout.useSplitLayout).toBe(true);
    expect(layout.isCompactLandscape).toBe(true);
    expect(layout.horizontalSafePaddingLeft).toBeGreaterThanOrEqual(65);
    expect(layout.horizontalSafePaddingRight).toBeGreaterThanOrEqual(65);
    expect(layout.columnWidth).toBeGreaterThanOrEqual(230);
    expect(layout.columnWidth).toBeLessThanOrEqual(310);
    expect(layout.maxPanelHeight).toBeLessThan(393);
  });

  it('computes Portrait Tablet / Vertical Car display layout cleanly', () => {
    const layout = computeResponsiveLayout(768, 1024, {
      top: 24,
      bottom: 20,
      left: 0,
      right: 0,
    });
    expect(layout.orientation).toBe('portrait');
    expect(layout.isTablet).toBe(true);
    expect(layout.useSplitLayout).toBe(true);
    expect(layout.isCompactLandscape).toBe(false);
  });

  it('downsamples dense polygons while keeping first and last vertices', () => {
    const ring = Array.from({ length: 180 }, (_, idx) => ({
      latitude: 13.7 + idx * 0.001,
      longitude: 100.5 + idx * 0.001,
    }));
    const compact = downsampleCoordinates(ring, 32);
    expect(compact).toHaveLength(32);
    expect(compact[0]).toEqual({ latitude: 13.7, longitude: 100.5 });
    expect(compact[compact.length - 1]).toEqual({
      latitude: Number((13.7 + 179 * 0.001).toFixed(5)),
      longitude: Number((100.5 + 179 * 0.001).toFixed(5)),
    });
  });

  it('prioritizes planned same-lane stops first, then nearby DC Fast chargers', () => {
    const acNearby = makeStation({
      id: 'ac-1',
      name: 'Mall AC',
      type: 'AC',
      powerKW: 7,
      latitude: 13.757,
      longitude: 100.502,
    });
    const dcNearby = makeStation({
      id: 'dc-1',
      name: 'PEA VOLTA 120kW',
      type: 'DC',
      powerKW: 120,
      latitude: 13.78,
      longitude: 100.52,
    });
    const plannedStopStation = makeStation({
      id: 'stop-1',
      name: 'PTT Same-Lane Highway DC',
      type: 'DC',
      powerKW: 160,
      latitude: 14.3,
      longitude: 100.6,
    });

    const mockPlan: SmartTripPlan = {
      reachable: true,
      directRoute: false,
      totalDistanceKm: 280,
      totalDriveTimeMinutes: 190,
      totalChargeTimeMinutes: 22,
      totalTripTimeMinutes: 212,
      finalArrivalSoC: 25,
      legs: [],
      stops: [
        {
          station: plannedStopStation,
          arrivalSoC: 20,
          departureSoC: 80,
          energyAddedKWh: 36,
          chargeTimeMinutes: 22,
          exceededPreferredLimit: false,
          isSameLane: true,
          isDeepSoi: false,
          detourKm: 0.12,
        },
      ],
    };

    const sorted = selectStationsForCarPlay([acNearby, dcNearby], BANGKOK, mockPlan, 12);
    expect(sorted[0].id).toBe('stop-1');
    expect(sorted[0].isPlannedStop).toBe(true);
    expect(sorted[0].isSameLane).toBe(true);
    expect(sorted[1].id).toBe('dc-1');
    expect(sorted[2].id).toBe('ac-1');
  });

  it('no-ops cleanly in Expo Go when native EVCarPlayBridge is absent', async () => {
    expect(isNativeCarPlayBridgeAvailable()).toBe(false);

    const payload = buildCarPlayPayload({
      vehicleName: 'JAECOO 5 EV Ultra',
      batteryCapacityKWh: 60.93,
      currentSoC: 80,
      targetReserveSoC: 15,
      safeRangeKm: 265,
      maxRangeKm: 325,
      consumptionWhPerKm: 158,
      drivingMode: 'MIXED',
      boundarySource: 'OSRM',
      userLocation: BANGKOK,
      safeRangePolygon: [],
      maxRangePolygon: [],
      stations: [makeStation()],
      tripPlan: null,
    });

    expect(syncCarPlayTelemetry(payload)).toBe(false);
    const status = await getCarPlayConnectionStatus();
    expect(status.available).toBe(false);
    expect(status.connected).toBe(false);
  });

  it('syncs and deduplicates unchanged payloads when native EVCarPlayBridge is present', async () => {
    const updateCarPlayData = jest.fn();
    const getCarPlayStatus = jest.fn().mockResolvedValue({
      connected: true,
      orientation: 'portrait',
      width: 768,
      height: 1024,
      interfaceStyle: 'dark',
    });

    (NativeModules as Record<string, unknown>).EVCarPlayBridge = {
      updateCarPlayData,
      getCarPlayStatus,
    };

    expect(isNativeCarPlayBridgeAvailable()).toBe(true);

    const payload = buildCarPlayPayload({
      vehicleName: 'JAECOO 5 EV Max+',
      batteryCapacityKWh: 50.6,
      currentSoC: 75,
      targetReserveSoC: 15,
      safeRangeKm: 210,
      maxRangeKm: 260,
      consumptionWhPerKm: 150,
      drivingMode: 'CITY',
      boundarySource: 'ORS',
      userLocation: BANGKOK,
      safeRangePolygon: [BANGKOK],
      maxRangePolygon: [BANGKOK],
      stations: [makeStation()],
      tripPlan: null,
    });

    expect(syncCarPlayTelemetry(payload)).toBe(true);
    expect(syncCarPlayTelemetry({ ...payload, updatedAt: payload.updatedAt + 5000 })).toBe(true);
    expect(updateCarPlayData).toHaveBeenCalledTimes(1);

    const status = await getCarPlayConnectionStatus();
    expect(status).toEqual({
      available: true,
      connected: true,
      orientation: 'portrait',
      width: 768,
      height: 1024,
      interfaceStyle: 'dark',
    });
  });

  describe('withCarPlay Expo Config Plugin', () => {
    it('configures Portrait + Landscape orientations and CarPlay multi-scene while preserving Expo scene', () => {
      const existingExpoScene = [
        {
          UISceneConfigurationName: 'Expo Default',
          UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
        },
      ];

      const infoPlist = withCarPlay.applyCarPlayInfoPlist({
        UIApplicationSceneManifest: {
          UISceneConfigurations: {
            UIWindowSceneSessionRoleApplication: existingExpoScene,
          },
        },
      });

      expect(infoPlist.UISupportedInterfaceOrientations).toEqual(
        expect.arrayContaining([
          'UIInterfaceOrientationPortrait',
          'UIInterfaceOrientationLandscapeLeft',
          'UIInterfaceOrientationLandscapeRight',
        ])
      );
      expect(infoPlist['UISupportedInterfaceOrientations~ipad']).toHaveLength(4);
      expect(infoPlist.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes).toBe(true);
      expect(
        infoPlist.UIApplicationSceneManifest.UISceneConfigurations
          .UIWindowSceneSessionRoleApplication
      ).toEqual(existingExpoScene);

      const cpScenes =
        infoPlist.UIApplicationSceneManifest.UISceneConfigurations
          .CPTemplateApplicationSceneSessionRoleApplication;
      expect(cpScenes).toHaveLength(1);
      expect(cpScenes[0].UISceneClassName).toBe('CPTemplateApplicationScene');
      expect(cpScenes[0].UISceneDelegateClassName).toBe(
        '$(PRODUCT_MODULE_NAME).CarPlaySceneDelegate'
      );

      // Running twice stays idempotent (no duplicate CarPlay entries)
      const secondPass = withCarPlay.applyCarPlayInfoPlist(infoPlist);
      expect(
        secondPass.UIApplicationSceneManifest.UISceneConfigurations
          .CPTemplateApplicationSceneSessionRoleApplication
      ).toHaveLength(1);
    });

    it('configures EV Charging & Maps CarPlay entitlements + deduplicated App Groups', () => {
      const ent = withCarPlay.applyCarPlayEntitlements(
        {
          'com.apple.security.application-groups': ['group.existing.shared'],
        },
        {
          appGroup: 'group.com.nuttakornt.evrangeradiusapp',
          carPlayCategory: 'ev-charging',
        }
      );

      expect(ent['com.apple.developer.carplay-charging']).toBe(true);
      expect(ent['com.apple.developer.carplay-maps']).toBeUndefined();
      expect(ent['com.apple.security.application-groups']).toEqual([
        'group.existing.shared',
        'group.com.nuttakornt.evrangeradiusapp',
      ]);

      const bothEnt = withCarPlay.applyCarPlayEntitlements(ent, {
        appGroup: 'group.com.nuttakornt.evrangeradiusapp',
        carPlayCategory: 'both',
      });
      expect(bothEnt['com.apple.developer.carplay-charging']).toBe(true);
      expect(bothEnt['com.apple.developer.carplay-maps']).toBe(true);
      expect(bothEnt['com.apple.security.application-groups']).toHaveLength(2);
    });
  });
});
