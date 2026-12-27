import type { Notice } from './notice.ts';

const RULE = '='.repeat(80);

const INTRO = `THIRD-PARTY NOTICES

Surface Mapper includes or links to the third-party software and fonts listed
below. Each license text follows the components it applies to. This file does
not cover the license of Surface Mapper itself.`;

const byName = (a: Notice, b: Notice): number => a.name.localeCompare(b.name, 'en') || (a.version ?? '').localeCompare(b.version ?? '', 'en');

const heading = ({ name, version, license, note }: Notice): string => {
  const title = `${[name, version].filter((part) => part !== undefined).join(' ')} (${license})`;
  return note === undefined ? title : `${title}\n${note.replace(/^/gm, '    ')}`;
};

export const renderNotices = (notices: readonly Notice[]): string => {
  const groups = Map.groupBy(notices.toSorted(byName), ({ text }) => text);
  const sections = [...groups].map(([text, covered]) => `${RULE}\n${covered.map(heading).join('\n')}\n${RULE}\n\n${text}`);
  return `${[INTRO, ...sections].join('\n\n')}\n`;
};
