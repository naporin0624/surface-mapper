import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { installedPackageDir, packageNotice } from './package-notice.ts';
import { NLOHMANN_JSON_VERSION, REACT_ARIA_NOTICE_VERSION, OBS_BROWSER_COMMIT, supplements } from './supplements.ts';

const repo = resolve(import.meta.dirname, '../../..');
const read = (path: string): string => readFileSync(join(repo, path), 'utf8');

// these notices are kept by hand; a failure here means the dependency moved and its text needs another look
describe('supplements', () => {
  it('match the C++ libraries that CMake fetches', () => {
    const fetched = [...read('core/CMakeLists.txt').matchAll(/FetchContent_Declare\(\s*(\S+)\s+URL \S+\/v([\d.]+)\.tar\.gz/g)].map(([, name, version]) => `${name} ${version}`);
    expect(fetched).toEqual([`nlohmann_json ${NLOHMANN_JSON_VERSION}`]);
    expect(read('CMakeLists.txt')).not.toContain('FetchContent');
  });

  it('match the packages that CMake links', () => {
    const found = [...read('CMakeLists.txt').matchAll(/find_package\((\S+)/g)].map(([, name]) => name);
    expect(found).toEqual(['libobs', 'obs-frontend-api', 'Qt6']);
  });

  it('match the files under third_party/', () => {
    const entries = readdirSync(join(repo, 'third_party')).filter((name) => !name.startsWith('.'));
    expect(entries.toSorted()).toEqual(['nlohmann_json', 'obs-browser', 'obs-websocket-api.h', 'react-spectrum']);
    expect(read('third_party/obs-browser/browser-panel.hpp')).toContain(OBS_BROWSER_COMMIT);
  });

  it('match the installed react-aria (NOTICE.txt is copied from its git tag)', () => {
    const components = installedPackageDir('react-aria-components', join(repo, 'ui'));
    expect(packageNotice(installedPackageDir('react-aria', components)).version).toBe(REACT_ARIA_NOTICE_VERSION);
  });

  it('all carry a text', () => {
    expect(supplements().filter(({ text }) => text.length < 500)).toEqual([]);
  });
});
