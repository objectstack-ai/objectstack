// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] Every place that creates a record says which company the record
 * gets.
 *
 * The engine's insert stamps the company (`owning-company-stamp.ts`, objectql):
 * the one the write names, its source document's, its master's, for a system
 * write the triggering record's (`triggering-record.ts`), its owner's. A place
 * that creates records therefore needs nothing of its own, but one that starts
 * an automation of an app has to say which record it runs for, and one that
 * writes for nobody has to say so. This pin holds the list of the places, over
 * every production source under `packages/`, and a new one is red until it is
 * added here with the source of its records' company.
 *
 * ## What is a place
 *
 * A call of `insert`, `insertMany`, `createData`, `createManyData` or
 * `insertManyData`. Left out, because no record they create has a company:
 *
 *  - a call whose object is a platform object by its name, written as a literal
 *    (`'sys_…'`) or as a constant that holds one: a platform object has no
 *    `owning_company_id`;
 *  - `packages/drivers/` and `packages/lint/` ({@link NOT_A_DOOR}).
 *
 * It reads source text with the comments blanked, not the flow of values.
 * ⛔ Not seen: a write that hands a row to a driver's own `create`. That is the
 * engine, and the recycle bin's restore, which puts back the row it stored.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The one code/prose separator, typed by its `.d.mts` sibling.
import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** …/packages/core/src/security → repo root */
const REPO_ROOT = resolve(HERE, '../../../..');
/** The same budget as the sibling scan pins in this directory. */
const SCAN_TIMEOUT_MS = 60_000;

/** Trees with no door in them: storage beneath the engine's insert, and rule texts that quote a call. */
const NOT_A_DOOR = ['packages/drivers/', 'packages/lint/'] as const;

/** Where the company of the records a place creates comes from, beside a company the row itself names. */
const SOURCES = {
  engine: 'the insert that stamps, and what stands directly in front of it',
  caller: "the context it is handed: a person's or an API caller's own create, so source document, master, owner",
  automation: 'the system context of an app\'s flow or hook, which carries the triggering record; then the owner',
  seed: 'a sample row: what the row names, its source document, its master, its owner; there is no triggering record',
  platform: 'creates rows of objects the platform fills by itself, which have no company',
} as const;

type Doors = Readonly<Record<string, readonly [calls: number, source: keyof typeof SOURCES, what: string]>>;

const DOORS: Doors = {
  'packages/cli/src/commands/serve.ts': [1, 'platform', "the datasource admin's store of connection secrets"],
  'packages/cli/src/utils/sealed-view.ts': [1, 'platform', "what an `os migrate` rewrite of sealed rows creates beside them: the file rows (`sys_file`) of `files-to-references`, the audit rows (`sys_audit_log`) of the two recompute commands"],
  'packages/core/src/utils/import-documents.ts': [3, 'caller', "an import of documents with their lines, under the context of the person who imports; a line takes its head's company"],
  'packages/core/src/utils/import-runner.ts': [5, 'caller', 'an import of rows, under the context of the person who imports; a row may name a company by its column'],
  'packages/mcp/src/stdio-data-bridge.ts': [1, 'caller', 'the `create_record` tool of a local MCP server, as the person it is signed in as'],
  'packages/metadata-protocol/src/protocol-batch-data.ts': [6, 'caller', '`batchData`, `createManyData` and `insertManyData`, under the context of the request'],
  'packages/metadata-protocol/src/protocol-data-crud.ts': [1, 'caller', '`createData`, under the context of the request'],
  'packages/metadata-protocol/src/protocol-data-writes.ts': [2, 'caller', 'the rows of a cross-object batch, under the context of the request'],
  'packages/metadata-protocol/src/seed-loader.ts': [5, 'seed', "an app's sample rows, at install and at a replay; loaded before the organization has a company, a row that names none stays empty"],
  'packages/metadata-protocol/src/sys-metadata-repository.ts': [1, 'platform', 'the history of a metadata item'],
  'packages/metadata/src/loaders/database-loader.ts': [1, 'platform', 'a metadata item'],
  'packages/objectql/src/engine-insert.ts': [2, 'engine', '`insertMany`, under the context of the write; and the cursor of a round-robin assignment, a platform row with no company'],
  'packages/objectql/src/engine-object-repository.ts': [2, 'engine', "`ctx.api.object(x).insert` and its `create`: the context the api was derived for, an app's hook's with the record that fired it"],
  'packages/objectql/src/engine.ts': [2, 'engine', 'two members lent to the facets, which call the insert itself'],
  'packages/plugins/plugin-auth/src/directory-door.ts': [2, 'platform', "a directory sync's own rows in `sys_verification`: the turn and the count of undecided changes"],
  'packages/plugins/plugin-auth/src/directory-remembered-ids.ts': [1, 'platform', 'the record of a removed sign-in and the mark of an owed list, rows in `sys_verification`'],
  'packages/plugins/plugin-auth/src/ensure-default-organization.ts': [1, 'platform', 'the default organization, its member and its grants'],
  'packages/plugins/plugin-auth/src/objectql-adapter.ts': [3, 'platform', 'the rows of the sign-in library: users, sessions, organizations'],
  'packages/plugins/plugin-email/src/email-plugin.ts': [1, 'platform', 'the log of sent mail'],
  'packages/plugins/plugin-email/src/email-service.ts': [2, 'platform', 'the log of sent mail, through the member above'],
  'packages/plugins/plugin-security/src/auto-org-admin-grant.ts': [1, 'platform', "an organization administrator's grants"],
  'packages/plugins/plugin-security/src/bootstrap-platform-admin.ts': [1, 'platform', "the first administrator's grants"],
  'packages/rest/src/batch-routes.ts': [2, 'caller', 'the batch routes'],
  'packages/rest/src/crud-routes.ts': [1, 'caller', '`POST /data/:object`'],
  'packages/rest/src/data-action-routes.ts': [1, 'platform', 'the import job row; the rows it imports go through the import runner'],
  'packages/rest/src/form-routes.ts': [1, 'caller', "a public form's record: a guest names no company and has none, so its source document's or its master's"],
  'packages/runtime/src/action-execution.ts': [3, 'caller', "an action's `engine.insert`, which is the acting person's own create, and `create_record` over MCP"],
  'packages/runtime/src/app-plugin.ts': [2, 'seed', "an app's sample rows, where no metadata service loads them"],
  'packages/runtime/src/sandbox/body-runner.ts': [1, 'automation', "`ctx.api` inside a body: a hook's with the record that fired it, an action's as the person who acts; a job runs for no record, so the owner"],
  'packages/services/service-automation/src/builtin/create-record-list.ts': [3, 'automation', 'a `create_record` step that creates a list'],
  'packages/services/service-automation/src/builtin/crud-nodes.ts': [1, 'automation', 'a `create_record` step; as the person who started the run where the flow does not run as the system'],
  'packages/services/service-automation/src/sync-organization-wall.ts': [1, 'platform', "a connector's pull, which writes `managedBy: 'synced'` objects alone; those have no company column either"],
  'packages/services/service-messaging/src/inbox-channel.ts': [2, 'platform', 'a notice and its receipt'],
  'packages/services/service-messaging/src/memory-http-outbox.ts': [2, 'platform', 'queued deliveries, in memory'],
  'packages/services/service-messaging/src/sql-http-outbox.ts': [3, 'platform', 'queued deliveries'],
  'packages/services/service-messaging/src/sql-outbox.ts': [1, 'platform', 'queued notices'],
  'packages/services/service-settings/src/settings-service-plugin.ts': [1, 'platform', 'a saved setting'],
  'packages/services/service-settings/src/settings-service.ts': [2, 'platform', 'a saved setting'],
  'packages/verify/src/handle.ts': [2, 'caller', "an app's own test, as the person it names, or as the system with no record: then the owner"],
  'packages/verify/src/unique-scope.ts': [1, 'caller', 'a test of a unique rule, as the person it writes as'],
};

const CREATE_CALL = /[\w\])!?]\s*\??\.\s*(?:insert|insertMany|createData|createManyData|insertManyData)!?\s*(?:<[^()]*>)?\s*(?:\?\.)?\(\s*/g;
const CONSTANT = /\bconst\s+([A-Z][A-Z0-9_]*)\b[^=\n]*=\s*['"]([a-z]\w*)['"]/g;

/** The object names a source's constants hold. */
function constantsOf(source: string): Map<string, string> {
  return new Map([...source.matchAll(CONSTANT)].map(([, name, value]) => [name!, value!]));
}

/** How many places in `source` (comments blanked) create a record that may have a company. */
function doorsIn(source: string, shared: ReadonlyMap<string, string> = new Map()): number {
  const own = constantsOf(source);
  return [...source.matchAll(CREATE_CALL)].filter((call) => {
    const argument = source.slice(call.index + call[0].length).match(/^(?:['"`](\w+)['"`]|\{\s*object:\s*(\w+)|(\w+))/);
    const name = argument?.[2] ?? argument?.[3] ?? '';
    return !(argument?.[1] ?? own.get(name) ?? shared.get(name) ?? '').startsWith('sys_');
  }).length;
}

/** The places that differ from the list, each in one line. */
function unlisted(found: ReadonlyMap<string, number>, doors: Doors): string[] {
  return [...new Set([...found.keys(), ...Object.keys(doors)])].sort().flatMap((file) => {
    const calls = found.get(file) ?? 0;
    const listed = doors[file]?.[0] ?? 0;
    return calls === listed ? [] : [`${file}: ${calls} place(s) that create a record, ${listed} listed`];
  });
}

function sourcesMatching(...patterns: string[]): Array<[file: string, source: string]> {
  const files = execFileSync('git', [
    'grep', '-lE', '--untracked', ...patterns.flatMap((p) => ['-e', p]), '--', ':(glob)packages/**/src/**/*.ts',
  ], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean);
  return files
    .filter((file) => !/\.(?:d|test|spec|bench|testkit|test-support)\.ts$/.test(file) && !/\/(?:__tests__|__fixtures__)\//.test(file))
    .filter((file) => !NOT_A_DOOR.some((tree) => file.startsWith(tree)))
    .map((file) => [file, maskComments(readFileSync(join(REPO_ROOT, file), 'utf8'))]);
}

describe('[ADR-0117] the places that create a record', () => {
  it('are all on the list, each with the source of its records\' company', () => {
    const shared = new Map(sourcesMatching("const [A-Z][A-Z0-9_]*.*= *['\"]sys_").flatMap(([, source]) => [...constantsOf(source)]));
    const found = new Map(sourcesMatching('\\b(insert|insertMany|createData|createManyData|insertManyData)\\b')
      .map(([file, source]) => [file, doorsIn(source, shared)] as const)
      .filter(([, calls]) => calls > 0));
    expect(found.size).toBeGreaterThan(20);
    expect(
      unlisted(found, DOORS),
      'A place that creates a record is not on the list, or a listed one is gone. Say in DOORS where the company of its '
      + 'records comes from (SOURCES). One that runs a flow or a hook of an app as the system hands its context the record '
      + 'it runs for (`withTriggeringRecord`).',
    ).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it('a new place is reported until it is listed; a platform object\'s is none', () => {
    const door = "const T = 'sys_thing';\nawait engine.insert(T, row); await engine.insert('sys_other', row);\nawait engine\n  .insertMany(objectName, rows, { context });";
    const found = new Map([['packages/x/src/new-door.ts', doorsIn(door)]]);
    expect(unlisted(found, {})).toEqual(['packages/x/src/new-door.ts: 1 place(s) that create a record, 0 listed']);
    expect(unlisted(found, { 'packages/x/src/new-door.ts': [1, 'caller', ''] })).toEqual([]);
    expect(doorsIn('await ql.insert?.({ object: SHARED, data })', new Map([['SHARED', 'sys_shared']]))).toBe(0);
    expect(doorsIn('await p.createData({ object: SHARED, data })')).toBe(1);
  });
});
