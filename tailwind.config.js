/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // 页面与文字
        background: '#f4f6f1',
        foreground: '#182218',
        // 主色：森林墨绿
        primary: {
          DEFAULT: '#14532d',
          foreground: '#ffffff',
          container: '#dceadd',
        },
        // 辅助色：自然暖棕（少量点缀）
        secondary: {
          DEFAULT: '#8a5a2b',
          container: '#f1e5d7',
        },
        // 情景任务专属：青玉绿（与普通面板的墨绿区分）
        jade: {
          DEFAULT: '#0f766e',
          deep: '#115e59',
          container: '#d6ece8',
          foreground: '#ffffff',
        },
        // 表面与容器灰阶（带绿意）
        surface: {
          DEFAULT: '#fbfcf8',
          container: {
            DEFAULT: '#edf2ea',
            high: '#e5ece2',
            highest: '#dbe6d8',
          },
        },
        'on-surface': '#182218',
        'on-surface-variant': '#637061',
        // 语义色
        success: '#2f7d4f',
        warning: '#b7791f',
        error: '#b4463f',
        destructive: '#b4463f',
        // 描边与焦点
        outline: '#9aa995',
        'outline-variant': '#c8d2c4',
        ring: '#14532d',
      },
      borderRadius: {
        DEFAULT: '6px',
        sm: '6px',
        md: '10px',
        lg: '14px',
        xl: '18px',
        '2xl': '24px',
      },
      boxShadow: {
        card: '0 8px 24px rgba(22,42,25,0.10)',
        float: '0 18px 42px rgba(22,42,25,0.16)',
        dialog: '0 30px 70px rgba(12,28,16,0.24)',
      },
      fontFamily: {
        sans: ['"Noto Sans SC"', '"Source Han Sans SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        serif: ['"Noto Serif SC"', '"Songti SC"', 'SimSun', 'serif'],
      },
      transitionDuration: {
        DEFAULT: '200ms',
      },
    },
  },
  plugins: [],
};
