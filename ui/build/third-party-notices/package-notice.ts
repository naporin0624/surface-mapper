import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Notice } from './notice.ts';

type Manifest = { readonly name: string; readonly version: string; readonly license?: string };

const LICENSE_FILE = /^(licen[sc]e|copying)/i;
const NOTICE_FILE = /^notice/i;

export const readText = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim();

export const installedPackageDir = (name: string, from: string): string => {
  const lookup = createRequire(join(from, 'package.json')).resolve.paths(name) ?? [];
  const dir = lookup.map((nodeModules) => join(nodeModules, name)).find((path) => existsSync(path));
  if (dir === undefined) throw new Error(`third-party-notices: ${name} is not installed for ${from}`);
  return realpathSync(dir);
};

export const packageNotice = (dir: string): Notice => {
  const { name, version, license } = JSON.parse(readText(join(dir, 'package.json'))) as Manifest;
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .toSorted();
  const licenses = files.filter((file) => LICENSE_FILE.test(file));
  if (license === undefined || licenses.length === 0) throw new Error(`third-party-notices: ${name}@${version} is bundled but ships no license; add its text before distributing it`);
  const texts = [...licenses, ...files.filter((file) => NOTICE_FILE.test(file))].map((file) => readText(join(dir, file)));
  return { name, version, license, text: texts.join('\n\n') };
};
