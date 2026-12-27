import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin, Rolldown } from 'vite';
import { fontNotice, isFont } from './fonts.ts';
import type { Notice } from './notice.ts';
import { originOf, type Generator } from './origin.ts';
import { installedPackageDir, packageNotice } from './package-notice.ts';
import { renderNotices } from './render.ts';
import { supplements } from './supplements.ts';

export const NOTICES_FILE = 'THIRD_PARTY_NOTICES.txt';

const toPosix = (path: string): string => path.replaceAll('\\', '/');

const generatorDir = (name: Generator): string => installedPackageDir(name, name === 'rolldown' ? installedPackageDir('vite', import.meta.dirname) : import.meta.dirname);

const noticeOf = (source: string, uiRoot: string): readonly Notice[] => {
  const origin = originOf(source, uiRoot);
  switch (origin.kind) {
    case 'package':
      return [packageNotice(origin.dir)];
    case 'generated':
      return [packageNotice(generatorDir(origin.by))];
    case 'own':
      return isFont(source) ? [fontNotice(source, uiRoot)] : [];
  }
};

const sourcesOf = (output: Rolldown.OutputAsset | Rolldown.OutputChunk, uiRoot: string): readonly string[] =>
  output.type === 'chunk' ? output.moduleIds.map(toPosix) : output.originalFileNames.map((name) => toPosix(resolve(uiRoot, name))).filter((path) => isFont(path) || path.includes('/node_modules/'));

export const collectNotices = (bundle: Rolldown.OutputBundle, uiRoot: string): readonly Notice[] => {
  const sources = Object.values(bundle).flatMap((output) => sourcesOf(output, uiRoot));
  const found = sources.flatMap((source) => noticeOf(source, uiRoot));
  return [...new Map([...found, ...supplements()].map((notice) => [`${notice.name}@${notice.version ?? ''}`, notice])).values()];
};

// Throws instead of leaving something out: a build without complete notices must not be distributed.
export const thirdPartyNotices = (): Plugin => ({
  name: 'third-party-notices',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const uiRoot = toPosix(realpathSync(this.environment.config.root));
    this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: renderNotices(collectNotices(bundle, uiRoot)) });
  },
});
