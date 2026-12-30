// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { bundledScriptHeader, bundledScriptOrigin } from './bundled-script';

describe('the first line of a script that `os push` made', () => {
  it.each([
    { file: 'logic/rules.ts', name: 'checkDays' },
    { file: 'logic/shared/a. b/x.v2.ts', name: '$ünder_1' },
  ])('names $name in $file, and reads back', (origin) => {
    const line = bundledScriptHeader(origin);
    expect(line).toMatch(/^\/\/ [^\n]+$/);
    expect(bundledScriptOrigin(`${line}\nreturn 1;`)).toEqual(origin);
  });

  it.each(['\n', '\r', '\r\n', '\u2028', '\u2029'])('stays one line for a name or a file that holds %j', (end) => {
    const line = bundledScriptHeader({ file: `logic/a${end}steal();.ts`, name: `x${end}steal();` });
    expect(line).toMatch(/^\/\/ [^\r\n\u2028\u2029]+$/);
  });

  it('is read at the start of the script only, and off text only', () => {
    const line = bundledScriptHeader({ file: 'logic/rules.ts', name: 'checkDays' });
    for (const source of [`return 1;\n${line}`, '// Made by hand', '', undefined, null, { source: line }]) expect(bundledScriptOrigin(source)).toBeUndefined();
  });
});
