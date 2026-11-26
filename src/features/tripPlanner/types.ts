import { MapCoordinates } from '../../types/ev';
import { ChargingStation, RoadSide } from '../../utils/StationGenerator';

/**
 * A single driven segment of a trip (origin -> stop, stop -> stop, or stop -> destination).
 */
export interface TripLeg {
  from: MapCoordinates;
  to: MapCoordinates;
  distanceKm: number;
  driveTimeMinutes: number;
  coordinates: MapCoordinates[];
}

/**
 * A planned charging stop along the route, with estimated arrival/departure
 * battery levels, off-route detour distance, same-lane side classification, and charging duration.
 */
export interface ChargeStop {
  station: ChargingStation;
  arrivalSoC: number;
  departureSoC: number;
  energyAddedKWh: number;
  chargeTimeMinutes: number;
  /** Perpendicular / off-route detour distance in km (0 when right along the highway). */
  detourKm?: number;
  /** Side of the highway relative to travel direction (LEFT / ON_ROUTE = same lane in Thailand; RIGHT = U-turn). */
  roadSide?: RoadSide;
  /** True when the station is on the same outbound carriageway (LEFT or ON_ROUTE in Thailand left-hand traffic). */
  isSameLane?: boolean;
  /** True when the station requires driving deep into a side street / soi (> 1.5 km off the main highway). */
  isDeepSoi?: boolean;
  /** True when this stop matches one of the driver's preferred charging networks. */
  isPreferredProvider?: boolean;
  /** Short brand label of the matched charging provider (e.g. "PTT PluZ", "PEA VOLTA"). */
  providerLabel?: string;
  /** True when the planner had to charge past the driver's preferred limit because the remaining trip genuinely needed it. */
  exceededPreferredLimit: boolean;
}

/**
 * The full smart-routed trip: a sequence of drive legs interleaved with charging stops,
 * computed to get from origin to destination without the battery dropping below the
 * driver's configured reserve buffer.
 */
export interface SmartTripPlan {
  /** True if the destination is reachable within the stop-count budget. */
  reachable: boolean;
  /** True if the trip requires no charging stops at all (direct drive). */
  directRoute: boolean;
  legs: TripLeg[];
  stops: ChargeStop[];
  totalDistanceKm: number;
  totalDriveTimeMinutes: number;
  totalChargeTimeMinutes: number;
  totalTripTimeMinutes: number;
  finalArrivalSoC: number;
  /**
   * A second viable route, if one exists — computed by forcing a different choice of charging
   * station at the first stop. Never itself carries a further `.alternative`.
   */
  alternative?: SmartTripPlan;
}
