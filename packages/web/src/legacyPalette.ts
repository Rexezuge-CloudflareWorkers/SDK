/**
 * @internal The raw values behind the deprecated `theme` export, for the two kit
 * components (`Spinner`, `FocusInput`) that still default to them. Not part of the
 * public API: when `theme` is removed in 2.0, these defaults move to the
 * `--color-*` tokens in `styles.css`.
 */
const legacyPalette = {
  cardBg: '#1e2433',
  inputBg: '#252d3d',
  border: '#374151',
  blue: '#2563eb',
  blueHover: '#1d4ed8',
  green: '#16a34a',
  greenHover: '#15803d',
  red: '#dc2626',
  redHover: '#b91c1c',
  spinnerBlue: '#60a5fa',
  /**
  The border colour a focused field paints.
  */
  focusBorder: '#3b82f6',
} as const;

export { legacyPalette };
