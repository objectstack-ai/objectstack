// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#7858] Record-level ownership scoping must not filter a FEDERATED object by a
 * column it does not have.
 *
 * ## The defect these pins hold down
 *
 * The ObjectQL registry injects `owner_id` into every object that has not opted
 * out, federated ones included — but issues no DDL for a federated object,
 * because its remote schema is owned externally (`Engine.syncObjectSchema`
 * returns early for `external != null`). `SharingService.buildReadFilter` /
 * `buildWriteFilter` then read the registered field set, answer
 * `hasOwnerField: true`, and AND-compose `owner_id = <caller>` onto a query
 * whose backing table has no such column.
 *
 * The symptom is dialect-dependent and the defect is not: SQLite reinterprets
 * the unresolvable identifier as a string literal, so the predicate is
 * constant-false — **0 rows, no error, HTTP 200**; Postgres/MySQL raise
 * `column "owner_id" does not exist`. So "it did not throw" is precisely the
 * failure mode, and every case below asserts the **composed filter value**,
 * never an absence of error.
 *
 * ## Why the fixtures below leave `sharingModel` UNSET
 *
 * This is load-bearing, not an omission. `effectiveSharingModel` returns
 * `'public'` for the ADR-0090 D1 grandfather stamp `public_read_write`, and
 * both filters return `null` on that at a gate ABOVE the one under test — so a
 * fixture carrying the stamp can never reach the phantom-anchor line and would
 * stay green against the broken build. Both shipped showcase federated objects
 * (`showcase_ext_customer`, `showcase_ext_order`) carry exactly that stamp,
 * which is why the card's measurement had to register a fresh unstamped object
 * to see the defect at all. The unstamped fixture takes the secure-default
 * `private` OWD — the case an app author gets by declaring nothing, i.e. the
 * normal one. {@link GRANDFATHERED_SHOWCASE_SHAPE} pins the stamped behaviour
 * separately as the no-change regression surface.
 *
 * ## Why the fixtures are not circular
 *
 * The injected-anchor fixture spreads {@link OWNER_FIELD_DEF} exactly as
 * `applySystemFields` does (`additions.owner_id = { ...OWNER_FIELD_DEF }`), and
 * the provenance test compares against the same constant — so this file proves
 * the DECISION, not that the registry still spreads it verbatim. That second
 * fact has an independent witness in the dogfood layer, which reads what the
 * real registry produced on a real boot. If the registry ever stops spreading
 * the constant, that pin goes red while these stay green, which is the correct
 * division of labour rather than a gap.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  OWNER_FIELD_DEF,
  assertEngineDeleteDispatch,
  assertEngineUpdateDispatch,
  type EngineDeleteDispatchInput,
  type EngineUpdateDispatchData,
  type EngineUpdateDispatchInput,
} from '@objectstack/metadata-core';
import { ERROR_CODE_LEDGER } from '@objectstack/spec/api';
import {
  SharingService,
  PHANTOM_ANCHOR_WRITE_DENY_NOTICE,
  UNSERVED_OWNER_WRITE_DENY_NOTICE,
} from './sharing-service.js';
import { SharedRecordIds } from '@objectstack/spec/data';
import { inMembers } from './shared-record-ids.testkit.js';

/** The caller: an ordinary member whose read/write DEPTH is narrower than `org`. */
const MEMBER = 'usr_member_1';

/** The remote table's real columns — the only ones a federated query can name. */
const REMOTE_COLUMNS = {
  name: { type: 'text', label: 'Name' },
  email: { type: 'text', label: 'Email' },
  region: { type: 'text', label: 'Region' },
};

/**
 * What the registry hands this plugin for a federated object today: the remote
 * columns PLUS the platform anchor it provisions no storage for. No
 * `sharingModel` — see the module docs for why that is the whole point.
 */
const federatedSchema = (extra: Record<string, unknown> = {}) => ({
  name: 'measure_ext_nostamp',
  external: { remoteName: 'customers' },
  fields: {
    // `applySystemFields`: `additions.owner_id = { ...OWNER_FIELD_DEF }`
    owner_id: { ...OWNER_FIELD_DEF },
    ...REMOTE_COLUMNS,
  },
  ...extra,
});

/**
 * A federated object whose author DECLARED a real remote owner column. The
 * registry suppresses its injection entirely (`if (wantOwner &&
 * !schema.fields?.owner_id)`), so this def is the author's — the column is real
 * in the remote table and scoping by it is meaningful.
 */
const DECLARED_REAL_OWNER = {
  name: 'ext_with_real_owner',
  external: { remoteName: 'accounts' },
  fields: {
    owner_id: { type: 'lookup', reference: 'sys_user', label: 'Account Rep' },
    ...REMOTE_COLUMNS,
  },
};

/** A LOCAL private object — the control: its `owner_id` IS provisioned. */
const LOCAL_PRIVATE = {
  name: 'local_task',
  fields: { owner_id: { ...OWNER_FIELD_DEF }, ...REMOTE_COLUMNS },
};

/** The shipped showcase federated shape: grandfathered under ADR-0090 D1. */
const GRANDFATHERED_SHOWCASE_SHAPE = federatedSchema({
  name: 'showcase_ext_customer',
  sharingModel: 'public_read_write',
});

/**
 * The narrow slice of the engine both filters touch. `find` answers the
 * `sys_record_share` grant lookup with no rows, so the composed filter is the
 * owner branch alone — which is exactly the value under test.
 *
 * [#4550] `update` and `delete` open with the REAL engine's own dispatch
 * predicates. Neither verb is exercised by the cases below — the `SharingEngine`
 * contract requires both members, so the double has to declare them — but a
 * double that would ACCEPT a call shape `ObjectQL` rejects is precisely how
 * #4434 shipped a dead REST route with its suite green. That is the same
 * failure this file's own fixture choice guards against one level up: an
 * assertion that passes because the harness is more permissive than the thing
 * it stands for. Imported from `@objectstack/metadata-core`, where the
 * predicates have lived since #5619 and which this package already depends on
 * for {@link OWNER_FIELD_DEF}.
 *
 * [#8119] `tables` is optional and defaults to empty, so every pre-existing
 * caller keeps the always-`[]` behaviour it was written against. When rows ARE
 * supplied, `find` returns them by `id` **verbatim** — it deliberately does NOT
 * apply the `fields` projection `matchesOwnerScope` asks for, because the real
 * SQLite driver does not either: measured on a booted stack, a projection naming
 * a column the remote table lacks is DISCARDED and the whole row comes back
 * (minus the absent column). Storing each row in that measured shape — a
 * federated row simply having no `owner_id` key — is what makes the gate cases
 * below reproduce the defect instead of a fixture-shaped approximation of it.
 */
function makeEngine(
  schemas: Record<string, unknown>,
  tables: Record<string, Array<Record<string, unknown>>> = {},
) {
  /**
   * Match one row against a `where` bag. Handles exactly the shapes this
   * service composes — primitive equality, `{ $in: [...] }`, `$or` (conjoined
   * with its sibling keys), and [ADR-0155] `{ $in: <share-grant leaf> }`,
   * resolved over this double's own `sys_record_share` rows — and THROWS on
   * anything else rather than ignoring it. An unrecognised operator silently
   * skipped would make the double strictly more permissive than the engine, and
   * a fixture that over-matches is how a share lookup "finds" a grant that the
   * real store would not have returned.
   */
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === '$or' && Array.isArray(cond)) {
        return cond.some((branch) => matches(row, branch as Record<string, unknown>));
      }
      if (key.startsWith('$')) throw new Error(`fake engine: unsupported operator ${key}`);
      if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
        const ops = Object.keys(cond as object);
        if (ops.length !== 1 || ops[0] !== '$in') {
          throw new Error(`fake engine: unsupported filter operator(s) ${ops.join(',')} on '${key}'`);
        }
        const set = inMembers((cond as { $in: unknown }).$in, tables.sys_record_share).map(String);
        return set.includes(String(row[key]));
      }
      return String(row[key]) === String(cond);
    });

  return {
    getSchema: (name: string) => schemas[name],
    find: async (object: string, options?: { where?: Record<string, unknown> }) => {
      const rows = tables[object] ?? [];
      const where = options?.where;
      return where === undefined ? rows : rows.filter((r) => matches(r, where));
    },
    // Persists, so a grant made in a case is READABLE by a later gate call in
    // the same case — which is what makes "the minted row is LIVE" provable
    // rather than merely "grant() resolved".
    insert: async (object: string, data: Record<string, unknown>) => {
      (tables[object] ??= []).push(data);
      return data;
    },
    update: async (
      _object: string,
      data: EngineUpdateDispatchData,
      options?: EngineUpdateDispatchInput,
    ) => {
      assertEngineUpdateDispatch(data, options);
      return data;
    },
    delete: async (_object: string, options?: EngineDeleteDispatchInput) => {
      assertEngineDeleteDispatch(options);
      return { deleted: 0 };
    },
  };
}

describe('[#7858] ownership scoping vs federated (external) objects', () => {
  let svc: SharingService;

  beforeEach(() => {
    svc = new SharingService({
      engine: makeEngine({
        measure_ext_nostamp: federatedSchema(),
        ext_with_real_owner: DECLARED_REAL_OWNER,
        local_task: LOCAL_PRIVATE,
        showcase_ext_customer: GRANDFATHERED_SHOWCASE_SHAPE,
        sys_record_share: { name: 'sys_record_share' },
      }),
    });
  });

  // [#27425] #7858 pinned `null` here ("ownership contributes nothing"), which
  // read as every row to every member: a driver may serve `owner_id` without
  // the schema declaring it, so "undeclared" never meant "no owner". The
  // anchor is unproven, and an unproven anchor narrows the scope.
  describe('the INJECTED anchor narrows the scope, never widens it', () => {
    it.each(['own', 'own_and_reports', 'unit', 'unit_and_below'] as const)(
      'read: deny-all at __readScope=%s',
      async (scope) => {
        const filter = await svc.buildReadFilter('measure_ext_nostamp', {
          userId: MEMBER,
          __readScope: { scope },
        } as never);
        expect(filter).toEqual({ id: '__deny_all__' });
      },
    );

    it('read: `org` scope stays null — it never reads the owner column', async () => {
      const filter = await svc.buildReadFilter('measure_ext_nostamp', {
        userId: MEMBER,
        __readScope: { scope: 'org' },
      } as never);
      expect(filter).toBeNull();
    });

    it.each(['update', 'delete'] as const)(
      'write: a bulk %s admits no row below `org`, and `org` stays null',
      async (verb) => {
        expect(
          await svc.buildWriteFilter('measure_ext_nostamp', { userId: MEMBER, __writeScope: { scope: 'own' } } as never, verb),
        ).toEqual({ id: '__deny_all__' });
        expect(
          await svc.buildWriteFilter('measure_ext_nostamp', { userId: MEMBER, __writeScope: { scope: 'org' } } as never, verb),
        ).toBeNull();
      },
    );

    it('read: the principal-less degenerate case reaches the deny-all fallback', async () => {
      const filter = await svc.buildReadFilter('measure_ext_nostamp', {} as never);
      expect(filter).toEqual({ id: '__deny_all__' });
    });

    it('read: an external principal on a `public_read` phantom object meets the owner_only floor, closed', async () => {
      const svcPublicRead = new SharingService({
        engine: makeEngine({
          measure_ext_nostamp: federatedSchema({ sharingModel: 'public_read' }),
          sys_record_share: { name: 'sys_record_share' },
        }),
      });
      const filter = await svcPublicRead.buildReadFilter('measure_ext_nostamp', {
        userId: 'u_ext', tenantId: 'org_a', audience: 'external', posture: 'EXTERNAL', __readScope: { scope: 'own' },
      } as never);
      expect(filter).toEqual({ id: '__deny_all__' });
    });

    it('read: a pending approval step still opens the record it waits on — an id list, not an owner read', async () => {
      const withApproval = new SharingService({
        engine: makeEngine({
          measure_ext_nostamp: federatedSchema(),
          sys_record_share: { name: 'sys_record_share' },
        }),
        approvals: () => ({
          pendingApproverReadGrants: async () => new Map([['c1', ['apr_1']]]),
        }),
      });
      const filter = await withApproval.buildReadFilter('measure_ext_nostamp', {
        userId: MEMBER,
        __readScope: { scope: 'own' },
      } as never);
      expect(filter).toEqual({ id: { $in: ['c1'] } });
    });
  });

  /**
   * [#27425] A remote row arrives WITH an `owner_id` the schema's `fields` do
   * not declare. Each fixture stores the row exactly as the driver serves it,
   * and the read filter is applied to those rows by the double's `find`, so
   * the assertion is on rows, not on a filter shape. Before the fix the filter
   * was `null` and the member read 2 of 2, the other owner's row too.
   */
  describe('a driver serves `owner_id` that `fields` does not declare', () => {
    const OTHER = 'usr_admin';
    const SERVED_ROWS = [
      { id: 'r_mine', owner_id: MEMBER, name: 'Mine' },
      { id: 'r_theirs', owner_id: OTHER, name: 'Theirs' },
    ];

    const readAs = async (object: string, schema: unknown, rows: Array<Record<string, unknown>>) => {
      const engine = makeEngine(
        { [object]: schema, sys_record_share: { name: 'sys_record_share' } },
        { [object]: rows.map((r) => ({ ...r })) },
      );
      const filter = await new SharingService({ engine }).buildReadFilter(object, {
        userId: MEMBER,
        __readScope: { scope: 'own' },
      } as never);
      const seen = await engine.find(object, filter == null ? {} : { where: filter as Record<string, unknown> });
      return seen.map((r) => r.id);
    };

    it('a plugin driver returning owner_id with nothing declared: the member reads no row, not 2 of 2', async () => {
      const schema = federatedSchema({ name: 'ext_plugin_served', external: { remoteName: 'rows' } });
      expect(await readAs('ext_plugin_served', schema, SERVED_ROWS)).toEqual([]);
    });

    it('the SQL driver with columnMap → owner_id (it applies the map): own rows only', async () => {
      // The map is the author's declaration of the owner column, so the anchor
      // is not phantom and ordinary scoping applies over the served column.
      const schema = federatedSchema({
        name: 'ext_sql_mapped',
        external: { remoteName: 'rows', columnMap: { assignee: 'owner_id' } },
      });
      expect(await readAs('ext_sql_mapped', schema, SERVED_ROWS)).toEqual(['r_mine']);
    });

    it('a driver that does NOT apply the columnMap serves no owner_id: the member reads no row', async () => {
      const schema = federatedSchema({
        name: 'ext_plugin_mapped',
        external: { remoteName: 'rows', columnMap: { assignee: 'owner_id' } },
      });
      const unmapped = SERVED_ROWS.map(({ owner_id, ...rest }) => ({ ...rest, assignee: owner_id }));
      expect(await readAs('ext_plugin_mapped', schema, unmapped)).toEqual([]);
    });

    it('ANTI-VACUITY: the same rows with `owner_id` DECLARED read own-only', async () => {
      const schema = { ...DECLARED_REAL_OWNER, name: 'ext_declared' };
      expect(await readAs('ext_declared', schema, SERVED_ROWS)).toEqual(['r_mine']);
    });
  });

  describe('what must NOT change', () => {
    it('federated object with a DECLARED real remote owner column keeps its scoping', async () => {
      const read = await svc.buildReadFilter('ext_with_real_owner', {
        userId: MEMBER,
        __readScope: { scope: 'own' },
      } as never);
      // A fake engine cannot say where the object is stored, so the share arm
      // is written (ADR-0155 R2 reads the engine's answer; none is no R2).
      expect(read).toEqual({ $or: [{ owner_id: MEMBER }, { id: { $in: SharedRecordIds.read('ext_with_real_owner', MEMBER) } }] });

      const write = await svc.buildWriteFilter(
        'ext_with_real_owner',
        { userId: MEMBER, __writeScope: { scope: 'own' } } as never,
        'delete',
      );
      expect(write).toEqual({ owner_id: MEMBER });
    });

    it('LOCAL private object with the injected anchor is untouched', async () => {
      const read = await svc.buildReadFilter('local_task', {
        userId: MEMBER,
        __readScope: { scope: 'own' },
      } as never);
      expect(read).toEqual({ $or: [{ owner_id: MEMBER }, { id: { $in: SharedRecordIds.read('local_task', MEMBER) } }] });

      const write = await svc.buildWriteFilter(
        'local_task',
        { userId: MEMBER, __writeScope: { scope: 'own' } } as never,
        'delete',
      );
      expect(write).toEqual({ owner_id: MEMBER });
    });

    it('the grandfathered showcase federated object behaves exactly as today', async () => {
      // `public_read_write` → `effectiveSharingModel` is `public`, so BOTH
      // filters return null at a gate above the phantom-anchor test. Pinned
      // rather than assumed: this is the shipped regression surface.
      expect(
        await svc.buildReadFilter('showcase_ext_customer', {
          userId: MEMBER,
          __readScope: { scope: 'own' },
        } as never),
      ).toBeNull();
      expect(
        await svc.buildWriteFilter(
          'showcase_ext_customer',
          { userId: MEMBER, __writeScope: { scope: 'own' } } as never,
          'update',
        ),
      ).toBeNull();
    });
  });
});

/**
 * [#8119] The SINGLE-record half — the three `hasOwnerField` consumers #7858's
 * ruled scope left alone. Two of them are pinned here as **unchanged**, and the
 * third is the only behaviour this card moves.
 *
 * ## What the measurement established, and why it changes what the fixtures say
 *
 * The card was filed as a code-path reading and flagged its own SELECT-list
 * premise as unverified. Measured on a booted showcase stack (SQLite external
 * datasource, an unstamped federated object bound to remote table `customers`),
 * the answer is neither branch the card offered:
 *
 * ```
 *   find(measure_ext_nostamp, { where:{id:'c1'}, fields:['id','name'] })
 *     -> keys [id, name]                                  (projection honoured)
 *   find(measure_ext_nostamp, { where:{id:'c1'}, fields:['id','owner_id'] })
 *     -> keys [id, created_at, updated_at, name, email, region, lifetime_value]
 *        hasOwnProperty('owner_id') === false             (projection DISCARDED)
 *   NO throw, in any dialect position tested.
 * ```
 *
 * So the driver does not raise and `writeGateFailClosed` is never reached: the
 * refusal is produced by `matchesOwnerScope` reading `owner == null`. That is
 * why the federated rows below carry NO `owner_id` key rather than an explicit
 * `null` and rather than being absent altogether — a row that is simply missing
 * would prove only that the gate refuses unknown records, which it does for
 * every object.
 *
 * [#8418] Two corrections to the paragraph above, both measured after it was
 * written. The measurement was taken on SQLite, but the non-throwing recovery is
 * NOT a SQLite property: the projection rung is gated by the driver's single
 * shared `isUnresolvableColumnError` predicate, which spells all three dialects
 * it speaks — `no such column` (SQLite), `column … does not exist` (Postgres)
 * and, since #8926, `Unknown column '…'` (MySQL) — so the silent `deny`
 * reproduces on every supported dialect. And "nothing is logged" is no longer
 * true: the refusal now emits `PHANTOM_ANCHOR_WRITE_DENY_NOTICE` once per
 * object, pinned in the #8418 block at the bottom of this file. The VERDICT is
 * untouched, which is what that block asserts alongside the line.
 *
 * ## Why `checkEdit` / `checkDelete` are pinned but NOT changed
 *
 * They refuse, which is fail-closed and safe. Widening them to `abstain` hands
 * the row to another authority and can turn a refusal into an allow — ruled a
 * decision rather than a dispatch on #8119, and deliberately not taken here.
 * These cases exist so that decision is made against a measured baseline, and so
 * a later change to it cannot land silently.
 */
describe('[#8119] federated phantom anchor and the SINGLE-record gates', () => {
  /** The MEASURED federated row shape: present, and with no `owner_id` key. */
  const FEDERATED_ROW = { id: 'c1', name: 'Aurora Labs', email: 'ap@aurora.example', region: 'NA' };

  let svc: SharingService;

  beforeEach(() => {
    svc = new SharingService({
      engine: makeEngine(
        {
          measure_ext_nostamp: federatedSchema(),
          ext_with_real_owner: DECLARED_REAL_OWNER,
          local_task: LOCAL_PRIVATE,
          showcase_ext_customer: GRANDFATHERED_SHOWCASE_SHAPE,
          sys_record_share: { name: 'sys_record_share' },
        },
        {
          measure_ext_nostamp: [FEDERATED_ROW],
          // The author-declared remote owner column IS real — the row has it.
          ext_with_real_owner: [{ id: 'a1', owner_id: MEMBER, name: 'Acme' }],
          // `t2` is the same object, a DIFFERENT record: it is what proves a
          // grant on `t1` does not widen the whole object.
          local_task: [{ id: 't1', owner_id: MEMBER, name: 'My task' }, { id: 't2', owner_id: MEMBER, name: 'Other' }],
          showcase_ext_customer: [FEDERATED_ROW],
        },
      ),
    });
  });

  describe('unchanged: the write gates still REFUSE (fail-closed, not widened)', () => {
    it.each(['own', 'own_and_reports', 'unit', 'unit_and_below', 'org'] as const)(
      'checkEdit denies at __writeScope=%s',
      async (scope) => {
        // `org` is in the list on purpose: `matchesOwnerScope` short-circuits on
        // `owner == null` BEFORE it consults the scope, so even the widest
        // non-bypass depth cannot reach `allow`. Measured on the booted stack.
        expect(
          await svc.checkEdit('measure_ext_nostamp', 'c1', {
            userId: MEMBER,
            __writeScope: { scope },
          } as never),
        ).toBe('deny');
      },
    );

    it.each(['own', 'org'] as const)('checkDelete denies at __writeScope=%s', async (scope) => {
      expect(
        await svc.checkDelete('measure_ext_nostamp', 'c1', {
          userId: MEMBER,
          __writeScope: { scope },
        } as never),
      ).toBe('deny');
    });

    it('the two-state projections agree with the verdicts', async () => {
      const ctx = { userId: MEMBER, __writeScope: { scope: 'own' } } as never;
      expect(await svc.canEdit('measure_ext_nostamp', 'c1', ctx)).toBe(false);
      expect(await svc.canDelete('measure_ext_nostamp', 'c1', ctx)).toBe(false);
    });

    it('ANTI-VACUITY: the same gate ALLOWS on a local object the caller owns', async () => {
      // Without this the block above would read identically if the gates denied
      // everything — which is exactly the fixture-that-cannot-fail shape.
      const ctx = { userId: MEMBER, __writeScope: { scope: 'own' } } as never;
      expect(await svc.checkEdit('local_task', 't1', ctx)).toBe('allow');
      expect(await svc.checkDelete('local_task', 't1', ctx)).toBe('allow');
      // …and DENIES the same row to a different principal.
      const other = { userId: 'usr_someone_else', __writeScope: { scope: 'own' } } as never;
      expect(await svc.checkEdit('local_task', 't1', other)).toBe('deny');
    });

    it('ANTI-VACUITY: a federated object with a DECLARED remote owner column allows', async () => {
      // The provenance test's whole point: `external` is not the predicate.
      const ctx = { userId: MEMBER, __writeScope: { scope: 'own' } } as never;
      expect(await svc.checkEdit('ext_with_real_owner', 'a1', ctx)).toBe('allow');
      expect(await svc.checkDelete('ext_with_real_owner', 'a1', ctx)).toBe('allow');
    });
  });

  describe('changed: no share row may be minted on a phantom anchor (ADR-0111 D7)', () => {
    it('grant() refuses with SHARING_NOT_ENABLED', async () => {
      // Pre-fix this RESOLVED and persisted a `sys_record_share` row — measured
      // on the booted stack with a real platform-admin principal. The row was
      // inert by construction: no verdict above can ever consult it.
      await expect(
        svc.grant(
          { object: 'measure_ext_nostamp', recordId: 'c1', recipientId: 'usr_grantee' },
          { userId: MEMBER } as never,
        ),
      ).rejects.toThrow(/SHARING_NOT_ENABLED/);
    });

    it('the refusal names the federated anchor as the reason, not a missing field', async () => {
      // The operator-facing half: "this object has no owner_id" would be false
      // and would send them to add a column the platform already injected.
      await expect(
        svc.grant(
          { object: 'measure_ext_nostamp', recordId: 'c1', recipientId: 'usr_grantee' },
          { userId: MEMBER } as never,
        ),
      ).rejects.toThrow(/federated .*injected anchor, not a remote column/s);
    });

    it('the message carries the code as a PREFIX — what REST reads to pick 422', async () => {
      // This plugin's declared error idiom is a `CODE: message` prefix, and the
      // REST layer picks the status by `msg.startsWith(code)`
      // (`rest-server.ts` → `respondSharingError`, ['SHARING_NOT_ENABLED', 422]).
      // So the prefix IS the mechanism that produces the status: a refusal that
      // merely mentioned the code mid-sentence would fall through to a 500.
      // Asserting it here, and the resulting `code` + `status` end-to-end over
      // real HTTP in `federated-phantom-share-grant.dogfood.test.ts`.
      const err = await svc
        .grant(
          { object: 'measure_ext_nostamp', recordId: 'c1', recipientId: 'usr_grantee' },
          { userId: MEMBER } as never,
        )
        .then(() => null, (e: unknown) => e as Error);
      expect(err).toBeInstanceOf(Error);
      expect(err!.message.startsWith('SHARING_NOT_ENABLED:')).toBe(true);
      // …and the code is one this package DECLARES in the ADR-0112 ledger,
      // rather than a new spelling invented at the throw site.
      expect(ERROR_CODE_LEDGER['@objectstack/plugin-sharing']).toContain('SHARING_NOT_ENABLED');
    });

    it('what must NOT change: a federated object with a DECLARED owner stays shareable', async () => {
      // `hasPhantomOwnerAnchor` is a PROVENANCE test — a real remote owner
      // column means the gates can consult a share row, so minting one is live.
      await expect(
        svc.grant(
          { object: 'ext_with_real_owner', recordId: 'a1', recipientId: 'usr_grantee' },
          { userId: MEMBER } as never,
        ),
      ).resolves.toMatchObject({ object_name: 'ext_with_real_owner', recipient_id: 'usr_grantee' });
    });

    it('what must NOT change: a LOCAL private object stays shareable, and the row is LIVE', async () => {
      await expect(
        svc.grant(
          { object: 'local_task', recordId: 't1', recipientId: 'usr_grantee', accessLevel: 'edit' },
          { userId: MEMBER } as never,
        ),
      ).resolves.toMatchObject({ object_name: 'local_task', recipient_id: 'usr_grantee' });

      // LIVE, not merely persisted — the contrast that gives the federated
      // refusal its meaning. `usr_grantee` owns nothing and holds no bypass, so
      // the only thing that can lift this verdict is the share row just minted.
      expect(
        await svc.checkEdit('local_task', 't1', { userId: 'usr_grantee', __writeScope: { scope: 'own' } } as never),
      ).toBe('allow');
      // …and the grant does NOT leak to a different record of the same object.
      expect(
        await svc.checkEdit('local_task', 't2', { userId: 'usr_grantee', __writeScope: { scope: 'own' } } as never),
      ).toBe('deny');
    });

    it('what must NOT change: the grandfathered showcase object still refuses as PUBLIC', async () => {
      // It is federated AND phantom-anchored, but `public_read_write` is judged
      // first — so its message must still be the public one. The regression
      // surface: a new branch inserted ABOVE the public check would silently
      // re-attribute this shipped object's refusal.
      await expect(
        svc.grant(
          { object: 'showcase_ext_customer', recordId: 'c1', recipientId: 'usr_grantee' },
          { userId: MEMBER } as never,
        ),
      ).rejects.toThrow(/SHARING_NOT_ENABLED: 'showcase_ext_customer' is not under record-sharing/);
    });
  });
});

/**
 * [#8418] The silent refusal gets a voice — and keeps its verdict.
 *
 * Maintainer ruling 2026-08-13 14:22Z, option C: `checkEdit` / `checkDelete`
 * stay fail-closed exactly as shipped, and a once-per-object diagnostic is
 * added so the refusal stops being invisible to the operator. Both halves are
 * pinned here, and the SECOND is the one that matters most: a diagnostic
 * inserted into a security gate's short-circuit is exactly the shape that can
 * move a verdict by accident, so every case that asserts a log line asserts the
 * verdict in the same breath.
 *
 * ## Why the refusal was silent in the first place
 *
 * Every other unresolvable write gate reaches `writeGateFailClosed`, which
 * logs. This one cannot: the SQL driver's recovery ladder DISCARDS a projection
 * naming a column the remote table lacks and re-runs `select('*')` instead of
 * raising, so `matchesOwnerScope` receives a good row that merely has no
 * `owner_id` key. No throw ⇒ no `catch` ⇒ no log. The operator got a bare 403
 * with no trace anywhere on the server — on every supported dialect, not just
 * the SQLite one the original measurement used (see this file's header).
 *
 * ## The discrimination these cases exist for
 *
 * `owner == null` has TWO causes and only one of them is this defect: an
 * ordinary owner-less row (a system seed, a local object) reads `null` too, and
 * it is NOT a misconfiguration — it is a row nobody owns, and the gate refusing
 * it is ordinary correct behaviour. Attaching the line to `owner == null` alone
 * would fire it on every seeded local row in the deployment. `LOCAL_OWNERLESS`
 * below is what holds that apart, and it is the case that fails if the
 * provenance predicate is ever dropped for a cheaper `owner == null` test.
 */
describe('[#8418] the phantom-anchor write refusal is diagnosed, not changed', () => {
  /** A SECOND unstamped federated object — the per-object dedup needs two. */
  const SECOND_PHANTOM = {
    name: 'measure_ext_other',
    external: { remoteName: 'vendors' },
    fields: { owner_id: { ...OWNER_FIELD_DEF }, ...REMOTE_COLUMNS },
  };

  const FEDERATED_ROW = { id: 'c1', name: 'Aurora Labs', email: 'ap@aurora.example', region: 'NA' };
  /**
   * A LOCAL row with no owner. Same `owner == null` the phantom anchor produces,
   * entirely different cause — the platform DID provision this column; this row
   * simply has nobody in it.
   */
  const LOCAL_OWNERLESS = { id: 't9', name: 'Unowned task' };

  let svc: SharingService;
  let warn: ReturnType<typeof vi.fn>;
  let logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

  const build = (log?: unknown) =>
    new SharingService({
      engine: makeEngine(
        {
          measure_ext_nostamp: federatedSchema(),
          measure_ext_other: SECOND_PHANTOM,
          ext_with_real_owner: DECLARED_REAL_OWNER,
          local_task: LOCAL_PRIVATE,
          showcase_ext_customer: GRANDFATHERED_SHOWCASE_SHAPE,
          sys_record_share: { name: 'sys_record_share' },
        },
        {
          measure_ext_nostamp: [FEDERATED_ROW],
          measure_ext_other: [{ id: 'v1', name: 'Vendor' }],
          ext_with_real_owner: [{ id: 'a1', owner_id: MEMBER, name: 'Acme' }],
          local_task: [{ id: 't1', owner_id: MEMBER, name: 'My task' }, LOCAL_OWNERLESS],
          showcase_ext_customer: [FEDERATED_ROW],
        },
      ),
      ...(log === undefined ? {} : { logger: log as never }),
    });

  const ctx = (scope = 'own') => ({ userId: MEMBER, __writeScope: { scope } }) as never;
  /** Every phantom-anchor WARN this logger saw. */
  const notices = () => warn.mock.calls.filter((c) => c[0] === PHANTOM_ANCHOR_WRITE_DENY_NOTICE);

  beforeEach(() => {
    warn = vi.fn();
    logger = { info: vi.fn(), warn, error: vi.fn() };
    svc = build(logger);
  });

  describe('the diagnostic fires', () => {
    it('emits ONE warn naming the object, and still DENIES', async () => {
      // Both halves in one case on purpose: the line is worthless if it came at
      // the cost of the verdict, and a verdict pinned in a different case could
      // drift apart from the one the line was emitted for.
      expect(await svc.checkEdit('measure_ext_nostamp', 'c1', ctx())).toBe('deny');

      expect(notices()).toHaveLength(1);
      expect(notices()[0][1]).toMatchObject({ object: 'measure_ext_nostamp', ownerField: 'owner_id' });
    });

    it('the wording names the cause AND the remedy', async () => {
      // The defect is that an operator could not find out WHY. A line that says
      // only "denied" would reproduce it with extra steps, so the message text
      // is contract here, exactly as #6783 pins its own.
      await svc.checkEdit('measure_ext_nostamp', 'c1', ctx());
      const [message] = notices()[0];
      expect(message).toContain('injected anchor');
      expect(message).toContain('declare the real remote owner column');
    });

    it('fires on the DELETE gate too, which reaches the same short-circuit', async () => {
      expect(await svc.checkDelete('measure_ext_nostamp', 'c1', ctx())).toBe('deny');
      expect(notices()).toHaveLength(1);
    });

    it.each(['own', 'own_and_reports', 'unit', 'unit_and_below', 'org'] as const)(
      'still denies at __writeScope=%s, and says so once',
      async (scope) => {
        // `org` is the load-bearing one: the null-owner short-circuit runs
        // BEFORE the scope is consulted, so the widest non-bypass depth is
        // refused too — the property the ruling refused to change.
        expect(await svc.checkEdit('measure_ext_nostamp', 'c1', ctx(scope))).toBe('deny');
        expect(notices()).toHaveLength(1);
      },
    );
  });

  describe('once per OBJECT — not per row, per call or per caller', () => {
    it('collapses many calls on one object to a single line', async () => {
      for (let i = 0; i < 5; i++) await svc.checkEdit('measure_ext_nostamp', 'c1', ctx());
      await svc.checkDelete('measure_ext_nostamp', 'c1', ctx());
      expect(notices()).toHaveLength(1);
    });

    it('a DIFFERENT caller on the same object does not re-arm it', async () => {
      // The condition is a fact about the schema, identical for everyone. Keying
      // by caller would multiply one misconfiguration by the principal count.
      await svc.checkEdit('measure_ext_nostamp', 'c1', ctx());
      await svc.checkEdit('measure_ext_nostamp', 'c1', { userId: 'usr_other', __writeScope: { scope: 'own' } } as never);
      expect(notices()).toHaveLength(1);
    });

    it('a SECOND phantom-anchored object gets its OWN line', async () => {
      // ANTI-VACUITY for the latch: without this, a latch that suppressed
      // everything after the first line ever would read identically.
      expect(await svc.checkEdit('measure_ext_nostamp', 'c1', ctx())).toBe('deny');
      expect(await svc.checkEdit('measure_ext_other', 'v1', ctx())).toBe('deny');
      expect(notices().map((c) => (c[1] as { object: string }).object)).toEqual([
        'measure_ext_nostamp',
        'measure_ext_other',
      ]);
    });
  });

  describe('it does NOT fire where the null owner is not a phantom anchor', () => {
    it('an owner-less LOCAL row denies in silence', async () => {
      // The discrimination this whole diagnostic depends on. The column is real
      // and provisioned; the row just has no owner. Same verdict, no line.
      expect(await svc.checkEdit('local_task', 't9', ctx())).toBe('deny');
      expect(notices()).toHaveLength(0);
    });

    it('a federated object with a DECLARED remote owner column is untouched', async () => {
      // `external` is not the predicate — provenance is. This object still
      // ALLOWS, so it never reaches the short-circuit at all.
      expect(await svc.checkEdit('ext_with_real_owner', 'a1', ctx())).toBe('allow');
      expect(notices()).toHaveLength(0);
    });

    it('a local object the caller owns allows, silently', async () => {
      expect(await svc.checkEdit('local_task', 't1', ctx())).toBe('allow');
      expect(notices()).toHaveLength(0);
    });

    it('the grandfathered showcase object abstains ABOVE this gate', async () => {
      // `public_read_write` is judged before ownership, so the shipped federated
      // objects never reach the short-circuit and must stay silent.
      expect(await svc.checkEdit('showcase_ext_customer', 'c1', ctx())).toBe('abstain');
      expect(notices()).toHaveLength(0);
    });
  });

  describe('the diagnostic can never cost a write', () => {
    it('a THROWING logger changes nothing — same verdict, no escape', async () => {
      // This runs inside `checkEdit`'s own `try`, where an escaping error would
      // be caught by `writeGateFailClosed` — which also returns `deny`, so the
      // verdict would survive but the operator would be handed the WRONG
      // diagnosis (an unresolvable gate) for a gate that resolved fine.
      const boom = build({
        info: vi.fn(),
        error: vi.fn(),
        warn: () => { throw new Error('logger exploded'); },
      });
      expect(await boom.checkEdit('measure_ext_nostamp', 'c1', ctx())).toBe('deny');
      // And the latch was claimed BEFORE the log, so a throwing logger cannot
      // turn one suppressed line into one throw per row.
      expect(await boom.checkEdit('measure_ext_nostamp', 'c1', ctx())).toBe('deny');
    });

    it('NO logger at all is the ordinary deployment, and it still denies', async () => {
      const quiet = build(undefined);
      expect(await quiet.checkEdit('measure_ext_nostamp', 'c1', ctx())).toBe('deny');
      expect(await quiet.checkDelete('measure_ext_nostamp', 'c1', ctx())).toBe('deny');
    });

    it('the verdict matrix is byte-identical to the pre-diagnostic baseline', async () => {
      // The regression surface for the ruling's ⛔ "do not alter any verdict".
      // Read against the #8119 block above: same objects, same answers.
      const seen = [
        await svc.checkEdit('measure_ext_nostamp', 'c1', ctx('org')),
        await svc.checkDelete('measure_ext_nostamp', 'c1', ctx('org')),
        await svc.checkEdit('ext_with_real_owner', 'a1', ctx()),
        await svc.checkDelete('ext_with_real_owner', 'a1', ctx()),
        await svc.checkEdit('local_task', 't1', ctx()),
        await svc.checkEdit('local_task', 't9', ctx()),
        await svc.checkEdit('showcase_ext_customer', 'c1', ctx()),
      ];
      expect(seen).toEqual(['deny', 'deny', 'allow', 'allow', 'allow', 'deny', 'abstain']);
    });
  });
});

/**
 * [#27662] The mapped owner column the driver never served is diagnosed too.
 *
 * #27425 counted an `external.columnMap` entry onto `owner_id` as the author
 * declaring the owner column, which took the object out of
 * `hasPhantomOwnerAnchor` — and so out of the #8418 line above. A plugin driver
 * that does not apply the map answers with the remote column's own name, the
 * pre-image carries no `owner_id`, and every member write is refused in
 * silence again. The refusal is right and stays; the silence is what goes.
 *
 * The discrimination is the KEY, not the value: a driver that applies the map
 * and serves a NULL owner is an ordinary owner-less row (silent, like
 * `LOCAL_OWNERLESS` above), while a row with no `owner_id` key at all is the
 * driver dropping the column.
 */
describe('[#27662] a mapped owner column the driver did not serve is diagnosed, not changed', () => {
  const OTHER = 'usr_other';
  const mapped = (name: string) =>
    federatedSchema({ name, external: { remoteName: 'rows', columnMap: { assignee: 'owner_id' } } });

  let svc: SharingService;
  let warn: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    warn = vi.fn();
    svc = new SharingService({
      engine: makeEngine(
        {
          // A plugin driver that ignores the map: rows carry `assignee`, never `owner_id`.
          ext_plugin_mapped: mapped('ext_plugin_mapped'),
          ext_plugin_mapped_2: mapped('ext_plugin_mapped_2'),
          // The SQL driver applies the map, so `owner_id` is served (possibly NULL).
          ext_sql_mapped: mapped('ext_sql_mapped'),
          ext_with_real_owner: DECLARED_REAL_OWNER,
          sys_record_share: { name: 'sys_record_share' },
        },
        {
          ext_plugin_mapped: [{ id: 'p1', assignee: MEMBER, name: 'Mine, unmapped' }],
          ext_plugin_mapped_2: [{ id: 'q1', assignee: MEMBER, name: 'Also unmapped' }],
          ext_sql_mapped: [
            { id: 's_mine', owner_id: MEMBER, name: 'Mine' },
            { id: 's_theirs', owner_id: OTHER, name: 'Theirs' },
            { id: 's_nobody', owner_id: null, name: 'Owner-less' },
          ],
          ext_with_real_owner: [
            { id: 'a1', owner_id: MEMBER, name: 'Acme' },
            { id: 'a2', owner_id: OTHER, name: 'Globex' },
          ],
        },
      ),
      logger: { info: vi.fn(), warn, error: vi.fn() } as never,
    });
  });

  const ctx = (scope = 'own') => ({ userId: MEMBER, __writeScope: { scope } }) as never;
  const notices = () => warn.mock.calls.filter((c) => c[0] === UNSERVED_OWNER_WRITE_DENY_NOTICE);
  const phantomNotices = () => warn.mock.calls.filter((c) => c[0] === PHANTOM_ANCHOR_WRITE_DENY_NOTICE);

  it('a map-ignoring plugin driver: still DENIES, and says why once', async () => {
    // The caller's id IS in the row — under `assignee`, where the gate cannot
    // see it. So the refusal is the driver's doing, not the caller's.
    expect(await svc.checkEdit('ext_plugin_mapped', 'p1', ctx())).toBe('deny');
    expect(await svc.checkDelete('ext_plugin_mapped', 'p1', ctx())).toBe('deny');
    expect(await svc.checkEdit('ext_plugin_mapped', 'p1', ctx('org'))).toBe('deny');

    expect(notices()).toHaveLength(1);
    expect(notices()[0][1]).toMatchObject({ object: 'ext_plugin_mapped', ownerField: 'owner_id', userId: MEMBER });
    // …and not the phantom wording, which would send the operator to the metadata.
    expect(phantomNotices()).toHaveLength(0);
  });

  it('the wording names the driver and the mapped owner column', async () => {
    await svc.checkEdit('ext_plugin_mapped', 'p1', ctx());
    const [message] = notices()[0];
    expect(message).toContain('the driver returned no value for the owner column');
    expect(message).toContain('external.columnMap');
  });

  it('a SECOND map-ignoring object gets its own line; a different caller does not re-arm one', async () => {
    await svc.checkEdit('ext_plugin_mapped', 'p1', ctx());
    await svc.checkEdit('ext_plugin_mapped', 'p1', { userId: OTHER, __writeScope: { scope: 'own' } } as never);
    await svc.checkEdit('ext_plugin_mapped_2', 'q1', ctx());
    expect(notices().map((c) => (c[1] as { object: string }).object)).toEqual([
      'ext_plugin_mapped',
      'ext_plugin_mapped_2',
    ]);
  });

  it('a map-applying driver is silent: own row allows, another owner and a NULL owner deny', async () => {
    expect(await svc.checkEdit('ext_sql_mapped', 's_mine', ctx())).toBe('allow');
    expect(await svc.checkEdit('ext_sql_mapped', 's_theirs', ctx())).toBe('deny');
    // The served-NULL row reaches the same `owner == null` arm as the plugin
    // driver's row. The key is present, so it is an ordinary owner-less row.
    expect(await svc.checkEdit('ext_sql_mapped', 's_nobody', ctx())).toBe('deny');
    expect(warn).not.toHaveBeenCalled();
  });

  it('a declared-owner control is silent, allow and deny alike', async () => {
    expect(await svc.checkEdit('ext_with_real_owner', 'a1', ctx())).toBe('allow');
    expect(await svc.checkEdit('ext_with_real_owner', 'a2', ctx())).toBe('deny');
    expect(warn).not.toHaveBeenCalled();
  });

  it('a record that does not exist says nothing about the driver', async () => {
    expect(await svc.checkEdit('ext_plugin_mapped', 'missing', ctx())).toBe('deny');
    expect(warn).not.toHaveBeenCalled();
  });
});

/**
 * [Ruling of record 7288570890, C] Delete on an object that DECLARES
 * `public_read_write` and carries an owner column follows the record's owner.
 * The grandfathered showcase shape declares that model over a phantom owner
 * anchor: no column, so no row of it has a provable owner. It is outside the
 * ruling and keeps today's answer — record sharing abstains on its delete and
 * the platform floor decides — instead of refusing every delete below Modify
 * All. The local control with a real owner column takes the ruled answer.
 */
describe('[ruling 7288570890] delete on a public_read_write object over a phantom owner anchor keeps the floor', () => {
  const FEDERATED_ROW = { id: 'c1', name: 'Aurora Labs', email: 'ap@aurora.example', region: 'NA' };
  const LOCAL_OPEN = { name: 'local_open_deal', sharingModel: 'public_read_write', fields: { owner_id: { ...OWNER_FIELD_DEF }, ...REMOTE_COLUMNS } };
  let svc: SharingService;
  const ctx = { userId: MEMBER, __writeScope: { scope: 'own' } } as never;

  beforeEach(() => {
    svc = new SharingService({
      engine: makeEngine(
        {
          showcase_ext_customer: GRANDFATHERED_SHOWCASE_SHAPE,
          local_open_deal: LOCAL_OPEN,
          sys_record_share: { name: 'sys_record_share' },
        },
        {
          showcase_ext_customer: [FEDERATED_ROW],
          local_open_deal: [{ id: 'd1', owner_id: 'usr_someone_else', name: 'Not mine' }],
        },
      ),
    });
  });

  it('the phantom-anchor object: checkDelete abstains and the delete write filter is open', async () => {
    expect(await svc.checkDelete('showcase_ext_customer', 'c1', ctx)).toBe('abstain');
    expect(await svc.checkDeleteMany!('showcase_ext_customer', ['c1'], ctx)).toEqual(['abstain']);
    expect(await svc.canDelete('showcase_ext_customer', 'c1', ctx)).toBe(true);
    expect(await svc.buildWriteFilter('showcase_ext_customer', ctx, 'delete')).toBeNull();
  });

  it('ANTI-VACUITY: the same model over a real owner column follows the owner', async () => {
    expect(await svc.checkDelete('local_open_deal', 'd1', ctx)).toBe('deny');
    expect(await svc.buildWriteFilter('local_open_deal', ctx, 'delete')).not.toBeNull();
    // Edit on it stays open, as the ruling keeps it.
    expect(await svc.checkEdit('local_open_deal', 'd1', ctx)).toBe('abstain');
  });
});
