// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two response shapes `GET /api/v1/meta/:type/:name…` serves, each declared
 * by its own schema (sweep #6487).
 *
 * Both members here are DECLARATION changes with zero runtime effect, so the
 * assertions have to bear the load themselves: it is not enough that the new
 * keys exist in the file, they must be reachable at the type level (the thing a
 * consumer was previously forced to `cast` for) and the real wire bodies must
 * parse against them.
 *
 * - **#5950** — the uncached branch of `GET /meta/:type/:name` has always sent
 *   the ADR-0010 protection envelope (`lock` and nine siblings) on top of
 *   `{ type, name, item }`, and `GetMetaItemResponseSchema` declared only the
 *   three. `lock` is the READ half of the ADR-0008 optimistic-concurrency chain
 *   whose write half `SaveMetaItemResponseSchema` already declares (#5745).
 * - **#5882** — `?layers=true` answered a completely different projection that
 *   the route never declared. It now has its own path and its own schema.
 */

import { describe, it, expect } from 'vitest';
import {
  FlowRegistrationSchema,
  GetMetaItemCachedResponseSchema,
  GetMetaItemResponseSchema,
  GetMetaItemsResponseSchema,
  GetMetaItemLayeredResponseSchema,
  MetadataConflictErrorSchema,
} from './protocol.zod';
import type {
  FlowRegistration,
  GetMetaItemCachedResponse,
  GetMetaItemResponse,
  GetMetaItemsResponse,
  GetMetaItemLayeredResponse,
  ListDraftsResponse,
  MetadataConflictError,
} from './protocol.zod';
import type { MetadataLock } from '../kernel/metadata-protection.zod';

/** Type-level identity / assignability helpers. */
type Eq< A, B > = (< T >() => T extends A ? 1 : 2) extends (< T >() => T extends B ? 1 : 2) ? true : false;
type Assert< T extends true > = T;

/**
 * The compile-time half of both members, at module scope and EXPORTED.
 *
 * These have to live here rather than inside an `it()` body for two reasons
 * that both bite: an unread alias in a function body is TS6196 under
 * `noUnusedLocals`, and — the one that matters — a pin no program compiles is a
 * phantom check that stays green after someone deletes the thing it guards.
 * `packages/spec` compiles its tests via `tsconfig.test.json`, so these are
 * real: reverting either member turns them red at `pnpm typecheck`.
 */

/**
 * #5950 — `lock` is reachable AND typed as the ADR-0010 union. This is the
 * #5545 complaint stated as a compile-time fact: an SDK caller holding a
 * `GetMetaItemResponse` can branch on the lock's VALUES without a cast, which
 * is what "the read side has a contract" has to mean.
 */
export type LockIsTheAdr0010Union = Assert< Eq< GetMetaItemResponse['lock'], MetadataLock | undefined > >;

/**
 * #5882 — the two responses are genuinely different resources: neither schema
 * is a widening of the other, which is the fact that justifies a second path
 * instead of one stretched declaration.
 */
/**
 * #29855 — the pending draft is a declared layer: a consumer holding a
 * `GetMetaItemLayeredResponse` reads `draft` without a cast.
 */
export type LayeredDeclaresDraft = Assert< Eq< 'draft' extends keyof GetMetaItemLayeredResponse ? true : false, true > >;

export type LayeredCarriesNoItem =Assert< Eq< 'item' extends keyof GetMetaItemLayeredResponse ? true : false, false > >;
export type PlainCarriesNoLayers = Assert< Eq< 'effective' extends keyof GetMetaItemResponse ? true : false, false > >;

/**
 * #22114 — the read half of the token chain is reachable and typed: a string
 * to echo as `If-Match`, `null` for "no stored row here", absent where the
 * branch publishes none. And the conflict's current version is data a client
 * reads without a cast.
 */
export type ReadVersionIsTokenNullOrAbsent = Assert< Eq< GetMetaItemResponse['version'], string | null | undefined > >;
export type ConflictCurrentVersionIsTokenOrNull = Assert< Eq< MetadataConflictError['currentVersion'], string | null > >;

/** The document under `item` — irrelevant to these shapes, so kept trivial. */
const CUSTOMER = { name: 'customer', label: 'Customer' };

describe('GetMetaItemResponseSchema — the ADR-0010 protection envelope is declared', () => {
  /**
   * The uncached branch's real body: `metadata-protocol`'s `getMetaItem`
   * return, spread onto the wire verbatim by `translateMetaEnvelope`.
   * All ten protection keys, including the six conditional ones.
   */
  const UNCACHED_BODY = {
    type: 'object',
    name: 'customer',
    item: CUSTOMER,
    lock: 'no-overlay',
    lockReason: 'Shipped by the setup package',
    lockSource: 'package',
    lockDocsUrl: 'https://docs.example.test/locks',
    provenance: 'package',
    packageId: 'com.objectstack.setup',
    packageVersion: '1.2.3',
    editable: false,
    deletable: true,
    resettable: true,
  };

  it('parses the uncached body WITHOUT stripping the protection envelope', () => {
    const parsed = GetMetaItemResponseSchema.parse(UNCACHED_BODY);
    // The substance: every carrier survives the parse. Before this change
    // `.parse()` silently dropped all ten — the same way the write side
    // dropped `version` before #5745.
    expect(parsed.lock).toBe('no-overlay');
    expect(parsed.lockReason).toBe('Shipped by the setup package');
    expect(parsed.lockSource).toBe('package');
    expect(parsed.lockDocsUrl).toBe('https://docs.example.test/locks');
    expect(parsed.provenance).toBe('package');
    expect(parsed.packageId).toBe('com.objectstack.setup');
    expect(parsed.packageVersion).toBe('1.2.3');
    expect(parsed.editable).toBe(false);
    expect(parsed.deletable).toBe(true);
    expect(parsed.resettable).toBe(true);
  });

  it('still parses the CACHED body, where every protection key is absent', () => {
    // The default deployment (`enableCache: true`) rebuilds the envelope as
    // exactly these three keys and resolves no lock. Declaring the envelope
    // REQUIRED would have made the default path fail its own contract.
    const parsed = GetMetaItemResponseSchema.parse({ type: 'object', name: 'customer', item: CUSTOMER });
    expect(parsed.type).toBe('object');
    expect(parsed.item).toEqual(CUSTOMER);
    expect(parsed.lock).toBeUndefined();
    expect(parsed.editable).toBeUndefined();
  });

  it('rejects a lock value outside the ADR-0010 vocabulary', () => {
    // The declaration is not merely wider — it is the lock vocabulary. A value
    // the resolver could never produce must not validate.
    expect(() =>
      GetMetaItemResponseSchema.parse({ ...UNCACHED_BODY, lock: 'read-only' }),
    ).toThrow();
    expect(() =>
      GetMetaItemResponseSchema.parse({ ...UNCACHED_BODY, lockSource: 'overlay' }),
    ).toThrow();
  });

  it('types `lock` as the ADR-0010 union — not `unknown`, so no cast is needed', () => {
    // Compile-time half: `LockIsTheAdr0010Union` at module scope. Runtime half:
    // a response literal that declares `lock` and narrows on it, with no cast.
    const response: GetMetaItemResponse = { type: 'object', name: 'customer', item: CUSTOMER, lock: 'full' };
    // Reading it needs no cast; narrowing works.
    const readOnly = response.lock === 'full' || response.lock === 'no-overlay';
    expect(readOnly).toBe(true);
  });
});

describe('GetMetaItemLayeredResponseSchema — the three-layer projection', () => {
  /** What `getMetaItemLayered` returns, and `GET /meta/:type/:name/layers` serves. */
  const LAYERED_BODY = {
    type: 'object',
    name: 'customer',
    code: { name: 'customer', label: 'Customer' },
    overlay: { label: 'Client' },
    overlayScope: 'env',
    effective: { name: 'customer', label: 'Client' },
    _diagnostics: { valid: true },
    lock: 'none',
    editable: true,
    deletable: true,
    resettable: false,
  };

  it('parses the layered body with all three layers intact', () => {
    const parsed = GetMetaItemLayeredResponseSchema.parse(LAYERED_BODY);
    // The whole point of the projection: the layers stay SEPARATE. Collapsing
    // them into one `item` is what the ordinary read does, and doing it here
    // would delete the diagnostic.
    expect(parsed.code).toEqual({ name: 'customer', label: 'Customer' });
    expect(parsed.overlay).toEqual({ label: 'Client' });
    expect(parsed.effective).toEqual({ name: 'customer', label: 'Client' });
    expect(parsed.overlayScope).toBe('env');
    expect(parsed._diagnostics).toEqual({ valid: true });
  });

  it('accepts an uncustomized item — null overlay, null scope', () => {
    const parsed = GetMetaItemLayeredResponseSchema.parse({
      ...LAYERED_BODY,
      overlay: null,
      overlayScope: null,
    });
    expect(parsed.overlay).toBeNull();
    expect(parsed.overlayScope).toBeNull();
  });

  it('accepts an absent `_diagnostics` — types with no registered Zod schema', () => {
    const { _diagnostics: _omitted, ...withoutDiagnostics } = LAYERED_BODY;
    const parsed = GetMetaItemLayeredResponseSchema.parse(withoutDiagnostics);
    expect(parsed._diagnostics).toBeUndefined();
  });

  it('[#29855] accepts the pending draft as a layer — an object, kept as stored', () => {
    // The draft as authored: source labels, no injected platform columns. The
    // schema must hand it through untouched, beside the published layers.
    const draft = { name: 'customer', label: 'Customer (draft)', fields: { tier: { type: 'text', label: 'Tier' } } };
    const parsed = GetMetaItemLayeredResponseSchema.parse({ ...LAYERED_BODY, draft });
    expect(parsed.draft).toEqual(draft);
    // The published layers are unaffected by a pending draft.
    expect(parsed.overlay).toEqual({ label: 'Client' });
    expect(parsed.effective).toEqual({ name: 'customer', label: 'Client' });
  });

  it('[#29855] accepts `draft: null` — no draft is pending', () => {
    const parsed = GetMetaItemLayeredResponseSchema.parse({ ...LAYERED_BODY, draft: null });
    expect(parsed).toHaveProperty('draft', null);
  });

  it('[#29855] still parses an answer without `draft` — an older server that does not serve the layer', () => {
    // LAYERED_BODY carries no `draft` key: absence is "not served", not "no draft".
    expect('draft' in LAYERED_BODY).toBe(false);
    const parsed = GetMetaItemLayeredResponseSchema.parse(LAYERED_BODY);
    expect(parsed).not.toHaveProperty('draft');
  });

  it('REQUIRES the four resolved verdicts — this path always sets them', () => {
    // Unlike the ordinary read there is one producer path here (the layered
    // view skips the cache), so these are guaranteed and declared required.
    // A body missing them is not a layered response.
    for (const key of ['lock', 'editable', 'deletable', 'resettable'] as const) {
      const { [key]: _dropped, ...missing } = LAYERED_BODY;
      expect(() => GetMetaItemLayeredResponseSchema.parse(missing)).toThrow();
    }
  });

  it('[ADR-0131 D6] rejects an overlayScope other than `env` — `org` included: no read serves an organization\'s row', () => {
    for (const overlayScope of ['package', 'org']) {
      expect(() => GetMetaItemLayeredResponseSchema.parse({ ...LAYERED_BODY, overlayScope })).toThrow();
    }
  });

  it('is a DIFFERENT shape from the ordinary read — which is why it got its own path', () => {
    // The layered body carries no `item`, and the ordinary envelope carries no
    // layers. One route answering both is what #5882 was filed about; the
    // assertion states that the two really are distinct resources rather than
    // one schema that could have absorbed the other.
    // Compile-time half: `LayeredCarriesNoItem` / `PlainCarriesNoLayers` at
    // module scope.
    const layered = GetMetaItemLayeredResponseSchema.parse(LAYERED_BODY);
    expect(layered).not.toHaveProperty('item');

    // And the ordinary schema cannot stand in for it at all: the layered body
    // has no `item`, which `GetMetaItemResponseSchema` requires, so it does not
    // merely lose the layers on the way through — it fails outright. That is
    // the sharpest available statement that these are two resources and not one
    // schema stretched over both.
    const throughPlain = GetMetaItemResponseSchema.safeParse(LAYERED_BODY);
    expect(throughPlain.success).toBe(false);
    expect(throughPlain.error?.issues.map((i) => i.path.join('.'))).toContain('item');
  });
});

describe('the read serves the version token; the conflict carries the current one as data', () => {
  const TOKEN = 'hmac-sha256:' + 'a'.repeat(64);

  it('GetMetaItemResponseSchema keeps `version` through a parse — a token, `null`, or absent', () => {
    expect(GetMetaItemResponseSchema.parse({ type: 'view', name: 'grid', item: {}, version: TOKEN }).version).toBe(TOKEN);
    expect(GetMetaItemResponseSchema.parse({ type: 'view', name: 'grid', item: {}, version: null }).version).toBeNull();
    // The cached branch and a `?preview=draft` read publish none: absent is legal and stays absent.
    const cached = GetMetaItemResponseSchema.parse({ type: 'view', name: 'grid', item: {} });
    expect('version' in cached).toBe(false);
  });

  it('rejects a `version` that is not a token', () => {
    expect(() => GetMetaItemResponseSchema.parse({ type: 'view', name: 'grid', item: {}, version: 3 })).toThrow();
  });

  it('MetadataConflictErrorSchema parses the door\'s 409 body with `currentVersion` intact — a token or `null`', () => {
    const body = {
      error: `view/grid has been modified since you loaded it. The version token sent is not the current version (current is ${TOKEN}).`,
      code: 'METADATA_CONFLICT',
      currentVersion: TOKEN,
    };
    expect(MetadataConflictErrorSchema.parse(body).currentVersion).toBe(TOKEN);
    expect(MetadataConflictErrorSchema.parse({ ...body, currentVersion: null }).currentVersion).toBeNull();
  });

  it('REQUIRES `currentVersion` and the one code — absence is not "no row"', () => {
    const body = { error: 'view/grid has been modified since you loaded it.', code: 'METADATA_CONFLICT' };
    expect(MetadataConflictErrorSchema.safeParse(body).success).toBe(false);
    expect(MetadataConflictErrorSchema.safeParse({ ...body, currentVersion: null, code: 'CONCURRENT_UPDATE' }).success).toBe(false);
  });
});

/**
 * #23316 — the automation engine's verdict on a stored flow is reachable and
 * typed on both reads, as a closed set: what an SDK caller branches on without
 * a cast, and the `refused` reason a reader renders.
 */
export type RegistrationIsTheVerdictOrAbsent = Assert< Eq< GetMetaItemResponse['registration'], FlowRegistration | undefined > >;
export type ListRegistrationsAreKeyedVerdicts = Assert< Eq< GetMetaItemsResponse['registrations'], Record<string, FlowRegistration> | undefined > >;

describe('the engine\'s verdict on a stored flow: `registration` beside the item, `registrations` beside the list', () => {
  const FLOW = { name: 'nightly_sync', status: 'active' };
  const REFUSED = { state: 'refused', reason: { message: "Flow 'nightly_sync' rejected: 1 undeclared config key(s)." } };

  it('keeps each verdict through a parse — the `refused` reason with or without the engine\'s code', () => {
    for (const registration of [
      { state: 'registered' },
      { state: 'unregistered' },
      REFUSED,
      { state: 'refused', reason: { code: 'VALIDATION_ERROR', message: 'invalid flow' } },
    ]) {
      expect(GetMetaItemResponseSchema.parse({ type: 'flow', name: 'nightly_sync', item: FLOW, registration }).registration)
        .toEqual(registration);
    }
    // Absent stays absent: no engine judged it, which is never `registered`.
    expect('registration' in GetMetaItemResponseSchema.parse({ type: 'flow', name: 'nightly_sync', item: FLOW })).toBe(false);
  });

  it('is a closed set: no fourth state, and `refused` REQUIRES the reason', () => {
    expect(FlowRegistrationSchema.safeParse({ state: 'running' }).success).toBe(false);
    expect(FlowRegistrationSchema.safeParse({ state: 'refused' }).success).toBe(false);
    expect(FlowRegistrationSchema.safeParse({ state: 'refused', reason: { code: 'X' } }).success).toBe(false);
  });

  it('the list keeps `registrations` keyed by name through a parse', () => {
    const parsed = GetMetaItemsResponseSchema.parse({
      type: 'flow',
      items: [FLOW],
      registrations: { nightly_sync: REFUSED },
    });
    expect(parsed.registrations).toEqual({ nightly_sync: REFUSED });
    expect('registrations' in GetMetaItemsResponseSchema.parse({ type: 'flow', items: [FLOW] })).toBe(false);
  });
});

/**
 * #36894 — when each listed item last changed, `changedAt` beside the list,
 * keyed by name: an ISO-8601 instant in UTC written with `Z`, and absent when
 * no listed item is served from a stored row.
 */
export type ListChangedAtIsKeyedInstants = Assert< Eq< GetMetaItemsResponse['changedAt'], Record<string, string> | undefined > >;

describe('`changedAt` beside the list: when each listed item\'s served row last changed', () => {
  const BOARD = { name: 'sales_board', label: 'Sales' };

  it('keeps the instants keyed by name through a parse, and absence stays absence', () => {
    const changedAt = { sales_board: '2026-11-24T10:15:00.000Z', ops_board: '2026-11-20T08:00:00Z' };
    expect(GetMetaItemsResponseSchema.parse({ type: 'dashboard', items: [BOARD], changedAt }).changedAt).toEqual(changedAt);
    expect('changedAt' in GetMetaItemsResponseSchema.parse({ type: 'dashboard', items: [BOARD] })).toBe(false);
  });

  it('refuses a value that is not an instant in UTC with `Z`: an offset, a local time, a bare date, a number', () => {
    for (const value of ['2026-11-24T18:15:00+08:00', '2026-11-24T10:15:00', '2026-11-24', 'yesterday', 1764000000000]) {
      const result = GetMetaItemsResponseSchema.safeParse({ type: 'dashboard', items: [BOARD], changedAt: { sales_board: value } });
      expect(result.success, String(value)).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['changedAt', 'sales_board']);
    }
  });
});

/**
 * #24298 — a pending draft's per-key provenance, `draftChanges`, beside the
 * item on the draft read: a closed `by` vocabulary, a path that is an ARRAY of
 * keys, and absence kept distinct from "nothing changed". Typed at the level
 * an SDK caller branches on, and deliberately not on the `_drafts` row.
 */
type DraftChange = NonNullable<GetMetaItemResponse['draftChanges']>[number];
export type DraftChangeByIsTheClosedSurfaceSet = Assert< Eq< DraftChange['by'], 'copilot' | 'mcp' | 'studio' | 'api' > >;
// #27176 — the OAuth client an `mcp` write was made by: an id, an optional name, and absent otherwise.
export type DraftChangeClientIsOptional = Assert< Eq< DraftChange['client'], { id: string; name?: string | undefined } | undefined > >;
export type DraftChangePathIsAnArrayOfKeys = Assert< Eq< DraftChange['path'], string[] > >;
export type DraftChangeActorIsIdOrNull = Assert< Eq< DraftChange['actor'], string | null > >;
export type DraftChangesMayBeAbsent = Assert< Eq< undefined extends GetMetaItemResponse['draftChanges'] ? true : false, true > >;
export type DraftsRowCarriesNoDraftChanges = Assert< Eq< 'draftChanges' extends keyof ListDraftsResponse['drafts'][number] ? true : false, false > >;

describe('`draftChanges` — which surface last changed each key of a pending draft, beside the item', () => {
  const VIEW = { name: 'loan_board', label: 'Loans', columns: ['title', 'due_on'] };
  const AT = '2026-10-18T11:02:38.000Z';
  const ENTRIES = [
    { path: [], by: 'copilot', actor: 'usr_1', at: AT },
    { path: ['columns'], by: 'studio', actor: 'usr_1', at: AT },
    { path: ['fields', 'account.name', 'readable'], by: 'api', actor: null, at: AT },
    { path: ['label'], by: 'mcp', actor: 'usr_1', at: AT, client: { id: 'cli_1', name: 'Claude' } },
    { path: ['description'], by: 'mcp', actor: 'usr_1', at: AT },
  ];
  const DRAFT_READ = { type: 'view', name: 'loan_board', item: VIEW, version: 'v1', draftChanges: ENTRIES };

  it('keeps every entry through a parse — each surface, a root path, a dotted KEY and a null actor', () => {
    expect(GetMetaItemResponseSchema.parse(DRAFT_READ).draftChanges).toEqual(ENTRIES);
  });

  it('an older response without the key still parses, and the key stays ABSENT — never defaulted to []', () => {
    const parsed = GetMetaItemResponseSchema.parse({ type: 'view', name: 'loan_board', item: VIEW, version: 'v1' });
    expect('draftChanges' in parsed).toBe(false);
  });

  /** The issue a refused body raises, located — never a bare "it failed". */
  const issueOf = (draftChanges: unknown) => {
    const verdict = GetMetaItemResponseSchema.safeParse({ ...DRAFT_READ, draftChanges });
    expect(verdict.success).toBe(false);
    return verdict.success ? undefined : verdict.error.issues[0];
  };

  it('refuses a surface outside the closed set, at the entry\'s `by`', () => {
    for (const by of ['ai', 'user', 'MCP', 'Copilot']) {
      expect(issueOf([{ ...ENTRIES[0], by }])).toMatchObject({ code: 'invalid_value', path: ['draftChanges', 0, 'by'] });
    }
  });

  it('#27176 — refuses a client with no id, an empty id, an empty name or an unknown member, at the entry\'s `client`', () => {
    for (const client of [{}, { id: '' }, { id: 'cli_1', name: '' }, { id: 'cli_1', secret: 's' }, 'cli_1']) {
      expect(issueOf([{ ...ENTRIES[3], client }])?.path?.slice(0, 3)).toEqual(['draftChanges', 0, 'client']);
    }
  });

  it('refuses a dotted-string path and an empty key segment — a path is an array of stored keys', () => {
    expect(issueOf([{ ...ENTRIES[1], path: 'fields.renewal_count' }]))
      .toMatchObject({ code: 'invalid_type', path: ['draftChanges', 0, 'path'] });
    expect(issueOf([{ ...ENTRIES[1], path: ['fields', ''] }]))
      .toMatchObject({ code: 'too_small', path: ['draftChanges', 0, 'path', 1] });
  });

  it('refuses an entry without its write\'s time, or with one that is not an ISO-8601 instant', () => {
    const withoutAt: Record<string, unknown> = { ...ENTRIES[0] };
    delete withoutAt.at;
    expect(issueOf([withoutAt])).toMatchObject({ code: 'invalid_type', path: ['draftChanges', 0, 'at'] });
    expect(issueOf([{ ...ENTRIES[0], at: 'two minutes ago' }]))
      .toMatchObject({ code: 'invalid_format', path: ['draftChanges', 0, 'at'] });
  });
});

/**
 * #27842 — the packaged actions the activation ledger switches off, beside an
 * object on all three reads: typed as a name list (the list keyed by object
 * name), optional, and never defaulted — absence means no ledger answered.
 */
export type DisabledActionsAreNamesOrAbsent = Assert< Eq< GetMetaItemResponse['disabledActions'], string[] | undefined > >;
export type CachedDisabledActionsAreNamesOrAbsent = Assert< Eq< GetMetaItemCachedResponse['disabledActions'], string[] | undefined > >;
export type ListDisabledActionsAreKeyedByObject = Assert< Eq< GetMetaItemsResponse['disabledActions'], Record<string, string[]> | undefined > >;

describe('`disabledActions` beside an object: the names, `[]`, or absent (#27842)', () => {
  const TASK = {
    name: 'showcase_task',
    actions: [{ name: 'showcase_mark_done', label: 'Mark Done' }, { name: 'showcase_snooze', label: 'Snooze' }],
  };

  it('keeps the names through a parse, beside an item whose `actions` are untouched', () => {
    const parsed = GetMetaItemResponseSchema.parse({
      type: 'object', name: 'showcase_task', item: TASK, disabledActions: ['showcase_mark_done'],
    });
    expect(parsed.disabledActions).toEqual(['showcase_mark_done']);
    expect(parsed.item).toEqual(TASK);
  });

  it('`[]` survives a parse as `[]`, and an absent key stays ABSENT — never defaulted to `[]`', () => {
    expect(GetMetaItemResponseSchema.parse({ type: 'object', name: 'showcase_task', item: TASK, disabledActions: [] })
      .disabledActions).toEqual([]);
    expect('disabledActions' in GetMetaItemResponseSchema.parse({ type: 'object', name: 'showcase_task', item: TASK }))
      .toBe(false);
    expect('disabledActions' in GetMetaItemCachedResponseSchema.parse({ data: TASK, notModified: false })).toBe(false);
  });

  it('the cached default door carries it beside `data`', () => {
    const parsed = GetMetaItemCachedResponseSchema.parse({
      data: TASK, notModified: false, disabledActions: ['showcase_mark_done'],
    });
    expect(parsed.disabledActions).toEqual(['showcase_mark_done']);
  });

  it('the list keeps it keyed by object name, `[]` entries included', () => {
    const parsed = GetMetaItemsResponseSchema.parse({
      type: 'object',
      items: [TASK, { name: 'showcase_project' }],
      disabledActions: { showcase_task: ['showcase_mark_done'], showcase_project: [] },
    });
    expect(parsed.disabledActions).toEqual({ showcase_task: ['showcase_mark_done'], showcase_project: [] });
    expect('disabledActions' in GetMetaItemsResponseSchema.parse({ type: 'object', items: [TASK] })).toBe(false);
  });

  it('refuses a name that is not a string, located at the key', () => {
    const verdict = GetMetaItemResponseSchema.safeParse({
      type: 'object', name: 'showcase_task', item: TASK, disabledActions: [{ name: 'showcase_mark_done' }],
    });
    expect(verdict.success).toBe(false);
    if (!verdict.success) expect(verdict.error.issues[0]?.path).toEqual(['disabledActions', 0]);
  });
});

/**
 * [#28001] `cascadeDeleteObjects` beside an object, on both item reads: typed
 * as a list of object names, optional, and never defaulted — absence means no
 * engine answered. The list read carries none.
 */
export type CascadeDeleteObjectsAreNamesOrAbsent = Assert< Eq< GetMetaItemResponse['cascadeDeleteObjects'], string[] | undefined > >;
export type CachedCascadeDeleteObjectsAreNamesOrAbsent = Assert< Eq< GetMetaItemCachedResponse['cascadeDeleteObjects'], string[] | undefined > >;

describe('`cascadeDeleteObjects` beside an object: the names, `[]`, or absent (#28001)', () => {
  const LEAD = { name: 'crm_lead', fields: { name: { name: 'name', type: 'text' } } };

  it('keeps the names through a parse, beside an item that does not carry them', () => {
    const parsed = GetMetaItemResponseSchema.parse({
      type: 'object', name: 'crm_lead', item: LEAD, cascadeDeleteObjects: ['crm_campaign_member'],
    });
    expect(parsed.cascadeDeleteObjects).toEqual(['crm_campaign_member']);
    expect(parsed.item).toEqual(LEAD);
  });

  it('`[]` survives a parse as `[]`, and an absent key stays ABSENT — never defaulted to `[]`', () => {
    expect(GetMetaItemResponseSchema.parse({ type: 'object', name: 'crm_lead', item: LEAD, cascadeDeleteObjects: [] })
      .cascadeDeleteObjects).toEqual([]);
    expect('cascadeDeleteObjects' in GetMetaItemResponseSchema.parse({ type: 'object', name: 'crm_lead', item: LEAD }))
      .toBe(false);
    expect('cascadeDeleteObjects' in GetMetaItemCachedResponseSchema.parse({ data: LEAD, notModified: false })).toBe(false);
  });

  it('the cached default door carries it beside `data`', () => {
    const parsed = GetMetaItemCachedResponseSchema.parse({
      data: LEAD, notModified: false, cascadeDeleteObjects: ['crm_campaign_member'],
    });
    expect(parsed.cascadeDeleteObjects).toEqual(['crm_campaign_member']);
  });

  it('refuses an entry that is not an object name string, located at the key', () => {
    const verdict = GetMetaItemResponseSchema.safeParse({
      type: 'object', name: 'crm_lead', item: LEAD, cascadeDeleteObjects: [{ object: 'crm_campaign_member' }],
    });
    expect(verdict.success).toBe(false);
    if (!verdict.success) expect(verdict.error.issues[0]?.path).toEqual(['cascadeDeleteObjects', 0]);
  });
});

/**
 * [#47369] `clearedReferences` beside an object, on the item read alone: the
 * protocol's cached method does not declare it, because only a door that
 * filters it for its caller may serve it.
 */
export type ClearedReferencesArePairsOrAbsent = Assert< Eq< GetMetaItemResponse['clearedReferences'], Array<{ object: string; field: string }> | undefined > >;
export type CachedMethodServesNoClearedReferences = Assert< Eq< Extract<keyof GetMetaItemCachedResponse, 'clearedReferences'>, never > >;

describe('`clearedReferences` beside an object: the pairs, `[]`, or absent (#47369)', () => {
  const read = (clearedReferences?: unknown) => GetMetaItemResponseSchema.safeParse({
    type: 'object', name: 'crm_account', item: { name: 'crm_account' }, ...(clearedReferences === undefined ? {} : { clearedReferences }),
  });

  it('keeps the pairs and `[]` through a parse, and an absent key stays absent', () => {
    const pairs = [{ object: 'crm_contact', field: 'account' }];
    expect(read(pairs).data?.clearedReferences).toEqual(pairs);
    expect(read([]).data?.clearedReferences).toEqual([]);
    expect('clearedReferences' in read().data!).toBe(false);
  });

  it('refuses an entry that names no field', () => {
    expect(read([{ object: 'crm_contact' }]).success).toBe(false);
  });
});
