import { MapCoordinates, UserEVProfile, DrivingMode } from '../../types/ev';
import { RangeCalculator } from '../../utils/RangeCalculator';
import { isPreferredStation, matchStationProvider } from '../../constants/chargingProviders';
import {
  ChargingStation,
  buildCumulativeDistances,
  getDistanceKm,
  haversineDistanceKm,
  interpolatePointAlongPolyline,
  isTeslaVehicle,
  projectPointOntoPolyline,
  PolylineProjection,
  ROAD_CIRCUITY_FACTOR,
} from '../../utils/StationGenerator';
import { ChargeStop, SmartTripPlan, TripLeg } from './types';

const MAX_STOPS = 15; // Safety cap so an unreachable trip can't loop forever
const DEFAULT_MAX_CHARGE_SOC = 80; // Battery-health default when none is supplied
// Comfortable destination arrival margin above `targetReserveSoC` (e.g. 20% reserve -> ~30% at
// destination, capped at preferredMaxChargeSoC so it never causes slow >80% taper waiting).
const FINAL_DESTINATION_BUFFER_SOC = 10;
const CHARGE_TIME_BUFFER_SOC = 5; // Safety margin when bridging a charging desert past preferred limit
const ROADSIDE_MAX_OFFSET_KM = 0.65; // ≤ 650m off highway centerline = direct roadside hub (no deep soi)
const NEAR_HIGHWAY_OFFSET_KM = 1.5; // ≤ 1.5km = shallow frontage/exit; > 1.5km = deep soi
const PREFERRED_CORRIDOR_KM = 12; // Preferred highway corridor width before accepting wide detours
const MAX_PREFERRED_DETOUR_KM = 25; // Absolute corridor fallback cap
// Unified time-cost weights (in equivalent minutes):
// - An extra charging stop costs ~45 min (exit, plug in, session overhead, taper, merge back),
//   so we NEVER insert unnecessary early stops just to favor a closer roadside/left-lane charger!
// - Within the SAME stop-count band, same-lane (+12 min) & anti-deep-soi (+15 min) cleanly prefer
//   easy Thai left-side highway hubs over U-turns or deep-soi chargers.
const EXTRA_STOP_PENALTY_MIN = 45;
const OPPOSITE_LANE_UTURN_PENALTY_MIN = 14;
const DEEP_SOI_BASE_PENALTY_MIN = 15;
const PROGRESS_BIAS_MIN_PER_KM = 0.18;
const PREFERRED_PROVIDER_BONUS_MIN = 20; // Strong preference within same stop-count band without causing extra stops
// Reserve-buffer sweet-spot controls:
// - When at least one on-highway DC charger arrives in the sweet spot (<= targetReserve + 16%, e.g. 20..36%),
//   exclude blatantly early stops (> targetReserve + 22%, e.g. 42..60%) so we never stop at ~47% SoC!
// - Outside that filter (sparse corridors), a steep quadratic penalty still pulls stops close to reserve.
const RESERVE_SWEET_SPOT_BAND_SOC = 16;
const RESERVE_EARLY_CUTOFF_SOC = 22;
const RESERVE_IDEAL_BAND_SOC = 18;

/**
 * Multi-band realistic DC fast-charging taper curve (fraction of peak rated power per SoC band).
 * Captures real EV BMS behavior: rapid ramp-up (0-10%), peak plateau (10-50%), stepped taper
 * approaching 80%, and steep cell-balancing slowdown above 80%.
 */
const DC_CHARGE_CURVE_BANDS: ReadonlyArray<{ start: number; end: number; powerFactor: number }> = [
  { start: 0, end: 10, powerFactor: 0.78 },
  { start: 10, end: 50, powerFactor: 0.94 },
  { start: 50, end: 70, powerFactor: 0.75 },
  { start: 70, end: 80, powerFactor: 0.52 },
  { start: 80, end: 90, powerFactor: 0.28 },
  { start: 90, end: 100, powerFactor: 0.14 },
];

export interface RouteFetcher {
  (from: MapCoordinates, to: MapCoordinates): Promise<{
    coordinates: MapCoordinates[];
    distanceKm: number;
    durationMinutes?: number;
  } | null>;
}

export interface WaypointsRouteFetcher {
  (
    origin: MapCoordinates,
    destination: MapCoordinates,
    waypoints: MapCoordinates[]
  ): Promise<{
    legs: Array<{ coordinates: MapCoordinates[]; distanceKm: number; durationMinutes?: number }>;
    totalDistanceKm: number;
    totalDurationMinutes?: number;
  } | null>;
}

export interface StationFetcher {
  (center: MapCoordinates, maxRadiusKm: number): Promise<ChargingStation[]>;
}

export interface PlanSmartTripInput {
  origin: MapCoordinates;
  destination: MapCoordinates;
  vehicle: UserEVProfile;
  currentSoC: number;
  targetReserveSoC: number;
  /** Driver's preferred charge limit (%) at stops — a battery-health habit. Defaults to 80% if omitted. */
  preferredMaxChargeSoC?: number;
  airConActive: boolean;
  /** City/Mixed/Highway usage profile — feeds into the same energy formula RangeCalculator uses. */
  drivingMode?: DrivingMode;
  /** Preferred charging network IDs (from THAILAND_CHARGING_PROVIDERS); empty = any network. */
  preferredProviders?: string[];
  /** When true, strictly uses preferred providers whenever any reachable preferred option exists. */
  strictPreferredProviders?: boolean;
  fetchRoute: RouteFetcher;
  /** Optional multi-waypoint real road fetcher so multi-stop legs follow actual roads into/out of stops. */
  fetchWaypointsRoute?: WaypointsRouteFetcher;
  fetchStations: StationFetcher;
}

interface EvaluatedCandidate {
  station: ChargingStation;
  projection: PolylineProjection;
  detourInRoadKm: number;
  detourOutRoadKm: number;
  legDistanceKm: number;
  remainingAfterStopKm: number;
  /** True when on the outbound lane side (LEFT or ON_ROUTE in Thailand left-hand traffic — no U-turn). */
  isSameLane: boolean;
  /** True when within direct highway roadside clearance (<= 650m off main road). */
  isRoadside: boolean;
  /** True when requiring entry deep into a side street / soi (> 1.5km off main road). */
  isDeepSoi: boolean;
}

export class TripPlannerService {
  /**
   * Estimates charging duration in minutes using a realistic 6-band DC fast-charging taper curve
   * (or linear-with-top-balancing AC charging), capped at `vehicleMaxChargeKW`.
   */
  public static estimateChargeTimeMinutes(
    batteryCapacityKWh: number,
    stationPowerKW: number,
    stationType: 'AC' | 'DC',
    fromSoC: number,
    toSoC: number,
    vehicleMaxChargeKW: number = Infinity
  ): number {
    const startSoC = Math.max(0, Math.min(100, fromSoC));
    const endSoC = Math.max(0, Math.min(100, toSoC));
    const chargeSpeedKW = Math.min(stationPowerKW, vehicleMaxChargeKW > 0 ? vehicleMaxChargeKW : stationPowerKW);
    if (endSoC <= startSoC || chargeSpeedKW <= 0 || batteryCapacityKWh <= 0) return 0;

    if (stationType === 'AC') {
      const AC_EFFICIENCY = 0.9;
      const effectiveAC = chargeSpeedKW * AC_EFFICIENCY;
      let minutes = 0;

      // Nearly linear up to 95%, gentle top-balancing from 95-100%
      const linearEnd = Math.min(endSoC, 95);
      if (linearEnd > startSoC) {
        const energyKWh = ((linearEnd - startSoC) / 100) * batteryCapacityKWh;
        minutes += (energyKWh / effectiveAC) * 60;
      }
      const balanceStart = Math.max(startSoC, 95);
      if (endSoC > balanceStart) {
        const energyKWh = ((endSoC - balanceStart) / 100) * batteryCapacityKWh;
        minutes += (energyKWh / (effectiveAC * 0.55)) * 60;
      }
      return minutes;
    }

    // DC multi-stage fast charging curve (internal thermal/resistance acceptance ~92%)
    const DC_ACCEPTANCE_EFFICIENCY = 0.92;
    const baseEffectiveKW = chargeSpeedKW * DC_ACCEPTANCE_EFFICIENCY;

    let minutes = 0;
    for (const band of DC_CHARGE_CURVE_BANDS) {
      const segStart = Math.max(startSoC, band.start);
      const segEnd = Math.min(endSoC, band.end);
      if (segEnd > segStart) {
        const energyKWh = ((segEnd - segStart) / 100) * batteryCapacityKWh;
        minutes += (energyKWh / (baseEffectiveKW * band.powerFactor)) * 60;
      }
    }

    return minutes;
  }

  /**
   * Plans a full origin -> destination EV trip using exact route-segment projection, progressive
   * reachability-aware corridor search, minimum-stop total-time optimization, Thailand same-lane
   * & anti-deep-soi scoring, and optional real-road multi-waypoint geometry refinement.
   *
   * Also computes one non-recursive alternative route when charging stops are needed.
   */
  public static async planSmartTrip(input: PlanSmartTripInput): Promise<SmartTripPlan> {
    const primary = await this.planCore(input, new Set());

    if (primary.reachable && primary.stops.length > 0) {
      const primaryFirstStop = primary.stops[0];
      const avoidFirstChoice = new Set([primaryFirstStop.station.id]);
      const preferAvailableFirstStop = primaryFirstStop.station.status !== 'AVAILABLE';

      const [refinedPrimary, alt] = await Promise.all([
        this.refinePlanWithRealWaypoints(primary, input),
        this.planCore(input, avoidFirstChoice, {
          preferAvailableFirstStop,
          preferNearestNoBacktrack: true,
          primaryStation: primaryFirstStop.station,
        }),
      ]);

      if (alt.reachable && alt.stops[0]?.station.id !== primaryFirstStop.station.id) {
        refinedPrimary.alternative = alt;
      }
      return refinedPrimary;
    }

    return primary;
  }

  /**
   * Upgrades multi-stop trip polylines from straight-line off-route connectors to real road-following
   * geometry via Google Directions / OSRM waypoints (single API call). Gracefully preserves the
   * original plan if no waypoint fetcher is configured or the network request fails.
   */
  private static async refinePlanWithRealWaypoints(
    plan: SmartTripPlan,
    input: PlanSmartTripInput
  ): Promise<SmartTripPlan> {
    if (!input.fetchWaypointsRoute || !plan.reachable || plan.stops.length === 0) {
      return plan;
    }

    try {
      const waypoints = plan.stops.map((s) => ({
        latitude: s.station.latitude,
        longitude: s.station.longitude,
      }));
      const routed = await input.fetchWaypointsRoute(input.origin, input.destination, waypoints);
      if (!routed || routed.legs.length !== plan.legs.length) {
        return plan;
      }

      const drivingMode = input.drivingMode ?? 'MIXED';
      const avgSpeedKmH = RangeCalculator.getAvgSpeedKmH(drivingMode);
      const effectiveRangeKm = RangeCalculator.getEffectiveRangeKm(input.vehicle, input.airConActive, drivingMode);
      const usableCapacityKWh = RangeCalculator.getUsableCapacityKWh(input.vehicle);
      const socForDistance = (d: number) => (effectiveRangeKm > 0 ? (d / effectiveRangeKm) * 100 : Infinity);

      const refinedLegs: TripLeg[] = plan.legs.map((leg, i) => {
        const realLeg = routed.legs[i];
        const distKm = realLeg.distanceKm > 0 ? realLeg.distanceKm : leg.distanceKm;
        const driveTimeMinutes =
          typeof realLeg.durationMinutes === 'number' && realLeg.durationMinutes > 0
            ? realLeg.durationMinutes
            : (distKm / avgSpeedKmH) * 60;
        return {
          ...leg,
          distanceKm: this.round(distKm),
          driveTimeMinutes,
          coordinates: realLeg.coordinates.length >= 2 ? realLeg.coordinates : leg.coordinates,
        };
      });

      // Recompute SoC timeline smoothly along the true multi-stop road distances
      let soc = Math.max(0, Math.min(100, input.currentSoC));
      const preferredLimit =
        input.preferredMaxChargeSoC && input.preferredMaxChargeSoC > 0
          ? Math.min(100, input.preferredMaxChargeSoC)
          : DEFAULT_MAX_CHARGE_SOC;

      const refinedStops: ChargeStop[] = plan.stops.map((stop, idx) => {
        const legKm = refinedLegs[idx].distanceKm;
        const arrivalSoC = Math.max(0, soc - socForDistance(legKm));
        const isLastStop = idx === plan.stops.length - 1;
        const nextLegKm = refinedLegs[idx + 1]?.distanceKm ?? 0;

        let departureSoC = stop.departureSoC;
        if (isLastStop) {
          const neededToFinish =
            socForDistance(nextLegKm) + input.targetReserveSoC + FINAL_DESTINATION_BUFFER_SOC;
          departureSoC = Math.min(
            100,
            Math.max(arrivalSoC + 1, Math.min(Math.max(preferredLimit, stop.departureSoC), neededToFinish))
          );
        } else {
          const strictNeeded = socForDistance(nextLegKm) + input.targetReserveSoC;
          const targetWithCap = strictNeeded > preferredLimit ? strictNeeded + 2 : Math.max(stop.departureSoC, strictNeeded);
          departureSoC = Math.min(100, Math.max(arrivalSoC + 1, targetWithCap));
        }

        const roundedArrival = this.round(arrivalSoC);
        const roundedDeparture = this.round(departureSoC);
        const vehicleMaxKW = stop.station.type === 'DC' ? input.vehicle.maxDcChargeKW : input.vehicle.maxAcChargeKW;
        const chargeTimeMinutes = this.estimateChargeTimeMinutes(
          usableCapacityKWh,
          stop.station.powerKW,
          stop.station.type,
          roundedArrival,
          roundedDeparture,
          vehicleMaxKW
        );
        const energyAddedKWh = ((roundedDeparture - roundedArrival) / 100) * usableCapacityKWh;
        soc = departureSoC;

        return {
          ...stop,
          arrivalSoC: roundedArrival,
          departureSoC: roundedDeparture,
          energyAddedKWh: this.round(energyAddedKWh),
          chargeTimeMinutes: this.round(chargeTimeMinutes),
          exceededPreferredLimit: departureSoC > preferredLimit + 0.5,
        };
      });

      const finalLegKm = refinedLegs[refinedLegs.length - 1].distanceKm;
      const finalArrivalSoC = Math.max(0, soc - socForDistance(finalLegKm));

      return this.buildResult(refinedLegs, refinedStops, true, finalArrivalSoC);
    } catch (error) {
      console.warn('[TripPlannerService] Multi-waypoint road refinement failed, keeping planned legs:', error);
      return plan;
    }
  }

  private static async planCore(
    input: PlanSmartTripInput,
    preExcludedStationIds: Set<string>,
    options: {
      preferAvailableFirstStop?: boolean;
      preferNearestNoBacktrack?: boolean;
      primaryStation?: ChargingStation;
    } = {}
  ): Promise<SmartTripPlan> {
    const { origin, destination, vehicle, currentSoC, targetReserveSoC, airConActive, fetchRoute, fetchStations } = input;
    const drivingMode = input.drivingMode ?? 'MIXED';
    const preferredMaxChargeSoC =
      input.preferredMaxChargeSoC && input.preferredMaxChargeSoC > 0
        ? Math.min(100, input.preferredMaxChargeSoC)
        : DEFAULT_MAX_CHARGE_SOC;

    const usableCapacityKWh = RangeCalculator.getUsableCapacityKWh(vehicle);
    const effectiveRangeKm = RangeCalculator.getEffectiveRangeKm(vehicle, airConActive, drivingMode);
    const avgSpeedKmH = RangeCalculator.getAvgSpeedKmH(drivingMode);
    const socForDistance = (distanceKm: number) =>
      effectiveRangeKm > 0 ? (distanceKm / effectiveRangeKm) * 100 : Infinity;

    const vehicleIsTesla = isTeslaVehicle(vehicle.brand ? `${vehicle.brand} ${vehicle.modelName}` : vehicle.modelName);
    // Strictly exclude incompatible Tesla-only chargers AND reported maintenance/out-of-service
    // chargers from route planning (both primary and backup plans) so drivers are never routed to
    // a broken, decommissioned, or closed station.
    const isUsableForTrip = (s: ChargingStation) =>
      (!s.isTeslaOnly || vehicleIsTesla) && s.status !== 'MAINTENANCE';

    // 1. Fetch main route and build normalized cumulative distance table (zero circuity double-counting!)
    const mainRoute = await this.fetchRouteOrFallback(fetchRoute, origin, destination);
    const mainCoords = mainRoute.coordinates.length >= 2 ? mainRoute.coordinates : [origin, destination];
    const cumDistKm = buildCumulativeDistances(mainCoords, mainRoute.distanceKm);
    const totalRouteKm = cumDistKm[cumDistKm.length - 1] || mainRoute.distanceKm;
    // Use real road speed implied by Google Directions / OSRM duration when available so drive
    // times reflect real Thai highway/mountain/traffic speeds instead of flat mode speeds.
    const effectiveRouteSpeedKmH =
      typeof mainRoute.durationMinutes === 'number' && mainRoute.durationMinutes > 0 && totalRouteKm > 0
        ? totalRouteKm / (mainRoute.durationMinutes / 60)
        : avgSpeedKmH;

    const safeRangeAtPreferredLimit = Math.max(
      0,
      ((preferredMaxChargeSoC - targetReserveSoC) / 100) * effectiveRangeKm
    );

    const legs: TripLeg[] = [];
    const stops: ChargeStop[] = [];
    const visitedStationIds = new Set<string>(preExcludedStationIds);

    let position: MapCoordinates = origin;
    let soc = Math.max(0, Math.min(100, currentSoC));
    let currentAlongKm = 0;
    let currentSegIdx = 0;
    let currentProjectedPoint: MapCoordinates = mainCoords[0];
    let prevDetourOutRoadKm = 0;

    for (let hop = 0; hop < MAX_STOPS; hop++) {
      const remainingAlongRouteKm = Math.max(0, totalRouteKm - currentAlongKm);
      const remainingToDestKm = prevDetourOutRoadKm + remainingAlongRouteKm;
      const safeRangeNow = Math.max(0, ((soc - targetReserveSoC) / 100) * effectiveRangeKm);

      // Direct reachability check to destination
      if (remainingToDestKm <= safeRangeNow) {
        const legCoords = this.buildLegCoordinates(
          mainCoords,
          position,
          currentProjectedPoint,
          currentSegIdx,
          mainCoords[mainCoords.length - 1],
          mainCoords.length - 1,
          destination
        );
        legs.push({
          from: position,
          to: destination,
          distanceKm: this.round(remainingToDestKm),
          driveTimeMinutes: (remainingToDestKm / effectiveRouteSpeedKmH) * 60,
          coordinates: legCoords,
        });
        soc = Math.max(0, soc - socForDistance(remainingToDestKm));
        return this.buildResult(legs, stops, true, soc);
      }

      if (safeRangeNow <= 0.5) {
        return this.buildResult(legs, stops, false, soc);
      }

      // 2. Multi-window reachability-aware corridor search (probes deeper into safe range first,
      //    and ONLY stops early once genuine REACHABLE forward real DC stations are confirmed!)
      const candidates = await this.collectReachableWindowCandidates(
        mainCoords,
        cumDistKm,
        totalRouteKm,
        position,
        currentAlongKm,
        prevDetourOutRoadKm,
        safeRangeNow,
        fetchStations,
        visitedStationIds,
        isUsableForTrip
      );

      // 3. Evaluate exact segment projection, round-trip detour cost, and forward reachability
      const currentDistToDest = haversineDistanceKm(position, destination);
      const evaluated: EvaluatedCandidate[] = [];

      for (const station of candidates) {
        if (visitedStationIds.has(station.id) || !isUsableForTrip(station)) continue;

        const projection = projectPointOntoPolyline(mainCoords, station, cumDistKm);
        const alongDelta = projection.distanceAlongKm - currentAlongKm;

        // Require forward progress toward destination (no backtracking!)
        const stationDistToDest = haversineDistanceKm(station, destination);
        const makesForwardProgress =
          (alongDelta > 0.5 && stationDistToDest < currentDistToDest) ||
          (alongDelta >= 0 && stationDistToDest < currentDistToDest - 1);
        if (!makesForwardProgress) continue;

        const detourInRoadKm =
          projection.perpendicularKm < 0.15 ? 0 : projection.perpendicularKm * ROAD_CIRCUITY_FACTOR;
        const detourOutRoadKm = detourInRoadKm;

        // If coming off a previous detour, you can't spend MORE distance than driving directly between stops
        const viaRouteLegKm = prevDetourOutRoadKm + Math.max(0, alongDelta) + detourInRoadKm;
        const directRoadLegKm = getDistanceKm(position, station);
        const legDistanceKm =
          prevDetourOutRoadKm > 0 ? Math.min(viaRouteLegKm, directRoadLegKm) : viaRouteLegKm;

        if (legDistanceKm > safeRangeNow) continue;

        const remainingAfterStopKm = Math.max(0, totalRouteKm - projection.distanceAlongKm) + detourOutRoadKm;
        const isSameLane = projection.roadSide === 'LEFT' || projection.roadSide === 'ON_ROUTE';
        const isRoadside = projection.perpendicularKm <= ROADSIDE_MAX_OFFSET_KM;
        const isDeepSoi = projection.perpendicularKm > NEAR_HIGHWAY_OFFSET_KM;

        evaluated.push({
          station,
          projection,
          detourInRoadKm,
          detourOutRoadKm,
          legDistanceKm,
          remainingAfterStopKm,
          isSameLane,
          isRoadside,
          isDeepSoi,
        });
      }

      if (evaluated.length === 0) {
        return this.buildResult(legs, stops, false, soc);
      }

      // 4. Clean priority filtering WITHOUT premature hard-locking onto early stops:
      //    (a) DC > AC
      //    (b) Real > Simulated
      //    (c) Reasonable highway corridor (<= 12 km, else <= 25 km) so wild off-highway detours
      //        are ignored, while ALL same-lane, opposite-lane, and roadside options across the full
      //        reachable window compete fairly on total stops + total trip time!
      const dcPool = evaluated.filter((c) => c.station.type === 'DC');
      let pool = dcPool.length > 0 ? dcPool : evaluated;

      const realPool = pool.filter((c) => !c.station.isSimulated);
      if (realPool.length > 0) pool = realPool;

      const preferNearestNoBacktrack = !!options.preferNearestNoBacktrack && hop === 0;
      const biasTowardAvailability = !!options.preferAvailableFirstStop && hop === 0;
      const preferredProviders = input.preferredProviders ?? [];
      const strictPreferred = !!input.strictPreferredProviders && preferredProviders.length > 0;

      const preferredCorridor = pool.filter((c) => c.projection.perpendicularKm <= PREFERRED_CORRIDOR_KM);
      const wideCorridor = pool.filter((c) => c.projection.perpendicularKm <= MAX_PREFERRED_DETOUR_KM);
      if (preferredCorridor.length > 0 && !biasTowardAvailability) {
        pool = preferredCorridor;
      } else if (wideCorridor.length > 0) {
        pool = wideCorridor;
      }

      // When "Preferred Only" strict mode is enabled, restrict to preferred providers whenever at
      // least one reachable preferred station exists (falls back gracefully so drivers never get stranded).
      if (strictPreferred && !biasTowardAvailability) {
        const preferredOnly = pool.filter((c) => isPreferredStation(c.station, preferredProviders));
        if (preferredOnly.length > 0) {
          pool = preferredOnly;
        }
      }

      // Primary route structured filtering (never applied to the backup/alternative search):
      //   1. Minimum stop-count band (never add an extra unnecessary stop)
      //   2. Near-reserve stop discipline (cut blatantly early >reserve+22% stops when a sweet-spot
      //      <=reserve+16% on-highway charger exists)
      //   3. Hard same-lane priority (ALWAYS pick a left-hand / on-highway same-lane charger over
      //      an opposite-side U-turn charger whenever any same-lane station exists in this band;
      //      opposite-side chargers remain available for Alternative / Backup options or as fallback
      //      when zero same-lane chargers exist!)
      if (!preferNearestNoBacktrack) {
        const legBudgetKm = Math.max(25, safeRangeAtPreferredLimit);
        const estStopsFor = (c: EvaluatedCandidate) =>
          c.remainingAfterStopKm <= safeRangeAtPreferredLimit
            ? 0
            : Math.max(1, Math.ceil(c.remainingAfterStopKm / legBudgetKm) - 1);

        const minEstStops = pool.reduce((min, c) => Math.min(min, estStopsFor(c)), Infinity);
        const minStopPool = pool.filter((c) => estStopsFor(c) === minEstStops);
        if (minStopPool.length > 0) {
          pool = minStopPool;
        }

        const hasNearReserveOption = pool.some((c) => {
          if (c.isDeepSoi) return false;
          const arrSoC = Math.max(0, soc - socForDistance(c.legDistanceKm));
          return arrSoC <= targetReserveSoC + RESERVE_SWEET_SPOT_BAND_SOC;
        });
        if (hasNearReserveOption) {
          const nonEarlyPool = pool.filter((c) => {
            const arrSoC = Math.max(0, soc - socForDistance(c.legDistanceKm));
            return arrSoC <= targetReserveSoC + RESERVE_EARLY_CUTOFF_SOC;
          });
          if (nonEarlyPool.length > 0) {
            pool = nonEarlyPool;
          }
        }

        const sameLaneRoadside = pool.filter((c) => c.isSameLane && !c.isDeepSoi);
        if (sameLaneRoadside.length > 0) {
          pool = sameLaneRoadside;
        } else {
          const sameLaneAny = pool.filter((c) => c.isSameLane);
          if (sameLaneAny.length > 0) {
            pool = sameLaneAny;
          }
        }

        // (d) Preferred provider priority inside the reserve buffer range:
        //     Whenever the user has chosen preferred networks AND at least one preferred charger
        //     already sits inside the near-reserve buffer range (<= targetReserveSoC + 18%,
        //     e.g. 20%..38% when reserve = 20%), pick from those preferred chargers rather than
        //     settling for a non-preferred charger that happens to sit slightly closer/farther!
        if (preferredProviders.length > 0 && !biasTowardAvailability) {
          const preferredInBuffer = pool.filter((c) => {
            if (!isPreferredStation(c.station, preferredProviders)) return false;
            const arrSoC = Math.max(0, soc - socForDistance(c.legDistanceKm));
            return arrSoC <= targetReserveSoC + RESERVE_IDEAL_BAND_SOC;
          });
          if (preferredInBuffer.length > 0) {
            pool = preferredInBuffer;
          }
        }
      }

      // 5. Unified minimum-stop + time-optimal EV trip cost scoring
      let best: EvaluatedCandidate | null = null;
      let bestScore = Infinity;

      for (const cand of pool) {
        let score: number;
        const isPref = isPreferredStation(cand.station, preferredProviders);
        const preferredBonus = isPref ? PREFERRED_PROVIDER_BONUS_MIN : 0;
        const uTurnPenalty = cand.isSameLane ? 0 : OPPOSITE_LANE_UTURN_PENALTY_MIN;
        const deepSoiPenalty = cand.isDeepSoi
          ? DEEP_SOI_BASE_PENALTY_MIN + (cand.projection.perpendicularKm - NEAR_HIGHWAY_OFFSET_KM) * 6
          : cand.isRoadside
          ? 0
          : (cand.projection.perpendicularKm - ROADSIDE_MAX_OFFSET_KM) * 4;

        if (preferNearestNoBacktrack) {
          // Alternative/backup route: pick the most practical nearby forward backup charger
          const proximityMin = (cand.legDistanceKm / avgSpeedKmH) * 60;
          const detourPenaltyMin = ((cand.detourInRoadKm + cand.detourOutRoadKm) / (avgSpeedKmH * 0.7)) * 60;
          score =
            proximityMin +
            detourPenaltyMin * 1.4 +
            uTurnPenalty * 0.5 +
            deepSoiPenalty * 0.7 -
            preferredBonus * 0.6;
          if (biasTowardAvailability && cand.station.status !== 'AVAILABLE') {
            score += 240;
          }
        } else {
          // Exact estimate of how many ADDITIONAL stops remain after leaving this charger at preferredMaxChargeSoC.
          const legBudgetKm = Math.max(25, safeRangeAtPreferredLimit);
          const canFinishDirectly = cand.remainingAfterStopKm <= safeRangeAtPreferredLimit;
          const estAdditionalStops = canFinishDirectly
            ? 0
            : Math.max(1, Math.ceil(cand.remainingAfterStopKm / legBudgetKm) - 1);

          // Estimate REAL arrival SoC & charging duration at this candidate!
          const candArrivalSoC = Math.max(0, soc - socForDistance(cand.legDistanceKm));

          // Reserve-buffer proximity penalty (applies to BOTH 1-stop and multi-stop trips):
          // - Within +15% of `targetReserveSoC` (e.g. 20%..35% SoC for a 20% reserve), apply only
          //   a gentle pull toward reserve so same-lane, preferred provider, and high-power DC hubs
          //   still compete cleanly inside the sweet spot.
          // - Above +15% over reserve (e.g. 40%..60% SoC), escalate steeply so the planner never
          //   suggests charging with half a battery left when a viable near-reserve charger exists.
          const excessAboveReserveSoC = Math.max(0, candArrivalSoC - targetReserveSoC);
          const reserveProximityPenalty =
            excessAboveReserveSoC <= RESERVE_IDEAL_BAND_SOC
              ? excessAboveReserveSoC * 0.35
              : RESERVE_IDEAL_BAND_SOC * 0.35 +
                (excessAboveReserveSoC - RESERVE_IDEAL_BAND_SOC) * 0.95 +
                Math.pow(excessAboveReserveSoC - RESERVE_IDEAL_BAND_SOC, 2) * 0.06;

          const candTargetSoC = canFinishDirectly
            ? Math.min(
                preferredMaxChargeSoC,
                Math.max(
                  candArrivalSoC + 1,
                  socForDistance(cand.remainingAfterStopKm) + targetReserveSoC + FINAL_DESTINATION_BUFFER_SOC
                )
              )
            : preferredMaxChargeSoC;
          const vehicleMaxKW = cand.station.type === 'DC' ? vehicle.maxDcChargeKW : vehicle.maxAcChargeKW;
          const estChargeMin = this.estimateChargeTimeMinutes(
            usableCapacityKWh,
            cand.station.powerKW,
            cand.station.type,
            candArrivalSoC,
            candTargetSoC,
            vehicleMaxKW
          );

          const roundTripDetourMin = ((cand.detourInRoadKm + cand.detourOutRoadKm) / (avgSpeedKmH * 0.7)) * 60;
          const progressPenalty = cand.remainingAfterStopKm * PROGRESS_BIAS_MIN_PER_KM;

          score =
            estAdditionalStops * EXTRA_STOP_PENALTY_MIN +
            reserveProximityPenalty +
            progressPenalty +
            roundTripDetourMin * 1.6 +
            uTurnPenalty +
            deepSoiPenalty +
            estChargeMin -
            preferredBonus;

          if (cand.station.status === 'OCCUPIED') score += 2;
        }

        if (score < bestScore) {
          bestScore = score;
          best = cand;
        }
      }

      if (!best) {
        return this.buildResult(legs, stops, false, soc);
      }

      // 6. Compute smart departure SoC:
      //    - If destination is reachable within preferredMaxChargeSoC, charge ONLY what's needed + buffer
      //      (never waste time overcharging past what gets you home with your reserve intact!).
      //    - If another stop is needed, cap at preferredMaxChargeSoC UNLESS no further station is
      //      reachable at that cap (charging desert), in which case charge past the limit as a last resort.
      const arrivalSoC = Math.max(0, soc - socForDistance(best.legDistanceKm));
      const reachesDestinationAtPreferredLimit = best.remainingAfterStopKm <= safeRangeAtPreferredLimit;

      let departureSoC: number;
      let exceededPreferredLimit = false;

      if (reachesDestinationAtPreferredLimit) {
        const socNeededToFinish =
          socForDistance(best.remainingAfterStopKm) + targetReserveSoC + FINAL_DESTINATION_BUFFER_SOC;
        departureSoC = Math.min(preferredMaxChargeSoC, Math.max(arrivalSoC + 1, socNeededToFinish));
      } else {
        const stationPos: MapCoordinates = {
          latitude: best.station.latitude,
          longitude: best.station.longitude,
        };
        const furtherCandidates = await this.collectReachableWindowCandidates(
          mainCoords,
          cumDistKm,
          totalRouteKm,
          stationPos,
          best.projection.distanceAlongKm,
          best.detourOutRoadKm,
          Math.max(0, safeRangeAtPreferredLimit - best.detourOutRoadKm),
          fetchStations,
          new Set([...visitedStationIds, best.station.id]),
          isUsableForTrip
        );

        const anotherStationReachableAtPreferred = furtherCandidates.some((s) => {
          if (s.id === best!.station.id || visitedStationIds.has(s.id) || !isUsableForTrip(s)) return false;
          const p = projectPointOntoPolyline(mainCoords, s, cumDistKm);
          const delta = p.distanceAlongKm - best!.projection.distanceAlongKm;
          if (delta <= 0.5) return false;
          const detourIn = p.perpendicularKm < 0.15 ? 0 : p.perpendicularKm * ROAD_CIRCUITY_FACTOR;
          const dist = Math.min(
            best!.detourOutRoadKm + delta + detourIn,
            getDistanceKm(best!.station, s)
          );
          return dist <= safeRangeAtPreferredLimit;
        });

        if (anotherStationReachableAtPreferred) {
          departureSoC = preferredMaxChargeSoC;
        } else {
          // Charging desert: charge past preferred limit (up to 100%) to bridge the gap
          const socNeededForRemaining = socForDistance(best.remainingAfterStopKm) + targetReserveSoC;
          departureSoC = Math.min(100, Math.max(socNeededForRemaining + CHARGE_TIME_BUFFER_SOC, preferredMaxChargeSoC));
          exceededPreferredLimit = departureSoC > preferredMaxChargeSoC + 0.5;
        }
      }

      departureSoC = Math.min(100, Math.max(departureSoC, Math.min(100, arrivalSoC + 1)));

      const roundedArrivalSoC = this.round(arrivalSoC);
      const roundedDepartureSoC = this.round(departureSoC);
      const vehicleMaxChargeKW = best.station.type === 'DC' ? vehicle.maxDcChargeKW : vehicle.maxAcChargeKW;
      const chargeTimeMinutes = this.estimateChargeTimeMinutes(
        usableCapacityKWh,
        best.station.powerKW,
        best.station.type,
        roundedArrivalSoC,
        roundedDepartureSoC,
        vehicleMaxChargeKW
      );
      const energyAddedKWh = ((roundedDepartureSoC - roundedArrivalSoC) / 100) * usableCapacityKWh;

      const stationCoords: MapCoordinates = {
        latitude: best.station.latitude,
        longitude: best.station.longitude,
      };
      const legCoordinates = this.buildLegCoordinates(
        mainCoords,
        position,
        currentProjectedPoint,
        currentSegIdx,
        best.projection.projectedPoint,
        best.projection.segmentIndex,
        stationCoords
      );

      legs.push({
        from: position,
        to: stationCoords,
        distanceKm: this.round(best.legDistanceKm),
        driveTimeMinutes: (best.legDistanceKm / effectiveRouteSpeedKmH) * 60,
        coordinates: legCoordinates,
      });
      const matchedProvider = matchStationProvider(best.station);
      stops.push({
        station: best.station,
        arrivalSoC: roundedArrivalSoC,
        departureSoC: roundedDepartureSoC,
        energyAddedKWh: this.round(energyAddedKWh),
        chargeTimeMinutes: this.round(chargeTimeMinutes),
        detourKm: this.round(best.projection.perpendicularKm),
        roadSide: best.projection.roadSide,
        isSameLane: best.isSameLane,
        isDeepSoi: best.isDeepSoi,
        isPreferredProvider: isPreferredStation(best.station, preferredProviders),
        providerLabel: matchedProvider?.shortName,
        exceededPreferredLimit,
      });

      visitedStationIds.add(best.station.id);
      position = stationCoords;
      soc = departureSoC;
      currentAlongKm = best.projection.distanceAlongKm;
      currentSegIdx = best.projection.segmentIndex;
      currentProjectedPoint = best.projection.projectedPoint;
      prevDetourOutRoadKm = best.detourOutRoadKm;
    }

    return this.buildResult(legs, stops, false, soc);
  }

  /**
   * Probes the reachable corridor progressively from the sweet spot (86% of safe range) back toward
   * the vehicle (62%, 38%, 18%). Only stops early once at least 3 genuinely REACHABLE, forward,
   * highway-corridor real DC options are confirmed — never prematurely halting on out-of-range stations.
   */
  private static async collectReachableWindowCandidates(
    mainCoords: MapCoordinates[],
    cumDistKm: number[],
    totalRouteKm: number,
    position: MapCoordinates,
    currentAlongKm: number,
    prevDetourOutRoadKm: number,
    safeRangeNow: number,
    fetchStations: StationFetcher,
    visitedStationIds: Set<string>,
    isPluggable: (s: ChargingStation) => boolean
  ): Promise<ChargingStation[]> {
    if (safeRangeNow <= 0) return [];

    const byId = new Map<string, ChargingStation>();
    // Start probing right near the reserve buffer (~90% of safe range) first so stops land close to
    // the driver's target reserve SoC, falling back progressively earlier only if coverage is sparse.
    const probeFractions = [0.90, 0.70, 0.48, 0.24];
    const probeRadiusKm = Math.max(45, Math.min(85, safeRangeNow * 0.4));

    for (const frac of probeFractions) {
      const targetKm = Math.min(totalRouteKm, currentAlongKm + safeRangeNow * frac);
      const probeCenter = interpolatePointAlongPolyline(mainCoords, cumDistKm, targetKm);
      const found = await fetchStations(probeCenter, probeRadiusKm);

      for (const s of found) {
        if (!byId.has(s.id)) byId.set(s.id, s);
      }

      // Count ONLY genuinely reachable, forward, highway-corridor real DC chargers
      let reachableRealDcCount = 0;
      for (const s of byId.values()) {
        if (visitedStationIds.has(s.id) || !isPluggable(s) || s.type !== 'DC' || s.isSimulated) continue;
        const proj = projectPointOntoPolyline(mainCoords, s, cumDistKm);
        const alongDelta = proj.distanceAlongKm - currentAlongKm;
        if (alongDelta <= 0.5 || proj.perpendicularKm > PREFERRED_CORRIDOR_KM) continue;
        const detourIn = proj.perpendicularKm < 0.15 ? 0 : proj.perpendicularKm * ROAD_CIRCUITY_FACTOR;
        const viaRoute = prevDetourOutRoadKm + alongDelta + detourIn;
        const legKm = prevDetourOutRoadKm > 0 ? Math.min(viaRoute, getDistanceKm(position, s)) : viaRoute;
        if (legKm <= safeRangeNow) {
          reachableRealDcCount++;
        }
      }
      if (reachableRealDcCount >= 3) break;
    }

    return Array.from(byId.values());
  }

  /**
   * Builds a clean polyline slice between two projected points along the main route, smoothly
   * connecting any off-route origin/station coordinates.
   */
  private static buildLegCoordinates(
    mainCoords: MapCoordinates[],
    fromPoint: MapCoordinates,
    fromProjected: MapCoordinates,
    fromSegIdx: number,
    toProjected: MapCoordinates,
    toSegIdx: number,
    toPoint: MapCoordinates
  ): MapCoordinates[] {
    const coords: MapCoordinates[] = [fromPoint];
    if (haversineDistanceKm(fromPoint, fromProjected) > 0.05) {
      coords.push(fromProjected);
    }
    if (toSegIdx > fromSegIdx) {
      for (let i = fromSegIdx + 1; i <= Math.min(toSegIdx, mainCoords.length - 1); i++) {
        coords.push(mainCoords[i]);
      }
    }
    if (haversineDistanceKm(coords[coords.length - 1], toProjected) > 0.05) {
      coords.push(toProjected);
    }
    if (haversineDistanceKm(coords[coords.length - 1], toPoint) > 0.05) {
      coords.push(toPoint);
    }
    return coords;
  }

  private static async fetchRouteOrFallback(
    fetchRoute: RouteFetcher,
    from: MapCoordinates,
    to: MapCoordinates
  ): Promise<{ coordinates: MapCoordinates[]; distanceKm: number; durationMinutes?: number }> {
    const route = (await fetchRoute(from, to)) ?? (await fetchRoute(from, to));
    if (route && route.coordinates.length >= 2 && route.distanceKm > 0) return route;
    return { coordinates: [from, to], distanceKm: getDistanceKm(from, to) };
  }

  private static buildResult(
    legs: TripLeg[],
    stops: ChargeStop[],
    reachable: boolean,
    finalArrivalSoC: number
  ): SmartTripPlan {
    // Normalize each leg's drive time to integer minutes and compute totals from the exact
    // rounded display minutes so leg times always add up cleanly to `totalDriveTimeMinutes`,
    // stop charge times add up to `totalChargeTimeMinutes`, and drive + charge === totalTripTimeMinutes.
    const normalizedLegs = legs.map((l) => ({
      ...l,
      driveTimeMinutes: l.driveTimeMinutes > 0 ? Math.max(1, Math.round(l.driveTimeMinutes)) : 0,
    }));
    const totalDistanceKm = normalizedLegs.reduce((sum, l) => sum + l.distanceKm, 0);
    const totalDriveTimeMinutes = normalizedLegs.reduce((sum, l) => sum + l.driveTimeMinutes, 0);
    const totalChargeTimeMinutes = stops.reduce((sum, s) => sum + Math.round(s.chargeTimeMinutes), 0);

    return {
      reachable,
      directRoute: reachable && stops.length === 0,
      legs: normalizedLegs,
      stops,
      totalDistanceKm: this.round(totalDistanceKm),
      totalDriveTimeMinutes,
      totalChargeTimeMinutes,
      totalTripTimeMinutes: totalDriveTimeMinutes + totalChargeTimeMinutes,
      finalArrivalSoC: this.round(finalArrivalSoC),
    };
  }

  private static round(value: number, decimals: number = 1): number {
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
  }
}
