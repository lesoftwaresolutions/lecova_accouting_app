/**
 * Semantic design tokens for the mobile app.
 *
 * These tokens mirror the naming conventions used in web artifacts (index.css)
 * so that multi-artifact projects share a cohesive visual identity.
 *
 * Replace the placeholder values below with values that match the project's
 * brand. If a sibling web artifact exists, read its index.css and convert the
 * HSL values to hex so both artifacts use the same palette.
 *
 * To add dark mode, add a `dark` key with the same token names.
 * The useColors() hook will automatically pick it up.
 */

const colors = {
  light: {
    text: '#173345',
    tint: '#205a42',
    background: '#f5f8f5',
    foreground: '#173345',
    card: '#ffffff',
    cardForeground: '#173345',
    primary: '#205a42',
    primaryForeground: '#ffffff',
    secondary: '#edf4ee',
    secondaryForeground: '#254b3b',
    muted: '#eff4ef',
    mutedForeground: '#65736e',
    accent: '#dfeee1',
    accentForeground: '#2d6c4b',
    destructive: '#b5413e',
    destructiveForeground: '#ffffff',
    border: '#dfe9e0',
    input: '#dfe9e0',
  },
  radius: 12,
};

export default colors;
