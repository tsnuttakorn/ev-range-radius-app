import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';
import { MapCoordinates } from '../types/ev';

export type NavigationProvider = 'apple' | 'google' | 'waze';

export interface DirectionsOptions {
  origin?: MapCoordinates;
  waypoints?: MapCoordinates[];
  /** Optional display label shown in the iOS map picker header (e.g. station or destination name). */
  destinationLabel?: string;
}

const coordParam = (c: MapCoordinates): string => `${c.latitude},${c.longitude}`;

/**
 * Builds a Google Maps "directions" deep link for a driving route, optionally including
 * intermediate stops (e.g. charging stations) as waypoints in order. Works as a universal
 * link — opens the Google Maps app if installed (with free turn-by-turn/voice guidance),
 * or falls back to Google Maps in the browser otherwise.
 *
 * `origin` is optional: omit it to let Google Maps use the device's live GPS location as the
 * starting point (the usual "get directions to this single place" case).
 */
export function buildGoogleMapsDirectionsUrl(
  destination: MapCoordinates,
  options?: { origin?: MapCoordinates; waypoints?: MapCoordinates[] }
): string {
  const params: string[] = [
    'api=1',
    `destination=${encodeURIComponent(coordParam(destination))}`,
    'travelmode=driving',
    // Requests the Google Maps app jump straight into turn-by-turn navigation instead of
    // stopping on the route-preview screen first (an extra tap otherwise needed on every trip).
    'dir_action=navigate',
  ];
  if (options?.origin) {
    params.push(`origin=${encodeURIComponent(coordParam(options.origin))}`);
  }
  if (options?.waypoints && options.waypoints.length > 0) {
    // Google Maps Universal Links (`api=1`) preserve waypoint order natively and treat each
    // pipe-separated entry as a literal stop/query — never pass REST API `optimize:false` here
    // or the Google Maps app will geocode `"optimize:false"` as a place name!
    const waypointsParam = options.waypoints.map(coordParam).join('|');
    params.push(`waypoints=${encodeURIComponent(waypointsParam)}`);
  }
  return `https://www.google.com/maps/dir/?${params.join('&')}`;
}

/**
 * Builds a native Apple Maps (`maps://`) driving directions URL.
 *
 * Supports multi-stop routes on iOS 16+ via repeated `daddr` parameters in exact stop order
 * (`daddr=stop1&daddr=stop2&daddr=destination`), so EV charging stops stay in sequence.
 */
export function buildAppleMapsDirectionsUrl(
  destination: MapCoordinates,
  options?: { origin?: MapCoordinates; waypoints?: MapCoordinates[] }
): string {
  const params: string[] = [];
  if (options?.origin) {
    params.push(`saddr=${encodeURIComponent(coordParam(options.origin))}`);
  }
  if (options?.waypoints && options.waypoints.length > 0) {
    for (const stop of options.waypoints) {
      params.push(`daddr=${encodeURIComponent(coordParam(stop))}`);
    }
  }
  params.push(`daddr=${encodeURIComponent(coordParam(destination))}`);
  params.push('dirflg=d');
  return `maps://?${params.join('&')}`;
}

/**
 * Builds a Waze driving navigation URL for single-destination navigation.
 */
export function buildWazeDirectionsUrl(destination: MapCoordinates): string {
  return `waze://?ll=${encodeURIComponent(coordParam(destination))}&navigate=yes`;
}

async function launchUrlWithAlert(url: string, appLabel: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch (err: any) {
    Alert.alert('Navigation Error', `Cannot open ${appLabel}: ${err?.message ?? 'Unknown error'}`);
  }
}

/**
 * Launches driving navigation for a destination (with optional origin & ordered charging stops).
 *
 * - **iOS**: Presents a native iOS ActionSheet letting the driver choose between **Apple Maps**
 *   and **Google Maps** (plus **Waze** if installed and navigating to a single stop).
 * - **Android / Web**: Opens Google Maps directly.
 */
export async function openDirections(
  destination: MapCoordinates,
  options?: DirectionsOptions
): Promise<void> {
  const googleUrl = buildGoogleMapsDirectionsUrl(destination, options);

  if (Platform.OS !== 'ios') {
    await launchUrlWithAlert(googleUrl, 'Google Maps');
    return;
  }

  const appleUrl = buildAppleMapsDirectionsUrl(destination, options);
  const stopCount = options?.waypoints?.length ?? 0;

  // Waze URL scheme only supports a single destination, so offer it only when installed & no intermediate stops
  let hasWaze = false;
  if (stopCount === 0) {
    try {
      hasWaze = await Linking.canOpenURL('waze://');
    } catch {
      hasWaze = false;
    }
  }

  const providers: { label: string; provider: NavigationProvider; url: string }[] = [
    { label: 'Apple Maps', provider: 'apple', url: appleUrl },
    { label: 'Google Maps', provider: 'google', url: googleUrl },
  ];
  if (hasWaze) {
    providers.push({
      label: 'Waze',
      provider: 'waze',
      url: buildWazeDirectionsUrl(destination),
    });
  }

  const sheetOptions = [...providers.map((p) => p.label), 'Cancel'];
  const cancelButtonIndex = sheetOptions.length - 1;

  const title = options?.destinationLabel
    ? `Navigate to ${options.destinationLabel}`
    : 'Choose Maps App';
  const message =
    stopCount > 0
      ? `Includes ${stopCount} planned EV charging stop${stopCount > 1 ? 's' : ''} in order`
      : 'Select which app to start driving navigation';

  ActionSheetIOS.showActionSheetWithOptions(
    {
      title,
      message,
      options: sheetOptions,
      cancelButtonIndex,
    },
    (selectedIndex) => {
      if (selectedIndex === cancelButtonIndex || selectedIndex < 0 || selectedIndex >= providers.length) {
        return;
      }
      const chosen = providers[selectedIndex];
      void launchUrlWithAlert(chosen.url, chosen.label);
    }
  );
}
