/**
 * Centralized iOS-inspired design system tokens for the EV Range Radius app.
 * Soft, friendly surfaces, adaptive Light/Dark Apple-style semantic accents,
 * and gentle shadows so every screen feels cohesive, calm, and effortless to read.
 */

export type ThemeMode = 'dark' | 'light';

/** User-facing preference: 'system' dynamically follows the OS appearance setting. */
export type ThemePreference = ThemeMode | 'system';

const darkTheme = {
  mode: 'dark' as ThemeMode,
  // Rich Deep Midnight Slate (calm, non-harsh dark mode)
  bg: '#0E121D',
  surface: '#161C2C',
  surfaceGlass: 'rgba(22, 28, 44, 0.96)',
  surfaceRaised: '#1F273B',
  surfaceSunken: '#121726',
  segmentActive: '#2A344E',
  border: 'rgba(255, 255, 255, 0.12)',
  borderSubtle: 'rgba(255, 255, 255, 0.07)',
  grabber: 'rgba(255, 255, 255, 0.24)',
  textPrimary: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textTertiary: '#8492A6',
  overlayScrim: 'rgba(8, 11, 20, 0.62)',
  statusBarStyle: 'light-content' as const,
  shadowOpacity: 0.32,

  // Cobalt Blue (#3B7BFF) & Pastel Pink (#FF8ABF) accents
  brand: '#3B7BFF',
  brandText: '#FFFFFF',
  brandSoft: '#6094FF',
  brandDim: 'rgba(59, 123, 255, 0.20)',
  info: '#6094FF',
  infoDim: 'rgba(96, 148, 255, 0.18)',
  reserve: '#F59E0B',
  reserveDim: 'rgba(245, 158, 11, 0.18)',
  success: '#34D399',
  successDim: 'rgba(52, 211, 153, 0.16)',
  danger: '#F87171',
  dangerDim: 'rgba(248, 113, 113, 0.18)',
  indigo: '#FF8ABF',
  indigoDim: 'rgba(255, 138, 191, 0.20)',
  neutral: '#8492A6',
};

const lightTheme = {
  mode: 'light' as ThemeMode,
  // Reference palette: #FFFFFF canvas, #F2F2F2 surfaces, #000000 ink, #0042CC cobalt, #FF8ABF pink
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceGlass: 'rgba(255, 255, 255, 0.98)',
  surfaceRaised: '#F2F2F2',
  surfaceSunken: '#F2F2F2',
  segmentActive: '#FFFFFF',
  border: 'rgba(0, 0, 0, 0.09)',
  borderSubtle: 'rgba(0, 0, 0, 0.05)',
  grabber: 'rgba(0, 0, 0, 0.18)',
  textPrimary: '#000000',
  textSecondary: '#4A4A4A',
  textTertiary: '#8A8A8A',
  overlayScrim: 'rgba(0, 0, 0, 0.30)',
  statusBarStyle: 'dark-content' as const,
  shadowOpacity: 0.06,

  // Bold Cobalt Blue (#0042CC) + Pastel Pink (#FF8ABF)
  brand: '#0042CC',
  brandText: '#FFFFFF',
  brandSoft: '#2962FF',
  brandDim: 'rgba(0, 66, 204, 0.10)',
  info: '#0042CC',
  infoDim: 'rgba(0, 66, 204, 0.10)',
  reserve: '#D97706',
  reserveDim: 'rgba(217, 119, 6, 0.12)',
  success: '#16A34A',
  successDim: 'rgba(22, 163, 74, 0.11)',
  danger: '#DC2626',
  dangerDim: 'rgba(220, 38, 38, 0.10)',
  indigo: '#FF8ABF',
  indigoDim: 'rgba(255, 138, 191, 0.24)',
  neutral: '#8A8A8A',
};

export const palette = {
  brand: '#0042CC',
  brandDim: 'rgba(0, 66, 204, 0.12)',
  info: '#0042CC',
  reserve: '#D97706',
  reserveDim: 'rgba(217, 119, 6, 0.12)',
  success: '#16A34A',
  successDim: 'rgba(22, 163, 74, 0.12)',
  danger: '#DC2626',
  dangerDim: 'rgba(220, 38, 38, 0.12)',
  neutral: '#8A8A8A',
} as const;

export const themes = { dark: darkTheme, light: lightTheme };

export const getTheme = (mode: ThemeMode) => themes[mode];

export type Theme = ReturnType<typeof getTheme>;

// Generous, smooth iOS-style corner radii
export const radius = {
  xs: 8,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 22,
  xxl: 30,
  pill: 999,
  card: 22,
  panel: 30,
  chip: 10,
} as const;

// Spacing scale — 4px base unit
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const;

export const typography = {
  display: { fontSize: 38, fontWeight: '700' as const, letterSpacing: -0.8 },
  title: { fontSize: 18, fontWeight: '700' as const, letterSpacing: -0.3 },
  label: {
    fontSize: 11,
    fontWeight: '700' as const,
    letterSpacing: 0.8,
    textTransform: 'uppercase' as const,
  },
  body: { fontSize: 14, fontWeight: '500' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
} as const;

export const elevation = (mode: ThemeMode = 'light', intensity: 'soft' | 'medium' = 'medium') => ({
  shadowColor: '#1C1917',
  shadowOffset: { width: 0, height: intensity === 'soft' ? 4 : 10 },
  shadowOpacity: mode === 'dark' ? (intensity === 'soft' ? 0.22 : 0.30) : intensity === 'soft' ? 0.055 : 0.085,
  shadowRadius: intensity === 'soft' ? 14 : 24,
  elevation: intensity === 'soft' ? 3 : 6,
});

/**
 * Map-specific semantic colors — crisp and friendly on top of Apple/Google Maps tiles.
 */
export const mapColors = {
  chargerDC: '#FF8ABF',
  chargerAC: '#0042CC',
  statusAvailable: '#16A34A',
  statusOccupied: '#DC2626',
  statusMaintenance: '#8A8A8A',
  routeSafe: '#16A34A',
  routeToStop: '#0042CC',
  routeNeedsCharge: '#D97706',
  routeUnreachable: '#DC2626',
  safeFill: 'rgba(0, 66, 204, 0.12)',
  safeStroke: '#0042CC',
  maxFill: 'rgba(255, 138, 191, 0.12)',
  maxStroke: '#FF8ABF',
  surface: '#121214',
  surfaceRaised: '#1E1E22',
  border: 'rgba(242, 242, 242, 0.16)',
  textPrimary: '#FFFFFF',
  textSecondary: '#D4D4D8',
  textTertiary: '#8E8E93',
} as const;
