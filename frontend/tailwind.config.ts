import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        surface: {
          950: "#060911",
          900: "#0b1120",
          800: "#11192e",
          700: "#1a2540",
        },
      },
    },
  },
  plugins: [],
};

export default config;
