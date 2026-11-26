import {
  THAILAND_CHARGING_PROVIDERS,
  isPreferredStation,
  matchStationProvider,
  matchStationProviderId,
} from '../chargingProviders';

describe('chargingProviders Thailand network matching', () => {
  it('matches major Thai EV networks from both English and Thai station names/operators', () => {
    expect(matchStationProviderId({ name: 'PTT EV Station PluZ Ayutthaya' })).toBe('ptt-pluz');
    expect(matchStationProviderId({ name: 'สถานีชาร์จ ปตท. วังน้อย' })).toBe('ptt-pluz');
    expect(matchStationProviderId({ name: 'PEA VOLTA Nakhon Sawan' })).toBe('pea-volta');
    expect(matchStationProviderId({ name: 'EleX by EGAT Lampang' })).toBe('elex-egat');
    expect(matchStationProviderId({ name: 'ReverSharger Charging Station' })).toBe('reversharger');
    expect(matchStationProviderId({ name: 'สถานีชาร์จ Evolt' })).toBe('evolt');
    expect(matchStationProviderId({ name: 'MG Super Charge' })).toBe('mg-super');
    expect(matchStationProviderId({ name: 'EA Anywhere Fast Charge' })).toBe('ea-anywhere');
    expect(matchStationProviderId({ name: 'Altervim Super Charge' })).toBe('altervim');
    expect(matchStationProviderId({ name: 'Shell Recharge Bangna' })).toBe('shell-recharge');
    expect(matchStationProviderId({ name: 'Tesla Supercharger CentralWorld' })).toBe('tesla');
    expect(matchStationProviderId({ name: 'GINKA Charge Point' })).toBe('ginka');
    expect(matchStationProviderId({ name: 'on-ion EV Charger' })).toBe('on-ion');
  });

  it('returns null for unrecognized independent chargers and false when no preferred list is set', () => {
    expect(matchStationProvider({ name: 'Independent Resort Charger' })).toBeNull();
    expect(isPreferredStation({ name: 'PTT EV Station PluZ' }, [])).toBe(false);
    expect(isPreferredStation({ name: 'PTT EV Station PluZ' }, ['ptt-pluz', 'pea-volta'])).toBe(true);
    expect(isPreferredStation({ name: 'MG Super Charge' }, ['ptt-pluz', 'pea-volta'])).toBe(false);
  });

  it('has unique IDs across all provider definitions', () => {
    const ids = THAILAND_CHARGING_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
