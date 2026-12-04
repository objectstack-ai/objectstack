// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from 18` names each own field row beside Modify All that
 * protocol 19 narrows, and no longer says every field read is kept (#38924).
 *
 * ## The defect these pin
 *
 * Up to protocol 18 Modify All voted read and edit on every field of its
 * object OVER the set's own field rows, so a set with View All + Modify All on
 * `contact` and its own `'contact.salary': { readable: false }` row read and
 * edited `salary`. From 19 the chain writes `viewAllFields: true` beside the
 * bit, and an own row beats it: the field is hidden from the set's holders.
 * The dry run said the addition kept the set's field reads and named no entry,
 * so the upgrade took the field away behind a green validate and build.
 *
 * Pinned through the public door, `MigrateMeta.run`, in process (no process is
 * spawned and no kernel is booted, so this file sits in the `unit` tier by
 * behaviour):
 * - the fixture set is named with its row, its protocol-19 answer and the
 *   choice, and the "field reads are kept" wording is absent;
 * - the control, a set with View All only and no field row of its own, keeps
 *   its plain edit line and is not named;
 * - `--json` carries the list under one new key, present only when non-empty,
 *   and the payload's other keys are exactly what they were.
 *
 * ⛔ No major is hard-coded: the range is read off the conversion's own
 * `toMajor`, so the file stays true for as long as the chain carries it.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { ALL_CONVERSIONS } from '@objectstack/spec';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import MigrateMeta from '../src/commands/migrate/meta.js';
import { ownFieldRowNarrowingSites } from '../src/utils/own-field-row-narrowing.js';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

const CONVERSION_ID = 'permission-view-all-fields-beside-record-bypass';
const MAJOR = ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID)!.toMajor;
const FROM = String(MAJOR - 1);

const OBJECTS = `
  objects: [
    { name: 'contact', label: 'Contact', fields: { name: { type: 'text', label: 'Name' }, salary: { type: 'currency', label: 'Salary' } } },
    { name: 'account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } },
  ],`;

/** The control alone: View All on `account`, no field row of its own. */
const CONTROL_SET = `
    { name: 'auditor', label: 'Auditor', objects: { account: { allowRead: true, viewAllRecords: true } } },`;

/** The card's fixture: View All + Modify All on `contact`, and its own row hiding `salary`. */
const FIXTURE_SET = `
    {
      name: 'hr_manager', label: 'HR Manager',
      objects: { contact: { allowRead: true, allowEdit: true, viewAllRecords: true, modifyAllRecords: true } },
      fields: { 'contact.salary': { readable: false } },
    },`;

const config = (id: string, sets: string) => `
export default {
  manifest: { id: 'com.example.${id}', name: 'Own Row', version: '1.0.0', type: 'app' },${OBJECTS}
  permissions: [${sets}
  ],
};
`;

/** Every member a replay's payload carried before this change, in order. */
const REPLAY_KEYS = [
  'from', 'to', 'protocolVersion', 'applied', 'todos', 'absentTodos',
  'specChanges', 'schemaValid', 'dataMigrations', 'duration',
];

let dir: string;

async function runMeta(app: 'fixture' | 'control', flags: string[]): Promise<string> {
  const out: string[] = [];
  const priorExitCode = process.exitCode;
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    out.push(String(chunk));
    const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
    done?.();
    return true;
  }) as never);
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await MigrateMeta.run([join(dir, app, 'objectstack.config.ts'), '--from', FROM, ...flags], { root: CLI_ROOT });
  } finally {
    write.mockRestore();
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    process.exitCode = priorExitCode;
  }
  return stripVTControlCharacters(out.join('\n'));
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-migrate-own-row-'));
  mkdirSync(join(dir, 'fixture'));
  mkdirSync(join(dir, 'control'));
  writeFileSync(join(dir, 'fixture', 'objectstack.config.ts'), config('own-row-fixture', FIXTURE_SET + CONTROL_SET));
  writeFileSync(join(dir, 'control', 'objectstack.config.ts'), config('own-row-control', CONTROL_SET));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('os migrate meta --from 18 — the own field rows beside Modify All protocol 19 narrows (#38924)', () => {
  it('names the fixture set, its row and its protocol-19 answer, and says no more that field reads are kept', async () => {
    const text = await runMeta('fixture', []);

    expect(text).toContain("permission set 'hr_manager' (permissions[0]), objects entry 'contact', field row 'contact.salary'");
    expect(text).toContain('protocol 18: read and edit');
    expect(text).toContain('protocol 19: hidden, no read and no edit');
    expect(text).toMatch(/choice: to keep the protocol-18 read and edit, .*otherwise accept the narrowing\./);
    expect(text).not.toContain('so their field reads are kept');
    // The protocol-18 answer names the releases it describes, and the step-19 manual change
    // carries the note for a source last run on an earlier 18.x (`--from` names a major only).
    expect(text).toContain('the protocol-18 answer is 18.3.0 to 18.6.0\'s');
    expect(text).toContain('protocol 18: read and edit on 18.3.0 to 18.6.0');
    expect(text).toContain('from 18.3.0 to 18.5.0 View All also read a field over the set\'s own `readable: false` row');
    expect(text).toContain('before 18.3.0 neither bit cast a field vote');
    // The control set rides in the same stack and is not named.
    expect(text).not.toContain("permission set 'auditor'");
  }, 60_000);

  it('the control (View All only, no field row of its own) keeps its plain edit line and names nothing', async () => {
    const text = await runMeta('control', []);

    expect(text).toContain(
      `permissions[0].objects.account.viewAllFields: viewAllFields absent beside viewAllRecords: true (the bit voted on every field) → true (${CONVERSION_ID})`,
    );
    expect(text).not.toContain('own field row(s) beside Modify All');
  }, 60_000);

  it('reads each package body of an assembled stack under its own prefix, as the chain reports its edits', () => {
    const set = {
      name: 'hr_manager',
      objects: { contact: { allowRead: true, allowEdit: true, modifyAllRecords: true } },
      fields: { 'contact.salary': { readable: false } },
    };
    const sites = ownFieldRowNarrowingSites({ packages: [{ manifest: { permissions: [set] } }] }, MAJOR - 1, MAJOR);
    expect(sites.map((s) => [s.at, s.set, s.field, s.protocol19])).toEqual([
      ['packages[0].manifest.permissions[0]', 'hr_manager', 'contact.salary', 'hidden'],
    ]);
    // A run that does not cross into the conversion's major names nothing.
    expect(ownFieldRowNarrowingSites({ permissions: [set] }, MAJOR, MAJOR)).toEqual([]);
  });

  it('--json carries the list under `ownFieldRowNarrowing` only when non-empty; every other key is unchanged', async () => {
    const withRows = JSON.parse(await runMeta('fixture', ['--json']));
    const without = JSON.parse(await runMeta('control', ['--json']));

    expect(Object.keys(without)).toEqual(REPLAY_KEYS);
    expect(Object.keys(withRows)).toEqual([...REPLAY_KEYS.slice(0, 6), 'ownFieldRowNarrowing', ...REPLAY_KEYS.slice(6)]);
    expect(withRows.ownFieldRowNarrowing).toEqual([
      {
        set: 'hr_manager',
        at: 'permissions[0]',
        object: 'contact',
        field: 'contact.salary',
        protocol18: 'read-and-edit',
        protocol19: 'hidden',
        choice: expect.stringMatching(/otherwise accept the narrowing\.$/),
      },
    ]);
  }, 60_000);
});
