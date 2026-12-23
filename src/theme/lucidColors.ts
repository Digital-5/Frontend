// Electric Luminary Design System — Color Tokens
// Based on the Lucid Narrative design system

export const LucidColors = {
  // ─── Surface Hierarchy (Base → Elevated) ──────────────────────────────────
  surface:                  '#0e0c20',   // Base layer
  surfaceDim:               '#0e0c20',
  surfaceContainerLowest:   '#000000',   // Search bar bg
  surfaceContainerLow:      '#131027',   // Main body / unread chat bg
  surfaceContainer:         '#19162f',
  surfaceContainerHigh:     '#1f1c37',   // Hover / interactive elevated
  surfaceContainerHighest:  '#25223f',   // Recipient bubble / group avatar bg
  surfaceBright:            '#2b2848',   // Header bg (solid fallback)
  surfaceVariant:           '#25223f',   // Glass bg base color (#25223f @ 60%)
  surfaceTint:              '#b6a0ff',
  glassSurface:             'rgba(37, 34, 63, 0.90)',

  // ─── Background ───────────────────────────────────────────────────────────
  background:     '#0e0c20',
  onBackground:   '#e7e2ff',
  privacyCover:   '#000000',

  // ─── Primary (violet) ─────────────────────────────────────────────────────
  primary:                '#b6a0ff',
  primaryDim:             '#7e51ff',
  primaryContainer:       '#a98fff',
  primaryFixed:           '#a98fff',
  primaryFixedDim:        '#9c7eff',
  onPrimary:              '#340090',
  onPrimaryFixed:         '#000000',
  onPrimaryFixedVariant:  '#32008a',
  onPrimaryContainer:     '#280072',
  inversePrimary:         '#6834eb',
  actionGradientStart:   '#6834eb',
  onAction:              '#ffffff',
  qrBackground:          '#ffffff',
  qrForeground:          '#000000',
  sentBubble:            '#0045b5',   // White text also passes on the lightened reply quote
  pendingSentBubble:     '#2155ae',   // Muted blue fill, without fading the bubble contents
  receivedBubble:        '#dedede',
  onReceivedBubble:      '#000000',
  onReceivedReplyQuote:  '#6036c2',

  // ─── Secondary (blue) ─────────────────────────────────────────────────────
  secondary:                '#6e9bff',
  secondaryDim:             '#0f6df3',
  secondaryContainer:       '#0058ca',   // FAB / New-Chat button bg
  secondaryFixed:           '#c0d1ff',
  secondaryFixedDim:        '#acc3ff',
  onSecondary:              '#001d4e',
  onSecondaryContainer:     '#f7f7ff',
  onSecondaryFixed:         '#003076',
  onSecondaryFixedVariant:  '#004baf',

  // ─── Tertiary (cyan) ──────────────────────────────────────────────────────
  tertiary:               '#81ecff',    // Online halo, unread accent
  tertiaryDim:            '#00d4ec',
  tertiaryContainer:      '#00e3fd',
  tertiaryFixed:          '#00e3fd',
  tertiaryFixedDim:       '#00d4ec',
  onTertiary:             '#005762',
  onTertiaryContainer:    '#004d57',
  onTertiaryFixed:        '#003840',
  onTertiaryFixedVariant: '#005762',
  tertiaryText:           '#81ecff',    // Cyan accent for text/icons on surface
  accentChipStart:        'rgba(126, 81, 255, 0.35)',
  accentChipEnd:          'rgba(0, 212, 236, 0.25)',
  accentChipBorder:       'rgba(129, 236, 255, 0.35)',
  messageHighlight:       'rgba(182, 160, 255, 0.24)',
  messageHighlightBorder: 'rgba(182, 160, 255, 0.55)',

  // ─── On-Surface ───────────────────────────────────────────────────────────
  onSurface:        '#e7e2ff',   // Primary text — NOT pure white
  onSurfaceVariant: '#aca8c3',   // Placeholder / secondary text
  outline:          '#76738c',
  outlineVariant:   '#48455c',   // Ghost border at 15% opacity
  inverseOnSurface: '#55526a',
  inverseSurface:   '#fcf8ff',

  // ─── Error ────────────────────────────────────────────────────────────────
  error:           '#ff6e84',
  errorDim:        '#d73357',
  errorContainer:  '#a70138',
  onError:         '#490013',
  onErrorContainer: '#ffb2b9',
  errorText:        '#ff8080',
};

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = 'system' | ThemeMode;
export type ThemeColors = typeof LucidColors;

export const palettes: Record<ThemeMode, ThemeColors> = {
  dark: LucidColors,
  light: {
    ...LucidColors,
    surface: '#faf8ff',
    surfaceDim: '#e3def2',
    surfaceContainerLowest: '#ffffff',
    surfaceContainerLow: '#f2eefb',
    surfaceContainer: '#ebe6f8',
    surfaceContainerHigh: '#e5dff4',
    surfaceContainerHighest: '#dfd8ef',
    surfaceBright: '#faf8ff',
    surfaceVariant: '#e5dff4',
    surfaceTint: '#6042bc',
    glassSurface: 'rgba(250, 248, 255, 0.85)',
    background: '#faf8ff',
    onBackground: '#211a36',
    primary: '#6042bc',
    primaryDim: '#5139a7',
    primaryFixedDim: '#6042bc',
    actionGradientStart: '#6a47ca',
    tertiaryText: '#005762',
    accentChipStart: 'rgba(96, 66, 188, 0.12)',
    accentChipEnd: 'rgba(0, 212, 236, 0.16)',
    accentChipBorder: 'rgba(0, 87, 98, 0.3)',
    messageHighlight: 'rgba(96, 66, 188, 0.18)',
    messageHighlightBorder: 'rgba(96, 66, 188, 0.78)',
    receivedBubble: '#ebe6f8',
    onReceivedBubble: '#211a36',
    onSurface: '#211a36',
    onSurfaceVariant: '#554d68',
    outline: '#716982',
    outlineVariant: '#c9c0dc',
    error: '#a70138',
    errorText: '#a70138',
  },
};

export default LucidColors;
