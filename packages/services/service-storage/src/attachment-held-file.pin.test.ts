// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `attachment-held-file.ts` is the only module of this package that asks which
 * attachment, or which version of one, names a file. A rule that asks
 * `sys_attachment` by `file_id` on its own forgets the old versions: it deletes
 * a file somebody can still open, or refuses one they may read.
 *
 * A source scan of this package's runtime files fails on such a query anywhere
 * else, and is shown to fail on planted ones.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The one file allowed to ask. */
const DEFINITION = 'attachment-held-file.ts';

/** `engine.find(<object>`, `findOne`, `count` or `aggregate`, up to its object argument. */
const READ_CALL = /\.(?:find|findOne|count|aggregate)\s*\(\s*(['"`]?)([\w$.]+)\1\s*,/g;

/** The text of the call that opens at `from`: up to its closing parenthesis. */
function callText(source: string, from: number): string {
  let depth = 0;
  for (let i = source.indexOf('(', from); i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')' && --depth === 0) return source.slice(from, i + 1);
  }
  return source.slice(from);
}

/**
 * Reads of `sys_attachment` or `sys_attachment_version` whose call names
 * `file_id` in its filter. The object is matched as a literal, or through a
 * constant of the file whose value is one of the two names; the filter key as
 * `file_id`, or through a constant whose value is that.
 */
function readsByFileId(source: string): string[] {
  const constants = new Map([...source.matchAll(/const\s+(\w+)\s*(?::[^=]+)?=\s*['"`]([\w]+)['"`]/g)].map((m) => [m[1], m[2]]));
  constants.set('ATTACHMENT_VERSION_OBJECT', 'sys_attachment_version');
  const hits: string[] = [];
  for (const match of source.matchAll(READ_CALL)) {
    const object = match[1] ? match[2] : constants.get(match[2]);
    if (object !== 'sys_attachment' && object !== 'sys_attachment_version') continue;
    const call = callText(source, match.index);
    const where = call.slice(call.search(/\bwhere\b/));
    const filter = where.slice(0, where.indexOf('}') + 1);
    const keyed = /\bfile_id['"]?\s*:/.test(filter)
      || [...filter.matchAll(/\[\s*(\w+)\s*\]\s*:/g)].some((k) => constants.get(k[1]) === 'file_id');
    if (!keyed) continue;
    const before = source.slice(0, match.index).split('\n');
    if (/^\s*(\/\/|\*)/.test(before[before.length - 1])) continue; // a comment line is not a call
    hits.push(`${before.length}: ${object}`);
  }
  return hits;
}

function runtimeFiles(): string[] {
  return (readdirSync(HERE, { recursive: true }) as string[]).filter(
    (name) => name.endsWith('.ts') && !/\.(test|spec|testkit|d)\.ts$/.test(name) && !name.includes('translations'),
  );
}

describe('"which attachments name this file" has one definition', () => {
  it('no other runtime file of this package queries attachments or their versions by file_id', () => {
    const offenders = runtimeFiles()
      .filter((name) => name !== DEFINITION)
      .flatMap((name) => readsByFileId(readFileSync(join(HERE, name), 'utf8')).map((hit) => `${relative('.', name)}:${hit}`));
    expect(
      offenders,
      'A query of sys_attachment by file_id forgets the old versions. Call a function of attachment-held-file.ts instead.',
    ).toEqual([]);
  });

  it('the scan sees the definition itself, so it is not passing over nothing', () => {
    expect(runtimeFiles()).toContain(DEFINITION);
    expect(readsByFileId(readFileSync(join(HERE, DEFINITION), 'utf8')).length).toBeGreaterThanOrEqual(3);
  });

  it('fails on a planted query, and not on a read by another key', () => {
    const planted = [
      "const OBJECT = 'sys_attachment';",
      "const KEY = 'file_id';",
      "// engine.find('sys_attachment', { where: { file_id: id } }) in a comment is not a call",
      "await engine.find('sys_attachment', { where: { file_id: id }, limit: 1 });",
      'await engine.findOne(OBJECT, {',
      '  fields: [\'id\'],',
      '  where: { [KEY]: { $in: ids } },',
      '});',
      "await engine.count('sys_attachment_version', { where: { file_id: id } });",
      "await engine.find('sys_attachment', { where: { id }, fields: ['file_id'] });",
      "await engine.find('sys_upload_session', { where: { file_id: id } });",
    ].join('\n');
    expect(readsByFileId(planted)).toEqual(['4: sys_attachment', '5: sys_attachment', '9: sys_attachment_version']);
  });
});
