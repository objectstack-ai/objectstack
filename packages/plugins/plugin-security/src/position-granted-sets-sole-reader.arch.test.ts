// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41796, ADR-0168 R1, position half] Nothing outside the catalog's one
 * function reads a position's `permissionSets` off its definition to decide
 * what the position grants.
 *
 * Since a customer can adjust an app's position (`position_extension`,
 * ADR-0168 D3.2), the sets a position grants are its definition's as its
 * pair's adjustment changes them — answered by `positionGrantedSets`
 * (`@objectstack/core`, `position-granted-sets.ts`). A reader left on the raw
 * declaration shows, or enforces, something authorization does not.
 *
 * The scan reads every non-test source file of the packages that read the
 * security catalog, and of the registry (`@objectstack/objectql`, whose
 * caller-less reading names a set a position's difference adds, #42002), for
 * the spellings a definition read takes (`definition.permissionSets`,
 * `definition?.permissionSets`, `definition['permissionSets']`,
 * `[POSITION_SETS_KEY]`) and the same spellings off a `position`
 * (`position.permissionSets`, `position?.permissionSets`). Each remaining hit is
 * listed below with the reason it is not a grant reading; a new hit reddens
 * here until it reads through the function or is listed with its reason.
 */

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../../..');
/** The walked roots, each declared for this package's tests in the cross-package input roster. */
const CORE_SRC = resolve(HERE, '../../../core/src');
const REST_SRC = resolve(HERE, '../../../rest/src');
const RUNTIME_SRC = resolve(HERE, '../../../runtime/src');
const METADATA_PROTOCOL_SRC = resolve(HERE, '../../../metadata-protocol/src');
const OBJECTQL_SRC = resolve(HERE, '../../../objectql/src');
const PLUGINS = resolve(HERE, '../..');
const ROOTS = [CORE_SRC, REST_SRC, RUNTIME_SRC, METADATA_PROTOCOL_SRC, OBJECTQL_SRC, PLUGINS];

const DEFINITION_READ = /(?:definition|position)\??\.permissionSets\b|(?:definition|position)\??\[\s*['"]permissionSets['"]\s*\]|\[POSITION_SETS_KEY\]/;

/** Each remaining reader, and why it is not a reading of what a position grants. */
const NOT_A_GRANT_READING: Record<string, string> = {
  'packages/core/src/security/position-granted-sets.ts':
    'the one function itself: the app\'s declaration, before the adjustment is applied',
  'packages/plugins/plugin-security/src/agent-ceiling-grant-refusal.ts':
    'the `position` metadata door judging the declaration being saved; the assignment half reads positionGrantedSets',
  'packages/runtime/src/domains/package-access-census.ts':
    'the package access census door (#41806) listing an outside position\'s own declaration that names an app\'s set, '
    + 'the reference an uninstall breaks; position_extension adjustments are listed from their rows, so the granted '
    + 'answer would count them twice; nothing is enforced from this read',
  'packages/plugins/plugin-security/src/suggested-audience-bindings.ts':
    'the `everyone` audience anchor, which no position_extension adjusts (ADR-0168 D5 row 2)',
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !/\.testkit\.ts$/.test(name)) out.push(path);
  }
  return out;
}

/** Hit lines of `file`, comments left out. */
function hits(file: string): string[] {
  return readFileSync(file, 'utf8').split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
    .filter((line) => DEFINITION_READ.test(line));
}

describe('ADR-0168 R1 — a position\'s granted sets are read through positionGrantedSets only', () => {
  const found = new Map<string, string[]>();
  for (const dir of ROOTS) {
    for (const file of sourceFiles(dir)) {
      const lines = hits(file);
      if (lines.length > 0) found.set(relative(REPO, file).split('\\').join('/'), lines);
    }
  }

  it('every definition read of `permissionSets` is listed with its reason', () => {
    const unlisted = [...found.keys()].filter((f) => !(f in NOT_A_GRANT_READING));
    expect(unlisted, 'read the position through positionGrantedSets (@objectstack/core), or list the file with why it is not a grant reading')
      .toEqual([]);
  });

  it('every listed reader still reads it (the list shrinks when one moves)', () => {
    expect(Object.keys(NOT_A_GRANT_READING).filter((f) => !found.has(f))).toEqual([]);
  });

  it('the scan sees the readers it must (positive control)', () => {
    expect(found.has('packages/core/src/security/position-granted-sets.ts')).toBe(true);
    expect(DEFINITION_READ.test('const bound = entry.definition?.permissionSets;')).toBe(true);
    expect(DEFINITION_READ.test('if (Array.isArray(position.permissionSets)) anchors.add(position.name);')).toBe(true);
    expect(ROOTS).toContain(OBJECTQL_SRC);
  });
});
