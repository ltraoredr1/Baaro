/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        baaro: {
          bg: "var(--baaro-bg, #0B1220)",
          "background": "var(--baaro-bg, #0B1220)",
          "panel": "var(--baaro-panel, #111A2C)",
          "surface-hover": "var(--baaro-surface-hover, #203152)",
          "purple": "#8B5CF6",
          "rose": "#EC4899",
          "muted-light": "var(--baaro-text-muted-light, #A0ABC0)",
          "border": "var(--baaro-border, rgba(255, 255, 255, 0.08))",
          "border-gold": "var(--baaro-border-accent, rgba(217,174,82,.3))",
          "border-teal": "var(--baaro-border-teal, rgba(45,191,166,.3))",
          surface: "var(--baaro-surface, #111A2C)",
          surface2: "var(--baaro-surface-2, #1A2740)",
          surface3: "var(--baaro-surface-3, #243558)",
          gold: "var(--baaro-accent, #D9AE52)",
          "gold-light": "var(--baaro-accent-light, #F5C86B)",
          teal: "var(--baaro-teal, #2DBFA6)",
          "teal-light": "var(--baaro-teal-light, #4EE1C8)",
          ivory: "var(--baaro-text-primary, #F4EFE3)",
          muted: "var(--baaro-text-muted, #8A93A6)",
        },
        danger: {
          DEFAULT: "var(--baaro-danger)",
          strong: "var(--baaro-danger-strong)",
          soft: "var(--baaro-danger-soft)",
        },
        success: "var(--baaro-success)",
      },
      fontFamily: {
        sans: ["'Plus Jakarta Sans'", "-apple-system", "BlinkMacSystemFont", "'Segoe UI'", "Roboto", "sans-serif"],
        mono: ["'IBM Plex Mono'", "monospace"],
      },
    },
  },
  plugins: [],
};
