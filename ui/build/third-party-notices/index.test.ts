import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build, type InlineConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NOTICES_FILE, thirdPartyNotices } from './index.ts';

const notices = async (config: InlineConfig): Promise<string> => {
  const result = await build({ logLevel: 'silent', ...config, build: { ...config.build, write: false } });
  if (!('output' in result)) throw new Error('expected a single build output');
  const asset = result.output.find(({ fileName }) => fileName === NOTICES_FILE);
  return asset?.type === 'asset' ? String(asset.source) : '';
};

describe('the dock build', () => {
  it('lists bundled packages, generated code, fonts and C++ components', async () => {
    const text = await notices({ root: resolve(import.meta.dirname, '../..') });
    for (const name of ['react-dom', 'react-aria-components', 'jotai', 'obs-websocket-js', 'crypto-js', '@pandacss/dev', 'rolldown', 'LINE Seed JP', 'nlohmann/json', 'obs-websocket-api.h']) {
      expect(text).toMatch(new RegExp(`^${name}[ (]`, 'm'));
    }
    for (const devOnly of ['vitest', 'oxlint', 'jsdom']) expect(text).not.toMatch(new RegExp(`^${devOnly} `, 'm'));
  }, 60_000);
});

describe('a project with other dependencies', () => {
  let root = '';
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const config = (): InlineConfig => ({ root, configFile: false, plugins: [thirdPartyNotices()], build: { assetsInlineLimit: 0 } });

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'notices-')));
    write('index.html', '<script type="module" src="/src/main.js"></script>');
    write('src/main.js', "import '@naporin0624/ui'; import './index.css';");
    write('src/index.css', 'body { margin: 0 }');
    write('node_modules/@naporin0624/ui/package.json', JSON.stringify({ name: '@naporin0624/ui', version: '0.3.0', license: 'MIT', main: 'index.js' }));
    write('node_modules/@naporin0624/ui/index.js', "console.log('ui');");
    write('node_modules/@naporin0624/ui/LICENSE', 'the licence of ui');
  });
  afterEach(() => rmSync(root, { recursive: true }));

  it('lists a newly bundled package by itself', async () => {
    const text = await notices(config());
    expect(text).toContain('@naporin0624/ui 0.3.0 (MIT)');
    expect(text).toContain('the licence of ui');
    expect(text).toMatch(/^vite /m);
  });

  it('fails when a bundled package has no licence text', async () => {
    rmSync(join(root, 'node_modules/@naporin0624/ui/LICENSE'));
    await expect(notices(config())).rejects.toThrow('@naporin0624/ui@0.3.0');
  });

  it('fails when a font has no known licence', async () => {
    write('src/fonts/mystery.woff2', 'font');
    write('src/index.css', "@font-face { font-family: X; src: url('./fonts/mystery.woff2') }");
    await expect(notices(config())).rejects.toThrow('mystery.woff2');
  });
});
