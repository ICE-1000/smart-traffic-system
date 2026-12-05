/** @type {import('tailwindcss').Config} */
// Colours come from CSS variables (src/index.css) so the dark and light themes share every class.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: v('ink-950'), 900: v('ink-900'), 850: v('ink-850'), 800: v('ink-800'), 700: v('ink-700'), 600: v('ink-600') },
        line: { DEFAULT: v('line'), soft: v('line-soft'), glow: v('line-glow') },
        sky: { accent: v('accent') },
        num: v('num'),
        ok: v('ok'),
        warn: v('warn'),
        crit: v('crit'),
        txt: { DEFAULT: v('txt'), dim: v('txt-dim'), mute: v('txt-mute') },
        // "white" is the strongest text colour: white in dark mode, near-black in light mode.
        white: v('strong'),
        // Always white: text on blue buttons, badges and other solid colour fills.
        snow: '#ffffff',
      },
      fontFamily: {
        sans: ['"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'],
        din: ['Bahnschrift', '"DIN Alternate"', '"Roboto Condensed"', '"Arial Narrow"', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
