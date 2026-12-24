import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        charcoal: {
          950: "#0D0C10",
          900: "#141218",
          850: "#1A171F",
          800: "#211D27",
          750: "#292431",
          700: "#342E3E",
          600: "#473F54",
        },
        ash: {
          100: "#ECE6E1",
          200: "#D5CCD0",
          300: "#B2A7B0",
          400: "#8B808C",
          500: "#685E6A",
        },
        coral: {
          300: "#FF9B9B",
          400: "#FF7B7B",
          500: "#FF5E62",
          600: "#E04448",
          700: "#B83236",
        },
        ember: {
          300: "#FFBA82",
          400: "#FFA159",
          500: "#FF8733",
          600: "#DE6A1B",
          700: "#B55010",
        },
        violet: {
          300: "#D0A3FF",
          400: "#BA7EFF",
          500: "#A052F5",
          600: "#8335D6",
          700: "#6624AB",
        },
        emerald: {
          300: "#6EE7B7",
          400: "#34D399",
          500: "#10B981",
          600: "#059669",
          700: "#047857",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
      boxShadow: {
        "glow-coral": "0 0 32px -6px rgba(255, 94, 98, 0.38)",
        "glow-ember": "0 0 30px -6px rgba(255, 135, 51, 0.34)",
        "glow-violet": "0 0 30px -6px rgba(160, 82, 245, 0.36)",
        "glow-emerald": "0 0 28px -6px rgba(16, 185, 129, 0.34)",
        "sos-ring": "0 0 0 1px rgba(255, 94, 98, 0.45), 0 0 42px -4px rgba(255, 94, 98, 0.45)",
      },
      keyframes: {
        "pulse-soft": {
          "0%, 100%": { opacity: "0.7", transform: "scale(1)" },
          "50%": { opacity: "1", transform: "scale(1.04)" },
        },
      },
      animation: {
        "pulse-soft": "pulse-soft 2.6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
