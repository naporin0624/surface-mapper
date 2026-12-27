import type { Notice } from './notice.ts';
import { readText } from './package-notice.ts';

const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/i;

export const isFont = (path: string): boolean => FONT_FILE.test(path);

export const fontNotice = (path: string, uiRoot: string): Notice => {
  const dir = `${uiRoot}/src/assets/fonts`;
  if (!path.startsWith(`${dir}/line-seed-jp-`)) throw new Error(`third-party-notices: no license is recorded for the font ${path}`);
  return { name: 'LINE Seed JP', license: 'OFL-1.1', note: 'https://seed.line.me/', text: readText(`${dir}/OFL.txt`) };
};
