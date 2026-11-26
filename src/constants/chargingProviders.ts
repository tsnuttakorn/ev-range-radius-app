import { ChargingStation } from '../utils/StationGenerator';

export interface ChargingProvider {
  id: string;
  name: string;
  shortName: string;
  /** Compact 1–4 character brand mark rendered directly on map pins (zero network/image overhead). */
  badgeText: string;
  color: string;
  pattern: RegExp;
}

/**
 * Major EV charging networks operating across Thailand highways and cities.
 * Order reflects highway DC prevalence so the most useful networks appear first in the picker.
 */
export const THAILAND_CHARGING_PROVIDERS: ReadonlyArray<ChargingProvider> = [
  {
    id: 'ptt-pluz',
    name: 'PTT EV Station PluZ',
    shortName: 'PTT PluZ',
    badgeText: 'PluZ',
    color: '#1D6FE2',
    pattern: /pluz|ptt\s*ev|ptt\s*charg|ptt\s*station|or\s*ev|ปตท/i,
  },
  {
    id: 'pea-volta',
    name: 'PEA VOLTA',
    shortName: 'PEA VOLTA',
    badgeText: 'PEA',
    color: '#7C3AED',
    pattern: /pea\s*volta|\bvolta\b|การไฟฟ้าส่วนภูมิภาค/i,
  },
  {
    id: 'elex-egat',
    name: 'EleX by EGAT',
    shortName: 'EleX EGAT',
    badgeText: 'EleX',
    color: '#0284C7',
    pattern: /elex|elexa|\begat\b|กฟผ/i,
  },
  {
    id: 'reversharger',
    name: 'RÊVERSHARGER',
    shortName: 'RÊVER / SHARGE',
    badgeText: 'RÊV',
    color: '#0D9488',
    pattern: /reversharger|r[êe]ver\s*sharger|\bsharge\b/i,
  },
  {
    id: 'evolt',
    name: 'Evolt',
    shortName: 'Evolt',
    badgeText: 'EVL',
    color: '#16A34A',
    pattern: /\bevolt\b|อีโวลท์/i,
  },
  {
    id: 'mg-super',
    name: 'MG Super Charge',
    shortName: 'MG Super',
    badgeText: 'MG',
    color: '#DC2626',
    pattern: /mg\s*super/i,
  },
  {
    id: 'ea-anywhere',
    name: 'EA Anywhere',
    shortName: 'EA Anywhere',
    badgeText: 'EA',
    color: '#EA580C',
    pattern: /ea\s*anywhere/i,
  },
  {
    id: 'altervim',
    name: 'Altervim Super Charge',
    shortName: 'Altervim',
    badgeText: 'ALT',
    color: '#059669',
    pattern: /altervim/i,
  },
  {
    id: 'shell-recharge',
    name: 'Shell Recharge',
    shortName: 'Shell Recharge',
    badgeText: 'SHL',
    color: '#D97706',
    pattern: /shell\s*recharge/i,
  },
  {
    id: 'tesla',
    name: 'Tesla Supercharger',
    shortName: 'Tesla',
    badgeText: 'T',
    color: '#E11D48',
    pattern: /tesla\s*supercharger|\btesla\b/i,
  },
  {
    id: 'ginka',
    name: 'GINKA Charge Point',
    shortName: 'GINKA',
    badgeText: 'GNK',
    color: '#0891B2',
    pattern: /\bginka\b/i,
  },
  {
    id: 'on-ion',
    name: 'on-ion',
    shortName: 'on-ion',
    badgeText: 'ON',
    color: '#6D28D9',
    pattern: /\bon-?ion\b/i,
  },
];

/**
 * Resolves a charging station to its canonical Thailand provider definition by matching
 * both `operator` and `name`. Returns `null` for independent / unrecognized stations.
 */
export function matchStationProvider(
  station: Pick<ChargingStation, 'name' | 'operator'>
): ChargingProvider | null {
  const haystack = `${station.operator || ''} ${station.name || ''}`.trim();
  if (!haystack) return null;
  for (const provider of THAILAND_CHARGING_PROVIDERS) {
    if (provider.pattern.test(haystack)) {
      return provider;
    }
  }
  return null;
}

/** Returns the canonical provider ID for a station, or `null` if unmatched. */
export function matchStationProviderId(
  station: Pick<ChargingStation, 'name' | 'operator'>
): string | null {
  return matchStationProvider(station)?.id ?? null;
}

/**
 * Returns true if `station` belongs to one of the user's selected `preferredProviderIds`.
 * Always returns false when `preferredProviderIds` is empty (meaning "Any provider").
 */
export function isPreferredStation(
  station: Pick<ChargingStation, 'name' | 'operator'>,
  preferredProviderIds: ReadonlyArray<string>
): boolean {
  if (!preferredProviderIds || preferredProviderIds.length === 0) return false;
  const id = matchStationProviderId(station);
  return id !== null && preferredProviderIds.includes(id);
}
