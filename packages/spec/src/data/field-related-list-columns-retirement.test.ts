// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A relationship field's `relatedListColumns` RETIRED (#41415, ADR-0049
 * enforce-or-remove; the layout ruling of #41407, 「子表放在哪里属于布局，不应该定义在字段上」,
 * ruling 7732150933 Q4 and the card's correction 7732180845): a related list's
 * columns are the parent's layout — `columns` on the parent's `relatedLists`
 * entry, `tableColumns` on the field group that places a tab-less table, or a
 * list placement's `columns` on the bringing package's object extension.
 *
 * Pinned here:
 *   1. The `retiredKey()` tombstone at every door a field is authored through
 *      (`FieldSchema`, an object's `fields`, an extension's `fields`): the
 *      parse refuses with the prescription, and `tsc` refuses the authoring
 *      site (`@ts-expect-error` below, in a file the package's tsconfig
 *      compiles).
 *   2. The registration: `RETIRED_KEYS_BY_MAJOR[19]`, the D2 conversion wired
 *      into step 19, the D3 semantic entry naming it.
 *   3. The field metadata form offers no input for it.
 *   4. The tree-scoped absence: no doc page and no `@objectstack/lint` rule
 *      text names the key any more (the card's "No doc or lint text
 *      prescribes it"). The conversion paths are pinned beside the entry
 *      (`conversions/entries/19/field-related-list-columns-to-parent.test.ts`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { listRepoWalkFiles } from '../../scripts/lib/repo-walk-testkit';
import { ALL_CONVERSIONS } from '../conversions/registry';
import { MIGRATIONS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../migrations/registry';
import { Field, FieldSchema } from './field.zod';
import { fieldForm } from './field.metadata-form';
import { ObjectExtensionSchema, ObjectSchema } from './object.zod';

const CONVERSION_ID = 'field-related-list-columns-to-parent';
const SEMANTIC_ID = 'field-related-list-columns-retired';
const PRESCRIPTION = /`field\.relatedListColumns` was removed in @objectstack\/spec 19\.1\.0 \(ADR-0049 enforce-or-remove\).*`relatedLists` entry `\{ list, columns \}`.*`tableColumns`.*`place: \[\{ list, columns \}\]`.*`os migrate meta --from 19\.0`/s;

type Issue = { code: string; path: PropertyKey[]; message: string; expected?: string };

const FK = { type: 'lookup', reference: 'acct', relatedListColumns: ['name', 'status'] };

const DOORS: ReadonlyArray<readonly [string, () => { success: boolean; error?: { issues: readonly unknown[] } }, string]> = [
  ['FieldSchema', () => FieldSchema.safeParse(FK), 'relatedListColumns'],
  ['ObjectSchema — an object\'s fields', () => ObjectSchema.safeParse({ name: 'memo', fields: { name: { type: 'text' }, acct: FK } }), 'fields.acct.relatedListColumns'],
  ['ObjectExtensionSchema — an extension\'s fields', () => ObjectExtensionSchema.safeParse({ extend: 'expense', fields: { acct: FK } }), 'fields.acct.relatedListColumns'],
];

describe('relatedListColumns retirement — the tombstone', () => {
  it.each(DOORS)('%s refuses the key at its path, with the prescription', (_label, parse, at) => {
    const r = parse();
    expect(r.success).toBe(false);
    const issue = ((r.error?.issues ?? []) as Issue[]).find((i) => i.expected === 'never');
    expect(issue, JSON.stringify(r.error?.issues)).toBeDefined();
    expect(issue!.code).toBe('invalid_type');
    expect(issue!.path.join('.')).toBe(at);
    expect(issue!.message).toMatch(PRESCRIPTION);
    expect(issue!.message.startsWith('`field.relatedListColumns` was removed')).toBe(true);
    expect(issue!.message).not.toMatch(/#\d/);
  });

  it('CONTROL: the same relationship without the key parses at every door', () => {
    const { relatedListColumns: _gone, ...fk } = FK;
    expect(FieldSchema.safeParse(fk).success).toBe(true);
    expect(ObjectSchema.safeParse({ name: 'memo', fields: { name: { type: 'text' }, acct: fk } }).success).toBe(true);
  });

  it('BOUNDARY: the parent\'s three homes for the columns parse', () => {
    const parent = ObjectSchema.safeParse({
      name: 'acct',
      fields: { name: { type: 'text' } },
      relatedLists: [{ list: 'memo', columns: ['name', 'status'] }, '*'],
      fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'line', tableColumns: ['name'] }],
    });
    expect(parent.success, JSON.stringify(parent.error?.issues)).toBe(true);
    const ext = ObjectExtensionSchema.safeParse({ extend: 'acct', place: [{ list: 'memo', columns: ['name'] }] });
    expect(ext.success, JSON.stringify(ext.error?.issues)).toBe(true);
  });

  it('fails tsc at the authoring site: the input type of `relatedListColumns` is `never`', () => {
    const attempt = () =>
      FieldSchema.parse(
        Field.lookup('acct', {
          // @ts-expect-error — `relatedListColumns` is a retiredKey() tombstone: its input type is `never`.
          relatedListColumns: ['name'],
        }),
      );
    expect(attempt).toThrow(PRESCRIPTION);
  });
});

describe('relatedListColumns retirement — the registration (ADR-0087 D2/D3)', () => {
  it('registers the exact tombstoned key in major 19', () => {
    expect(RETIRED_KEYS_BY_MAJOR[19]).toContain('data/Field:relatedListColumns');
  });

  it('wires the D2 conversion into step 19, retired from the load path, and the D3 entry names it', () => {
    const conversion = ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID);
    expect(conversion?.toMajor).toBe(19);
    expect(conversion?.retiredFromLoadPath).toBe(true);
    expect(MIGRATIONS_BY_MAJOR[19]?.conversionIds).toContain(CONVERSION_ID);
    const semantic = MIGRATIONS_BY_MAJOR[19]?.semantic?.find((s) => s.id === SEMANTIC_ID);
    expect(semantic?.conversionIds).toEqual([CONVERSION_ID]);
    expect(`${semantic?.reason} ${semantic?.acceptanceCriteria}`).not.toMatch(/#\d/);
  });

  it('the field metadata form offers no input for it', () => {
    expect(JSON.stringify(fieldForm)).not.toContain('"relatedListColumns"');
  });
});

// The card's "No doc or lint text prescribes it": a tree-scoped walk over the
// teaching surfaces, never a list of the files known to have named it.
// Excluded, each with its reason: `content/docs/releases/` (release-owned,
// never edited in a code PR) and `content/docs/references/` (generated from
// the schema, where the tombstone prints its own [REMOVED] prescription);
// lint TEST files (they may author the key to pin that no rule reads it).
// Under the declared radius of `scripts/cross-package-test-inputs.mjs`
// (`content/**`, `packages/**/*.ts`). Out of scope by the card: `skills/**`
// (the skills card #41416 follows this one) and `docs/adr/**` (a separate
// governed note).
describe('tree-scoped absence: no doc page and no lint rule text names `relatedListColumns`', () => {
  const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');
  const MENTION = /\brelatedListColumns\b/;
  const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', '.turbo', '.cache', '.source']);
  const skipDir = (name: string) => SKIPPED_DIRS.has(name);
  /** The walked roots — declared in `scripts/cross-package-test-inputs.mjs` under `@objectstack/spec`. */
  const WALK_ROOTS = ['content', 'packages'];

  /** Whether a path below a walked root is a teaching surface this pin judges. */
  const judged = (rel: string): boolean =>
    (rel.startsWith('content/docs/') && /\.(mdx?|json|ya?ml)$/.test(rel)
      && !rel.startsWith('content/docs/releases/') && !rel.startsWith('content/docs/references/'))
    || (rel.startsWith('packages/lint/src/') && /\.m?ts$/.test(rel) && !/\.test\.m?ts$/.test(rel));

  const walk = (mention: RegExp): { judged: number; found: string[] } => {
    let count = 0;
    const found: string[] = [];
    for (const root of WALK_ROOTS) {
      for (const abs of listRepoWalkFiles(path.join(REPO_ROOT, root), { skipDir })) {
        const rel = path.relative(REPO_ROOT, abs).split(path.sep).join('/');
        if (!judged(rel)) continue;
        count += 1;
        if (mention.test(fs.readFileSync(abs, 'utf8'))) found.push(rel);
      }
    }
    return { judged: count, found };
  };

  it('no doc page (minus releases and generated references) and no lint rule source names it', () => {
    expect(walk(MENTION).found).toEqual([]);
  });

  it('CONTROL: the same walk finds a live layout key in both trees', () => {
    const { judged: count, found } = walk(/\brelatedLists\b/);
    expect(count).toBeGreaterThan(100);
    expect(found.some((rel) => rel.startsWith('packages/lint/src/'))).toBe(true);
    expect(found.some((rel) => rel.startsWith('content/docs/'))).toBe(true);
  });
});
