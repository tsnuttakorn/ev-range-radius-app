jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  ActionSheetIOS: {
    showActionSheetWithOptions: jest.fn(),
  },
  Alert: {
    alert: jest.fn(),
  },
  Linking: {
    openURL: jest.fn().mockResolvedValue(undefined),
    canOpenURL: jest.fn().mockResolvedValue(false),
  },
}));

import { ActionSheetIOS, Linking, Platform } from 'react-native';
import {
  buildAppleMapsDirectionsUrl,
  buildGoogleMapsDirectionsUrl,
  buildWazeDirectionsUrl,
  openDirections,
} from '../NavigationService';

describe('buildGoogleMapsDirectionsUrl', () => {
  const destination = { latitude: 18.7883, longitude: 98.9853 };

  it('builds a destination-only link when no origin is given', () => {
    const url = buildGoogleMapsDirectionsUrl(destination);
    expect(url).toContain('https://www.google.com/maps/dir/?');
    expect(url).toContain('destination=18.7883%2C98.9853');
    expect(url).not.toContain('origin=');
    expect(url).not.toContain('waypoints=');
  });

  it('includes the origin when provided', () => {
    const origin = { latitude: 13.7563, longitude: 100.5018 };
    const url = buildGoogleMapsDirectionsUrl(destination, { origin });
    expect(url).toContain('origin=13.7563%2C100.5018');
  });

  it('joins multiple waypoints with a pipe in order without REST-only optimize:false', () => {
    const origin = { latitude: 13.7563, longitude: 100.5018 };
    const waypoints = [
      { latitude: 15.0, longitude: 99.5 },
      { latitude: 16.5, longitude: 99.0 },
    ];
    const url = buildGoogleMapsDirectionsUrl(destination, { origin, waypoints });
    expect(url).toContain(encodeURIComponent('15,99.5|16.5,99'));
    expect(url).not.toContain('optimize');
  });

  it('omits the waypoints param entirely when the list is empty', () => {
    const url = buildGoogleMapsDirectionsUrl(destination, { waypoints: [] });
    expect(url).not.toContain('waypoints=');
  });

  it('always requests turn-by-turn navigation directly, skipping the route-preview screen', () => {
    expect(buildGoogleMapsDirectionsUrl(destination)).toContain('dir_action=navigate');
    expect(
      buildGoogleMapsDirectionsUrl(destination, {
        origin: { latitude: 13.7563, longitude: 100.5018 },
        waypoints: [{ latitude: 15.0, longitude: 99.5 }],
      })
    ).toContain('dir_action=navigate');
  });
});

describe('buildAppleMapsDirectionsUrl & buildWazeDirectionsUrl', () => {
  const origin = { latitude: 13.7563, longitude: 100.5018 };
  const destination = { latitude: 18.7883, longitude: 98.9853 };

  it('builds a driving Apple Maps URL with destination only', () => {
    const url = buildAppleMapsDirectionsUrl(destination);
    expect(url).toBe('maps://?daddr=18.7883%2C98.9853&dirflg=d');
  });

  it('includes saddr and repeated daddr parameters in stop order for multi-stop EV trips', () => {
    const waypoints = [
      { latitude: 15.0, longitude: 99.5 },
      { latitude: 16.5, longitude: 99.0 },
    ];
    const url = buildAppleMapsDirectionsUrl(destination, { origin, waypoints });
    expect(url).toBe(
      'maps://?saddr=13.7563%2C100.5018&daddr=15%2C99.5&daddr=16.5%2C99&daddr=18.7883%2C98.9853&dirflg=d'
    );
  });

  it('builds a Waze navigation URL', () => {
    expect(buildWazeDirectionsUrl(destination)).toBe('waze://?ll=18.7883%2C98.9853&navigate=yes');
  });
});

describe('openDirections', () => {
  const destination = { latitude: 18.7883, longitude: 98.9853 };
  const mockShowSheet = ActionSheetIOS.showActionSheetWithOptions as jest.Mock;
  const mockOpenUrl = Linking.openURL as jest.Mock;
  const mockCanOpenUrl = Linking.canOpenURL as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = 'ios';
    mockCanOpenUrl.mockResolvedValue(false);
    mockOpenUrl.mockResolvedValue(undefined);
  });

  it('presents native iOS ActionSheet with Apple Maps and Google Maps and opens Apple Maps when selected', async () => {
    mockShowSheet.mockImplementation((_config, callback) => callback(0));

    await openDirections(destination, { destinationLabel: 'Chiang Mai' });

    expect(mockShowSheet).toHaveBeenCalledTimes(1);
    const [config] = mockShowSheet.mock.calls[0];
    expect(config.title).toBe('Navigate to Chiang Mai');
    expect(config.options).toEqual(['Apple Maps', 'Google Maps', 'Cancel']);
    expect(config.cancelButtonIndex).toBe(2);
    expect(mockOpenUrl).toHaveBeenCalledWith(buildAppleMapsDirectionsUrl(destination));
  });

  it('opens Google Maps with ordered waypoints when user chooses Google Maps on iOS', async () => {
    mockShowSheet.mockImplementation((_config, callback) => callback(1));
    const origin = { latitude: 13.7563, longitude: 100.5018 };
    const waypoints = [{ latitude: 15.0, longitude: 99.5 }];

    await openDirections(destination, { origin, waypoints });

    expect(mockShowSheet).toHaveBeenCalledTimes(1);
    const [config] = mockShowSheet.mock.calls[0];
    expect(config.message).toContain('1 planned EV charging stop');
    expect(mockOpenUrl).toHaveBeenCalledWith(
      buildGoogleMapsDirectionsUrl(destination, { origin, waypoints })
    );
  });

  it('includes Waze on iOS when installed for single-stop navigation, and omits it for multi-stop routes', async () => {
    mockCanOpenUrl.mockResolvedValue(true);
    mockShowSheet.mockImplementation((_config, callback) => callback(2));

    await openDirections(destination);
    expect(mockShowSheet.mock.calls[0][0].options).toEqual([
      'Apple Maps',
      'Google Maps',
      'Waze',
      'Cancel',
    ]);
    expect(mockOpenUrl).toHaveBeenCalledWith(buildWazeDirectionsUrl(destination));

    jest.clearAllMocks();
    mockShowSheet.mockImplementation((_config, callback) => callback(2)); // Cancel
    await openDirections(destination, { waypoints: [{ latitude: 15.0, longitude: 99.5 }] });
    expect(mockShowSheet.mock.calls[0][0].options).toEqual([
      'Apple Maps',
      'Google Maps',
      'Cancel',
    ]);
    expect(mockOpenUrl).not.toHaveBeenCalled();
  });

  it('opens Google Maps directly on Android without showing ActionSheetIOS', async () => {
    (Platform as { OS: string }).OS = 'android';

    await openDirections(destination);

    expect(mockShowSheet).not.toHaveBeenCalled();
    expect(mockOpenUrl).toHaveBeenCalledWith(buildGoogleMapsDirectionsUrl(destination));
  });
});
