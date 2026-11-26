import {
  PRESET_VEHICLES,
  THAILAND_BRAND_META,
  getCatalogBrands,
  getModelsForBrand,
  presetToUserProfile,
} from '../presetVehicles';
import { RangeCalculator } from '../../utils/RangeCalculator';

describe('Thailand EV Catalog (presetVehicles)', () => {
  it('contains unique IDs and preserves all 5 legacy preset IDs for backwards compatibility', () => {
    const ids = PRESET_VEHICLES.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);

    const legacyIds = [
      'byd-atto3-ext',
      'tesla-modely-rwd',
      'neta-v-standard',
      'mg-zsev-x',
      'hyundai-ioniq5-lr',
    ];
    for (const id of legacyIds) {
      expect(ids).toContain(id);
    }
  });

  it('has valid physical specifications and produces realistic positive range for every vehicle', () => {
    expect(PRESET_VEHICLES.length).toBeGreaterThanOrEqual(90);

    for (const v of PRESET_VEHICLES) {
      expect(v.brand.trim().length).toBeGreaterThan(0);
      expect(v.model.trim().length).toBeGreaterThan(0);
      expect(v.variant.trim().length).toBeGreaterThan(0);
      expect(v.batteryCapacityKWh).toBeGreaterThan(10);
      expect(v.officialRangeKm).toBeGreaterThan(100);
      expect(v.usableCapacityRatio).toBeGreaterThan(0.8);
      expect(v.usableCapacityRatio).toBeLessThanOrEqual(1.0);
      expect(v.maxDcChargeKW).toBeGreaterThan(0);
      expect(v.maxAcChargeKW).toBeGreaterThan(0);

      const profile = presetToUserProfile(v);
      const calc = RangeCalculator.calculate({
        vehicle: profile,
        currentSoC: 80,
        targetReserveSoC: 20,
        airConActive: true,
        drivingMode: 'MIXED',
      });
      expect(calc.safeRangeKm).toBeGreaterThan(50);
      expect(calc.consumptionWhPerKm).toBeGreaterThan(70);
      expect(calc.consumptionWhPerKm).toBeLessThan(350);
    }
  });

  it('groups brands and models -> variants accurately without losing any vehicle', () => {
    const brands = getCatalogBrands();
    expect(brands.length).toBeGreaterThanOrEqual(25);

    let totalGrouped = 0;
    for (const b of brands) {
      const models = getModelsForBrand(b.brand);
      expect(models.length).toBe(b.modelCount);
      const variantSum = models.reduce((sum, m) => sum + m.variants.length, 0);
      expect(variantSum).toBe(b.variantCount);
      totalGrouped += variantSum;
    }

    expect(totalGrouped).toBe(PRESET_VEHICLES.length);
  });

  it('includes complete Thailand lineups for Changan group (Changan, DEEPAL, AVATR) and GWM', () => {
    const ids = new Set(PRESET_VEHICLES.map((v) => v.id));

    // Changan + DEEPAL + AVATR
    const changanIds = [
      'changan-lumin-l',
      'changan-lumin-ldc',
      'changan-nevo-q05',
      'deepal-s05',
      'deepal-s05-lr',
      'deepal-s05-reev',
      'deepal-s07-std',
      'deepal-s07-my25',
      'deepal-s07-lr',
      'deepal-s07-iconic',
      'deepal-l07-s',
      'deepal-l07-std',
      'deepal-e07-plus',
      'deepal-e07-awd',
      'deepal-hunter-k50',
      'avatr-07-max',
      'avatr-07-ultra',
      'avatr-11-std',
      'avatr-11-lr',
      'avatr-11-royal',
      'avatr-12-rwd',
      'avatr-12-awd',
    ];
    for (const id of changanIds) {
      expect(ids.has(id)).toBe(true);
    }

    // GWM (ORA Good Cat, ORA 5 EV, ORA 07, HAVAL H6 PHEV, WEY G9)
    const gwmIds = [
      'gwm-goodcat-400',
      'gwm-goodcat-pro',
      'gwm-goodcat-500',
      'gwm-goodcat-gt-cbu',
      'gwm-goodcat-gt',
      'gwm-ora5-ev',
      'gwm-ora07-lr',
      'gwm-ora07-perf',
      'gwm-haval-h6-phev-cbu',
      'gwm-haval-h6-phev-mc',
      'gwm-wey-g9-hi4',
    ];
    for (const id of gwmIds) {
      expect(ids.has(id)).toBe(true);
    }

    // Group search aliases link Changan <-> DEEPAL <-> AVATR and GWM <-> ORA/HAVAL/WEY
    expect(THAILAND_BRAND_META.DEEPAL.searchAliases).toContain('Changan');
    expect(THAILAND_BRAND_META.AVATR.searchAliases).toContain('Changan');
    expect(THAILAND_BRAND_META.Changan.sisterBrands).toEqual(expect.arrayContaining(['DEEPAL', 'AVATR']));
    expect(THAILAND_BRAND_META.GWM.searchAliases).toEqual(expect.arrayContaining(['ORA', 'HAVAL', 'WEY']));
  });
});
