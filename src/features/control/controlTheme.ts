export type ControlVisualTheme = 'darkGlass' | 'daylightHighContrast';

export type ControlPaletteMode = 'dark' | 'daylight';

export const DEFAULT_CONTROL_VISUAL_THEME: ControlVisualTheme = 'darkGlass';

export const VALID_CONTROL_VISUAL_THEMES: readonly ControlVisualTheme[] = [
  'darkGlass',
  'daylightHighContrast',
];

export type ControlThemeTokens = Readonly<{
  id: ControlVisualTheme;
  paletteMode: ControlPaletteMode;
  toggleLabel: '强光' | '夜间';
  toggleAccessibilityLabel: string;
  canvasBg: string;
  standbyBg: string;
  dockBg: string;
  cardBg: string;
  modalBg: string;
  miniMapBg: string;
  chipBg: string;
  chipBorder: string;
  borderColor: string;
  borderStrongColor: string;
  borderWidth: number;
  dividerColor: string;
  ink: string;
  inkStrong: string;
  inkMuted: string;
  inkSoft: string;
  activeItemBg: string;
  activeSolidBg: string;
  activeSolidInk: string;
  fsdBlue: string;
  fsdBlueBg: string;
  fsdBlueBorder: string;
  fsdBlueInk: string;
  safe: string;
  warn: string;
  danger: string;
  estopBg: string;
  estopBorder: string;
  estopBorderWidth: number;
  glassWall: string;
  textShadow: boolean;
  elevationStops: readonly [string, string, string, string];
  pathLineWidth: number;
}>;

export const CONTROL_THEME_TOKENS: Readonly<Record<ControlVisualTheme, ControlThemeTokens>> = {
  darkGlass: {
    id: 'darkGlass',
    paletteMode: 'dark',
    toggleLabel: '强光',
    toggleAccessibilityLabel: '切换正午强光主题',
    canvasBg: '#000000',
    standbyBg: '#121212',
    dockBg: 'rgba(22, 22, 22, 0.90)',
    cardBg: 'rgba(22, 22, 22, 0.90)',
    modalBg: 'rgba(22, 22, 22, 0.95)',
    miniMapBg: 'rgba(14, 14, 14, 0.88)',
    chipBg: 'rgba(22, 22, 22, 0.68)',
    chipBorder: 'rgba(255, 255, 255, 0.14)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderStrongColor: 'rgba(255, 255, 255, 0.24)',
    borderWidth: 1,
    dividerColor: 'rgba(255, 255, 255, 0.10)',
    ink: '#F2F2F2',
    inkStrong: '#FFFFFF',
    inkMuted: '#9A9A9A',
    inkSoft: 'rgba(242, 242, 242, 0.72)',
    activeItemBg: 'rgba(255, 255, 255, 0.16)',
    activeSolidBg: '#323232',
    activeSolidInk: '#FFFFFF',
    fsdBlue: '#3E6AE1',
    fsdBlueBg: 'rgba(62, 106, 225, 0.28)',
    fsdBlueBorder: 'rgba(147, 197, 253, 0.56)',
    fsdBlueInk: '#93C5FD',
    safe: '#34D399',
    warn: '#F59E0B',
    danger: '#EF4444',
    estopBg: 'rgba(220, 38, 38, 0.92)',
    estopBorder: 'rgba(254, 202, 202, 0.35)',
    estopBorderWidth: 1,
    glassWall: '#22D3EE',
    textShadow: true,
    elevationStops: ['#474747', '#34D399', '#F5E8CC', '#F59E0B'],
    pathLineWidth: 3.5,
  },
  daylightHighContrast: {
    id: 'daylightHighContrast',
    paletteMode: 'daylight',
    toggleLabel: '夜间',
    toggleAccessibilityLabel: '切换夜间暗黑主题',
    canvasBg: '#EAEEF2',
    standbyBg: '#EAEEF2',
    dockBg: '#F8FAFC',
    cardBg: '#F8FAFC',
    modalBg: '#F8FAFC',
    miniMapBg: '#EAEEF2',
    chipBg: '#F8FAFC',
    chipBorder: '#0F172A',
    borderColor: '#0F172A',
    borderStrongColor: '#0F172A',
    borderWidth: 2,
    dividerColor: 'rgba(15, 23, 42, 0.24)',
    ink: '#09090B',
    inkStrong: '#09090B',
    inkMuted: '#334155',
    inkSoft: '#334155',
    activeItemBg: 'rgba(29, 78, 216, 0.16)',
    activeSolidBg: '#0F172A',
    activeSolidInk: '#FFFFFF',
    fsdBlue: '#1D4ED8',
    fsdBlueBg: '#1D4ED8',
    fsdBlueBorder: '#0F172A',
    fsdBlueInk: '#FFFFFF',
    safe: '#047857',
    warn: '#B45309',
    danger: '#B91C1C',
    estopBg: '#B91C1C',
    estopBorder: '#FFFFFF',
    estopBorderWidth: 2,
    glassWall: '#0E7490',
    textShadow: false,
    elevationStops: ['#475569', '#047857', '#B45309', '#DC2626'],
    pathLineWidth: 5.0,
  },
};

export function normalizeControlVisualTheme(value: unknown): ControlVisualTheme {
  return value === 'daylightHighContrast' ? 'daylightHighContrast' : 'darkGlass';
}

export function toggleControlVisualTheme(current: ControlVisualTheme): ControlVisualTheme {
  return current === 'daylightHighContrast' ? 'darkGlass' : 'daylightHighContrast';
}

export function resolveControlPaletteMode(theme: ControlVisualTheme | null | undefined): ControlPaletteMode {
  return theme === 'daylightHighContrast' ? 'daylight' : 'dark';
}

export function getControlThemeTokens(theme?: ControlVisualTheme | null): ControlThemeTokens {
  return CONTROL_THEME_TOKENS[normalizeControlVisualTheme(theme)];
}
