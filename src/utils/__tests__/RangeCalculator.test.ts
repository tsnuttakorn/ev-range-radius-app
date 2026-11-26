import { RangeCalculator } from '../RangeCalculator';
import { UserEVProfile, RangeCalculationInput } from '../../types/ev';

describe('RangeCalculator (longitudinal EV physics model)', () => {
  const mockBydProfile: UserEVProfile = {
    id: 'byd-atto3-ext',
    modelName: 'BYD Atto 3 (Extended Range)',
    batteryCapacityKWh: 60.48,
    officialRangeKm: 480,
    ratingStandard: 'NEDC',
    customEfficiencyFactor: 1.0,
    usableCapacityRatio: 0.95,
    maxDcChargeKW: 88,
    maxAcChargeKW: 11,
    bodyType: 'SUV',
  };

  const mockTeslaProfile: UserEVProfile = {
    id: 'tesla-modely-rwd',
    modelName: 'Tesla Model Y (RWD)',
    batteryCapacityKWh: 60.0,
    officialRangeKm: 455,
    ratingStandard: 'WLTP',
    customEfficiencyFactor: 1.0,
    maxDcChargeKW: 170,
    maxAcChargeKW: 11,
    bodyType: 'SUV',
  };

  test('calculates WLTP mixed range accurately without AC', () => {
    const result = RangeCalculator.calculate({
      vehicle: mockTeslaProfile,
      currentSoC: 80,
      targetReserveSoC: 10,
      drivingMode: 'MIXED',
      airConActive: false,
    });

    // Base mixed range = 455 * 0.89 = 404.95 km
    // Safe range (70%) = 404.95 * 0.7 = 283.465 -> 283.5 km
    // Max range (80%) = 404.95 * 0.8 = 323.96 -> 324.0 km
    // Max buffer range (90%) = 404.95 * 0.9 = 364.455 -> 364.5 km
    // Consumption = 60,000 / 404.95 = 148.16 -> 148 Wh/km (0.148 kWh/km)
    expect(result.safeRangeKm).toBe(283.5);
    expect(result.maxRangeKm).toBe(324.0);
    expect(result.maxBufferRangeKm).toBe(364.5);
    expect(result.usableBatteryKWh).toBe(42.0);
    expect(result.estimatedEfficiencyKWhPerKm).toBe(0.148);
    expect(result.consumptionWhPerKm).toBe(148);
    expect(result.hvacImpactKm).toBe(0);
  });

  test('orders official rating standards realistically (EPA > WLTP > NEDC > CLTC)', () => {
    const rangeForStd = (ratingStandard: UserEVProfile['ratingStandard']) =>
      RangeCalculator.getEffectiveRangeKm({ ...mockTeslaProfile, ratingStandard }, false, 'MIXED');

    expect(rangeForStd('EPA')).toBeGreaterThan(rangeForStd('WLTP'));
    expect(rangeForStd('WLTP')).toBeGreaterThan(rangeForStd('NEDC'));
    expect(rangeForStd('NEDC')).toBeGreaterThan(rangeForStd('CLTC'));
  });

  test('body-style aerodynamics: Sedan retains noticeably more highway range than boxy SUV or MPV/Pickup', () => {
    const sedan: UserEVProfile = { ...mockTeslaProfile, bodyType: 'Sedan' };
    const suv: UserEVProfile = { ...mockTeslaProfile, bodyType: 'SUV' };
    const mpv: UserEVProfile = { ...mockTeslaProfile, bodyType: 'MPV' };

    const sedanHwy = RangeCalculator.getEffectiveRangeKm(sedan, true, 'HIGHWAY');
    const suvHwy = RangeCalculator.getEffectiveRangeKm(suv, true, 'HIGHWAY');
    const mpvHwy = RangeCalculator.getEffectiveRangeKm(mpv, true, 'HIGHWAY');

    expect(sedanHwy).toBeGreaterThan(suvHwy);
    expect(suvHwy).toBeGreaterThan(mpvHwy);
  });

  test('applies speed-dependent tropical HVAC load (higher Wh/km in slow 42 km/h city traffic than 110 km/h highway)', () => {
    const mixedNoAc = RangeCalculator.calculate({
      vehicle: mockTeslaProfile,
      currentSoC: 80,
      targetReserveSoC: 10,
      drivingMode: 'MIXED',
      airConActive: false,
    });
    const mixedWithAc = RangeCalculator.calculate({
      vehicle: mockTeslaProfile,
      currentSoC: 80,
      targetReserveSoC: 10,
      drivingMode: 'MIXED',
      airConActive: true,
    });

    // At 80 km/h, 1.05 kW AC adds 13.125 Wh/km -> 148.17 + 13.13 = 161.3 Wh/km (~161)
    expect(mixedWithAc.consumptionWhPerKm).toBe(161);
    expect(mixedWithAc.safeRangeKm).toBeLessThan(mixedNoAc.safeRangeKm);
    expect(mixedWithAc.hvacImpactKm).toBeGreaterThan(0);

    const cityDeltaWh =
      RangeCalculator.getConsumptionWhPerKm(mockTeslaProfile, true, 'CITY') -
      RangeCalculator.getConsumptionWhPerKm(mockTeslaProfile, false, 'CITY');
    const hwyDeltaWh =
      RangeCalculator.getConsumptionWhPerKm(mockTeslaProfile, true, 'HIGHWAY') -
      RangeCalculator.getConsumptionWhPerKm(mockTeslaProfile, false, 'HIGHWAY');
    expect(cityDeltaWh).toBeGreaterThan(hwyDeltaWh * 2.5);
  });

  test('matches real-world Thailand EV-Database benchmarks closely (BYD Atto 3 & Tesla Model Y)', () => {
    // BYD Atto 3 Extended (480 NEDC, 60.48 kWh, 95% usable, SUV) with Thailand AC on:
    // Real Thai city ~380-415 km, mixed ~330-355 km, 110 km/h highway ~265-295 km
    const attoCity = RangeCalculator.getEffectiveRangeKm(mockBydProfile, true, 'CITY');
    const attoMixed = RangeCalculator.getEffectiveRangeKm(mockBydProfile, true, 'MIXED');
    const attoHwy = RangeCalculator.getEffectiveRangeKm(mockBydProfile, true, 'HIGHWAY');
    expect(attoCity).toBeGreaterThan(attoMixed * 1.1);
    expect(attoCity).toBeLessThan(425);
    expect(attoMixed).toBeGreaterThan(325);
    expect(attoMixed).toBeLessThan(360);
    expect(attoHwy).toBeGreaterThan(260);
    expect(attoHwy).toBeLessThan(295);

    // Tesla Model Y RWD (455 WLTP, 60 kWh, SUV) with Thailand AC on:
    // Real Thai city ~410-445 km, mixed ~355-380 km, 110 km/h highway ~285-315 km
    const modelYCity = RangeCalculator.getEffectiveRangeKm(mockTeslaProfile, true, 'CITY');
    const modelYMixed = RangeCalculator.getEffectiveRangeKm(mockTeslaProfile, true, 'MIXED');
    const modelYHwy = RangeCalculator.getEffectiveRangeKm(mockTeslaProfile, true, 'HIGHWAY');
    expect(modelYCity).toBeGreaterThan(modelYMixed * 1.1);
    expect(modelYCity).toBeLessThan(455);
    expect(modelYMixed).toBeGreaterThan(355);
    expect(modelYMixed).toBeLessThan(385);
    expect(modelYHwy).toBeGreaterThan(285);
    expect(modelYHwy).toBeLessThan(315);

    // OMODA & JAECOO JAECOO 5 EV Max+ (405 NEDC, 50.6 kWh, 95% usable, SUV) at 100% -> 20% Reserve:
    // Real-world Thailand Mixed safe range (80% SoC, AC on) ~235-242 km
    const jaecoo5MaxPlus: UserEVProfile = {
      id: 'jaecoo-5-ev-max-plus',
      modelName: 'OMODA & JAECOO JAECOO 5 EV (Max+)',
      batteryCapacityKWh: 50.6,
      officialRangeKm: 405,
      ratingStandard: 'NEDC',
      customEfficiencyFactor: 1.0,
      usableCapacityRatio: 0.95,
      maxDcChargeKW: 130,
      maxAcChargeKW: 6.6,
      bodyType: 'SUV',
    };
    const jaecooMixed = RangeCalculator.calculate({
      vehicle: jaecoo5MaxPlus,
      currentSoC: 100,
      targetReserveSoC: 20,
      drivingMode: 'MIXED',
      airConActive: true,
    });
    expect(jaecooMixed.safeRangeKm).toBeGreaterThanOrEqual(235);
    expect(jaecooMixed.safeRangeKm).toBeLessThanOrEqual(242);
  });

  test('respects usableCapacityRatio when calculating usable energy', () => {
    const result = RangeCalculator.calculate({
      vehicle: mockBydProfile,
      currentSoC: 100,
      targetReserveSoC: 0,
      drivingMode: 'MIXED',
      airConActive: false,
    });

    expect(result.usableBatteryKWh).toBe(57.5); // 60.48 * 0.95 = 57.456 -> 57.5
  });

  test('applies custom efficiency factors correctly', () => {
    const customProfile: UserEVProfile = {
      ...mockTeslaProfile,
      customEfficiencyFactor: 0.9,
    };

    const result = RangeCalculator.calculate({
      vehicle: customProfile,
      currentSoC: 100,
      targetReserveSoC: 0,
      drivingMode: 'MIXED',
      airConActive: false,
    });

    // 455 * 0.89 * 0.90 = 364.455 -> 364.5 km
    expect(result.safeRangeKm).toBe(364.5);
  });

  test('handles edge case where current SoC is less than target reserve SoC', () => {
    const result = RangeCalculator.calculate({
      vehicle: mockBydProfile,
      currentSoC: 15,
      targetReserveSoC: 20,
      drivingMode: 'MIXED',
      airConActive: false,
    });

    expect(result.safeRangeKm).toBe(0);
    expect(result.usableBatteryKWh).toBe(0);
    expect(result.hvacImpactKm).toBe(0);
    expect(result.maxRangeKm).toBeGreaterThan(0);
  });

  test('handles complete zero SoC and invalid vehicle specs cleanly', () => {
    const zeroSoc = RangeCalculator.calculate({
      vehicle: mockBydProfile,
      currentSoC: 0,
      targetReserveSoC: 10,
      drivingMode: 'MIXED',
      airConActive: true,
    });
    expect(zeroSoc.safeRangeKm).toBe(0);
    expect(zeroSoc.maxRangeKm).toBe(0);
    expect(zeroSoc.usableBatteryKWh).toBe(0);

    const zeroBattery = RangeCalculator.calculate({
      vehicle: { ...mockBydProfile, batteryCapacityKWh: 0 },
      currentSoC: 80,
      targetReserveSoC: 10,
      drivingMode: 'MIXED',
      airConActive: false,
    });
    expect(zeroBattery.safeRangeKm).toBe(0);
    expect(zeroBattery.consumptionWhPerKm).toBe(0);
  });

  test('maxBufferRangeKm scales with reserve buffer, independent of current SoC', () => {
    const lowReserve = RangeCalculator.calculate({
      vehicle: mockTeslaProfile,
      currentSoC: 30,
      targetReserveSoC: 10,
      drivingMode: 'MIXED',
      airConActive: false,
    });
    const highReserve = RangeCalculator.calculate({
      vehicle: mockTeslaProfile,
      currentSoC: 30,
      targetReserveSoC: 30,
      drivingMode: 'MIXED',
      airConActive: false,
    });

    expect(highReserve.maxBufferRangeKm).toBeLessThan(lowReserve.maxBufferRangeKm);
    expect(lowReserve.maxBufferRangeKm).toBe(364.5);
    expect(highReserve.maxBufferRangeKm).toBe(283.5);
  });

  test('driving mode orders propulsion range CITY > MIXED > HIGHWAY and speeds CITY < MIXED < HIGHWAY', () => {
    const rangeFor = (drivingMode: RangeCalculationInput['drivingMode']) =>
      RangeCalculator.calculate({
        vehicle: mockTeslaProfile,
        currentSoC: 100,
        targetReserveSoC: 0,
        drivingMode,
        airConActive: false,
      }).safeRangeKm;

    expect(rangeFor('CITY')).toBeGreaterThan(rangeFor('MIXED'));
    expect(rangeFor('MIXED')).toBeGreaterThan(rangeFor('HIGHWAY'));

    expect(RangeCalculator.getAvgSpeedKmH('CITY')).toBeLessThan(RangeCalculator.getAvgSpeedKmH('MIXED'));
    expect(RangeCalculator.getAvgSpeedKmH('MIXED')).toBeLessThan(RangeCalculator.getAvgSpeedKmH('HIGHWAY'));
  });
});
