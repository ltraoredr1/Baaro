/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        baaro: {
          bg: "#0B1220",
          surface: "#111A2C",
          surface2: "#1A2740",
          surface3: "#243558",
          gold: "#D9AE52",
          "gold-light": "#F5C86B",
          teal: "#2DBFA6",
          "teal-light": "#4EE1C8",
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
