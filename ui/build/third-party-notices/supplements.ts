import { join, resolve } from 'node:path';
import type { Notice } from './notice.ts';
import { readText } from './package-notice.ts';

export const NLOHMANN_JSON_VERSION = '3.11.3';
export const REACT_ARIA_NOTICE_VERSION = '3.53.1';
export const OBS_BROWSER_COMMIT = 'bdabf8300ecefeb566b81f4a7ff75f8a8e21f62b';

const repo = resolve(import.meta.dirname, '../../..');

const obsVersion = (): string => {
  const spec = JSON.parse(readText(join(repo, 'buildspec.json'))) as { dependencies: { 'obs-studio': { version: string } } };
  return spec.dependencies['obs-studio'].version;
};

const gplParts = (text: string): readonly Notice[] => [
  {
    name: 'OBS Studio (libobs, obs-frontend-api)',
    version: obsVersion(),
    license: 'GPL-2.0-or-later',
    note: 'Copyright (C) Lain Bailey and the OBS Studio contributors\nhttps://github.com/obsproject/obs-studio\nLinked at run time; only code from its headers is compiled in.',
    text,
  },
  {
    name: 'obs-browser (panel/browser-panel.hpp)',
    version: OBS_BROWSER_COMMIT,
    license: 'GPL-2.0',
    note: 'https://github.com/obsproject/obs-browser',
    text,
  },
  {
    name: 'obs-plugintemplate',
    license: 'GPL-2.0-or-later',
    note: 'https://github.com/obsproject/obs-plugintemplate',
    text,
  },
  {
    name: 'obs-websocket-api.h',
    license: 'GPL-2.0-or-later',
    note: 'Copyright (C) 2016-2021 Stephane Lepin <stephane.lepin@gmail.com>\nCopyright (C) 2020-2022 Kyle Manning <tt2468@gmail.com>\nhttps://github.com/obsproject/obs-websocket',
    text,
  },
  {
    name: 'Qt 6 (Core, Widgets)',
    license: 'LGPL-3.0-only OR GPL-2.0-only OR GPL-3.0-only',
    note: 'Copyright (C) The Qt Company Ltd. and other contributors\nhttps://code.qt.io/cgit/qt/qtbase.git\nLinked at run time to the copy that comes with OBS Studio; not included.',
    text,
  },
];

// What the bundler cannot see: the C++ side, and a NOTICE that the npm packages leave out.
export const supplements = (): readonly Notice[] => [
  {
    name: 'nlohmann/json',
    version: NLOHMANN_JSON_VERSION,
    license: 'MIT',
    note: [
      'https://github.com/nlohmann/json',
      'Contains the UTF-8 decoder, Copyright (c) 2008-2009 Björn Hoehrmann (MIT)',
      'Contains the Grisu2 algorithm, Copyright (c) 2009 Florian Loitsch (MIT)',
      'Contains Hedley by Evan Nemerson (CC0-1.0)',
    ].join('\n'),
    text: readText(join(repo, 'third_party/nlohmann_json/LICENSE.MIT')),
  },
  {
    name: 'React Spectrum NOTICE (react-aria, react-stately, @internationalized)',
    version: REACT_ARIA_NOTICE_VERSION,
    license: 'see below',
    note: 'https://github.com/adobe/react-spectrum',
    text: readText(join(repo, 'third_party/react-spectrum/NOTICE.txt')),
  },
  ...gplParts(readText(join(repo, 'LICENSE'))),
];
