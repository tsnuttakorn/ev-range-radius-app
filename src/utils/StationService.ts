import { MapCoordinates } from '../types/ev';
import { Alert, NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { THAILAND_CHARGING_PROVIDERS } from '../constants/chargingProviders';
import {
  ChargingStation,
  getDistanceKm,
  haversineDistanceKm,
  generateMockStations,
  samplePointsAlongRoute,
  inferIsTeslaOnly,
} from './StationGenerator';

export const OPEN_CHARGE_MAP_API_KEY = process.env.EXPO_PUBLIC_OCM_API_KEY || '';

const DEFAULT_FETCH_TIMEOUT_MS = 6000;
// V4 cache keys refresh cached regions so devices immediately benefit from the free on-device
// Apple MapKit EV station source alongside OpenChargeMap and Google Places.
const OFFLINE_STATIONS_KEY = 'OFFLINE_STATIONS_CACHE_V4';
const OFFLINE_REGIONS_KEY = 'OFFLINE_QUERIED_REGIONS_CACHE_V4';

// Hard bounds on persisted offline cache so AsyncStorage never bloats into multi-MB JSON
// (previously unbounded merges caused JS-thread stalls during concurrent corridor fetches).
export const MAX_OFFLINE_STATIONS = 600;
export const MAX_OFFLINE_REGIONS = 80;
const PERSIST_DEBOUNCE_MS = 800;

let memoryStationsCache: Map<string, ChargingStation> | null = null;
let memoryRegionsCache: MapCoordinates[] | null = null;
let stationsLoadPromise: Promise<Map<string, ChargingStation>> | null = null;
let regionsLoadPromise: Promise<MapCoordinates[]> | null = null;
let stationsPersistTimer: ReturnType<typeof setTimeout> | null = null;
let regionsPersistTimer: ReturnType<typeof setTimeout> | null = null;

/** Resets in-memory offline caches and pending write timers (useful for deterministic tests). */
export function resetStationServiceMemoryCache(): void {
  if (stationsPersistTimer) {
    clearTimeout(stationsPersistTimer);
    stationsPersistTimer = null;
  }
  if (regionsPersistTimer) {
    clearTimeout(regionsPersistTimer);
    regionsPersistTimer = null;
  }
  memoryStationsCache = null;
  memoryRegionsCache = null;
  stationsLoadPromise = null;
  regionsLoadPromise = null;
  appleMapsQueriedKeys.clear();
}

async function ensureStationsCacheLoaded(): Promise<Map<string, ChargingStation>> {
  if (memoryStationsCache) return memoryStationsCache;
  if (stationsLoadPromise) return stationsLoadPromise;

  stationsLoadPromise = (async () => {
    const map = new Map<string, ChargingStation>();
    try {
      const cached = await AsyncStorage.getItem(OFFLINE_STATIONS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          const slice = parsed.slice(-MAX_OFFLINE_STATIONS);
          for (const station of slice) {
            if (station && typeof station.id === 'string') {
              map.set(station.id, station);
            }
          }
        }
      }
    } catch (e) {
      console.warn('[StationService] Failed to load offline stations:', e);
    }
    memoryStationsCache = map;
    stationsLoadPromise = null;
    return map;
  })();

  return stationsLoadPromise;
}

async function ensureRegionsCacheLoaded(): Promise<MapCoordinates[]> {
  if (memoryRegionsCache) return memoryRegionsCache;
  if (regionsLoadPromise) return regionsLoadPromise;

  regionsLoadPromise = (async () => {
    let regions: MapCoordinates[] = [];
    try {
      const cached = await AsyncStorage.getItem(OFFLINE_REGIONS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          regions = parsed.slice(-MAX_OFFLINE_REGIONS);
        }
      }
    } catch (e) {
      console.warn('[StationService] Failed to load offline queried regions:', e);
    }
    memoryRegionsCache = regions;
    regionsLoadPromise = null;
    return regions;
  })();

  return regionsLoadPromise;
}

function scheduleStationsPersist(): void {
  if (stationsPersistTimer) return;
  stationsPersistTimer = setTimeout(() => {
    stationsPersistTimer = null;
    if (!memoryStationsCache) return;
    const payload = Array.from(memoryStationsCache.values());
    AsyncStorage.setItem(OFFLINE_STATIONS_KEY, JSON.stringify(payload)).catch((e) => {
      console.warn('[StationService] Failed to persist offline stations:', e);
    });
  }, PERSIST_DEBOUNCE_MS);
}

function scheduleRegionsPersist(): void {
  if (regionsPersistTimer) return;
  regionsPersistTimer = setTimeout(() => {
    regionsPersistTimer = null;
    if (!memoryRegionsCache) return;
    AsyncStorage.setItem(OFFLINE_REGIONS_KEY, JSON.stringify(memoryRegionsCache)).catch((e) => {
      console.warn('[StationService] Failed to persist offline regions:', e);
    });
  }, PERSIST_DEBOUNCE_MS);
}

/** Immediately flushes any debounced offline station/region writes to AsyncStorage. */
export async function flushOfflineStationWrites(): Promise<void> {
  if (stationsPersistTimer) {
    clearTimeout(stationsPersistTimer);
    stationsPersistTimer = null;
  }
  if (regionsPersistTimer) {
    clearTimeout(regionsPersistTimer);
    regionsPersistTimer = null;
  }
  const tasks: Promise<void>[] = [];
  if (memoryStationsCache) {
    tasks.push(
      AsyncStorage.setItem(
        OFFLINE_STATIONS_KEY,
        JSON.stringify(Array.from(memoryStationsCache.values()))
      ).catch(() => {})
    );
  }
  if (memoryRegionsCache) {
    tasks.push(
      AsyncStorage.setItem(OFFLINE_REGIONS_KEY, JSON.stringify(memoryRegionsCache)).catch(() => {})
    );
  }
  await Promise.all(tasks);
}

/**
 * Guards Google Places results so generic hotels, resorts, or city-center landmarks are never
 * mistaken for real EV charging stations.
 */
export function isLikelyEVChargerPlace(name: string, types: string[] = []): boolean {
  if (types.includes('electric_vehicle_charging_station')) return true;
  const lower = name.toLowerCase();
  return /\bev\b|charg|supercharger|volta|pluz|elex|elexa|egat|evolt|sharge|reversharger|ea\s*anywhere|altervim|ginka|on-?ion|mg\s*super|shell\s*recharge|wallbox|dc\s*fast|ชาร์จ|อีวี|ไฟฟ้า/.test(
    lower
  );
}

/**
 * Infers realistic charging type and power rating for Google Places / OSM results in Thailand
 * based on known Thai EV charging networks.
 */
export function inferThailandChargerSpec(name: string): { type: 'DC' | 'AC'; powerKW: number; operator?: string } {
  const lower = name.toLowerCase();

  // Explicit kW mention in station title (e.g. "PTT EV PluZ 180kW" or "DC 120 kW")
  const explicitKw = lower.match(/(\d{2,3})\s*kw/);
  const parsedKw = explicitKw ? parseInt(explicitKw[1], 10) : null;

  if (/tesla\s*supercharger|supercharger\s*v[34]/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 250, operator: 'Tesla Supercharger' };
  }
  if (/shell\s*recharge/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 180, operator: 'Shell Recharge' };
  }
  if (/elex|elexa|egat/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 125, operator: 'EleX by EGAT' };
  }
  if (/reversharger|rever\s*sharger|sharge/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 120, operator: 'RÊVERSHARGER' };
  }
  if (/pluz|ptt\s*ev|ptt\s*charg|or\s*ev|ปตท/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 120, operator: 'PTT EV Station PluZ' };
  }
  if (/pea\s*volta|volta/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 120, operator: 'PEA VOLTA' };
  }
  if (/mg\s*super/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 120, operator: 'MG Super Charge' };
  }
  if (/altervim/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 120, operator: 'Altervim Super Charge' };
  }
  if (/bangchak|บางจาก|pt\s*ev/.test(lower)) {
    return { type: 'DC', powerKW: parsedKw ?? 120, operator: 'Highway Fast Charge' };
  }
  if (/ginka/.test(lower)) {
    return { type: parsedKw && parsedKw >= 40 ? 'DC' : 'AC', powerKW: parsedKw ?? 22, operator: 'GINKA Charge Point' };
  }
  if (/evolt/.test(lower)) {
    return { type: parsedKw && parsedKw < 40 ? 'AC' : 'DC', powerKW: parsedKw ?? 120, operator: 'Evolt' };
  }
  if (/on-?ion/.test(lower)) {
    return { type: parsedKw && parsedKw >= 40 ? 'DC' : 'AC', powerKW: parsedKw ?? 22, operator: 'on-ion' };
  }
  if (/ea\s*anywhere/.test(lower)) {
    return {
      type: /dc|fast|ultra|super|hyper/.test(lower) || (parsedKw ?? 0) >= 40 ? 'DC' : 'AC',
      powerKW: parsedKw ?? 22,
      operator: 'EA Anywhere',
    };
  }
  if (/destination\s*charger|wallbox|hotel|resort|ac\s*charg/.test(lower) && !/dc|fast|super|hyper/.test(lower)) {
    return { type: 'AC', powerKW: parsedKw ?? 22 };
  }
  if (parsedKw !== null) {
    return { type: parsedKw >= 40 ? 'DC' : 'AC', powerKW: parsedKw };
  }
  // Conservative AC 22 kW fallback when station metadata has no explicit kW or DC network match
  return { type: 'AC', powerKW: 22 };
}

/**
 * Loads persistent offline cached stations (served from in-memory cache after first read).
 */
export async function loadOfflineStations(): Promise<ChargingStation[]> {
  const map = await ensureStationsCacheLoaded();
  return Array.from(map.values());
}

/**
 * Merges new stations into the bounded in-memory cache and coalesces AsyncStorage persistence
 * so parallel corridor fetches never trigger overlapping JSON serialization storms.
 */
export async function saveOfflineStations(newStations: ChargingStation[]): Promise<void> {
  if (newStations.length === 0) return;
  try {
    const map = await ensureStationsCacheLoaded();
    for (const s of newStations) {
      if (s.isSimulated) continue;
      // Refresh recency order on update so eviction keeps most recently used stations
      if (map.has(s.id)) map.delete(s.id);
      map.set(s.id, s);
    }
    while (map.size > MAX_OFFLINE_STATIONS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
    scheduleStationsPersist();
  } catch (e) {
    console.warn('[StationService] Failed to save offline stations:', e);
  }
}

/**
 * Loads the list of centers that have already been queried from OCM/Google/OSM.
 */
export async function loadOfflineQueriedRegions(): Promise<MapCoordinates[]> {
  const regions = await ensureRegionsCacheLoaded();
  return [...regions];
}

/**
 * Saves a new center into the bounded list of queried regions (coalesced AsyncStorage write).
 */
export async function saveOfflineQueriedRegion(center: MapCoordinates): Promise<void> {
  try {
    const regions = await ensureRegionsCacheLoaded();
    const isDuplicate = regions.some((c) => haversineDistanceKm(c, center) < 5);
    if (!isDuplicate) {
      regions.push(center);
      if (regions.length > MAX_OFFLINE_REGIONS) {
        regions.splice(0, regions.length - MAX_OFFLINE_REGIONS);
      }
      scheduleRegionsPersist();
    }
  } catch (e) {
    console.warn('[StationService] Failed to save offline queried region:', e);
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Maps Open Charge Map `StatusType` metadata to our normalized charger status:
 * - 50 (Operational), 75 (Partly Operational), 10 (Currently Available), 0 (Unknown) -> AVAILABLE
 * - 20 (Currently In Use) -> OCCUPIED
 * - 30 (Temporarily Unavailable), 100 (Not Operational), 150 (Planned), 200/210 (Removed),
 *   or `IsOperational === false` -> MAINTENANCE
 */
export function mapOpenChargeMapStatus(statusType?: {
  ID?: number | null;
  IsOperational?: boolean | null;
} | null): 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE' {
  const id = statusType?.ID;
  if (id === 20) return 'OCCUPIED';
  if (id === 50 || id === 75 || id === 10) return 'AVAILABLE';
  if (
    statusType?.IsOperational === false ||
    id === 30 ||
    id === 100 ||
    id === 150 ||
    id === 200 ||
    id === 210
  ) {
    return 'MAINTENANCE';
  }
  return 'AVAILABLE';
}

/**
 * Fetches real charging stations from the Open Charge Map API using required `X-API-Key` and
 * `User-Agent` headers (bare query-only requests return HTTP 403).
 */
export async function getRealStations(
  center: MapCoordinates,
  maxRadiusKm: number,
  fallbackStations: ChargingStation[],
  maxResults: number = 40
): Promise<ChargingStation[]> {
  if (!OPEN_CHARGE_MAP_API_KEY) {
    return fallbackStations;
  }

  const url = `https://api.openchargemap.io/v3/poi?latitude=${center.latitude}&longitude=${center.longitude}&distance=${maxRadiusKm}&distanceunit=KM&maxresults=${maxResults}&compact=false`;

  try {
    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          'X-API-Key': OPEN_CHARGE_MAP_API_KEY,
          'User-Agent': 'EVRangeRadiusApp/2.0',
          Accept: 'application/json',
        },
      },
      6000
    );
    if (!response.ok) {
      throw new Error(`API HTTP error: ${response.status}`);
    }

    const data = await response.json();
    if (!Array.isArray(data)) {
      return fallbackStations;
    }

    return data
      .map((poi: any, index: number) => {
        const lat = poi.AddressInfo?.Latitude;
        const lng = poi.AddressInfo?.Longitude;
        const name = poi.AddressInfo?.Title || 'EV Charger';

        // Recognize DC fast chargers via power (>= 40 kW) or CurrentTypeID === 30 (DC)
        const hasDC =
          poi.Connections?.some(
            (conn: any) =>
              (conn.PowerKW && conn.PowerKW >= 40) || conn.CurrentTypeID === 30 || conn.LevelID === 3
          ) || false;

        const maxPower =
          poi.Connections?.reduce((max: number, conn: any) => Math.max(max, conn.PowerKW || 0), 0) ||
          (hasDC ? 50 : 22);

        const status = mapOpenChargeMapStatus(poi.StatusType);

        const addressLines = [
          poi.AddressInfo?.AddressLine1,
          poi.AddressInfo?.AddressLine2,
          poi.AddressInfo?.Town,
          poi.AddressInfo?.StateOrProvince,
        ].filter(Boolean);
        const address = addressLines.join(', ') || undefined;
        const operator = poi.OperatorInfo?.Title || undefined;
        const phone = poi.AddressInfo?.ContactTelephone1 || undefined;
        const slots =
          poi.Connections?.reduce((sum: number, conn: any) => sum + (conn.Quantity || 1), 0) || 1;

        const connectionTypeText = (poi.Connections || [])
          .map((conn: any) => conn.ConnectionType?.Title || '')
          .join(' ');
        const isTeslaOnly = inferIsTeslaOnly(`${name} ${operator || ''} ${connectionTypeText}`);

        return {
          id: `real-station-${poi.ID || index}`,
          name,
          latitude: lat,
          longitude: lng,
          type: hasDC ? ('DC' as const) : ('AC' as const),
          powerKW: maxPower,
          status,
          distanceKm: getDistanceKm(center, { latitude: lat, longitude: lng }),
          address,
          operator,
          phone,
          slots,
          isTeslaOnly,
        };
      })
      .filter(
        (station) =>
          typeof station.latitude === 'number' &&
          typeof station.longitude === 'number' &&
          station.distanceKm <= maxRadiusKm
      );
  } catch (error) {
    console.warn('[OpenChargeMap] Fetch failed. Falling back to mock stations:', error);
    return fallbackStations;
  }
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
// Keep Overpass radius compact so public Overpass instances respond reliably without timing out
const OVERPASS_MAX_RADIUS_KM = 45;
const OVERPASS_TIMEOUT_MS = 4000;

/**
 * Fetches EV charging points tagged in OpenStreetMap via the keyless Overpass API.
 * Uses `nwr` shorthand, a bounded radius, and a mirror fallback so queries complete reliably on mobile networks.
 */
export async function getOverpassStations(
  center: MapCoordinates,
  maxRadiusKm: number
): Promise<ChargingStation[]> {
  const radiusKm = Math.min(maxRadiusKm, OVERPASS_MAX_RADIUS_KM);
  const radiusMeters = Math.round(radiusKm * 1000);
  const around = `around:${radiusMeters},${center.latitude},${center.longitude}`;
  const query =
    `[out:json][timeout:4];` +
    `(nwr["amenity"="charging_station"](${around});` +
    `nwr["amenity"="fuel"]["fuel:electricity"="yes"](${around}););` +
    `out center;`;

  let elements: any[] = [];
  let fetched = false;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetchWithTimeout(
        `${endpoint}?data=${encodeURIComponent(query)}`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'KilowEVApp/1.0.0 (https://github.com/tsnuttakorn/ev-range-radius-app)',
          },
        },
        OVERPASS_TIMEOUT_MS
      );
      if (!response.ok) {
        throw new Error(`Overpass HTTP error: ${response.status}`);
      }
      const data = await response.json();
      elements = Array.isArray(data.elements) ? data.elements : [];
      fetched = true;
      break;
    } catch (error) {
      console.warn(`[Overpass] Endpoint ${endpoint} failed:`, error);
    }
  }

  if (!fetched) return [];

  try {

    return elements
      .map((el, index): ChargingStation | null => {
        const lat = el.lat ?? el.center?.lat;
        const lng = el.lon ?? el.center?.lon;
        if (typeof lat !== 'number' || typeof lng !== 'number') return null;

        const tags: Record<string, string> = el.tags || {};
        const name = tags.name || tags.operator || tags.brand || 'EV Charger (OSM)';

        const tagText = Object.keys(tags).join(' ').toLowerCase();
        let isDC = /chademo|combo|ccs|supercharger|dc/.test(tagText);

        let maxPower = 0;
        for (const [key, value] of Object.entries(tags)) {
          if (/output/i.test(key)) {
            const match = value.match(/([\d.]+)\s*(?:kw)?/i);
            if (match) maxPower = Math.max(maxPower, parseFloat(match[1]));
          }
        }
        if (maxPower >= 40) isDC = true;
        if (maxPower <= 0) {
          const inferred = inferThailandChargerSpec(`${name} ${tags.operator || ''} ${tags.brand || ''}`);
          if (isDC) {
            maxPower = Math.max(50, inferred.type === 'DC' ? inferred.powerKW : 50);
          } else {
            isDC = inferred.type === 'DC';
            maxPower = inferred.powerKW;
          }
        }

        const parsedSlots = parseInt(tags.capacity || '', 10);
        const slots = Number.isFinite(parsedSlots) && parsedSlots > 0 ? parsedSlots : 1;

        const address =
          [tags['addr:housenumber'], tags['addr:street'], tags['addr:city']].filter(Boolean).join(' ') || undefined;

        const tagValueText = Object.values(tags).join(' ');
        const isTeslaOnly = inferIsTeslaOnly(`${name} ${tags.operator || ''} ${tags.brand || ''} ${tagText} ${tagValueText}`);

        return {
          id: `osm-station-${el.id ?? index}`,
          name,
          latitude: lat,
          longitude: lng,
          type: isDC ? ('DC' as const) : ('AC' as const),
          powerKW: maxPower,
          status: 'AVAILABLE' as const,
          distanceKm: getDistanceKm(center, { latitude: lat, longitude: lng }),
          address,
          isTeslaOnly,
          operator: tags.operator || tags.brand || undefined,
          phone: tags.phone || tags['contact:phone'] || undefined,
          slots,
        };
      })
      .filter((station): station is ChargingStation => station !== null && station.distanceKm <= maxRadiusKm);
  } catch (error) {
    console.warn('[Overpass] Failed to fetch OSM charging stations:', error);
    return [];
  }
}

let sessionGoogleApiCallCount = 0;
const MAX_SESSION_GOOGLE_CALLS = 80;

let requestCountInLastWindow = 0;
let windowStartTime = 0;
const RATE_LIMIT_WINDOW_MS = 5000;
const MAX_REQUESTS_IN_WINDOW = 20;
let isEmergencyLocked = false;

/**
 * Fetches real EV charging stations from Google Places Nearby Search using `keyword=EV charging station`
 * (legacy `type=charging_station` is unsupported and previously returned random hotels/towns!),
 * filtered through `isLikelyEVChargerPlace` and enriched with Thailand network kW specs.
 */
export async function getGooglePlacesStations(
  center: MapCoordinates,
  maxRadiusKm: number
): Promise<ChargingStation[]> {
  const apiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey || apiKey === 'YOUR_GOOGLE_MAPS_API_KEY_HERE') {
    return [];
  }

  const offline = await loadOfflineStations();
  const localOffline = offline
    .filter((s) => !s.isSimulated && getDistanceKm(center, s) <= maxRadiusKm)
    .map((s) => ({ ...s, distanceKm: getDistanceKm(center, s) }));

  const queriedRegions = await loadOfflineQueriedRegions();
  const isRegionCached = queriedRegions.some((r) => haversineDistanceKm(r, center) < 25);

  if (isRegionCached && localOffline.length > 0) {
    return localOffline;
  }

  const now = Date.now();
  if (isEmergencyLocked) return localOffline;

  if (now - windowStartTime > RATE_LIMIT_WINDOW_MS) {
    windowStartTime = now;
    requestCountInLastWindow = 0;
  }

  requestCountInLastWindow++;
  if (requestCountInLastWindow > MAX_REQUESTS_IN_WINDOW) {
    isEmergencyLocked = true;
    Alert.alert(
      'Billing Emergency Lock',
      'Detected unusually high Google Places API activity. Paused Places API to protect billing; free station sources remain active.',
      [{ text: 'OK' }]
    );
    return localOffline;
  }

  if (sessionGoogleApiCallCount >= MAX_SESSION_GOOGLE_CALLS) {
    if (sessionGoogleApiCallCount === MAX_SESSION_GOOGLE_CALLS) {
      Alert.alert(
        'Billing Safeguard Active',
        'Google Places API calls have been paused for this session. Free station sources remain active.',
        [{ text: 'OK' }]
      );
      sessionGoogleApiCallCount++;
    }
    return localOffline;
  }

  sessionGoogleApiCallCount++;

  const radiusMeters = Math.min(Math.round(maxRadiusKm * 1000), 50000);
  const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${center.latitude},${center.longitude}&radius=${radiusMeters}&keyword=${encodeURIComponent(
    'EV charging station'
  )}&key=${apiKey}`;

  try {
    const response = await fetchWithTimeout(url, {}, 6000);
    if (!response.ok) {
      throw new Error(`Google Places HTTP error: ${response.status}`);
    }
    const data = await response.json();
    if (data.status === 'OVER_QUERY_LIMIT' || data.status === 'REQUEST_DENIED') {
      Alert.alert(
        'Google API Notice',
        `Google API status: ${data.status}. Falling back to free charging databases.`,
        [{ text: 'OK' }]
      );
      return localOffline;
    }

    const results = Array.isArray(data.results) ? data.results : [];
    const stations = results
      .filter((place: any) => {
        if (place.geometry?.location?.lat == null || place.geometry?.location?.lng == null) return false;
        return isLikelyEVChargerPlace(place.name || '', Array.isArray(place.types) ? place.types : []);
      })
      .map((place: any): ChargingStation => {
        const lat = place.geometry.location.lat;
        const lng = place.geometry.location.lng;
        const distanceKm = getDistanceKm(center, { latitude: lat, longitude: lng });
        const name = place.name || 'EV Charging Station';
        const inferred = inferThailandChargerSpec(name);

        return {
          id: `google-${place.place_id}`,
          name,
          latitude: lat,
          longitude: lng,
          type: inferred.type,
          powerKW: inferred.powerKW,
          status: place.business_status === 'CLOSED_TEMPORARILY' ? 'MAINTENANCE' : 'AVAILABLE',
          distanceKm,
          address: place.vicinity || undefined,
          operator: inferred.operator || place.vicinity || 'Google Places',
          isTeslaOnly: inferIsTeslaOnly(name),
        };
      });

    if (stations.length > 0) {
      await saveOfflineStations(stations);
      await saveOfflineQueriedRegion(center);
    }

    return stations;
  } catch (error) {
    console.warn('[Google Places] Failed to fetch EV stations:', error);
    return localOffline;
  }
}

const SAME_LOCATION_KM = 0.05; // ~50m pure spherical distance — treat as same physical site
const DEDUPE_CELL_DEG = 0.0005;
const CELL_LAT_OFFSET = 250_000;
const CELL_LNG_OFFSET = 500_000;
const CELL_LAT_STRIDE = 1_000_000;

const numericCellKey = (cellLat: number, cellLng: number): number =>
  (cellLat + CELL_LAT_OFFSET) * CELL_LAT_STRIDE + (cellLng + CELL_LNG_OFFSET);

/**
 * Merges two station lists using a zero-allocation integer spatial hash grid, deduplicating
 * physically-identical chargers within ~50m in O(n+m) time while preferring entries from `primary`.
 */
export function mergeStationSources(
  primary: ChargingStation[],
  secondary: ChargingStation[],
  maxResults: number
): ChargingStation[] {
  const buckets = new Map<number, ChargingStation[]>();
  const addToBucket = (station: ChargingStation) => {
    const key = numericCellKey(
      Math.floor(station.latitude / DEDUPE_CELL_DEG),
      Math.floor(station.longitude / DEDUPE_CELL_DEG)
    );
    const bucket = buckets.get(key);
    if (bucket) bucket.push(station);
    else buckets.set(key, [station]);
  };
  for (let i = 0; i < primary.length; i++) {
    addToBucket(primary[i]);
  }

  const merged = primary.slice();
  for (let i = 0; i < secondary.length; i++) {
    const candidate = secondary[i];
    const cellLat = Math.floor(candidate.latitude / DEDUPE_CELL_DEG);
    const cellLng = Math.floor(candidate.longitude / DEDUPE_CELL_DEG);

    let isDuplicate = false;
    for (let dLat = -1; dLat <= 1 && !isDuplicate; dLat++) {
      for (let dLng = -1; dLng <= 1 && !isDuplicate; dLng++) {
        const neighbors = buckets.get(numericCellKey(cellLat + dLat, cellLng + dLng));
        if (!neighbors) continue;
        for (let k = 0; k < neighbors.length; k++) {
          const existing = neighbors[k];
          if (
            Math.abs(existing.latitude - candidate.latitude) < 0.0006 &&
            Math.abs(existing.longitude - candidate.longitude) < 0.0006 &&
            haversineDistanceKm(existing, candidate) < SAME_LOCATION_KM
          ) {
            isDuplicate = true;
            break;
          }
        }
      }
    }

    if (!isDuplicate) {
      merged.push(candidate);
      addToBucket(candidate);
    }
  }

  return merged.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, maxResults);
}

// Overlapping corridor sampling (48 km radius every 85 km => 96 km span > 85 km interval)
// eliminates dead zones along long Thailand highways (e.g. Phetchaburi -> Cha-am -> Hua Hin ->
// Pranburi -> Kui Buri -> Chumphon -> Phang Nga) while keeping requests fast and parallel.
const CORRIDOR_SAMPLE_INTERVAL_KM = 85;
const CORRIDOR_SAMPLE_RADIUS_KM = 48;
const CORRIDOR_SAMPLE_MAX_RESULTS = 60;
const CORRIDOR_MAX_SAMPLES = 12;

interface AppleMapsRawStation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  address?: string;
  phone?: string;
  isEVCategory?: boolean;
}

interface AppleMapsSearchBridge {
  searchAppleMapsEVStations?: (
    latitude: number,
    longitude: number,
    radiusKm: number,
    query: string
  ) => Promise<AppleMapsRawStation[]>;
}

const appleMapsQueriedKeys = new Set<string>();

/**
 * Free, keyless, on-device Apple MapKit (`MKLocalSearch`) EV station discovery for iOS.
 * Combines Apple Maps' native `.evCharger` POI category with targeted Thai network queries so
 * highway chargers (PTT PluZ, PEA VOLTA, EleX by EGAT, RÊVERSHARGER, Evolt, MG) load fast
 * with zero API billing. No-ops cleanly on Android/Web/Expo Go/Jest.
 */
export async function getAppleMapsStations(
  center: MapCoordinates,
  maxRadiusKm: number,
  preferredProviderIds: ReadonlyArray<string> = []
): Promise<ChargingStation[]> {
  if (Platform?.OS !== 'ios') return [];
  const bridge = (NativeModules as Record<string, unknown> | undefined)?.EVCarPlayBridge as
    | AppleMapsSearchBridge
    | undefined;
  if (!bridge || typeof bridge.searchAppleMapsEVStations !== 'function') {
    return [];
  }

  const boundedRadiusKm = Math.min(Math.max(maxRadiusKm, 10), 65);
  // Quantize to ~20 km grid cells so repeat pans/probes don't trip Apple's ~50/min throttle
  const cellLat = Math.round(center.latitude * 5);
  const cellLng = Math.round(center.longitude * 5);
  const queries: string[] = ['__POI_EV__', 'EV charging station'];

  // Add up to 2 targeted queries for the user's chosen Thailand networks (e.g. PTT PluZ, EleX)
  for (const id of preferredProviderIds.slice(0, 2)) {
    const provider = THAILAND_CHARGING_PROVIDERS.find((p) => p.id === id);
    if (provider && !queries.includes(provider.name)) {
      queries.push(provider.name);
    }
  }

  const queriesToRun = queries.filter((q) => {
    const key = `${cellLat}_${cellLng}_${q}`;
    if (appleMapsQueriedKeys.has(key)) return false;
    appleMapsQueriedKeys.add(key);
    return true;
  });

  if (queriesToRun.length === 0) return [];

  try {
    const batches = await Promise.all(
      queriesToRun.map((q) =>
        bridge
          .searchAppleMapsEVStations!(center.latitude, center.longitude, boundedRadiusKm, q)
          .catch(() => [] as AppleMapsRawStation[])
      )
    );

    const parsed: ChargingStation[] = [];
    for (const batch of batches) {
      if (!Array.isArray(batch)) continue;
      for (const item of batch) {
        if (typeof item?.latitude !== 'number' || typeof item?.longitude !== 'number') continue;
        const name = (item.name || '').trim();
        if (!name) continue;
        if (!item.isEVCategory && !isLikelyEVChargerPlace(name)) continue;

        const distanceKm = getDistanceKm(center, {
          latitude: item.latitude,
          longitude: item.longitude,
        });
        if (distanceKm > Math.max(maxRadiusKm, boundedRadiusKm) * 1.25) continue;

        const inferred = inferThailandChargerSpec(name);
        parsed.push({
          id: item.id || `apple-${item.latitude.toFixed(5)}-${item.longitude.toFixed(5)}`,
          name,
          latitude: item.latitude,
          longitude: item.longitude,
          type: inferred.type,
          powerKW: inferred.powerKW,
          status: 'AVAILABLE',
          distanceKm,
          address: item.address,
          phone: item.phone,
          operator: inferred.operator || 'Apple Maps',
          isTeslaOnly: inferIsTeslaOnly(name),
        });
      }
    }

    const deduped = mergeStationSources([], parsed, parsed.length);
    if (deduped.length > 0) {
      await saveOfflineStations(deduped);
    }
    return deduped;
  } catch (error) {
    console.warn('[AppleMaps] Failed to fetch EV stations:', error);
    return [];
  }
}

/**
 * Fetches real charging stations along an entire route corridor by sampling overlapping waypoints
 * along the polyline and querying FREE Apple MapKit (iOS) + OpenChargeMap + Google Places in
 * parallel, falling back to Overpass / deterministic mocks only where zero real stations exist.
 */
export async function getCorridorStations(
  routeCoordinates: MapCoordinates[],
  maxSamples: number = CORRIDOR_MAX_SAMPLES,
  preferredProviderIds: ReadonlyArray<string> = []
): Promise<ChargingStation[]> {
  const samplePoints = samplePointsAlongRoute(routeCoordinates, CORRIDOR_SAMPLE_INTERVAL_KM, maxSamples);
  if (samplePoints.length === 0) return [];

  const offline = await loadOfflineStations();

  const perPointResults = await Promise.all(
    samplePoints.map(async (point) => {
      const localOffline = offline
        .filter((s) => !s.isSimulated && getDistanceKm(point, s) <= CORRIDOR_SAMPLE_RADIUS_KM)
        .map((s) => ({ ...s, distanceKm: getDistanceKm(point, s) }));

      const [appleStations, ocmStations, googleStations] = await Promise.all([
        getAppleMapsStations(point, CORRIDOR_SAMPLE_RADIUS_KM, preferredProviderIds),
        getRealStations(point, CORRIDOR_SAMPLE_RADIUS_KM, [], CORRIDOR_SAMPLE_MAX_RESULTS),
        getGooglePlacesStations(point, CORRIDOR_SAMPLE_RADIUS_KM),
      ]);

      let merged = mergeStationSources(localOffline, appleStations, CORRIDOR_SAMPLE_MAX_RESULTS);
      merged = mergeStationSources(merged, ocmStations, CORRIDOR_SAMPLE_MAX_RESULTS);
      merged = mergeStationSources(merged, googleStations, CORRIDOR_SAMPLE_MAX_RESULTS);

      // Only hit Overpass (often slow/rate-limited public server) when all primary sources are sparse
      if (merged.length < 3) {
        const osmStations = await getOverpassStations(point, Math.min(CORRIDOR_SAMPLE_RADIUS_KM, 45));
        merged = mergeStationSources(merged, osmStations, CORRIDOR_SAMPLE_MAX_RESULTS);
      }

      if (merged.length === 0) {
        merged = generateMockStations(point, CORRIDOR_SAMPLE_RADIUS_KM);
      }

      return merged;
    })
  );

  let combined: ChargingStation[] = [];
  for (const stations of perPointResults) {
    combined = mergeStationSources(combined, stations, combined.length + stations.length);
  }

  const realOnly = combined.filter((s) => !s.isSimulated);
  if (realOnly.length > 0) {
    await saveOfflineStations(realOnly);
  }

  return combined;
}

/**
 * Combines FREE Apple MapKit (iOS), Open Charge Map, Google Places, and conditional Overpass
 * fallback for wide, fast real-world coverage.
 */
export async function getAllRealStations(
  center: MapCoordinates,
  maxRadiusKm: number,
  fallbackStations: ChargingStation[],
  maxResults: number = 40,
  preferredProviderIds: ReadonlyArray<string> = []
): Promise<ChargingStation[]> {
  const offline = await loadOfflineStations();
  const localOffline = offline
    .filter((s) => !s.isSimulated && getDistanceKm(center, s) <= maxRadiusKm)
    .map((s) => ({ ...s, distanceKm: getDistanceKm(center, s) }));

  const queriedRegions = await loadOfflineQueriedRegions();
  const isRegionCached = queriedRegions.some((r) => haversineDistanceKm(r, center) < 25);

  if (isRegionCached && localOffline.length > 0) {
    return localOffline.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, maxResults);
  }

  const [appleStations, ocmStations, googleStations] = await Promise.all([
    getAppleMapsStations(center, Math.min(maxRadiusKm, 65), preferredProviderIds),
    getRealStations(center, maxRadiusKm, [], maxResults),
    getGooglePlacesStations(center, maxRadiusKm),
  ]);

  let merged = mergeStationSources(appleStations, ocmStations, maxResults);
  merged = mergeStationSources(merged, googleStations, maxResults);

  // Only query slow Overpass if fast sources returned fewer than 5 stations
  if (merged.length < 5) {
    const osmStations = await getOverpassStations(center, maxRadiusKm);
    merged = mergeStationSources(merged, osmStations, maxResults);
  }

  const finalStations = merged.length > 0 ? merged : fallbackStations;

  if (merged.length > 0) {
    await saveOfflineStations(merged);
    await saveOfflineQueriedRegion(center);
  }

  return mergeStationSources(localOffline, finalStations, maxResults);
}
