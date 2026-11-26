import {
  clearRangeBoundaryCache,
  destinationPoint,
  fetchRangeBoundaryPolygons,
  getCachedRangeBoundaryPolygons,
  smoothClosedPolygon,
  solveRayDistanceKm,
} from '../RouteService';
import { haversineDistanceKm } from '../StationGenerator';

describe('RouteService range radius / isochrone engine', () => {
  const BANGKOK = { latitude: 13.7563, longitude: 100.5018 };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearRangeBoundaryCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('clamps rays that snap across water (Gulf of Thailand) to the shoreline instead of extending into the sea', () => {
    const seaRay = {
      bearingRad: Math.PI, // due south into Gulf of Thailand
      r1StraightKm: 150,
      r1RoadKm: 95,
      r1SnapOffsetKm: 92, // snapped ~92km back to coast!
      r1SnappedStraightKm: 55, // coastline sits ~55km south
      r2StraightKm: 260,
      r2RoadKm: 120,
      r2SnapOffsetKm: 200,
      r2SnappedStraightKm: 55,
    };

    const solvedKm = solveRayDistanceKm(seaRay, 300);
    // Must stop right at the ~55km coastline, not draw 240km out into the sea
    expect(solvedKm).toBeLessThanOrEqual(56);
    expect(solvedKm).toBeGreaterThanOrEqual(50);
  });

  it('interpolates exact land road distance smoothly between Ring 1 and Ring 2 probes', () => {
    const landRay = {
      bearingRad: 0, // north along Phahonyothin highway
      r1StraightKm: 100,
      r1RoadKm: 120,
      r1SnapOffsetKm: 0.3,
      r1SnappedStraightKm: 100,
      r2StraightKm: 200,
      r2RoadKm: 240,
      r2SnapOffsetKm: 0.5,
      r2SnappedStraightKm: 200,
    };

    // Halfway in road distance (180 km) -> halfway in straight-line distance (150 km)
    const solvedKm = solveRayDistanceKm(landRay, 180);
    expect(solvedKm).toBeCloseTo(150, 1);
  });

  it('smoothClosedPolygon refines vertex count while keeping vertices bounded', () => {
    const square = [
      { latitude: 13.7, longitude: 100.5 },
      { latitude: 13.8, longitude: 100.5 },
      { latitude: 13.8, longitude: 100.6 },
      { latitude: 13.7, longitude: 100.6 },
    ];
    const smoothed = smoothClosedPolygon(square, 2);
    expect(smoothed.length).toBe(16);
    smoothed.forEach((p) => {
      expect(p.latitude).toBeGreaterThanOrEqual(13.7);
      expect(p.latitude).toBeLessThanOrEqual(13.8);
    });
  });

  it('builds OSRM real-road safe & max polygons in a single request and reuses the cache on slider drags', async () => {
    const mockFetch = jest.fn().mockImplementation(async (url: string) => {
      // Parse coordinates from the OSRM table URL to construct realistic land/sea distances
      const match = String(url).match(/driving\/([^?]+)/);
      const pairs = match ? match[1].split(';') : [];
      const destinations = pairs.map((pair, idx) => {
        const [lon, lat] = pair.split(',').map(Number);
        return { location: [lon, lat], distance: idx === 0 ? 0 : 120 };
      });
      const distances = [
        pairs.map((pair, idx) => {
          if (idx === 0) return 0;
          const [lon, lat] = pair.split(',').map(Number);
          return haversineDistanceKm(BANGKOK, { latitude: lat, longitude: lon }) * 1.2 * 1000;
        }),
      ];
      return {
        ok: true,
        json: async () => ({ code: 'Ok', distances, destinations }),
      };
    });
    globalThis.fetch = mockFetch as any;

    const first = await fetchRangeBoundaryPolygons(BANGKOK, 220, 300, 'MIXED');
    expect(first.source).toBe('OSRM');
    expect(first.safePolygon.length).toBe(96); // 32 bearings * 3 Catmull-Rom subdivisions
    expect(first.maxPolygon.length).toBe(96);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Inner safe polygon should be strictly closer to center than outer max polygon
    const safeAvg =
      first.safePolygon.reduce((s, p) => s + haversineDistanceKm(BANGKOK, p), 0) / first.safePolygon.length;
    const maxAvg =
      first.maxPolygon.reduce((s, p) => s + haversineDistanceKm(BANGKOK, p), 0) / first.maxPolygon.length;
    expect(safeAvg).toBeLessThan(maxAvg);
    // Non-shrinking Catmull-Rom passes straight through ~250 km vertices (300 km road / 1.2x circuity)
    expect(maxAvg).toBeCloseTo(300 / 1.2, 0);

    // Synchronous cache lookup should succeed immediately for slider drags
    const syncCached = getCachedRangeBoundaryPolygons(BANGKOK, 200, 280);
    expect(syncCached).not.toBeNull();
    expect(syncCached!.source).toBe('OSRM');
    expect(syncCached!.safePolygon.length).toBe(96);

    // Subsequent slider drag (200 / 280 km at same location) should hit in-memory cache with 0 extra fetches
    const second = await fetchRangeBoundaryPolygons(BANGKOK, 200, 280, 'MIXED');
    expect(second.source).toBe('OSRM');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('stops pure-sea rays at the innermost coastline even when outer OSRM probes snap sideways across the Gulf of Thailand', () => {
    const gulfSouthRay = {
      bearingRad: Math.PI, // due south (180 deg) from Bangkok into Gulf of Thailand
      samples: [
        {
          requestedKm: 40,
          roadKm: 35.9,
          snapOffsetKm: 12.8,
          snappedStraightKm: 27.4,
          projectedAlongRayKm: 27.3,
          angularOffsetDeg: 4.7,
        },
        {
          requestedKm: 120,
          roadKm: 178.1,
          snapOffsetKm: 36.6,
          snappedStraightKm: 122.7, // snapped sideways to Sattahip!
          projectedAlongRayKm: 117.1,
          angularOffsetDeg: 17.3,
        },
        {
          requestedKm: 220,
          roadKm: 265.3,
          snapOffsetKm: 68.6,
          snappedStraightKm: 194.6, // snapped sideways to Cha-am/Hua Hin!
          projectedAlongRayKm: 185.4,
          angularOffsetDeg: 17.7,
        },
      ],
    };

    const solvedKm = solveRayDistanceKm(gulfSouthRay, 280);
    // Must stop right at the ~27 km Samut Prakan shoreline, NEVER extending 180 km into the sea!
    expect(solvedKm).toBeLessThanOrEqual(28);
    expect(solvedKm).toBeGreaterThanOrEqual(25);
  });

  it('falls back cleanly to OFFLINE mode when network requests fail', async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline'));

    const res = await fetchRangeBoundaryPolygons(BANGKOK, 180, 250, 'HIGHWAY');
    expect(res.source).toBe('OFFLINE');
    expect(res.safePolygon.length).toBe(72);
    expect(res.maxPolygon.length).toBe(72);
  });

  it('destinationPoint places points at accurate spherical distance', () => {
    const north100 = destinationPoint(BANGKOK, 0, 100);
    expect(haversineDistanceKm(BANGKOK, north100)).toBeCloseTo(100, 1);
  });
});
