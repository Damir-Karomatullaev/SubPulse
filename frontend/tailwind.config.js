/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Inter"',
          'system-ui',
          'sans-serif',
        ],
      },
      colors: {
        canvas: '#0B0D12',
        surface: 'rgba(22, 25, 34, 0.72)',
        accent: {
          blue: '#0A84FF',
          green: '#30D158',
          amber: '#FF9F0A',
          red: '#FF453A',
          purple: '#BF5AF2',
          cyan: '#64D2FF',
        },
      },
      boxShadow: {
        glass: '0 8px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
        'glass-hover': '0 14px 40px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
        modal: '0 24px 80px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
      },
      borderColor: {
        glass: 'rgba(255, 255, 255, 0.08)',
        'glass-strong': 'rgba(255, 255, 255, 0.14)',
      },
    },
  },
  plugins: [],
};
