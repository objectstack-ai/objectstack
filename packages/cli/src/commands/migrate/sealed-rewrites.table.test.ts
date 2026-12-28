// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every `os migrate` command, and a sealed row (`lifecycle.seal`, ADR-0154 D7).
 *
 * A command that rewrites rows of an app's objects must amend a sealed row
 * before it rewrites it, or refuse it. A new command file fails here until it
 * is listed: with the seam it rewrites through, or with the reason it needs
 * none.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The one way through the seal per kind of write, and the commands that take it. */
const THROUGH_THE_SEAL: Record<string, readonly string[]> = {
  /** Writes through the engine, which settles more columns than the command sends. */
  runWithSealedObjects: [
    'files-to-references', 'option-codes', 'recompute-base-quantities', 'recompute-home-amounts', 'record-currency-codes',
    'stored-expressions', 'summary-nulls', 'text-scalars', 'unit-codes',
  ],
  /** Writes exactly its patch, through the driver. */
  cleanWithSealedObjects: ['blank-multi-values', 'blank-single-values'],
  /** Rewrites the audit ledger's own copies. */
  composeRedactionSeal: ['audit-key-material', 'audit-mail-bodies', 'audit-metadata-bodies', 'audit-side-copies'],
};

const NO_RECORD = 'rewrites no record';
const PLATFORM_TABLE = 'writes platform tables that declare no seal';
/** Every other command, and why no sealed row is at stake. */
const NEEDS_NONE: Record<string, string> = {
  index: 'the topic, no command of its own',
  'account-issuer': NO_RECORD,
  duplicates: NO_RECORD,
  plan: NO_RECORD,
  'record-depth': NO_RECORD,
  'stored-forms': NO_RECORD,
  'unmapped-columns': NO_RECORD,
  'value-shapes': NO_RECORD,
  'activity-changed-fields': PLATFORM_TABLE,
  'comment-parent-pair': PLATFORM_TABLE,
  'comment-participants': PLATFORM_TABLE,
  'comment-reactions': PLATFORM_TABLE,
  'list-preferences': PLATFORM_TABLE,
  meta: PLATFORM_TABLE,
  'packageless-overlays': PLATFORM_TABLE,
  protocol: PLATFORM_TABLE,
  'recorded-by': PLATFORM_TABLE,
  resume: PLATFORM_TABLE,
  'security-catalog-overlays': PLATFORM_TABLE,
  apply: 'converts how a column is stored: measured on PostgreSQL, a sealed value reads back the same',
  'multi-value-columns': 'converts how a column is stored: measured on PostgreSQL, a sealed value reads back the same',
  'organization-ownership': 'upgrades a 17.x database, which holds no seal',
  'stored-references/bind': PLATFORM_TABLE,
  'stored-references/index': NO_RECORD,
};

/** [#46314] Rewrites a sealed row with no amendment today. ⛔ Not a place for a new command: this list only gets shorter. */
const OPEN_GAPS: Record<string, string> = {
  'owning-companies': 'fills a company column that was sealed empty; a row sealed before the column existed is not affected',
};

const commands = readdirSync(HERE, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split('\\').join('/'))
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('.d.ts'))
  .map((file) => file.slice(0, -'.ts'.length));

describe('every os migrate command and a sealed row', () => {
  it('lists each command once: a new one is added here with its seam, or with why it needs none', () => {
    const listed = [...Object.values(THROUGH_THE_SEAL).flat(), ...Object.keys(NEEDS_NONE), ...Object.keys(OPEN_GAPS)];
    expect(listed.sort()).toEqual(commands.sort());
    expect(Object.keys(OPEN_GAPS)).toEqual(['owning-companies']);
  });

  it.each(Object.entries(THROUGH_THE_SEAL).flatMap(([seam, names]) => names.map((name) => [name, seam])))(
    '%s rewrites through %s',
    (name, seam) => {
      expect(readFileSync(join(HERE, `${name}.ts`), 'utf8')).toMatch(new RegExp(`\\b${seam}(<[^(]*>)?\\(`));
    },
  );
});
