export type Generator = '@pandacss/dev' | 'rolldown' | 'vite';

export type Origin = { readonly kind: 'own' } | { readonly kind: 'package'; readonly dir: string } | { readonly kind: 'generated'; readonly by: Generator };

const PACKAGE_DIR = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/;

export const originOf = (moduleId: string, uiRoot: string): Origin => {
  const path = moduleId.replace(/^\0/, '').replace(/\?.*$/, '');
  const dir = PACKAGE_DIR.exec(path)?.[0];
  if (dir !== undefined) return { kind: 'package', dir };
  if (path.startsWith(`${uiRoot}/styled-system/`)) return { kind: 'generated', by: '@pandacss/dev' };
  if (path.startsWith('rolldown/')) return { kind: 'generated', by: 'rolldown' };
  if (path.startsWith('vite/')) return { kind: 'generated', by: 'vite' };
  // the stub Vite puts in place of a Node.js built-in holds no third-party code
  if (path.startsWith(`${uiRoot}/`) || path.startsWith('__vite-browser-external')) return { kind: 'own' };
  throw new Error(`third-party-notices: cannot tell whose code this module is: ${path}`);
};
