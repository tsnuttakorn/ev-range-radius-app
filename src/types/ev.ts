/**
 * Standard for measuring EV range.
 * Different standards have different real-world accuracy levels in Thailand driving conditions:
 * - EPA: Environmental Protection Agency (Most realistic/conservative, ~98% real-world mixed)
 * - WLTP: Worldwide Harmonised Light Vehicles Test Procedure (~90% real-world mixed)
 * - NEDC: New European Driving Cycle (Widely quoted in Thailand, ~80% real-world mixed)
 * - CLTC: China Light-Duty Vehicle Test Cycle (Most optimistic, ~78% real-world mixed)
 * - CUSTOM: User-defined or dynamic calculation standard
 */
export type RatingStandard = 'NEDC' | 'WLTP' | 'EPA' | 'CLTC' | 'CUSTOM';

export type BatteryChemistry = 'LFP' | 'NMC';

export type VehicleBodyType =
  | 'Hatchback'
  | 'Sedan'
  | 'SUV'
  | 'Crossover'
  | 'MPV'
  | 'Pickup'
  | 'Coupe';

/**
 * Driving mode / usage profile — how the vehicle is actually being driven, distinct from
 * `RatingStandard` (which is *how the range was tested*). Affects both propulsion energy
 * consumption (Wh/km) and the average speed assumed for time & HVAC-load estimates:
 * - CITY: low speeds, frequent stops — low aerodynamic drag and regenerative braking reduce
 *   propulsion Wh/km, though sustained cabin AC runs longer per km.
 * - MIXED: Thailand intercity + suburban baseline.
 * - HIGHWAY: sustained high speed (~110 km/h) — aerodynamic drag scales with speed squared,
 *   raising propulsion energy noticeably per km.
 */
export type DrivingMode = 'CITY' | 'MIXED' | 'HIGHWAY';

/**
 * Source of the road-network range boundary polygon currently drawn on the map.
 * - ORS: Exact street-level isochrone from OpenRouteService
 * - OSRM: Multi-bearing real-road distance probing via OSRM Table API
 * - OFFLINE: Smooth circuity-adjusted fallback when offline or network timed out
 */
export type RangeBoundarySource = 'ORS' | 'OSRM' | 'OFFLINE';

/**
 * Pre-defined EV specifications stored in the Thailand EV catalog database.
 */
export interface EVPresetModel {
  /** Unique identifier for the preset vehicle model */
  id: string;
  /** Brand/Manufacturer (e.g., "BYD", "Tesla", "MG") */
  brand: string;
  /** Vehicle model name (e.g., "Atto 3", "Model Y") */
  model: string;
  /** Specific variant/trim (e.g., "Extended Range", "RWD") */
  variant: string;
  /** Total nominal battery capacity in Kilowatt-hours (kWh) */
  batteryCapacityKWh: number;
  /** Official range in kilometers as advertised in Thailand */
  officialRangeKm: number;
  /** Testing standard used for officialRangeKm */
  ratingStandard: RatingStandard;
  /** Ratio of usable battery capacity compared to nominal (typically 0.92 - 0.97) */
  usableCapacityRatio: number;
  /** Vehicle's maximum DC fast-charging power in kW — actual charge speed is capped by this even at a faster station */
  maxDcChargeKW: number;
  /** Vehicle's maximum AC (onboard charger) power in kW */
  maxAcChargeKW: number;
  /** Battery cell chemistry — informs charge-limit recommendations and taper curves */
  batteryChemistry?: BatteryChemistry;
  /** Body style for browsing & visual clarity */
  bodyType?: VehicleBodyType;
}

/**
 * Active profile of the user's EV, which can start from a preset or be custom-configured.
 */
export interface UserEVProfile {
  /** Unique profile identifier */
  id: string;
  /** Optional brand name for catalog grouping / Tesla detection */
  brand?: string;
  /** Custom name or model name of the vehicle */
  modelName: string;
  /** Configured battery capacity in kWh */
  batteryCapacityKWh: number;
  /** Configured official range in kilometers */
  officialRangeKm: number;
  /** Configured rating standard */
  ratingStandard: RatingStandard;
  /** User-adjustable efficiency multiplier (default is 1.0, lower means more aggressive driving/faster battery drain) */
  customEfficiencyFactor: number;
  /** Vehicle's maximum DC fast-charging power in kW — actual charge speed is capped by this even at a faster station */
  maxDcChargeKW: number;
  /** Vehicle's maximum AC (onboard charger) power in kW */
  maxAcChargeKW: number;
  /** Optional usable capacity ratio (defaults to 1.0 if omitted for backwards compatibility with custom profiles) */
  usableCapacityRatio?: number;
  /** Optional battery chemistry (LFP tolerates regular 100% charging; NMC prefers ~80%) */
  batteryChemistry?: BatteryChemistry;
  /** Optional body style — drives aerodynamic drag scaling at highway speed (Sedan vs SUV vs MPV/Pickup) */
  bodyType?: VehicleBodyType;
}

/**
 * Parameters requested for calculating real-world range.
 */
export interface RangeCalculationInput {
  /** Active EV profile of the user */
  vehicle: UserEVProfile;
  /** Current State of Charge as percentage (0 - 100) */
  currentSoC: number;
  /** Target reserve State of Charge to retain at destination as percentage (typically 10 - 20) */
  targetReserveSoC: number;
  /** Indicates whether the air conditioning system is active (affects energy consumption rate) */
  airConActive: boolean;
  /** Driving mode / usage profile — see `DrivingMode`. Affects both range and time estimates. */
  drivingMode: DrivingMode;
}

/**
 * Calculated outputs representing the real-world range and efficiency.
 */
export interface RangeCalculationResult {
  /** Calculated real-world safe range in km (stopping at target reserve SoC) */
  safeRangeKm: number;
  /** Maximum theoretical range in km until the battery is completely flat (0% SoC) — independent
   * of the reserve buffer by design, since it represents going all the way past it to empty. Used
   * for the map's outer boundary polygon. */
  maxRangeKm: number;
  /** Best-case range in km at a full charge while still respecting the reserve buffer —
   * (100% - targetReserveSoC) of the vehicle's total range. */
  maxBufferRangeKm: number;
  /** Calculated usable battery energy remaining in kWh (taking reserve into account) */
  usableBatteryKWh: number;
  /** Estimated efficiency rate under inputs in kWh per kilometer (kWh/km) */
  estimatedEfficiencyKWhPerKm: number;
  /** Estimated energy consumption in Wh per kilometer (Wh/km), e.g. 162 Wh/km */
  consumptionWhPerKm: number;
  /** Range cost in km attributable to active climate control (0 when AC is off) */
  hvacImpactKm: number;
}

/**
 * `RangeCalculationResult` plus a rough time budget for driving the safe range and recharging
 * back afterward — an at-a-glance estimate shown on the main panel, independent of any actual
 * planned trip/destination.
 */
export interface RangeCalculationResultWithTime extends RangeCalculationResult {
  /** Estimated minutes to drive the full safe range at the reference cruising speed */
  estimatedDriveTimeMinutes: number;
  /** Estimated minutes to recharge from the reserve level back up to the preferred charge limit */
  estimatedChargeTimeMinutes: number;
  /** Drive + charge time combined — a rough total time budget */
  estimatedTotalTravelTimeMinutes: number;
}

/**
 * A previously-selected place from location search, kept so the driver can quickly reuse it
 * instead of retyping. Mirrors the Nominatim result shape (`lat`/`lon` as strings, `display_name`)
 * so it can be fed straight back through the same selection path as a fresh search result.
 */
export interface RecentSearchItem {
  /** Stable identity for dedup — Nominatim's place_id when available, else derived from coordinates */
  id: string;
  display_name: string;
  lat: string;
  lon: string;
}

/**
 * Standard map coordinates for GPS placement.
 */
export interface MapCoordinates {
  /** Latitude coordinate */
  latitude: number;
  /** Longitude coordinate */
  longitude: number;
}

/**
 * Visual circles overlay settings for a mapping component representing calculated ranges.
 */
export interface GeoCircleOverlay {
  /** Center point coordinates */
  center: MapCoordinates;
  /** Safe range radius in meters (calculated from safeRangeKm) */
  safeRadiusMeters: number;
  /** Maximum range radius in meters (calculated from maxRangeKm) */
  maxRadiusMeters: number;
  /** Colors config for visualization overlays */
  colors: {
    /** Stroke color of the safe area boundary */
    safeStroke: string;
    /** Fill color of the safe area */
    safeFill: string;
    /** Stroke color of the maximum range boundary */
    maxStroke: string;
    /** Fill color of the maximum range */
    maxFill: string;
  };
}
