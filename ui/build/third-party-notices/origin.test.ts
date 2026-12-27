import { describe, expect, it } from 'vitest';
import { originOf } from './origin.ts';

const ui = '/repo/ui';

describe('originOf', () => {
  it('treats the sources and pages of the UI as our own', () => {
    expect(originOf('/repo/ui/src/main.tsx', ui)).toEqual({ kind: 'own' });
    expect(originOf('/repo/ui/index.html', ui)).toEqual({ kind: 'own' });
    expect(originOf('__vite-browser-external', ui)).toEqual({ kind: 'own' });
  });

  it('finds the package by the last node_modules segment', () => {
    const id = '/repo/ui/node_modules/.pnpm/@naporin0624+ui@0.3.0/node_modules/@naporin0624/ui/dist/button/index.js';
    expect(originOf(id, ui)).toEqual({ kind: 'package', dir: '/repo/ui/node_modules/.pnpm/@naporin0624+ui@0.3.0/node_modules/@naporin0624/ui' });
    expect(originOf('\0/repo/ui/node_modules/ms/index.js?commonjs-module', ui)).toEqual({ kind: 'package', dir: '/repo/ui/node_modules/ms' });
  });

  it('attributes code written by build tools to those tools', () => {
    expect(originOf('/repo/ui/styled-system/css/css.js', ui)).toEqual({ kind: 'generated', by: '@pandacss/dev' });
    expect(originOf('\0rolldown/runtime.js', ui)).toEqual({ kind: 'generated', by: 'rolldown' });
    expect(originOf('\0vite/modulepreload-polyfill.js', ui)).toEqual({ kind: 'generated', by: 'vite' });
  });

  it('rejects a module it cannot attribute', () => {
    expect(() => originOf('/elsewhere/lib.js', ui)).toThrow('/elsewhere/lib.js');
    expect(() => originOf('\0some-plugin/helper', ui)).toThrow('some-plugin/helper');
  });
});
