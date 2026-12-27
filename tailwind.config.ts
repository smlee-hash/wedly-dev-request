import type { Config } from "tailwindcss";
import { LEGACY_BACKGROUND_COLORS, WEDLY_COLORS, WEDLY_FONT_SANS } from "./wedly-design-tokens";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        ...WEDLY_COLORS,
        ...LEGACY_BACKGROUND_COLORS,
      },
      fontFamily: {
        sans: WEDLY_FONT_SANS,
      },
      letterSpacing: {
        wedly: "-0.02em",
      },
    },
  },
  plugins: [],
};

export default config;
