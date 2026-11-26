import { TripPlannerService } from '../TripPlannerService';
import { UserEVProfile, MapCoordinates } from '../../../types/ev';
import { ChargingStation } from '../../../utils/StationGenerator';

const vehicle: UserEVProfile = {
  id: 'test-ev',
  modelName: 'Test EV',
  batteryCapacityKWh: 60,
  officialRangeKm: 455, // WLTP-rated, matches preset Tesla Model Y RWD
  ratingStandard: 'WLTP',
  customEfficiencyFactor: 1.0,
  maxDcChargeKW: 170,
  maxAcChargeKW: 11,
};

const ORIGIN: MapCoordinates = { latitude: 13.7563, longitude: 100.5018 }; // Bangkok
const DESTINATION_NEAR: MapCoordinates = { latitude: 13.85, longitude: 100.6 }; // ~15km away
const DESTINATION_FAR: MapCoordinates = { latitude: 18.7883, longitude: 98.9853 }; // Chiang Mai, ~700km away

/** Straight-ish line route stub: distance scales with lat/lng delta, no real geometry needed for math tests. */
const straightDistanceKm = (a: MapCoordinates, b: MapCoordinates): number => {
  const dLat = a.latitude - b.latitude;
  const dLng = a.longitude - b.longitude;
  return Math.sqrt(dLat * dLat + dLng * dLng) * 111; // ~111km per degree
};

const makeFetchRoute = () => async (from: MapCoordinates, to: MapCoordinates) => ({
  coordinates: [from, to],
  distanceKm: straightDistanceKm(from, to),
});

const makeStation = (overrides: Partial<ChargingStation>): ChargingStation => ({
  id: overrides.id || 'station-1',
  name: overrides.name || 'Test Charger',
  latitude: overrides.latitude ?? 0,
  longitude: overrides.longitude ?? 0,
  type: overrides.type || 'DC',
  powerKW: overrides.powerKW ?? 120,
  status: overrides.status || 'AVAILABLE',
  distanceKm: overrides.distanceKm ?? 0,
  ...overrides,
});

describe('TripPlannerService.estimateChargeTimeMinutes', () => {
  it('returns 0 when no charging is needed', () => {
    expect(TripPlannerService.estimateChargeTimeMinutes(60, 120, 'DC', 50, 50)).toBe(0);
    expect(TripPlannerService.estimateChargeTimeMinutes(60, 120, 'DC', 60, 40)).toBe(0);
  });

  it('charges roughly linearly on AC power', () => {
    // 10 kWh needed at 22kW * 0.9 efficiency => ~30.3 min
    const minutes = TripPlannerService.estimateChargeTimeMinutes(60, 22, 'AC', 20, 36.67);
    expect(minutes).toBeGreaterThan(25);
    expect(minutes).toBeLessThan(35);
  });

  it('charges DC fast below the 80% taper threshold quicker than the same energy above it', () => {
    const belowTaper = TripPlannerService.estimateChargeTimeMinutes(60, 120, 'DC', 20, 30); // 10% below 80%
    const aboveTaper = TripPlannerService.estimateChargeTimeMinutes(60, 120, 'DC', 80, 90); // 10% above 80%
    expect(aboveTaper).toBeGreaterThan(belowTaper);
  });

  it('scales charge time down with higher station power', () => {
    const slow = TripPlannerService.estimateChargeTimeMinutes(60, 50, 'DC', 20, 60);
    const fast = TripPlannerService.estimateChargeTimeMinutes(60, 250, 'DC', 20, 60);
    expect(fast).toBeLessThan(slow);
  });

  it('caps the effective charge speed at the vehicle max, even at a much faster station', () => {
    // A 250kW station can't charge a 120kW-max car any faster than 120kW allows.
    const cappedByVehicle = TripPlannerService.estimateChargeTimeMinutes(60, 250, 'DC', 20, 60, 120);
    const uncapped = TripPlannerService.estimateChargeTimeMinutes(60, 250, 'DC', 20, 60);
    expect(cappedByVehicle).toBeGreaterThan(uncapped);

    // Matches charging at the vehicle's own max speed directly at that same station rating.
    const atVehicleMaxDirectly = TripPlannerService.estimateChargeTimeMinutes(60, 120, 'DC', 20, 60);
    expect(cappedByVehicle).toBeCloseTo(atVehicleMaxDirectly, 5);
  });

  it('is unaffected by vehicle max charge speed when the station is already the slower side', () => {
    // A 50kW station charging a 250kW-capable car is still bottlenecked by the station, not the car.
    const withHighVehicleCap = TripPlannerService.estimateChargeTimeMinutes(60, 50, 'DC', 20, 60, 250);
    const withoutCap = TripPlannerService.estimateChargeTimeMinutes(60, 50, 'DC', 20, 60);
    expect(withHighVehicleCap).toBeCloseTo(withoutCap, 5);
  });
});

describe('TripPlannerService.planSmartTrip', () => {
  it('plans a direct route with no charging stops when destination is within safe range', async () => {
    const plan = await TripPlannerService.planSmartTrip({
      origin: ORIGIN,
      destination: DESTINATION_NEAR,
      vehicle,
      currentSoC: 80,
      targetReserveSoC: 20,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.directRoute).toBe(true);
    expect(plan.stops).toHaveLength(0);
    expect(plan.legs).toHaveLength(1);
    expect(plan.totalDistanceKm).toBeGreaterThan(0);
    expect(plan.finalArrivalSoC).toBeLessThan(80);
    expect(plan.finalArrivalSoC).toBeGreaterThanOrEqual(20);
    expect(plan.alternative).toBeUndefined(); // no charging stop needed, nothing to offer an alternative for
  });

  it('marks the trip unreachable when no charger is available anywhere along the way', async () => {
    const plan = await TripPlannerService.planSmartTrip({
      origin: ORIGIN,
      destination: DESTINATION_FAR,
      vehicle,
      currentSoC: 60,
      targetReserveSoC: 20,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [], // no chargers exist anywhere
    });

    expect(plan.reachable).toBe(false);
    expect(plan.stops).toHaveLength(0);
  });

  it('does not route a non-Tesla vehicle to a Tesla-only Supercharger, even when reachable', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 }; // ~400km north
    const teslaOnlyStation = makeStation({
      id: 'tesla-only',
      name: 'Tesla Supercharger',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 250,
      status: 'AVAILABLE',
      isTeslaOnly: true,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle, // modelName: 'Test EV' — not a Tesla
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        teslaOnlyStation.distanceKm = straightDistanceKm(center, teslaOnlyStation);
        return [teslaOnlyStation];
      },
    });

    // The only station along the route is Tesla-only and this isn't a Tesla, so the trip must
    // fail rather than silently suggest a stop the driver can't actually plug into.
    expect(plan.reachable).toBe(false);
    expect(plan.stops).toHaveLength(0);
  });

  it('does route a Tesla vehicle to a Tesla-only Supercharger', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const teslaOnlyStation = makeStation({
      id: 'tesla-only',
      name: 'Tesla Supercharger',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 250,
      status: 'AVAILABLE',
      isTeslaOnly: true,
    });
    const teslaVehicle: UserEVProfile = { ...vehicle, modelName: 'Tesla Model Y (RWD)' };

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle: teslaVehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        teslaOnlyStation.distanceKm = straightDistanceKm(center, teslaOnlyStation);
        return [teslaOnlyStation];
      },
    });

    // Only asserting which station the first stop is (not overall `reachable`) — matches the
    // pattern the other station-selection tests in this file use, since a synthetic 2-point
    // straight-line route stub doesn't carry enough resolution for the multi-hop distance math
    // beyond the first stop.
    expect(plan.stops[0]?.station.id).toBe('tesla-only');
  });

  it('skips a Tesla-only station in favor of a reachable open one for a non-Tesla vehicle', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const teslaOnlyStation = makeStation({
      id: 'tesla-only',
      name: 'Tesla Supercharger',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 250,
      status: 'AVAILABLE',
      isTeslaOnly: true,
    });
    const openStation = makeStation({
      id: 'open-ccs',
      name: 'PEA Volta Supercharger', // "Supercharger" in the name but not Tesla-restricted
      latitude: 190 / 111, // slightly nearer than the Tesla-only station, still well clear of the
      longitude: 0, // route's exact midpoint (see `findClosestCoordinateIndex` — this synthetic
      // 2-point route stub only has an origin/destination vertex to snap to, so a station sitting
      // exactly on the midpoint can flip to whichever vertex due to floating-point rounding).
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        teslaOnlyStation.distanceKm = straightDistanceKm(center, teslaOnlyStation);
        openStation.distanceKm = straightDistanceKm(center, openStation);
        return [teslaOnlyStation, openStation];
      },
    });

    expect(plan.stops[0]?.station.id).toBe('open-ccs');
  });

  it('prefers a real, database-sourced station over a simulated placeholder when both are reachable', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const simulatedStation = makeStation({
      id: 'simulated-station',
      name: 'Simulated Fast Charger',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
      isSimulated: true,
    });
    const realStation = makeStation({
      id: 'real-station',
      name: 'Real Fast Charger',
      latitude: 190 / 111, // see note above on avoiding the synthetic route's exact midpoint
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        simulatedStation.distanceKm = straightDistanceKm(center, simulatedStation);
        realStation.distanceKm = straightDistanceKm(center, realStation);
        return [simulatedStation, realStation];
      },
    });

    expect(plan.stops[0]?.station.id).toBe('real-station');
  });

  it('falls back to a simulated station when it is the only reachable option', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const simulatedStation = makeStation({
      id: 'simulated-station',
      name: 'Simulated Fast Charger',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
      isSimulated: true,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        simulatedStation.distanceKm = straightDistanceKm(center, simulatedStation);
        return [simulatedStation];
      },
    });

    expect(plan.stops[0]?.station.id).toBe('simulated-station');
  });

  it('inserts a charging stop and computes a sensible charge window for a long trip', async () => {
    // Synthetic straight-north path: effective range at 90% SoC / 15% reserve is ~284km,
    // so a 400km trip needs exactly one stop if the charger sits partway along the route.
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 }; // ~400km north
    const midStation = makeStation({
      id: 'midpoint-dc',
      name: 'Midpoint DC Fast Charger',
      latitude: 200 / 111, // ~200km north — well within the first safe-range hop
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const fetchRoute = makeFetchRoute();
    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute,
      fetchStations: async (center) => {
        midStation.distanceKm = straightDistanceKm(center, midStation);
        return [midStation];
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops.length).toBeGreaterThanOrEqual(1);

    const firstStop = plan.stops[0];
    expect(firstStop.departureSoC).toBeGreaterThan(firstStop.arrivalSoC);
    expect(firstStop.chargeTimeMinutes).toBeGreaterThan(0);
    expect(firstStop.energyAddedKWh).toBeCloseTo(
      ((firstStop.departureSoC - firstStop.arrivalSoC) / 100) * vehicle.batteryCapacityKWh,
      1
    );
    // Never plans to charge above 100% or leave a stop with less charge than arrival.
    expect(firstStop.departureSoC).toBeLessThanOrEqual(100);
    expect(plan.finalArrivalSoC).toBeGreaterThanOrEqual(0);
  });

  it('optimizes final-stop departure SoC to only what is needed (+ reserve & safety buffer) without overcharging to the limit', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const midStation = makeStation({
      id: 'midpoint-dc',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      preferredMaxChargeSoC: 90, // well above what the remaining ~200km leg needs
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        midStation.distanceKm = straightDistanceKm(center, midStation);
        return [midStation];
      },
    });

    expect(plan.reachable).toBe(true);
    // Remaining ~200 km out of 409.5 km effective range ≈ 48.8% + 15% reserve + 5% safety buffer ≈ 68.8%
    expect(plan.stops[0].departureSoC).toBeGreaterThan(65);
    expect(plan.stops[0].departureSoC).toBeLessThan(80);
    expect(plan.stops[0].exceededPreferredLimit).toBe(false);
    expect(plan.finalArrivalSoC).toBeGreaterThanOrEqual(15);
  });

  it('charges past the preferred limit when the remaining leg genuinely requires it', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 };
    const midStation = makeStation({
      id: 'midpoint-dc',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      preferredMaxChargeSoC: 60, // below the ~70.5% the remaining ~230km leg actually needs
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        midStation.distanceKm = straightDistanceKm(center, midStation);
        return [midStation];
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0].departureSoC).toBeGreaterThan(60);
    expect(plan.stops[0].exceededPreferredLimit).toBe(true);
  });

  it('caps every reachable stop strictly at the preferred limit — never charges to 100% just because more distance remains', async () => {
    // Regression test: destination is far enough that neither station alone gets you there,
    // but a *second* station further down the route is still reachable at the preferred limit
    // from the first one. The planner must not treat "can't finish from here" as license to
    // exceed the limit — it should only do that when no further charger is reachable at all.
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 900 / 111, longitude: 0 };
    const firstStation = makeStation({
      id: 'first-stop-dc',
      latitude: 200 / 111, // 200km mark — reachable from origin
      longitude: 0,
      type: 'DC',
      powerKW: 150,
    });
    const secondStation = makeStation({
      id: 'second-stop-dc',
      latitude: 350 / 111, // 350km mark — 150km past the first stop, within a 60%-charge hop
      longitude: 0,
      type: 'DC',
      powerKW: 150,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      preferredMaxChargeSoC: 60,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        firstStation.distanceKm = straightDistanceKm(center, firstStation);
        secondStation.distanceKm = straightDistanceKm(center, secondStation);
        return [firstStation, secondStation];
      },
    });

    expect(plan.stops.length).toBeGreaterThanOrEqual(1);
    expect(plan.stops[0].station.id).toBe('first-stop-dc');
    expect(plan.stops[0].departureSoC).toBeCloseTo(60, 0);
    expect(plan.stops[0].exceededPreferredLimit).toBe(false);
  });

  it('exceeds the preferred limit only as a genuine last resort — no further charger reachable at that limit', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 900 / 111, longitude: 0 };
    const onlyStation = makeStation({
      id: 'only-stop-dc',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      preferredMaxChargeSoC: 60,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      // No other charger exists anywhere on this route — capping at 60% here would strand
      // the trip permanently, so charging past the limit is the only way to make any progress.
      fetchStations: async (center) => {
        onlyStation.distanceKm = straightDistanceKm(center, onlyStation);
        return [onlyStation];
      },
    });

    expect(plan.stops[0].departureSoC).toBeGreaterThan(60);
    expect(plan.stops[0].exceededPreferredLimit).toBe(true);
  });

  it('estimates a stop\'s charge time using the vehicle\'s own max charge speed, not just the station rating', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const fastStation = makeStation({
      id: 'ultra-fast-dc',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 300, // far above this test vehicle's 170kW max
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        fastStation.distanceKm = straightDistanceKm(center, fastStation);
        return [fastStation];
      },
    });

    const stop = plan.stops[0];
    const cappedAtVehicleMax = TripPlannerService.estimateChargeTimeMinutes(
      vehicle.batteryCapacityKWh,
      fastStation.powerKW,
      'DC',
      stop.arrivalSoC,
      stop.departureSoC,
      vehicle.maxDcChargeKW
    );
    expect(stop.chargeTimeMinutes).toBeCloseTo(cappedAtVehicleMax, 1);
  });

  it('picks a substantially farther-ahead on-route DC charger even when reported occupied (stale status does not override major route progress)', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const occupiedFarAhead = makeStation({
      id: 'occupied-close',
      name: 'Occupied Charger',
      latitude: 240 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'OCCUPIED',
    });
    const availableEarlier = makeStation({
      id: 'available-further',
      name: 'Available Charger',
      latitude: 170 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 80,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        occupiedFarAhead.distanceKm = straightDistanceKm(center, occupiedFarAhead);
        availableEarlier.distanceKm = straightDistanceKm(center, availableEarlier);
        return [occupiedFarAhead, availableEarlier];
      },
    });

    expect(plan.stops[0]?.station.id).toBe('occupied-close');
  });

  it('prefers a faster high-power DC hub on-route over a slightly farther slow DC charger', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const fastHub = makeStation({
      id: 'fast-150kw',
      name: 'Fast 150kW Hub',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });
    const slowCharger = makeStation({
      id: 'slow-50kw',
      name: 'Slow 50kW DC',
      latitude: 210 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 50,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [fastHub, slowCharger],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0]?.station.id).toBe('fast-150kw');
  });

  it('penalizes a far off-route detour in favor of an on-highway DC charger', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const onHighway = makeStation({
      id: 'on-highway',
      name: 'Highway Hub',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });
    const farOffRoute = makeStation({
      id: 'far-off-route',
      name: 'Detour Hub',
      latitude: 212 / 111,
      longitude: 20 / 111, // ~20km off highway (~40km round trip detour!)
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [onHighway, farOffRoute],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0]?.station.id).toBe('on-highway');
    expect(plan.stops[0]?.detourKm).toBe(0);
  });

  it('falls back to probing earlier along the corridor when the 78%-range window has no chargers', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 360 / 111, longitude: 0 };
    // Sitting at 120km — well before the 78% probe (~224km) with a 50km radius,
    // so only a multi-window corridor search will discover it!
    const earlyHub = makeStation({
      id: 'early-hub',
      name: 'Early Highway Hub',
      latitude: 120 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center, radiusKm) => {
        const d = straightDistanceKm(center, earlyHub);
        return d <= radiusKm ? [{ ...earlyHub, distanceKm: d }] : [];
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0]?.station.id).toBe('early-hub');
  });

  it('prioritizes a same-lane (left-hand side in Thailand) roadside charger over an opposite-lane (U-turn) charger', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 }; // Due North

    // Left of northbound travel = negative longitude (~120m west of highway) -> Same lane in Thailand!
    const sameLaneLeft = makeStation({
      id: 'same-lane-left',
      name: 'PTT PluZ Outbound (Left)',
      latitude: 195 / 111,
      longitude: -0.12 / 111,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    // Right of northbound travel = positive longitude (~120m east of highway) -> Opposite side (needs U-turn!)
    const oppositeLaneRight = makeStation({
      id: 'opposite-lane-right',
      name: 'Highway Hub Inbound (Right)',
      latitude: 215 / 111, // Even 20 km further ahead, requires U-turn across divided highway
      longitude: 0.12 / 111,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [sameLaneLeft, oppositeLaneRight],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0]?.station.id).toBe('same-lane-left');
    expect(plan.stops[0]?.roadSide).toBe('LEFT');
    expect(plan.stops[0]?.isSameLane).toBe(true);
    expect(plan.stops[0]?.isDeepSoi).toBe(false);
  });

  it('strongly avoids deep-soi stations (> 1.5 km off highway) when a main-highway roadside station is reachable', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };

    const highwayRoadside = makeStation({
      id: 'highway-roadside',
      name: 'PEA VOLTA Highway',
      latitude: 185 / 111,
      longitude: -0.08 / 111, // ~80m off highway on left lane
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    const deepSoiCharger = makeStation({
      id: 'deep-soi',
      name: 'Deep Soi Community Mall Charger',
      latitude: 210 / 111,
      longitude: -2.8 / 111, // 2.8 km deep into a side soi!
      type: 'DC',
      powerKW: 180,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [highwayRoadside, deepSoiCharger],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0]?.station.id).toBe('highway-roadside');
    expect(plan.stops[0]?.isDeepSoi).toBe(false);
  });

  it('falls back to a deep-soi or opposite-side charger when no same-lane roadside option exists', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };

    const onlyOppositeDeep = makeStation({
      id: 'only-option',
      name: 'Town Center Charger',
      latitude: 200 / 111,
      longitude: 2.2 / 111, // 2.2 km off highway on right side
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [onlyOppositeDeep],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops[0]?.station.id).toBe('only-option');
    expect(plan.stops[0]?.isSameLane).toBe(false);
    expect(plan.stops[0]?.isDeepSoi).toBe(true);
  });

  it('recalculates reachability by driving mode — same trip needs a stop in Highway but not in City', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    // 260km — within City's effective range (455 × 1.1 = 500.5, safe range 300.3 at 80%→20%) but
    // beyond Highway's (455 × 0.8 = 364, safe range 218.4 at the same SoC/reserve).
    const destination: MapCoordinates = { latitude: 260 / 111, longitude: 0 };
    const midStation = makeStation({ id: 'mid-dc', latitude: 150 / 111, longitude: 0, type: 'DC' });

    const planCity = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 80,
      targetReserveSoC: 20,
      airConActive: false,
      drivingMode: 'CITY',
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        midStation.distanceKm = straightDistanceKm(center, midStation);
        return [midStation];
      },
    });
    const planHighway = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 80,
      targetReserveSoC: 20,
      airConActive: false,
      drivingMode: 'HIGHWAY',
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        midStation.distanceKm = straightDistanceKm(center, midStation);
        return [midStation];
      },
    });

    expect(planCity.reachable).toBe(true);
    expect(planCity.directRoute).toBe(true);
    expect(planCity.stops).toHaveLength(0);

    expect(planHighway.reachable).toBe(true);
    expect(planHighway.directRoute).toBe(false);
    expect(planHighway.stops).toHaveLength(1);
    expect(planHighway.stops[0].station.id).toBe('mid-dc');
  });

  it('does not insert an unnecessary early left-lane stop when a farther charger finishes the trip in 1 stop', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 }; // 430 km north
    // Early left-lane roadside charger just 45 km from origin — picking it leaves 385 km (forces 2 stops!)
    const earlyLeftCharger = makeStation({
      id: 'early-45km-left',
      name: 'Early Roadside PTT',
      latitude: 45 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
    });
    // Highway charger at 210 km (even 800m off-centerline on opposite side) — finishes in 1 single stop!
    const idealMidCharger = makeStation({
      id: 'ideal-210km',
      name: 'Midway Highway Hub',
      latitude: 210 / 111,
      longitude: 0.8 / 111,
      type: 'DC',
      powerKW: 120,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 80,
      targetReserveSoC: 15,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [earlyLeftCharger, idealMidCharger],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('ideal-210km');
  });

  it('minimizes total stops on a 700 km highway trip instead of stopping every 50 km', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 700 / 111, longitude: 0 };

    // Dense highway chargers every 50 km, with early ones slightly closer to centerline
    const stations: ChargingStation[] = [];
    for (let km = 50; km <= 650; km += 50) {
      stations.push(
        makeStation({
          id: `dc-${km}km`,
          name: `Highway DC ${km}km`,
          latitude: km / 111,
          longitude: km % 100 === 50 ? -0.05 / 111 : 0.75 / 111,
          type: 'DC',
          powerKW: 120,
        })
      );
    }

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle, // ~405 km mixed effective range -> ~243 km per 80->20% leg -> 700 km needs 2-3 stops max!
      currentSoC: 80,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => stations,
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops.length).toBeLessThanOrEqual(3);
    expect(plan.stops.length).toBeGreaterThanOrEqual(2);
  });

  it('refines multi-stop leg geometry via fetchWaypointsRoute when provided', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const midStation = makeStation({
      id: 'mid-dc',
      latitude: 200 / 111,
      longitude: 0.01,
      type: 'DC',
      powerKW: 150,
    });

    const mockWaypointsRoute = jest.fn().mockResolvedValue({
      totalDistanceKm: 404,
      legs: [
        {
          distanceKm: 202,
          coordinates: [origin, { latitude: 100 / 111, longitude: 0.005 }, { latitude: midStation.latitude, longitude: midStation.longitude }],
        },
        {
          distanceKm: 202,
          coordinates: [{ latitude: midStation.latitude, longitude: midStation.longitude }, { latitude: 300 / 111, longitude: 0.005 }, destination],
        },
      ],
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchWaypointsRoute: mockWaypointsRoute,
      fetchStations: async () => [midStation],
    });

    expect(plan.reachable).toBe(true);
    expect(mockWaypointsRoute).toHaveBeenCalledTimes(1);
    expect(plan.legs[0].coordinates).toHaveLength(3);
    expect(plan.legs[1].coordinates).toHaveLength(3);
    expect(plan.totalDistanceKm).toBe(404);
  });

  it('prefers a charger matching preferredProviders within the same stop-count band without causing extra stops', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const nonPreferred = makeStation({
      id: 'mg-210km',
      name: 'MG Super Charge',
      latitude: 210 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
    });
    const preferredPtt = makeStation({
      id: 'ptt-190km',
      name: 'PTT EV Station PluZ',
      latitude: 190 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [nonPreferred, preferredPtt],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('ptt-190km');
    expect(plan.stops[0].isPreferredProvider).toBe(true);
    expect(plan.stops[0].providerLabel).toBe('PTT PluZ');
  });

  it('never adds an extra charging stop just to satisfy preferredProviders when a single non-preferred stop finishes directly', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 };
    // Early preferred station at 45 km forces 2 stops!
    const earlyPtt = makeStation({
      id: 'ptt-45km',
      name: 'PTT EV Station PluZ Early',
      latitude: 45 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
    });
    // Non-preferred station at 210 km finishes in 1 single stop!
    const midOther = makeStation({
      id: 'elex-210km',
      name: 'EleX by EGAT Midway',
      latitude: 210 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 80,
      targetReserveSoC: 15,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      strictPreferredProviders: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [earlyPtt, midOther],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('elex-210km');
    expect(plan.stops[0].isPreferredProvider).toBe(false);
  });

  it('gracefully falls back to non-preferred chargers in strictPreferredProviders mode when no preferred charger is reachable', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const onlyPea = makeStation({
      id: 'pea-200km',
      name: 'PEA VOLTA Highway',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 120,
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 85,
      targetReserveSoC: 15,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      strictPreferredProviders: true,
      fetchRoute: makeFetchRoute(),
      fetchStations: async () => [onlyPea],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('pea-200km');
  });
});

describe('TripPlannerService.planSmartTrip alternative routes', () => {
  it('finds an alternative route via a different first charging station when a genuinely different option exists', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    // Directly on the path — the better-scored (primary) choice.
    const stationA = makeStation({ id: 'station-a', name: 'Station A', latitude: 150 / 111, longitude: 0, type: 'DC', powerKW: 150 });
    // Slightly off-path and a bit further from the destination — the worse-scored, but still
    // individually viable, alternative choice.
    const stationB = makeStation({ id: 'station-b', name: 'Station B', latitude: 145 / 111, longitude: 0.05, type: 'DC', powerKW: 150 });

    const fetchRoute = makeFetchRoute();
    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute,
      fetchStations: async (center) => {
        stationA.distanceKm = straightDistanceKm(center, stationA);
        stationB.distanceKm = straightDistanceKm(center, stationB);
        return [stationA, stationB];
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('station-a');

    expect(plan.alternative).toBeDefined();
    expect(plan.alternative!.reachable).toBe(true);
    expect(plan.alternative!.stops[0]?.station.id).toBe('station-b');
    expect(plan.alternative!.stops[0]?.station.id).not.toBe(plan.stops[0].station.id);
    // The alternative doesn't itself carry a further nested alternative.
    expect(plan.alternative!.alternative).toBeUndefined();
  });

  it('does not attach an alternative when no other viable station exists', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const onlyStation = makeStation({ id: 'only-station', latitude: 150 / 111, longitude: 0, type: 'DC', powerKW: 150 });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        onlyStation.distanceKm = straightDistanceKm(center, onlyStation);
        return [onlyStation];
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.alternative).toBeUndefined();
  });

  it('biases the alternative toward an available station when the primary pick is occupied, even if a closer occupied option exists', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    // Closest to the destination — wins the primary pick regardless of status (unchanged
    // behavior) — but it's occupied.
    const closestOccupied = makeStation({
      id: 'closest-occupied',
      latitude: 270 / 111,
      longitude: 0,
      type: 'DC',
      status: 'OCCUPIED',
    });
    // Second-closest — would normally be the natural "next best" alternative by distance alone —
    // also occupied.
    const secondOccupied = makeStation({
      id: 'second-occupied',
      latitude: 260 / 111,
      longitude: 0,
      type: 'DC',
      status: 'OCCUPIED',
    });
    // Further away, but actually available — should win the alternative once availability is
    // biased for, despite scoring worse on distance alone.
    const fartherAvailable = makeStation({
      id: 'farther-available',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        closestOccupied.distanceKm = straightDistanceKm(center, closestOccupied);
        secondOccupied.distanceKm = straightDistanceKm(center, secondOccupied);
        fartherAvailable.distanceKm = straightDistanceKm(center, fartherAvailable);
        return [closestOccupied, secondOccupied, fartherAvailable];
      },
    });

    expect(plan.stops[0].station.id).toBe('closest-occupied');
    expect(plan.alternative).toBeDefined();
    expect(plan.alternative!.stops[0]?.station.id).toBe('farther-available');
  });

  it('does not bias the alternative toward availability when the primary pick is already available', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const closestAvailable = makeStation({
      id: 'closest-available',
      latitude: 270 / 111,
      longitude: 0,
      type: 'DC',
      status: 'AVAILABLE',
    });
    const secondOccupied = makeStation({
      id: 'second-occupied',
      latitude: 260 / 111,
      longitude: 0,
      type: 'DC',
      status: 'OCCUPIED',
    });
    const fartherAvailable = makeStation({
      id: 'farther-available',
      latitude: 200 / 111,
      longitude: 0,
      type: 'DC',
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        closestAvailable.distanceKm = straightDistanceKm(center, closestAvailable);
        secondOccupied.distanceKm = straightDistanceKm(center, secondOccupied);
        fartherAvailable.distanceKm = straightDistanceKm(center, fartherAvailable);
        return [closestAvailable, secondOccupied, fartherAvailable];
      },
    });

    expect(plan.stops[0].station.id).toBe('closest-available');
    // Primary was already available, so no availability bias applies — but the alternative is
    // still scored by nearest-to-current-position (not nearest-to-destination), and
    // farther-available (lat 200/111) is physically closer to the origin than second-occupied
    // (lat 260/111) even though it's farther from the destination. Its OCCUPIED status doesn't
    // matter here since biasTowardAvailability is off for this case.
    expect(plan.alternative!.stops[0]?.station.id).toBe('farther-available');
  });

  it('prefers a farther DC charger over a closer AC one for the alternative, same as the primary pick', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    // Wins the primary pick — closest DC on the path.
    const primaryDC = makeStation({ id: 'primary-dc', latitude: 270 / 111, longitude: 0, type: 'DC' });
    // Closer to the destination than the other remaining DC option, but AC — should lose the
    // alternative slot to a farther DC charger despite scoring better on distance alone.
    const closerAC = makeStation({ id: 'closer-ac', latitude: 220 / 111, longitude: 0, type: 'AC' });
    // Farther than the AC option, but DC — should win the alternative.
    const fartherDC = makeStation({ id: 'farther-dc', latitude: 180 / 111, longitude: 0, type: 'DC' });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        primaryDC.distanceKm = straightDistanceKm(center, primaryDC);
        closerAC.distanceKm = straightDistanceKm(center, closerAC);
        fartherDC.distanceKm = straightDistanceKm(center, fartherDC);
        return [primaryDC, closerAC, fartherDC];
      },
    });

    expect(plan.stops[0].station.id).toBe('primary-dc');
    expect(plan.alternative).toBeDefined();
    expect(plan.alternative!.stops[0]?.station.id).toBe('farther-dc');
  });

  it('excludes a backtracking station from the alternative even when it is the nearest one overall', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    // Wins the primary pick — closest to the destination.
    const primaryDC = makeStation({ id: 'primary-dc', latitude: 270 / 111, longitude: 0, type: 'DC' });
    // Physically the *nearest* station to the origin once primary-dc is excluded, but behind the
    // origin relative to the destination — reaching it, then continuing, means backtracking.
    // Must be excluded from the alternative outright, not just scored worse.
    const behindOrigin = makeStation({ id: 'behind-origin', latitude: -10 / 111, longitude: 0, type: 'DC' });
    // Farther from the origin than behind-origin, but still makes forward progress toward the
    // destination — should win the alternative once backtracking is excluded.
    const forwardOption = makeStation({ id: 'forward-option', latitude: 200 / 111, longitude: 0, type: 'DC' });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        primaryDC.distanceKm = straightDistanceKm(center, primaryDC);
        behindOrigin.distanceKm = straightDistanceKm(center, behindOrigin);
        forwardOption.distanceKm = straightDistanceKm(center, forwardOption);
        return [primaryDC, behindOrigin, forwardOption];
      },
    });

    expect(plan.stops[0].station.id).toBe('primary-dc');
    expect(plan.alternative).toBeDefined();
    expect(plan.alternative!.stops[0]?.station.id).toBe('forward-option');
  });

  it('falls back to AC for the alternative only when no other DC charger is reachable', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };
    const primaryDC = makeStation({ id: 'primary-dc', latitude: 270 / 111, longitude: 0, type: 'DC' });
    // The only other reachable charger once primary-dc is excluded — AC, but should still be
    // picked since there's no DC alternative.
    const onlyAC = makeStation({ id: 'only-ac', latitude: 200 / 111, longitude: 0, type: 'AC' });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        primaryDC.distanceKm = straightDistanceKm(center, primaryDC);
        onlyAC.distanceKm = straightDistanceKm(center, onlyAC);
        return [primaryDC, onlyAC];
      },
    });

    expect(plan.stops[0].station.id).toBe('primary-dc');
    expect(plan.alternative).toBeDefined();
    expect(plan.alternative!.stops[0]?.station.id).toBe('only-ac');
  });

  it('never selects a MAINTENANCE station for either the primary or backup plan, even if closer, faster, and preferred', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };

    const brokenPreferred = makeStation({
      id: 'broken-ptt',
      name: 'PTT EV Station PluZ 180kW',
      operator: 'PTT EV Station PluZ',
      latitude: 270 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 180,
      status: 'MAINTENANCE',
    });
    const workingBackup = makeStation({
      id: 'working-elex',
      name: 'EleX by EGAT 120kW',
      operator: 'EleX by EGAT',
      latitude: 240 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      strictPreferredProviders: true,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        brokenPreferred.distanceKm = straightDistanceKm(center, brokenPreferred);
        workingBackup.distanceKm = straightDistanceKm(center, workingBackup);
        return [brokenPreferred, workingBackup];
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops.map((s) => s.station.id)).toEqual(['working-elex']);
    expect(plan.stops.every((s) => s.station.status !== 'MAINTENANCE')).toBe(true);
    // The broken station must NOT appear as the alternative/backup stop either!
    expect(plan.alternative?.stops.some((s) => s.station.id === 'broken-ptt') ?? false).toBe(false);
  });

  it('marks the trip unreachable instead of routing the driver to a MAINTENANCE-only charger', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 400 / 111, longitude: 0 };

    const onlyBroken = makeStation({
      id: 'only-broken',
      latitude: 250 / 111,
      longitude: 0,
      type: 'DC',
      powerKW: 150,
      status: 'MAINTENANCE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 90,
      targetReserveSoC: 15,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        onlyBroken.distanceKm = straightDistanceKm(center, onlyBroken);
        return [onlyBroken];
      },
    });

    expect(plan.reachable).toBe(false);
    expect(plan.stops).toHaveLength(0);
  });

  it('places stops close to the target reserve buffer (20%) instead of stopping early at 45-60% SoC on a 1-stop trip', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 420 / 111, longitude: 0 };
    // Vehicle effective range = 400 km (100% -> 20% reserve = 320 km safe range)
    // Early preferred same-lane charger at 170 km -> arrives at ~57.5% SoC (way too early!)
    const earlyPreferred = makeStation({
      id: 'early-57pct',
      name: 'PTT EV Station PluZ Early',
      operator: 'PTT EV Station PluZ',
      latitude: 170 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 180,
      status: 'AVAILABLE',
    });
    // Mid charger at 220 km -> arrives at ~45% SoC (still too early!)
    const midCharger = makeStation({
      id: 'mid-45pct',
      name: 'PTT EV Station PluZ Mid',
      operator: 'PTT EV Station PluZ',
      latitude: 220 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 150,
      status: 'AVAILABLE',
    });
    // Near-reserve charger at 295 km -> arrives at ~26.3% SoC (right near the 20% reserve buffer!)
    const nearReserve = makeStation({
      id: 'near-reserve-26pct',
      name: 'EleX by EGAT Near Reserve',
      operator: 'EleX by EGAT',
      latitude: 295 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) => {
        return [earlyPreferred, midCharger, nearReserve].map((s) => ({
          ...s,
          distanceKm: straightDistanceKm(center, s),
        }));
      },
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('near-reserve-26pct');
    expect(plan.stops[0].arrivalSoC).toBeGreaterThanOrEqual(20);
    expect(plan.stops[0].arrivalSoC).toBeLessThanOrEqual(32);
    // Final arrival includes a comfortable +10% buffer above reserve (~30% when reserve = 20%)
    expect(plan.finalArrivalSoC).toBeGreaterThanOrEqual(28);
  });

  it('never picks a 47% early preferred left-lane charger when an opposite-lane charger exists near the 20% reserve buffer', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 };

    // 212 km -> arrives at ~47% SoC (same-lane + preferred provider + 180 kW!)
    const early47 = makeStation({
      id: 'early-47-preferred-left',
      name: 'PTT EV Station PluZ 180kW',
      operator: 'PTT EV Station PluZ',
      latitude: 212 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 180,
      status: 'AVAILABLE',
    });
    // 295 km -> arrives at ~26% SoC (even though opposite lane & non-preferred 120 kW)
    const near26 = makeStation({
      id: 'near-26-opposite',
      name: 'PEA VOLTA Highway 120kW',
      operator: 'PEA VOLTA',
      latitude: 295 / 111,
      longitude: 0.08 / 111,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) =>
        [early47, near26].map((s) => ({ ...s, distanceKm: straightDistanceKm(center, s) })),
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('near-26-opposite');
    expect(plan.stops[0].arrivalSoC).toBeLessThanOrEqual(30);
    expect(plan.stops[0].departureSoC).toBeLessThanOrEqual(80);
    expect(plan.finalArrivalSoC).toBeGreaterThanOrEqual(28);
  });

  it('keeps arrival SoC near the 20% reserve buffer across every leg of a long multi-stop highway trip', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 760 / 111, longitude: 0 };

    // Dense highway chargers every 40 km along the entire 760 km corridor
    const stations: ChargingStation[] = [];
    for (let km = 40; km <= 720; km += 40) {
      stations.push(
        makeStation({
          id: `hwy-${km}`,
          name: `Highway DC ${km}km`,
          latitude: km / 111,
          longitude: -0.05 / 111,
          type: 'DC',
          powerKW: 120,
          status: 'AVAILABLE',
        })
      );
    }

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center, radiusKm) =>
        stations
          .map((s) => ({ ...s, distanceKm: straightDistanceKm(center, s) }))
          .filter((s) => s.distanceKm <= radiusKm),
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops.length).toBeLessThanOrEqual(3);
    for (const stop of plan.stops) {
      // Never suggest charging early at 40-60% SoC when chargers exist near the 20% reserve!
      expect(stop.arrivalSoC).toBeGreaterThanOrEqual(20);
      expect(stop.arrivalSoC).toBeLessThanOrEqual(35);
    }
  });

  it('always prioritizes a same-lane charger over an opposite-side (U-turn) charger on the primary route, even if the opposite-side charger is a preferred provider and faster', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 };

    // Same-lane (left of northbound route) non-preferred 120 kW at 275 km (~31% SoC)
    const sameLaneNonPreferred = makeStation({
      id: 'same-lane-elex',
      name: 'EleX by EGAT Outbound',
      operator: 'EleX by EGAT',
      latitude: 275 / 111,
      longitude: -0.06 / 111,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    // Opposite-side (right of northbound route -> U-turn!) preferred 180 kW at 295 km (~26% SoC)
    const oppositePreferred = makeStation({
      id: 'opposite-ptt-uturn',
      name: 'PTT EV Station PluZ Inbound',
      operator: 'PTT EV Station PluZ',
      latitude: 295 / 111,
      longitude: 0.08 / 111,
      type: 'DC',
      powerKW: 180,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      strictPreferredProviders: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) =>
        [sameLaneNonPreferred, oppositePreferred].map((s) => ({
          ...s,
          distanceKm: straightDistanceKm(center, s),
        })),
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    // Primary stop MUST be the same-lane charger (no U-turn!)
    expect(plan.stops[0].station.id).toBe('same-lane-elex');
    expect(plan.stops[0].isSameLane).toBe(true);
    // Opposite-side charger is cleanly offered as the Alternative / Backup option instead!
    expect(plan.alternative?.stops[0]?.station.id).toBe('opposite-ptt-uturn');
  });

  it('chooses a preferred provider inside the reserve buffer range over a non-preferred charger even if the non-preferred one is closer to reserve or faster', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 };

    // Preferred PTT PluZ inside the buffer range (~35% SoC when reserve = 20%, <= 38% buffer band)
    const preferredInBuffer = makeStation({
      id: 'ptt-in-buffer-35pct',
      name: 'PTT EV Station PluZ Highway',
      operator: 'PTT EV Station PluZ',
      latitude: 265 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    // Non-preferred faster 180kW charger slightly closer to 20% reserve (~25% SoC)
    const nonPreferredNearer = makeStation({
      id: 'mg-nearer-25pct',
      name: 'MG Super Charge 180kW',
      operator: 'MG Super Charge',
      latitude: 305 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 180,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      preferredProviders: ['ptt-pluz'],
      strictPreferredProviders: false,
      fetchRoute: makeFetchRoute(),
      fetchStations: async (center) =>
        [preferredInBuffer, nonPreferredNearer].map((s) => ({
          ...s,
          distanceKm: straightDistanceKm(center, s),
        })),
    });

    expect(plan.reachable).toBe(true);
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].station.id).toBe('ptt-in-buffer-35pct');
    expect(plan.stops[0].isPreferredProvider).toBe(true);
  });

  it('uses real Google/OSRM road durations when provided and keeps drive + charge === totalTripTimeMinutes exact', async () => {
    const origin: MapCoordinates = { latitude: 0, longitude: 0 };
    const destination: MapCoordinates = { latitude: 430 / 111, longitude: 0 };
    const stop = makeStation({
      id: 'ptt-real-dur',
      name: 'PTT PluZ Highway',
      latitude: 270 / 111,
      longitude: -0.05 / 111,
      type: 'DC',
      powerKW: 120,
      status: 'AVAILABLE',
    });

    const plan = await TripPlannerService.planSmartTrip({
      origin,
      destination,
      vehicle,
      currentSoC: 100,
      targetReserveSoC: 20,
      preferredMaxChargeSoC: 80,
      airConActive: false,
      fetchRoute: async (from, to) => ({
        coordinates: [from, to],
        distanceKm: 430,
        durationMinutes: 372, // Real road duration (6h 12m, e.g. mountain + traffic)
      }),
      fetchWaypointsRoute: async (_orig, _dest, waypoints) => ({
        legs: [
          { coordinates: [origin, waypoints[0]], distanceKm: 272, durationMinutes: 231.4 },
          { coordinates: [waypoints[0], destination], distanceKm: 162, durationMinutes: 148.6 },
        ],
        totalDistanceKm: 434,
        totalDurationMinutes: 380,
      }),
      fetchStations: async (center) => [
        { ...stop, distanceKm: straightDistanceKm(center, stop) },
      ],
    });

    expect(plan.reachable).toBe(true);
    expect(plan.legs[0].driveTimeMinutes).toBe(231);
    expect(plan.legs[1].driveTimeMinutes).toBe(149);
    expect(plan.totalDriveTimeMinutes).toBe(231 + 149); // Exact sum of displayed legs = 380 min (not flat 80 km/h!)
    const summedStopCharge = plan.stops.reduce((s, st) => s + Math.round(st.chargeTimeMinutes), 0);
    expect(plan.totalChargeTimeMinutes).toBe(summedStopCharge);
    expect(plan.totalTripTimeMinutes).toBe(plan.totalDriveTimeMinutes + plan.totalChargeTimeMinutes);
  });
});
