import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packageNotice } from './package-notice.ts';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'notice-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pkg', version: '1.2.3', license: 'MIT' }));
});
afterEach(() => rmSync(dir, { recursive: true }));

describe('packageNotice', () => {
  it.each(['LICENSE', 'license.md', 'LICENCE.txt', 'COPYING'])('reads %s', (file) => {
    writeFileSync(join(dir, file), 'licence text\r\n');
    expect(packageNotice(dir)).toEqual({ name: 'pkg', version: '1.2.3', license: 'MIT', text: 'licence text' });
  });

  it('keeps NOTICE and every licence file', () => {
    writeFileSync(join(dir, 'LICENSE'), 'licence text');
    writeFileSync(join(dir, 'NOTICE'), 'notice text');
    expect(packageNotice(dir).text).toBe('licence text\n\nnotice text');
  });

  it('rejects a package without a licence file', () => {
    writeFileSync(join(dir, 'NOTICE'), 'notice text');
    mkdirSync(join(dir, 'licenses'));
    expect(() => packageNotice(dir)).toThrow('pkg@1.2.3');
  });

  it('rejects a package that does not declare its licence', () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pkg', version: '1.2.3' }));
    writeFileSync(join(dir, 'LICENSE'), 'licence text');
    expect(() => packageNotice(dir)).toThrow('pkg@1.2.3');
  });
});
