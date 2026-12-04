/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        forest: {
          950: '#0a2417',
          900: '#0f3622',
          800: '#14452b',
          700: '#1b5e3a',
          600: '#237a4b',
          500: '#2d965d',
          400: '#4db57c',
          300: '#80cfa2',
          200: '#b8e4cb',
          100: '#dcf4e6',
          50: '#f0faf4',
        },
        leaf: {
          600: '#3f8f47',
          500: '#4ea856',
          400: '#6ec275',
          100: '#e6f5e7',
        },
        'warm-white': '#fafaf7',
        charcoal: '#1c2420',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
    },
  },
  plugins: [],
};
