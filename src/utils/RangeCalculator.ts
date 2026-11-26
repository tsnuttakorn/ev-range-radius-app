import {
  RangeCalculationInput,
  RangeCalculationResult,
  MapCoordinates,
  DrivingMode,
  RatingStandard,
  VehicleBodyType,
} from '../types/ev';

export class RangeCalculator {
  /**
   * Real-world mixed-driving (80 km/h, AC off) retention factor by official lab test cycle,
   * calibrated against EV-Database & Thailand real-world road tests:
   * - EPA:  0.97 (highway-inclusive US cycle, closest to real life)
   * - WLTP: 0.89 (European lab avg 46.5 km/h; ~11% optimistic vs 80 km/h real mixed)
   * - NEDC: 0.80 (older lab avg 33.6 km/h widely quoted in Thailand; ~20% optimistic)
   * - CLTC: 0.77 (China urban-heavy cycle avg 29 km/h; ~23% optimistic)
   */
  public static readonly EFFICIENCY_FACTORS: Record<Exclude<RatingStandard, 'CUSTOM'>, number> = {
    EPA: 0.97,
    WLTP: 0.89,
    NEDC: 0.80,
    CLTC: 0.77,
  };

  /**
   * Reference average speed (km/h) per driving mode in Thailand:
   * - CITY:    42 km/h (urban / arterial Bangkok EV cruising with regen)
   * - MIXED:   80 km/h (suburban + intercity provincial road baseline)
   * - HIGHWAY: 110 km/h (motorway / Asia Highway cruising)
   */
  private static readonly DRIVING_MODE_AVG_SPEED_KMH: Record<DrivingMode, number> = {
    CITY: 42,
    MIXED: 80,
    HIGHWAY: 110,
  };

  private static readonly MIXED_REF_SPEED_KMH = 80;

  /**
   * Aerodynamic drag share of propulsion energy at 80 km/h (`f_aero`), grouped by body style.
   * Aerodynamic drag scales with speed squared `(v / 80)^2`, so slippery sedans retain more
   * highway range while taller/boxier SUVs, MPVs, and pickups experience steeper drag at 110 km/h.
   */
  private static readonly BODY_AERO_SHARE_AT_80: Record<VehicleBodyType, number> = {
    Sedan: 0.30,
    Coupe: 0.30,
    Hatchback: 0.34,
    Crossover: 0.35,
    SUV: 0.38,
    MPV: 0.43,
    Pickup: 0.43,
  };

  /**
   * Rolling resistance + stop-and-go kinetic acceleration multiplier per mode:
   * - CITY:    1.04 (modern EV regenerative braking recovers ~78-82% of urban stop-and-go inertia)
   * - MIXED:   1.00 (baseline)
   * - HIGHWAY: 0.95 (steady cruising with minimal braking losses)
   */
  private static readonly STOP_GO_ROLLING_FACTOR: Record<DrivingMode, number> = {
    CITY: 1.04,
    MIXED: 1.00,
    HIGHWAY: 0.95,
  };

  /**
   * Always-on base vehicle electronics load (BMS, thermal pumps, ECUs, infotainment, DRLs) in kW.
   * Constant over time, so its Wh/km cost scales inversely with average speed (`350 / v`).
   */
  public static readonly BASE_AUX_POWER_KW = 0.35;

  /**
   * Steady-state EV cabin air-conditioning compressor + blower load in Thailand's tropical
   * climate (32–36 °C), in kW. Because AC draws roughly constant power over time, its per-km cost
   * (`1050 / v` Wh/km) is ~25.0 Wh/km in 42 km/h Bangkok traffic vs ~9.5 Wh/km at 110 km/h highway.
   */
  public static readonly HVAC_POWER_KW = 1.05;

  /**
   * Typical straight-line-to-driving ratio per mode when falling back to offline range polygons.
   */
  private static readonly OFFLINE_CIRCUITY_RATIO: Record<DrivingMode, number> = {
    CITY: 0.77,
    MIXED: 0.81,
    HIGHWAY: 0.84,
  };

  /** The reference average speed (km/h) for a given driving mode. */
  public static getAvgSpeedKmH(drivingMode: DrivingMode): number {
    return this.DRIVING_MODE_AVG_SPEED_KMH[drivingMode];
  }

  /** Helper to round a number to a specific decimal place (default 1). */
  private static round(value: number, decimals: number = 1): number {
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor + 1e-9) / factor;
  }

  /**
   * Usable battery energy (kWh) for a vehicle profile. Respects `usableCapacityRatio` when
   * provided (clamped to (0, 1]), otherwise treats `batteryCapacityKWh` as usable directly.
   */
  public static getUsableCapacityKWh(vehicle: RangeCalculationInput['vehicle']): number {
    if (vehicle.batteryCapacityKWh <= 0) return 0;
    const ratio =
      typeof vehicle.usableCapacityRatio === 'number' &&
      vehicle.usableCapacityRatio > 0 &&
      vehicle.usableCapacityRatio <= 1
        ? vehicle.usableCapacityRatio
        : 1.0;
    return vehicle.batteryCapacityKWh * ratio;
  }

  /**
   * Physics-grade longitudinal vehicle dynamics energy consumption model (Wh/km):
   *   1. Anchor mixed-driving total Wh/km at 80 km/h (AC off) from official rating standard
   *   2. Separate always-on base electronics (`BASE_AUX_POWER_KW / v`) from pure propulsion energy
   *   3. Scale propulsion into rolling/stop-go inertia + body-type quadratic aerodynamic drag `(v/80)^2`
   *   4. Add speed-dependent tropical cabin AC load (`HVAC_POWER_KW / v`) when AC is enabled
   */
  public static getConsumptionWhPerKm(
    vehicle: RangeCalculationInput['vehicle'],
    airConActive: boolean,
    drivingMode: DrivingMode = 'MIXED'
  ): number {
    const usableKWh = this.getUsableCapacityKWh(vehicle);
    if (usableKWh <= 0 || vehicle.officialRangeKm <= 0 || vehicle.customEfficiencyFactor <= 0) {
      return 0;
    }

    const standardFactor =
      vehicle.ratingStandard === 'CUSTOM'
        ? 1.0
        : this.EFFICIENCY_FACTORS[vehicle.ratingStandard] ?? 0.89;

    const baseMixedRangeKm = vehicle.officialRangeKm * standardFactor * vehicle.customEfficiencyFactor;
    if (baseMixedRangeKm <= 0) return 0;

    // Total real-world Wh/km at MIXED (80 km/h, AC off)
    const baseMixedTotalWhPerKm = (usableKWh * 1000) / baseMixedRangeKm;
    const mixedBaseAuxWhPerKm = (this.BASE_AUX_POWER_KW * 1000) / this.MIXED_REF_SPEED_KMH;
    const mixedPropulsionWhPerKm = Math.max(50, baseMixedTotalWhPerKm - mixedBaseAuxWhPerKm);

    const speedKmH = this.DRIVING_MODE_AVG_SPEED_KMH[drivingMode];
    const aeroShare = vehicle.bodyType ? this.BODY_AERO_SHARE_AT_80[vehicle.bodyType] : 0.38;
    const speedRatioSq = Math.pow(speedKmH / this.MIXED_REF_SPEED_KMH, 2);
    const stopGoFactor = this.STOP_GO_ROLLING_FACTOR[drivingMode];

    const propulsionWhPerKm =
      mixedPropulsionWhPerKm * ((1 - aeroShare) * stopGoFactor + aeroShare * speedRatioSq);

    const baseAuxWhPerKm = (this.BASE_AUX_POWER_KW * 1000) / speedKmH;
    const hvacWhPerKm = airConActive ? (this.HVAC_POWER_KW * 1000) / speedKmH : 0;

    return propulsionWhPerKm + baseAuxWhPerKm + hvacWhPerKm;
  }

  /**
   * SoC-independent real-world range (100% → 0% SoC) for a vehicle under given conditions.
   */
  public static getEffectiveRangeKm(
    vehicle: RangeCalculationInput['vehicle'],
    airConActive: boolean,
    drivingMode: DrivingMode = 'MIXED'
  ): number {
    const usableKWh = this.getUsableCapacityKWh(vehicle);
    const consumptionWhPerKm = this.getConsumptionWhPerKm(vehicle, airConActive, drivingMode);
    if (usableKWh <= 0 || consumptionWhPerKm <= 0) return 0;
    return (usableKWh * 1000) / consumptionWhPerKm;
  }

  /**
   * Calculates safe range, max range, max buffer range, usable energy, efficiency (kWh/km & Wh/km),
   * and HVAC range cost.
   */
  public static calculate(input: RangeCalculationInput): RangeCalculationResult {
    const { vehicle, currentSoC, targetReserveSoC, airConActive, drivingMode } = input;

    const clampedSoC = Math.max(0, Math.min(100, currentSoC));
    const clampedReserve = Math.max(0, Math.min(100, targetReserveSoC));
    const usableCapacityKWh = this.getUsableCapacityKWh(vehicle);

    const totalRealWorldRangeKm = this.getEffectiveRangeKm(vehicle, airConActive, drivingMode);
    const consumptionWhPerKm = this.getConsumptionWhPerKm(vehicle, airConActive, drivingMode);

    if (totalRealWorldRangeKm <= 0 || usableCapacityKWh <= 0 || consumptionWhPerKm <= 0) {
      return {
        safeRangeKm: 0,
        maxRangeKm: 0,
        maxBufferRangeKm: 0,
        usableBatteryKWh: 0,
        estimatedEfficiencyKWhPerKm: 0,
        consumptionWhPerKm: 0,
        hvacImpactKm: 0,
      };
    }

    const netUsableSoC = Math.max(0, clampedSoC - clampedReserve);
    const safeRangeKm = totalRealWorldRangeKm * (netUsableSoC / 100);
    const maxRangeKm = totalRealWorldRangeKm * (clampedSoC / 100);

    const netUsableSoCAtFull = Math.max(0, 100 - clampedReserve);
    const maxBufferRangeKm = totalRealWorldRangeKm * (netUsableSoCAtFull / 100);

    const usableBatteryKWh = (netUsableSoC / 100) * usableCapacityKWh;
    const estimatedEfficiencyKWhPerKm = consumptionWhPerKm / 1000;

    let hvacImpactKm = 0;
    if (airConActive && netUsableSoC > 0) {
      const rangeWithoutAc = this.getEffectiveRangeKm(vehicle, false, drivingMode) * (netUsableSoC / 100);
      hvacImpactKm = Math.max(0, rangeWithoutAc - safeRangeKm);
    }

    return {
      safeRangeKm: this.round(safeRangeKm),
      maxRangeKm: this.round(maxRangeKm),
      maxBufferRangeKm: this.round(maxBufferRangeKm),
      usableBatteryKWh: this.round(usableBatteryKWh),
      estimatedEfficiencyKWhPerKm: this.round(estimatedEfficiencyKWhPerKm, 3),
      consumptionWhPerKm: Math.round(consumptionWhPerKm),
      hvacImpactKm: this.round(hvacImpactKm),
    };
  }

  /**
   * Offline fallback only — generates a clean, mode-aware road-circuity boundary circle when
   * neither ORS isochrones nor OSRM real-road radial probing are available.
   */
  public static generateRoadRangePolygon(
    center: MapCoordinates,
    radiusKm: number,
    pointsCount: number = 72,
    drivingMode: DrivingMode = 'MIXED'
  ): MapCoordinates[] {
    if (radiusKm <= 0) return [];

    const points: MapCoordinates[] = [];
    const earthRadius = 6371;
    const latRad = (center.latitude * Math.PI) / 180;
    const lngRad = (center.longitude * Math.PI) / 180;

    const baseRatio = this.OFFLINE_CIRCUITY_RATIO[drivingMode] ?? 0.81;
    const actualRangeKm = radiusKm * baseRatio;
    const distRatio = actualRangeKm / earthRadius;

    for (let i = 0; i < pointsCount; i++) {
      const angle = (i * 360) / pointsCount;
      const angleRad = (angle * Math.PI) / 180;

      const destLatRad = Math.asin(
        Math.sin(latRad) * Math.cos(distRatio) +
          Math.cos(latRad) * Math.sin(distRatio) * Math.cos(angleRad)
      );
      const destLngRad =
        lngRad +
        Math.atan2(
          Math.sin(angleRad) * Math.sin(distRatio) * Math.cos(latRad),
          Math.cos(distRatio) - Math.sin(latRad) * Math.sin(destLatRad)
        );

      points.push({
        latitude: (destLatRad * 180) / Math.PI,
        longitude: (destLngRad * 180) / Math.PI,
      });
    }

    return points;
  }
}
