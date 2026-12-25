// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findRepeatedCode } from './repeated-code.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The findings over an app of these files, all of them loaded. */
function findingsOf(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'os-repeated-'));
  dirs.push(root);
  const loaded = Object.entries(files).map(([name, text]) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  });
  return findRepeatedCode(join(root, 'objectstack.config.ts'), loaded);
}

const refuse = (indent = '') =>
  [
    'const refuse = (code: string, message: string) => {',
    '  const error = new Error(message) as Error & { code?: string };',
    '  error.code = code;',
    '  error.status = 409;',
    '  error.name = "Refusal";',
    '  throw error;',
    '};',
  ].map((line) => indent + line).join('\n');

describe('findRepeatedCode', () => {
  it('reports a function pasted into three files once, with every place', () => {
    const hook = (name: string) => `export const ${name} = async (ctx: any) => {\n${refuse('  ')}\n  if (ctx.input.${name}) refuse('${name}', '${name}');\n};\n`;
    const found = findingsOf({ 'src/a.hook.ts': hook('a'), 'src/b.hook.ts': hook('b'), 'src/c.hook.ts': `\n\n${hook('c')}` });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      severity: 'suggestion',
      rule: 'repeated-code',
      message: 'the same 6 lines of code are in 3 places: src/a.hook.ts:2, src/b.hook.ts:2, src/c.hook.ts:4',
      places: ['src/a.hook.ts:2', 'src/b.hook.ts:2', 'src/c.hook.ts:4'],
    });
  });

  it('names three places and counts the others, the largest block first', () => {
    const small = ['one();', 'two();', 'three();', 'four();', 'five();'].join('\n');
    const files = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`src/${n}.ts`, `function f() {\n${refuse()}\n}\n`]));
    const found = findingsOf({ ...files, 'src/8.ts': `function f() {\n${small}\n}`, 'src/9.ts': `function f() {\n${small}\n}` });
    expect(found.map(({ places }) => places.length)).toEqual([5, 2]);
    expect(found[0].message).toMatch(/ in 5 places: src\/1\.ts:2, src\/2\.ts:2, src\/3\.ts:2 and 2 more$/);
  });

  it('sees through layout and comments', () => {
    const other = refuse('      ').replace('  error.status', '  // why\n\n  error.status');
    expect(findingsOf({ 'src/a.ts': `function f() {\n${refuse()}\n}`, 'src/b.ts': `function g() {\n${other}\n}` })).toHaveLength(1);
  });

  it('counts copies that follow each other in one file, and none twice', () => {
    const block = ['a = 1;', 'a = 1;', 'a = 1;', 'a = 1;', 'a = 1;'].join('\n');
    const [found, ...others] = findingsOf({ 'src/a.ts': `function f() {\n${block}\n${block}\n}` });
    expect(found.places).toEqual(['src/a.ts:2', 'src/a.ts:7']);
    expect(others).toEqual([]);
  });

  it.each<[string, Record<string, string>]>([
    ['four equal lines', Object.fromEntries(['a', 'b'].map((n) => [`src/${n}.ts`, 'function f() {\none();\ntwo();\nthree();\nfour();\n}']))],
    ['definitions that look alike', Object.fromEntries(['a', 'b'].map((n) => [`src/${n}.view.ts`, 'export default {\ntype: "list",\ncolumns: [\n"name",\n"status",\n"owner",\n"amount",\n],\nsort: "name",\n};']))],
    ['equal imports', Object.fromEntries(['a', 'b'].map((n) => [`src/${n}.ts`, 'import {\n  a,\n  b,\n  c,\n  d,\n  e,\n} from "./x.js";']))],
    ['a file outside src/', Object.fromEntries(['a', 'b'].map((n) => [`scripts/${n}.ts`, `function f() {\n${refuse()}\n}`]))],
  ])('says nothing of %s', (_case, files) => {
    expect(findingsOf(files)).toEqual([]);
  });
});
