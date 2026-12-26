import { defineConfig } from '@pandacss/dev';

export default defineConfig({
  designSystem: '@naporin0624/ui',
  strictTokens: true,
  preflight: true,
  include: ['./src/**/*.{ts,tsx}'],
  exclude: [],
  outdir: 'styled-system',
  jsxFramework: 'react',
  theme: {
    extend: {
      keyframes: {
        marching: {
          '0%': { backgroundPosition: '0 0, 0 100%, 0 0, 100% 0' },
          '100%': { backgroundPosition: '8px 0, -8px 100%, 0 -8px, 100% 8px' },
        },
      },
      semanticTokens: {
        colors: {
          // around the canvas on the stage
          bg: { pasteboard: { value: 'oklch(0.140 0 0)' } },
        },
      },
    },
  },
  globalCss: {
    'html, body, #root': { height: 'full' },
    body: { bg: 'bg.canvas', color: 'text.primary', fontFamily: 'sans', fontSize: 'xs', margin: '0' },
  },
});
