// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#22640] Every door that serves object rows OUTSIDE the data routes asks the
 * spec's one exposure decision: `apiExposureDenialReason` or its boolean face
 * `canServeApiOperation` (`@objectstack/spec/data`, ADR-0049).
 *
 * The data routes (REST, the runtime dispatcher, MCP) ask it per request. Two
 * other doors were each found reading an object's exposure by hand, or not at
 * all, after the data routes were settled: the analytics door (#22634) and
 * the cross-object search (#22640). Each was fixed in its own package and
 * pinned there by behaviour. This file is the ENUMERATION: it names the doors
 * of that family, holds each one to the decision, and goes red when a new
 * door of the same shape appears without being classified here.
 *
 * ## How a door of this family is found, mechanically
 *
 * A data route gets its read admission from the engine middleware, one object
 * per request. A door that sweeps or joins objects beside the one addressed
 * (search, analytics, the related columns of an export, the rows inside a
 * recycle-bin entry) has to decide per object which ones the caller may read, so it asks the `security` service's
 * `canReadObject` itself. That call is the
 * discriminator: every non-test `.ts` source under `packages/` that CALLS
 * `canReadObject` must be classified in {@link CALLERS} below, either as a
 * door (with the file where it asks the exposure decision, and the behaviour
 * pin that holds it) or as something that is not a door (with the reason).
 * An unclassified caller, or a classified file that no longer calls it, turns
 * this red.
 *
 * ⛔ What the discriminator does NOT see, stated rather than discovered later:
 * a door that reads rows without asking `canReadObject` at all, such as one
 * that relies on the engine middleware by passing the caller's context to
 * `find`, or one that reads as the system behind its own token. Read on
 * `origin/main` at cb3bb933, the doors of that kind are the share-link door
 * (`plugin-sharing`, gated by its own opt-in public-sharing policy) and
 * knowledge retrieval (`service-knowledge`). The share-link door is named
 * here, not held. Knowledge retrieval is HELD, by name, in
 * {@link HELD_BY_NAME}: its passages are built under a system context and
 * served to any caller of the knowledge search (the MCP door's
 * `search_knowledge` will be one once it serves the tool), so it asks the exposure decision and the
 * caller's queryable fields per source itself (`knowledge-source-admission.ts`).
 *
 * The scan surface and its prefilter follow
 * `operation-private-keys.pin.test.ts` in this directory: git's authored-file
 * list, never a directory crawl, and `.ts` only, the radius this package
 * declares in the cross-package test-inputs table. That is also why this file
 * is listed in this package's `repo` vitest project.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, it, expect } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
/** …/packages/core/src/security → repo root */
const REPO_ROOT = resolve(HERE, '../../../..');

/** The read-admission method, as data. */
const ADMISSION = 'canReadObject';

/** A CALL of the admission on some receiver: `svc.canReadObject(`, `svc.canReadObject!(`. */
const admissionCall = (): RegExp => new RegExp(`\\.${ADMISSION}!?\\s*\\(`);

/** A CALL of the spec's exposure decision, either face. */
const decisionCall = (): RegExp => /\b(?:apiExposureDenialReason|canServeApiOperation)\s*\(/;

type Classification =
  | {
      kind: 'door';
      /** The door, in words, with the operation it is judged as. */
      door: string;
      operation: 'search' | 'aggregate' | 'export' | 'get';
      /** Where the door asks the exposure decision. */
      decisionSite: string;
      /** The behaviour pin that holds the door to it. */
      pin: string;
    }
  | { kind: 'not-a-door'; reason: string };

/** Every non-test caller of the read admission, classified. */
const CALLERS: Record<string, Classification> = {
  'packages/metadata-protocol/src/protocol-record-reads.ts': {
    kind: 'door',
    door: 'the cross-object search (`GET /search`, `searchAll`)',
    operation: 'search',
    decisionSite: 'packages/metadata-protocol/src/protocol-record-reads.ts',
    pin: 'packages/metadata-protocol/src/protocol.search-api-exposure.test.ts',
  },
  'packages/services/service-analytics/src/plugin.ts': {
    kind: 'door',
    door: 'the analytics door (`AnalyticsService` query and registration)',
    operation: 'aggregate',
    decisionSite: 'packages/services/service-analytics/src/api-exposure-door.ts',
    pin: 'packages/services/service-analytics/src/__tests__/api-exposure-door.test.ts',
  },
  // [#43831] The related columns of the export, `fields=<lookup>.<field>`.
  'packages/rest/src/export-related-columns.ts': {
    kind: 'door',
    door: 'the related columns of the data export (`GET` and `POST /data/:object/export`)',
    operation: 'export',
    // `RestServer.exportDenial`, asked of each object those columns read before any row is.
    decisionSite: 'packages/rest/src/rest-server.ts',
    pin: 'packages/rest/src/export-related-columns-43831.test.ts',
  },
  // The rows of other objects a recycle-bin entry carries.
  'packages/rest/src/recycle-bin-routes.ts': {
    kind: 'door',
    door:
      'the rows of other objects inside a recycle-bin entry, on the listing (`GET /data/:object/recycle-bin`) and the '
      + 'overview (`GET /data/recycle-bin`); the listed object itself is judged as `restore`',
    operation: 'get',
    // `apiAccessDenialFromEnable`, asked of each such object before its row's values are served.
    decisionSite: 'packages/rest/src/rest-server.ts',
    pin: 'packages/rest/src/recycle-bin-routes.test.ts',
  },
  // Which apps a person is offered, asked by `GET /me/apps`.
  'packages/rest/src/app-offer.ts': {
    kind: 'not-a-door',
    reason:
      'the judge of which apps a person is offered (`offeredApps`): it asks the admission of the object a menu entry names '
      + 'only to decide whether that entry leaves the person something to open; the answer is a list of apps they may already '
      + 'enter, and no row and no field of the object is read or served',
  },
  'packages/plugins/plugin-security/src/security-plugin.ts': {
    kind: 'not-a-door',
    reason:
      'the provider: it implements the admission, hands it to its service registration, and asks it itself only to '
      + 'decide whether `describePositionGrants` may count a position\'s holders and `describePermissionSetUsage` a set\'s; it serves no rows',
  },
  // [#41282] The access overview's counts.
  'packages/plugins/plugin-security/src/security-plugin-position-access.ts': {
    kind: 'not-a-door',
    reason:
      'the access overview (`describeAccessOverview`): it asks the admission of `sys_user_position` and '
      + '`sys_user_permission_set` only to decide whether to COUNT holders and exceptions, as `describePositionGrants` '
      + 'counts holders; it serves numbers and catalog names, never a row or a field of either object, and the whole '
      + 'read is refused to a caller without `studio.access`',
  },
  'packages/plugins/plugin-security/src/security-plugin-security-service.ts': {
    kind: 'not-a-door',
    reason: 'the provider\'s service registration: it binds the admission into the `security` service the plugin registers; it serves no rows',
  },
  'packages/plugins/plugin-security/src/security-plugin-every-record.ts': {
    kind: 'not-a-door',
    reason:
      '`canReadEveryRecord`: it asks the admission as the first part of one yes or no about an object, whether the caller reads '
      + 'every record of it in their organization; it reads no row of the object and serves none, and a refused admission answers no',
  },
  // [#25522 cut 15] The ReadableIds composition's admission ask, moved out of engine.ts.
  'packages/objectql/src/engine-readable-ids-permission-formula.ts': {
    kind: 'not-a-door',
    reason:
      'the ReadableIds composition (ADR-0139 D2): it asks the admission of a PARENT object to compose the scope of a `$in` leaf '
      + 'that only narrows the read the caller addressed, whose own door already admitted it; no row and no field of the '
      + 'parent is served, and a refused parent answers `$in: []`',
  },
  // [ADR-0139 D7] `security/explain`'s record pass over a task's or a note's primary-record arm.
  'packages/plugins/plugin-security/src/security-plugin-explain-access.ts': {
    kind: 'not-a-door',
    reason:
      '`security/explain` resolving a primary-record arm at the record (`resolveReadableParentRecord`): it asks the admission '
      + 'of the PARENT object as the ReadableIds composition asks it (ADR-0139 D2 step 1), so the verdict it reports for a '
      + 'task or note is the read\'s; a refused parent answers the empty set, an admitted one is read as the explained '
      + 'principal, through the engine middleware, for the pointed-at id alone, and no row and no field of the parent is served',
  },
  // [#44501] A pending approver's read of a `controlled_by_parent` record.
  'packages/plugins/plugin-security/src/pending-approver-read-admission.ts': {
    kind: 'not-a-door',
    reason:
      'the read scope of a `controlled_by_parent` object a pending approval step opens a record of (`everyMasterIsOpen`): it asks '
      + 'the admission of each MASTER object only to leave the scope as derived for a reader every master is open to; the answer '
      + 'picks between two row scopes for the read the caller addressed, whose own door judged it, and no row and no field of a '
      + 'master is served',
  },
  'packages/metadata-protocol/src/protocol-batch-data.ts': {
    kind: 'not-a-door',
    reason:
      "the by-id upsert fork of `batchData` (`callerMayReadObject`): it asks the admission only to choose between the "
      + 'update and create arms of a row the caller addressed on the batch data route, whose own door already judged the '
      + "object's exposure; `true` still reads the row as the caller, through the engine middleware, and it serves no row "
      + 'of its own',
  },
  // [#25522 cut 11] File-field hydration's `sys_file` admission, moved out of engine.ts.
  'packages/objectql/src/engine-file-reference-hydration.ts': {
    kind: 'not-a-door',
    reason:
      "file-field hydration's ask before the caller's own `sys_file` sub-read (`callerMayReadSysFile`, #24335): it only "
      + 'narrows what is read (`true` still reads as the caller, through the engine middleware; anything else serves the '
      + "refused marker), and it serves no row of its own; the record read it hydrates was admitted by that read's door",
  },
  // [#29460] `referenceNameVisible`'s ask, inside the `$expand` sub-read.
  'packages/objectql/src/engine-reference-name-visible.ts': {
    kind: 'not-a-door',
    reason:
      "`referenceNameVisible`'s ask (`callerRefusedIds`, #29460): it runs only from `expandRelatedRecords`, after the "
      + "caller's own expansion of a read whose door already admitted it through the exposure decision, and only to tell "
      + 'which of the ids that expansion left bare the caller is refused; for those it puts, in that same read\'s value, '
      + 'the id the row already holds and the target\'s display name (or the `Record #` floor), and it serves no row of its own',
  },
  'packages/types/src/share-link-field-shape.ts': {
    kind: 'not-a-door',
    reason:
      "the public share-link answer's field shape (`readShareLinkFieldShape`): it asks the admission of the link's OWNER, "
      + "never of a caller, only to decide which of that owner's fields cap the answer (none, for an owner who may not read "
      + "the object); it only removes or masks "
      + 'fields of the row the share-link route already read, and it serves no row of its own',
  },
  // [#48394] The record history reader.
  'packages/plugins/plugin-audit/src/record-history.ts': {
    kind: 'not-a-door',
    reason:
      'the reader behind `GET /data/:object/:id/history`: the route (`packages/rest/src/record-history-routes.ts`, '
      + '`enforceApiAccess`) asks the exposure decision of the addressed object for `history` before anything is read; this '
      + 'reader asks the admission of `sys_activity` only as a condition of answering, and it serves no row of that object',
  },
};

/**
 * Doors of the family the discriminator cannot see — they re-check rows through
 * the engine middleware with the caller's context and never call
 * `canReadObject` themselves — held BY NAME: the door file must import its
 * decision site, the decision site must ask the exposure decision and the
 * caller's queryable fields, and the behaviour pin must exist.
 */
const HELD_BY_NAME: Record<string, Extract<Classification, { kind: 'door' }>> = {
  'packages/services/service-knowledge/src/knowledge-service.ts': {
    kind: 'door',
    door: 'knowledge retrieval (`IKnowledgeService.search`, which every door serving `search_knowledge` will build on)',
    operation: 'search',
    decisionSite: 'packages/services/service-knowledge/src/knowledge-source-admission.ts',
    pin: 'packages/services/service-knowledge/src/__tests__/knowledge-source-admission.test.ts',
  },
};

/** A CALL of the query-side field answer, `svc.getQueryableFields(`. */
const queryableFieldsCall = (): RegExp => /\.getQueryableFields!?\s*\(/;

const SCAN_TIMEOUT_MS = 60_000;

function git(args: string[]): string[] {
  let stdout: string;
  try {
    stdout = execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    // `git grep` exits 1 for "found nothing", which is data. Anything else is a
    // broken scan and must not read as "no callers".
    if (failure.status === 1) return [];
    throw new Error(`git ${args.join(' ')} failed with status ${String(failure.status)}: ${failure.stderr ?? ''}`);
  }
  return stdout.split('\0').filter((line) => line.length > 0);
}

const isScannedSource = (path: string) =>
  path.endsWith('.ts') && !path.endsWith('.d.ts') && !/\.(test|spec)\.ts$/.test(path);

/** Code lines only: a docblock or line comment that names a call is not one. */
const codeLines = (file: string) =>
  readFileSync(join(REPO_ROOT, file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line));

const calls = (file: string, matcher: () => RegExp) => codeLines(file).some((line) => matcher().test(line));

/** Fixed-string prefilter over tracked plus untracked sources; the regex decides. */
function scanTree(): string[] {
  return git(['grep', '--files-with-matches', '-z', '--untracked', '--fixed-strings', '-e', ADMISSION, '--', ':(glob)packages/**/*.ts'])
    .filter(isScannedSource);
}

function admissionCallers(): string[] {
  return filesMentioningTheAdmission().filter((file) => calls(file, admissionCall)).sort();
}

/** Shared by the census and its reach control; each file pays for one grep. */
let treeMentions: string[];

function filesMentioningTheAdmission(): string[] {
  return treeMentions;
}

describe('[#22640] every row-serving door outside the data routes asks the exposure decision', () => {
  beforeAll(() => {
    treeMentions = scanTree();
  }, SCAN_TIMEOUT_MS);

  it(
    'every caller of the read admission is classified, and every classified file still calls it',
    () => {
      const found = admissionCallers();
      const unclassified = found.filter((file) => !(file in CALLERS));
      const stale = Object.keys(CALLERS).filter((file) => !found.includes(file));

      expect(
        unclassified,
        [
          'These sources ask the read admission themselves, which is how a door that serves rows outside',
          'the data routes looks, and this pin does not know them:',
          ...unclassified.map((f) => `  - ${f}`),
          '',
          'Classify each in CALLERS. A door must ask `canServeApiOperation` / `apiExposureDenialReason`',
          '(`@objectstack/spec/data`) for the operation it serves, before any row is read, and carry a',
          'behaviour pin in its own package.',
        ].join('\n'),
      ).toEqual([]);
      expect(stale, 'These classified files no longer call the read admission; re-classify or remove them.').toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    'each door asks the decision at its decision site, and its behaviour pin exists',
    () => {
      const doors = Object.values(CALLERS).filter(
        (c): c is Extract<Classification, { kind: 'door' }> => c.kind === 'door',
      );
      expect(doors.map((d) => d.operation).sort()).toEqual(['aggregate', 'export', 'get', 'search']);

      for (const door of doors) {
        expect(calls(door.decisionSite, decisionCall), `${door.door} does not ask the exposure decision in ${door.decisionSite}`).toBe(true);
        expect(
          readFileSync(join(REPO_ROOT, door.decisionSite), 'utf8'),
          `${door.decisionSite} does not import the decision from the spec`,
        ).toMatch(/from '@objectstack\/spec\/data'/);
        expect(existsSync(join(REPO_ROOT, door.pin)), `the behaviour pin of ${door.door} is missing: ${door.pin}`).toBe(true);
      }
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    'each door held by name imports its decision site, which asks the decision and the queryable fields, and its pin exists',
    () => {
      expect(Object.keys(HELD_BY_NAME).filter((file) => file in CALLERS)).toEqual([]);
      for (const [file, door] of Object.entries(HELD_BY_NAME)) {
        expect(existsSync(join(REPO_ROOT, file)), `the door file of ${door.door} is missing: ${file}`).toBe(true);
        const site = door.decisionSite.slice(door.decisionSite.lastIndexOf('/') + 1).replace(/\.ts$/, '.js');
        expect(
          codeLines(file).some((line) => line.includes(`from './${site}'`)),
          `${file} does not import its decision site ${door.decisionSite}`,
        ).toBe(true);
        expect(calls(door.decisionSite, decisionCall), `${door.door} does not ask the exposure decision in ${door.decisionSite}`).toBe(true);
        expect(
          readFileSync(join(REPO_ROOT, door.decisionSite), 'utf8'),
          `${door.decisionSite} does not import the decision from the spec`,
        ).toMatch(/from '@objectstack\/spec\/data'/);
        expect(
          calls(door.decisionSite, queryableFieldsCall),
          `${door.door} does not ask the caller's queryable fields in ${door.decisionSite}`,
        ).toBe(true);
        expect(existsSync(join(REPO_ROOT, door.pin)), `the behaviour pin of ${door.door} is missing: ${door.pin}`).toBe(true);
      }
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    'the scan cannot pass vacuously: the prefilter reaches every classified file and the matcher fires on each',
    () => {
      const mentioning = filesMentioningTheAdmission();
      for (const file of Object.keys(CALLERS)) {
        expect(mentioning, `the prefilter did not reach ${file}`).toContain(file);
        expect(calls(file, admissionCall), `the call matcher does not fire on ${file}`).toBe(true);
      }
      // The contract DECLARES the method and names it in prose; neither is a call.
      const contract = 'packages/spec/src/contracts/security-service.ts';
      expect(mentioning).toContain(contract);
      expect(calls(contract, admissionCall)).toBe(false);
    },
    SCAN_TIMEOUT_MS,
  );
});
