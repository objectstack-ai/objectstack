// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #2567 — anonymous posture must be UNIFORM across HTTP surfaces, not just the
// REST `/data` routes proven by showcase-anonymous-deny.dogfood.test.ts. Before
// this fix, on a `requireAuth` deployment `/data/*` denied anonymous callers
// while sibling surfaces reached ObjectQL without the gate:
//   - the metadata endpoints (`/meta`)
//   - the raw-hono standard `/data` routes (order-dependent shadowing) — that
//     surface has since been deleted outright (#4073), which removes the entry
//     point rather than gating it
//   - the DISPATCHER-mounted execution surfaces `/actions/*` and `/automation/*`
//     (#5519, gated by PR #5569 — see the block below)
//
// This proof boots the real showcase HTTP stack ON THE PLATFORM DEFAULT (the
// verify harness passes no `requireAuth` override, so the flipped secure default
// is what a fresh production deployment gets) and asserts every surface denies
// an anonymous caller with 401 while an authenticated member is unaffected.
//
// ── #11373: `/meta` means its WRITE doors too, not just a read ──────────────
//
// The `/meta` surface entered this file as a single anonymous `GET`, which is
// the shape the leak it was built for had. objectui#5828 then asked the other
// half — a guest / previewMode boot writes an `@anon` metadata seed, so does the
// server refuse an anonymous WRITE? — and no artifact in this repo answered it
// end-to-end. The mutating routes are now driven here as real HTTP (six when
// #11373 measured; five since commit 7986d973f (D3) retired the compound save — see the
// retired-door case beside the table). The reading is recorded in full at the
// door table below; the short version is that the umbrella already refused all
// of them, so #11373 is a measurement plus its pin, not a fix.
//
// ── Why `/actions` and `/automation` are here (#5570) ────────────────────────
//
// `authz-conformance.matrix.ts` names THIS FILE as the proof artifact for the
// "#2567 anonymous posture is uniform across surfaces" claim. #5519 then found
// the claim false on exactly two surfaces this file did not drive: anonymous
// callers could POST a `script` action (whose body runs `isSystem: true`
// elevated) and could trigger, list, or DEREGISTER automation flows. The
// artifact was silent throughout — a declared ≠ proven gap living in the test
// layer. PR #5569 built the gate in `packages/runtime`; #5570 is the evidence
// half, so the proof file once again covers everything the matrix row claims
// it covers.
//
// ADR-0056 D10 — the authz-conformance matrix rows this file is the cited proof
// for; `authz-conformance.test.ts` asserts the pairing is mutual (#7976). One
// per SURFACE, each with its own anonymous-401 cases below. It deliberately does
// NOT claim `anonymous-deny`: the REST `/data` cases here are the cross-surface
// contrast, and that row's cited proof is showcase-anonymous-deny.dogfood.test.ts.
// authz-row: anonymous-deny-meta
// authz-row: anonymous-deny-actions
// authz-row: anonymous-deny-automation
// authz-row: anonymous-deny-packages
// authz-row: anonymous-deny-analytics
// authz-row: anonymous-deny-api-description
// authz-row: anonymous-deny-user-work
// authz-row: anonymous-deny-recycle-bin
// authz-row: anonymous-deny-i18n
//
// ── Why the translation faces are here (#22432) ────────────────────────────
//
// The `/i18n` dispatcher domain was the one dispatcher domain serving the
// application's own vocabulary without the floor: on a stock boot an
// unauthenticated caller was served the translation bundle — the labels of
// every object, field, app and page — while the metadata read of the same
// objects answered it 401. Each mounted face is driven below anonymously (401
// in the dispatcher-wrapper envelope, nothing of the bundle served) and with a
// signed-in member as the 200 control, on this one boot, and each anonymous
// denial is classified into the dispatcher-wrapper family.
//
// ── Why the API-description endpoints are here (#22430) ────────────────────
//
// `@objectstack/rest`'s `registerOpenApiEndpoints` mounts the API-description
// endpoint — the document — and until #22430 its handler did not ask who was
// calling: on a stock boot it answered an unauthenticated caller 200, exactly
// as it answered a signed-in one, while the record doors beside it answered
// 401. It is driven below anonymously (401 in the REST flat envelope, nothing
// of it served) and with a signed-in member as the 200 control, on this one
// boot. Its viewer page, `/docs`, was the second endpoint until #25104 retired
// it; the retired path is driven below too, and answers the host's ordinary
// not-found to everyone.
//
// ── Why the analytics faces are here (#21061) ──────────────────────────────
//
// The analytics dispatcher domain was the one data-serving dispatcher domain
// without the floor: on a stock boot its faces (cube read, SQL echo, meta)
// answered an unauthenticated caller 200 while the record doors and the
// analytics dataset door beside them answered 401. Each face is driven below
// anonymously (well-formed AND malformed body — the floor runs before the body
// validator) and with a signed-in member as the 200 control, and each anonymous
// denial is classified into the dispatcher-wrapper family.
//
// The value this boot adds OVER #5569's own runtime integration test
// (`dispatcher-plugin.anonymous-gate.integration.test.ts`) is precisely the
// comparison that test documented it could NOT make: it boots a LiteKernel that
// mounts no `/data` and no `/meta`, so it had no second surface to contrast
// against. Here all four surfaces are served by ONE process — and by TWO
// different registration paths (`@objectstack/rest` owns `/data` + `/meta`;
// `dispatcher-plugin.ts` mounts `/actions` + `/automation` straight onto the
// host server) — which is the divergence #5519 was about in the first place.

import { describe, it, expect, beforeAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import {
  ANONYMOUS_DENY_BODY,
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  ANONYMOUS_DENY_STATUS,
} from '@objectstack/core';
import { getSharedShowcase } from './shared-showcase.js';

const OBJ = '/data/showcase_private_note';

// `showcase_mark_done` is a `type: 'script'` action declared on `showcase_task`
// whose body performs an `api.write` update — the exact action #5519 measured
// answering 200 to an anonymous caller. The record id is deliberately a
// non-existent one: the gate is the FIRST statement of `handleActionsRequest`,
// so an anonymous request is refused before any object, action or record is
// resolved. Needing a real record to get a 401 would mean the gate had moved
// behind the lookups.
const ACTION = '/actions/showcase_task/showcase_mark_done/anon-probe-id';
// A real showcase flow declaration, so the deregister case names something that
// genuinely exists in the app's metadata.
const FLOW = 'showcase_reassign_wizard';

// ── #21060 — the two `@objectstack/rest` families this file did not drive ───
//
// The checklist item this file pins (`access-security.anonymous-deny-surfaces`)
// names SIX surface families (seven since the analytics family below joined at
// #21061), and until #21060 this file drove four of those six:
// the cross-object `POST /batch` and the ADR-0090 D6 `/security/explain` pair
// were checked by hand on every QA run and by nothing else. Both are
// `@objectstack/rest` routes whose handler opens with `enforceAuth`, so both
// answer the REST seam's flat envelope — measured live by QA run #21056
// (6/6 `401 UNAUTHENTICATED` across the item's families).
//
// The batch body is the checklist's own probe — an EMPTY operation list, which
// carries nothing to write — so the anonymous case also shows the floor runs
// before the body is judged, and the member contrast below cannot mutate the
// shared stack whatever the batch validator answers. The explain probe is a
// read, and names a real object so a member's answer is about authorization,
// never about the target.
const BATCH = '/batch';
const BATCH_PROBE_BODY = { operations: [] } as const;
const EXPLAIN = '/security/explain?object=showcase_task&operation=read';

// ── #21061 — the analytics faces (dispatcher-mounted; runtime domains/analytics.ts)
//
// One handler body serves all three, so the floor is its first statement. The
// cube is a real showcase object (an inferred cube), so the member control is
// a real 200 read and not a 404 that would make the anonymous 401 vacuous. The
// malformed body is one the entry validator refuses with 400 — for a caller who
// gets that far. Labels name the FACE, never the request (#21061's pin rule).
interface AnalyticsFace {
  readonly face: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body?: unknown;
  readonly malformed?: unknown;
}
const ANALYTICS_VALID_BODY = { cube: 'showcase_task', measures: ['count'] };
const ANALYTICS_MALFORMED_BODY = { filters: { done: true } };
const ANALYTICS_FACES: readonly AnalyticsFace[] = [
  { face: 'the analytics cube-read face', method: 'POST', path: '/analytics/query', body: ANALYTICS_VALID_BODY, malformed: ANALYTICS_MALFORMED_BODY },
  { face: 'the analytics SQL face', method: 'POST', path: '/analytics/sql', body: ANALYTICS_VALID_BODY, malformed: ANALYTICS_MALFORMED_BODY },
  { face: 'the analytics meta face', method: 'GET', path: '/analytics/meta' },
];

// ── #22430 — the API-description endpoints (@objectstack/rest) ──────────────
//
// It registers on every base the server mounts; this boot mounts only the
// unscoped one (the showcase does not enable project scoping), and the
// environment-scoped twin — the same handler closure — is pinned per base in
// `packages/rest/src/rest-api-description-anonymous-deny.test.ts`.
interface ApiDescriptionEndpoint {
  readonly endpoint: string;
  readonly path: string;
}
const API_DESCRIPTION_ENDPOINTS: readonly ApiDescriptionEndpoint[] = [
  { endpoint: 'the API-description document', path: '/openapi.json' },
];

/** [#25104] The retired viewer page's path, and a path nothing ever served, for the not-found control. */
const RETIRED_VIEWER_PATH = '/docs';
const NEVER_SERVED_PATH = '/this-route-does-not-exist';

// ── #30205 — a user's assigned work, counted and handed over (@objectstack/rest)
//
// Both handlers open with the floor, ahead of the query-parameter check and
// any engine read. The ids are ones no user holds, so the member controls
// read nothing and write nothing: the count answers an empty summary, and the
// hand-over refuses the unknown target before any write.
interface UserWorkFace {
  readonly face: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body?: unknown;
}
const USER_WORK_FACES: readonly UserWorkFace[] = [
  { face: 'the assigned-work count', method: 'GET', path: '/security/users/usr_nobody_30205/assigned-work' },
  {
    face: 'the assigned-work hand-over', method: 'POST', path: '/security/users/usr_nobody_30205/assigned-work/transfer',
    body: { toUserId: 'usr_nobody_either_30205' },
  },
];

// ── #30237 — the recycle bin's doors (@objectstack/rest, ADR-0148)
//
// All five handlers (the overview since #39474) open with the floor after resolving the caller, ahead of
// the query-parameter checks, the object's exposure gate and any engine call.
// The entry id is one no entry holds, so the admin controls restore and purge
// nothing: each reaches the engine and is answered its own not-found.
interface RecycleBinFace {
  readonly face: string;
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
}
const RECYCLE_BIN_PATH = '/data/showcase_task/recycle-bin';
const RECYCLE_BIN_FACES: readonly RecycleBinFace[] = [
  { face: 'the recycle-bin listing', method: 'GET', path: RECYCLE_BIN_PATH },
  { face: 'the recycle-bin restore', method: 'POST', path: `${RECYCLE_BIN_PATH}/rb_nobody_30237/restore` },
  { face: 'the recycle-bin purge', method: 'DELETE', path: `${RECYCLE_BIN_PATH}/rb_nobody_30237` },
  { face: 'the recycle-bin empty', method: 'DELETE', path: RECYCLE_BIN_PATH },
  // [#39474] The overview across every object whose bin the caller manages.
  { face: 'the recycle-bin overview', method: 'GET', path: '/data/recycle-bin' },
];

// ── #22432 — the translation faces (dispatcher-mounted; runtime domains/i18n.ts)
//
// One handler body serves every face, so the floor is its first statement. The
// locale and the object are the showcase's own (`zh-CN` is a declared
// supported locale with a bundle; `showcase_task` carries translated field
// labels in it), so the member control is a real served answer and not an
// empty one that would make the anonymous 401 vacuous. Labels name the FACE,
// never the request.
interface I18nFace {
  readonly face: string;
  readonly path: string;
  /** What a signed-in member's `data` must carry, so the control is a real serve. */
  readonly expectServed: (data: Record<string, any>) => void;
}
const I18N_FACES: readonly I18nFace[] = [
  {
    face: 'the locale list', path: '/i18n/locales',
    expectServed: (data) => {
      // [#39867] One entry per language, by its platform table tag: the declared `zh-CN` lists as `zh-Hans`.
      expect((data.locales as Array<{ code: string }>).map((l) => l.code)).toEqual(expect.arrayContaining(['en', 'zh-Hans']));
    },
  },
  {
    face: 'the translation bundle', path: '/i18n/translations/zh-CN',
    expectServed: (data) => {
      expect(data.locale).toBe('zh-CN');
      expect(data.translations?.objects?.showcase_task?.label).toBe('任务');
    },
  },
  {
    face: 'the field labels', path: '/i18n/labels/showcase_task/zh-CN',
    expectServed: (data) => {
      expect(data.object).toBe('showcase_task');
      expect(data.labels?.title?.label).toBe('标题');
    },
  },
];

// ── #11373 — the /meta WRITE doors, driven through the REAL mount ──────────
//
// The `/meta` cases above this line were, for this file's whole life, ONE
// anonymous `GET`. That left the question objectui#5828 raised unanswerable
// from any artifact in the repo: a guest / previewMode boot there writes an
// `@anon` metadata seed, and nothing here said whether the server refuses it.
//
// It was not that the refusal was unpinned — it was pinned in the WRONG LAYER.
// `packages/rest/src/meta-write-door-capability-enumeration.test.ts` already
// asserts a 401 on the mutating doors, but it constructs a `RestServer` over a
// `vi.fn()` transport and invokes `route.handler(req, res)` directly. That
// proves the handler wrapper refuses a context it was handed; it cannot prove
// the composed app routes a real `PUT /api/v1/meta/...` into that wrapper at
// all. Those are different claims, and only the second one is what a guest
// browser actually meets.
//
// So these cases drive the doors as HTTP, on the same booted showcase the rest
// of this file uses. Measured 2026-08-23 on this stack, all doors then mounted:
//   anonymous                      → 401 UNAUTHENTICATED, rest-flat envelope
//   member (no manage_metadata)    → 403 FORBIDDEN  ← a DIFFERENT gate
//   dev admin, same URL/method/body→ the door runs; `PUT` persisted and the
//                                    read-back flipped 404 → 200
// The admin leg is the reverse-check and deliberately does NOT live here: it
// WRITES metadata, which the shared-showcase eligibility rules forbid (see
// `shared-showcase.ts`). Its transcript is on #11373 and in that PR's body.
//
// Every door names a NON-EXISTENT object/view on purpose — the same discipline
// the `/packages` block below states for its `:id`. The auth floor is the first
// thing each door meets, so a refusal must not need a real target; and it makes
// these cases safe-by-construction for the shared stack, since a door that
// somehow ran would still find nothing to mutate.
const META_PROBE_OBJECT = 'anon_probe_object_11373';
const META_PROBE_VIEW = 'anon_probe_view_11373';

interface MetaWriteDoor {
  readonly seam: string;
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}

/**
 * The five mutating `/meta` routes `registerMetadataEndpoints` composes.
 *
 * There were six when #11373 measured: `PUT /meta/:type/:section/:name` (the
 * compound save) was retired by commit 7986d973f (D3) — the item-name grammar (commit 311433f6b)
 * refuses every slash-bearing name, so the arity addressed only names that can
 * no longer exist. A retired door cannot sit in this table: the registered-door
 * anti-vacuity leg below asserts `.not.toBe(404)`, which is exactly what a
 * retired route answers. Its own case lives beside these — the compound
 * spelling must now be unrouted for EVERYONE, anonymous or not (405 with
 * `Allow: GET, HEAD` since the qualified read, ADR-0150 D5, shares its shape).
 */
const META_WRITE_DOORS: readonly MetaWriteDoor[] = [
  { seam: 'POST /meta/_migrate-stored', method: 'POST', path: '/meta/_migrate-stored', body: {} },
  {
    seam: 'PUT /meta/:type/:name (save)', method: 'PUT', path: `/meta/object/${META_PROBE_OBJECT}`,
    // A body that PASSES author-time validation, so a missing gate would be a
    // completed write rather than a 422 that merely looks like a refusal.
    body: { name: META_PROBE_OBJECT, label: 'Anon Probe', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
  },
  { seam: 'DELETE /meta/:type/:name (reset)', method: 'DELETE', path: `/meta/object/${META_PROBE_OBJECT}` },
  { seam: 'POST /meta/:type/:name/publish', method: 'POST', path: `/meta/object/${META_PROBE_OBJECT}/publish`, body: {} },
  { seam: 'POST /meta/:type/:name/rollback', method: 'POST', path: `/meta/object/${META_PROBE_OBJECT}/rollback`, body: { toVersion: 1 } },
];

/** The retired compound-save spelling (commit 7986d973f, D3) — routed nowhere, for anyone. */
const RETIRED_COMPOUND_PATH = `/meta/object/views/${META_PROBE_VIEW}`;

// ── #5632 — the TWO declared anonymous-401 envelopes, as executable rules ───
//
// `ANONYMOUS_DENY_BODY`'s docstring in `@objectstack/core` used to call itself
// "the single 401 body shape every seam returns". It never was: it is the REST
// seam's shape, and the five dispatcher-mounted domains answer their own
// wrapper. #5632 narrowed that docstring; the declarations here are the
// executable half of the same statement, so the narrowed comment cannot rot
// back into a lie without CI saying so.
//
// ── Division of labour with the #5631 slice at the bottom of this file ─────
//
// That case reads EACH FAMILY in its own declared shape and pins the code and
// message the two share, spelled as string literals. Two things it cannot fail
// on, by construction:
//   1. a body that satisfies NEITHER declared envelope yet still survives —
//      `toMatchObject` ignores unknown keys, so a re-nested or hybrid third
//      dialect can pass it as long as the matched subset is still in there;
//   2. drift between the literals spelled in this file and the constants
//      `@objectstack/core` actually exports — the literals would just go stale.
//
// The cases added below close exactly those two and nothing else: every
// anonymous 401 body is classified into EXACTLY ONE of the two declared
// families by mutually exclusive predicates, that family is checked against a
// declared seam→owner map, and only then are the code and message read —
// through THAT family's own reader — and compared to the exported constants.
// Deliberately NO `??` chain across the families: a tolerant cross-family read
// is the very shape #5632 exists to keep out of this codebase.

type DenyFamily = 'rest-flat' | 'dispatcher-wrapper';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The REST seam's envelope — `@objectstack/rest` `enforceAuth` writing
 * `ANONYMOUS_DENY_BODY` verbatim. The machine code IS the top-level `error`
 * value — and, since #9487, also the top-level `code` key (additive); there is
 * no wrapper around it and no `success` flag. The predicate deliberately does
 * not require `code`: family membership is judged on the discriminating keys,
 * and the exact body is pinned strictly elsewhere in this file.
 */
const isRestFlatDeny = (body: unknown): boolean =>
  isRecord(body)
  && typeof body.error === 'string'
  && typeof body.message === 'string'
  && !('success' in body);

/**
 * The dispatcher's envelope — what `deps.error(msg, status, { code })` writes
 * in `domains/{ai,meta,security,actions,automation}.ts`. The code lives one
 * level down under `error.code` and the status is restated in the body.
 */
const isDispatcherWrapperDeny = (body: unknown): boolean => {
  if (!isRecord(body) || body.success !== false || 'message' in body) return false;
  const err = body.error;
  return isRecord(err)
    && typeof err.code === 'string'
    && typeof err.message === 'string'
    && typeof err.httpStatus === 'number';
};

// The closed world. The two predicates are mutually exclusive where it counts:
// `error` is a STRING in one and an OBJECT in the other, and each rejects the
// other's discriminating key. Anything else on the wire matches neither.
const DENY_ENVELOPES: Record<DenyFamily, (body: unknown) => boolean> = {
  'rest-flat': isRestFlatDeny,
  'dispatcher-wrapper': isDispatcherWrapperDeny,
};

/**
 * Every declared envelope a body satisfies. The contract is EXACTLY ONE entry:
 * an empty result means a third dialect reached the wire, two entries would
 * mean the declarations stopped being mutually exclusive, and the wrong single
 * entry means that seam changed family.
 */
const declaredFamiliesOf = (body: unknown): DenyFamily[] =>
  (Object.keys(DENY_ENVELOPES) as DenyFamily[]).filter((family) => DENY_ENVELOPES[family](body));

/** Read code + message with the family's OWN reader. Never a cross-family `??`. */
const readDenial = (family: DenyFamily, body: unknown): { code: unknown; message: unknown } => {
  if (!isRecord(body)) return { code: undefined, message: undefined };
  if (family === 'rest-flat') return { code: body.error, message: body.message };
  const err: Record<string, unknown> = isRecord(body.error) ? body.error : {};
  return { code: err.code, message: err.message };
};

describe('showcase: anonymous posture is uniform across surfaces (#2567)', () => {
  let stack: VerifyStack;
  let memberToken: string;
  // [#11373] The dev admin, for the READ-BACK that proves the anonymous write
  // attempts left nothing behind. Read-only here — this file writes no metadata.
  let adminToken: string;

  beforeAll(async () => {
    stack = await getSharedShowcase(); // platform default (deny anonymous)
    adminToken = await stack.signIn();
    memberToken = await stack.signUp('surfaces-member@verify.test');
  }, 60_000);

  /** An HTTP call carrying no credential of any kind. */
  const anon = (method: string, path: string, body?: unknown) =>
    stack.api(path, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });

  // ── /meta ──────────────────────────────────────────────────────────────
  it('anonymous GET /meta is denied (401)', async () => {
    const r = await stack.api('/meta', { method: 'GET' });
    expect(r.status, 'anonymous metadata read must be 401').toBe(401);
  });

  it('an authenticated member is NOT denied on /meta (deny targets anonymity)', async () => {
    const r = await stack.apiAs(memberToken, 'GET', '/meta');
    expect(r.status, 'authenticated metadata read must clear the auth gate').not.toBe(401);
    // [#26571] access-security.anonymous-deny-surfaces acceptance[4] scores the
    // member's /meta read at 200, not merely "past the floor": the same read the
    // anonymous caller is refused is served to a signed-in baseline member.
    expect(r.status, 'a signed-in member is served the metadata read').toBe(200);
  });

  // ── a declared-public route (#26571, acceptance[5]) ──────────────────────
  //
  // The other side of the gate. `GET /api/v1/forms/:slug` is the rest-route
  // ledger's `public` disposition (forms family), and the showcase's
  // `contact-us` form declares anonymous sharing. On this same platform-default
  // boot, where every surface above answers an anonymous caller 401, that
  // route answers the anonymous caller with the form: the deny keys on the
  // route's declared posture, it does not blanket the server.
  it('[#26571] an anonymous caller is served a declared-public forms route — not 401', async () => {
    const r = await anon('GET', '/forms/contact-us');
    expect(r.status, 'the declared-public form route must not be gated').not.toBe(401);
    expect(r.status, 'and it serves the form').toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body.object, 'the served form is the showcase intake').toBe('showcase_inquiry');
  });

  // ── /meta WRITE doors (#11373) ─────────────────────────────────────────
  it.each(META_WRITE_DOORS.map((d) => [d.seam, d] as const))(
    'anonymous %s is denied (401) — the metadata plane is not anonymously writable',
    async (_seam, door) => {
      const r = await anon(door.method, door.path, door.body);
      expect(r.status, `${door.seam}: an anonymous metadata WRITE must be 401`).toBe(401);
    },
  );

  it.each(META_WRITE_DOORS.map((d) => [d.seam, d] as const))(
    'an authenticated member is NOT denied on %s — and is NOT 404, so the door is really there',
    async (_seam, door) => {
      // The reverse-check, in the form this shared stack can hold. Two claims,
      // and the pin is worth nothing without both:
      //
      //  `.not.toBe(401)` — the 401 above is about ANONYMITY. Same URL, same
      //  method, same body, one process, one second apart: a session changes
      //  the answer, so the refusal is the auth floor and not the door being
      //  broken. (Deliberately not `.toBe(403)`. A member's exact status is the
      //  capability gate's business — commit b5378550e's proof owns that, and pinning it
      //  here would make this file red for another proof's reasons. Measured
      //  today it is 403 FORBIDDEN `manage_metadata` on all six.)
      //
      //  `.not.toBe(404)` — the anti-vacuity half. A probe with a typo'd path
      //  or an unrouted method would 404, and an anonymous 404 is not a 401, so
      //  the case above would have gone red — but only for the doors that still
      //  route. This states the reachability directly instead of inferring it.
      const r = await stack.apiAs(memberToken, door.method, door.path, door.body);
      expect(r.status, `${door.seam}: an authenticated caller must clear the auth floor`).not.toBe(401);
      expect(r.status, `${door.seam}: the door must be registered — a 404 would make the 401 above vacuous`).not.toBe(404);
    },
  );

  it('[#11373] no anonymous write door left anything behind', async () => {
    // The half a status code cannot carry. A gate that answers 401 AFTER the
    // save would still be the defect and would still pass every case above.
    for (const door of META_WRITE_DOORS) {
      await anon(door.method, door.path, door.body);
    }
    const r = await stack.apiAs(adminToken, 'GET', `/meta/object/${META_PROBE_OBJECT}`);
    expect(r.status, 'the object the anonymous PUT tried to author must not exist').toBe(404);
    const body = (await r.json()) as { error?: { code?: string } };
    // [#18402] ENVELOPE, not semantics. The claim this case makes — the
    // anonymous PUT left nothing behind, so the object is absent — is carried
    // by the `404` above and is unchanged; only where the code is READ moved.
    // `GET /meta/:type/:name` used to answer absence in two envelopes and
    // `metadata.enableCache` picked one, so this line read the FLAT `body.code`
    // and the route's own item-less arm answered the nested one. Both arms now
    // reach the single absence emitter, and this is the ADR-0112 accessor #8013
    // settled on.
    //
    // ⭐ Worth recording where this file records it: the showcase declares no
    // `enableCache`, so it runs the DEFAULT `true` and `object` takes the
    // CACHED arm. This case is therefore the measurement that the flat dialect
    // was the answer a default deployment really shipped for a non-`app` type —
    // not the minority path.
    //
    // ⛔ Read in its own shape, with no `??` chain across the two shells — the
    // #5632 rule this file already enforces for the 401 bodies and for the
    // `/actions` 404 below.
    expect(body.error?.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('[#12176 D3] the retired compound save routes NOWHERE — no PUT on that shape, for everyone, not a 401', async () => {
    // The compound arity used to be the sixth row of the table above. Retired,
    // it must answer the same unrouted answer to an anonymous caller and to a
    // member: a 401 here would mean the route is BACK (an auth floor only
    // speaks for a door that exists), and #6603's history says a re-mounted
    // compound door arrives ungated. The composed-app leg of that statement
    // lives here; the registrar-level absence pins live in
    // `rest/src/meta-compound-save-and-reset-capability-gate.test.ts`.
    //
    // [ADR-0150 D5, #31691] The shape `/meta/:type/:x/:y` now has ONE route,
    // the qualified by-name READ `GET /meta/:type/:ns/:name`. So the adapter's
    // unmatched sink answers a PUT there `405 METHOD_NOT_ALLOWED` with the
    // verbs the shape does serve — `GET, HEAD` and never `PUT` — where it
    // answered 404 while the shape had no route at all. Either way no PUT is
    // routed, and no auth floor speaks.
    const unrouted = async (res: Response, who: string) => {
      const body = (await res.json()) as { error?: { code?: string; details?: { allowed?: string[] } } };
      expect([res.status, body.error?.code], `${who}: the retired compound save must be unrouted, not auth-refused`)
        .toEqual([405, 'METHOD_NOT_ALLOWED']);
      expect(body.error?.details?.allowed, `${who}: the shape serves the qualified read only`).toEqual(['GET', 'HEAD']);
    };
    await unrouted(await anon('PUT', RETIRED_COMPOUND_PATH, { name: META_PROBE_VIEW }), 'anonymous');
    await unrouted(await stack.apiAs(memberToken, 'PUT', RETIRED_COMPOUND_PATH, { name: META_PROBE_VIEW }), 'member');
  });

  // ── /data (surface-level; served by @objectstack/rest, its sole owner) ──
  it('anonymous READ of the data surface is denied (401)', async () => {
    const r = await stack.api(OBJ, { method: 'GET' });
    expect(r.status, 'anonymous data read must be 401').toBe(401);
  });

  it('an authenticated member is allowed on the data surface', async () => {
    const r = await stack.apiAs(memberToken, 'GET', OBJ);
    expect(r.status).toBe(200);
  });

  // ── /actions (dispatcher-mounted; runtime domains/actions.ts) — #5519 ───
  it('anonymous POST of a script action is denied (401)', async () => {
    const r = await anon('POST', ACTION, { params: {} });
    expect(r.status, 'anonymous action dispatch must be 401').toBe(401);
  });

  it('an authenticated member is NOT denied on the action surface', async () => {
    // Whatever the action surface answers a MEMBER — 200, a 400 from the param
    // contract, a 403 from `requiredPermissions` — it is an answer about
    // authorization, not about anonymity. The assertion is deliberately the
    // same `.not.toBe(401)` the /meta contrast uses: this file's subject is the
    // anonymous posture, and pinning the member's exact status here would make
    // it fail for reasons that belong to other proofs.
    const r = await stack.apiAs(memberToken, 'POST', ACTION, { params: {} });
    expect(r.status, 'an authenticated caller must clear the auth gate').not.toBe(401);
  });

  // ── #7867 — what the member's answer actually IS, now that it is asserted ──
  //
  // ⚠️ These two cases exist because the one ABOVE cannot fail for them, by
  // design: its `.not.toBe(401)` is deliberately about anonymity and tolerates
  // any non-401. For as long as this fixture has existed that tolerance let a
  // real defect ride through this required 3-shard gate, 23/23 green, while
  // printing a stack trace on every run:
  //
  //   ERROR Update operation failed … Hook 'showcase_audit_task_completion'
  //   could not evaluate its condition (type: Unknown variable: previous) …
  //     at unevaluableConditionError (packages/objectql/src/hook-wrappers.ts)
  //     at _ObjectQL.triggerHooks (packages/objectql/src/engine.ts)
  //   ERROR [BodyRunner] sandboxed action threw …
  //
  // `ACTION` targets a deliberately NON-EXISTENT record id — the anonymous
  // cases need that, since the 401 floor must land before any lookup — so the
  // member's request is a by-id write against a ghost id. `ObjectQL.update()`
  // had no not-found gate on that path, so the write ran on and died on
  // whichever stage complained first: a `HookConditionError` 400 here, a
  // required-field 400 on an unhooked object. The 400 class varied with the
  // object's declarations; the missing 404 was the constant (#7867, from
  // #5571's reproduction).
  //
  // Asserted on the CODE and the STATUS, never on "it threw": the pre-fix
  // behaviour also produced an error response, so "it failed" cannot tell the
  // two apart — and 404-vs-400 is exactly what a client's retry and cache
  // policy read.
  //
  // ⛔ The case above is left as it was. Narrowing IT to 404 would make this
  // file's anonymity proof fail for reasons belonging to another proof, which
  // is what its own comment warns against.
  //
  // [#30848] `showcase_mark_done` is a declarative update (`operation:
  // 'update'`), and a declarative update is judged as the write it performs:
  // a caller who may not update the object is refused before the record is
  // looked up, as the data door's PATCH refuses it. The member holds no edit
  // grant on `showcase_task`, so its answer for the ghost id is that refusal,
  // 403 PERMISSION_DENIED, and no longer the lookup's 404. #7867's proof, that
  // a ghost id answers the lookup's 404 rather than a 400 from further down
  // the pipeline, is carried by a caller who passes that refusal: the dev
  // administrator, who holds the edit grant.
  it('[#7867] a caller holding the edit grant hitting the action with a NONEXISTENT record id gets 404 RECORD_NOT_FOUND', async () => {
    const r = await stack.apiAs(adminToken, 'POST', ACTION, { params: {} });

    expect(r.status, 'a ghost record id must answer 404, not a 400 from further down the pipeline').toBe(404);
    const body = (await r.json()) as Record<string, unknown>;
    const err = (isRecord(body.error) ? body.error : {}) as Record<string, unknown>;
    expect(err.code).toBe('RECORD_NOT_FOUND');
    // The dispatcher's wrapper echoes the status it served; both are asserted so
    // a body that says 404 while the response says 400 cannot pass either.
    expect(err.httpStatus).toBe(404);
    // …and specifically NOT the shape this fixture used to tolerate in silence.
    expect(String(err.message ?? '')).not.toMatch(/not bound for this operation/);
    expect(String(err.message ?? '')).not.toMatch(/HookConditionError/);
  });

  it('[#30848] a member with no edit grant hitting the action with a NONEXISTENT record id gets 403 PERMISSION_DENIED', async () => {
    const r = await stack.apiAs(memberToken, 'POST', ACTION, { params: {} });

    expect(r.status, 'a caller who may not update the object is refused the write before the lookup').toBe(403);
    const body = (await r.json()) as Record<string, unknown>;
    const err = (isRecord(body.error) ? body.error : {}) as Record<string, unknown>;
    expect(err.code).toBe('PERMISSION_DENIED');
    expect(err.httpStatus).toBe(403);
    // Still never the 400 shapes #7867 removed.
    expect(String(err.message ?? '')).not.toMatch(/not bound for this operation/);
    expect(String(err.message ?? '')).not.toMatch(/HookConditionError/);
  });

  it('[#7867, #30848] …the SAME answer the REST data surface gives that caller for that same id', async () => {
    // The comparison that made #7867 measurable in the first place: one id, one
    // object, one process, one second — and two surfaces that disagreed
    // (`/actions` → 400, `/data` → 404). Both are asserted here, so they cannot
    // drift apart again without this gate saying so.
    //
    // The data surface that answers this the way the action does is the
    // record's UPDATE, the write the action performs: an update by id is
    // judged before the record is looked up, as a delete is
    // (`update-by-id-refusal-order.dogfood.test.ts`). For the member, who holds
    // no edit grant on `showcase_task`, both refuse the write whatever the id;
    // for the administrator, who holds it, both answer the lookup's not-found.
    const ghostId = ACTION.slice(ACTION.lastIndexOf('/') + 1);

    // `@objectstack/rest` answers the flat envelope; the dispatcher-mounted
    // `/actions` answers its own wrapper. Different shells, one code — each read
    // in its own shape, with no `??` chain across the two (#5632's rule, which
    // this file already enforces for the 401 bodies).
    const memberPatch = await stack.apiAs(memberToken, 'PATCH', `/data/showcase_task/${ghostId}`, { done: true });
    expect(memberPatch.status).toBe(403);
    expect(((await memberPatch.json()) as Record<string, unknown>).code).toBe('PERMISSION_DENIED');
    const memberAction = await stack.apiAs(memberToken, 'POST', ACTION, { params: {} });
    expect(memberAction.status).toBe(403);
    const memberActionBody = (await memberAction.json()) as Record<string, unknown>;
    expect(((isRecord(memberActionBody.error) ? memberActionBody.error : {}) as Record<string, unknown>).code).toBe('PERMISSION_DENIED');

    const adminPatch = await stack.apiAs(adminToken, 'PATCH', `/data/showcase_task/${ghostId}`, { done: true });
    expect(adminPatch.status).toBe(404);
    expect(((await adminPatch.json()) as Record<string, unknown>).code).toBe('RECORD_NOT_FOUND');
    const adminAction = await stack.apiAs(adminToken, 'POST', ACTION, { params: {} });
    expect(adminAction.status).toBe(404);
    const adminActionBody = (await adminAction.json()) as Record<string, unknown>;
    expect(((isRecord(adminActionBody.error) ? adminActionBody.error : {}) as Record<string, unknown>).code).toBe('RECORD_NOT_FOUND');
  });

  // ── /automation (dispatcher-mounted; runtime domains/automation.ts) ─────
  //
  // The gate is DOMAIN-WIDE and sits ahead of the `isServiceServeable` probe on
  // purpose: if the gate ran after the probe, a deployment without
  // `@objectstack/service-automation` would answer 501 to anonymous and
  // authenticated callers alike, and the 401/501 difference would fingerprint
  // whether it mounts automation at all. [#22301] This stack is the SERVED
  // composition — `bootStack` mounts what `objectstack serve` mounts, and the
  // showcase's `requires` names `automation` — so the domain's own answer to a
  // member is 200. The authenticated case below is what gives these three cases
  // their teeth: in this one process, the same route answers 401 to anonymous
  // and 200 to a member, so the 401 can only be the gate's answer.
  it('anonymous POST /automation/:name/trigger is denied (401)', async () => {
    const r = await anon('POST', `/automation/${FLOW}/trigger`, { recordId: 'anon-probe-id' });
    expect(r.status, 'anonymous flow trigger must be 401').toBe(401);
  });

  // [#19543] Probed at `GET /automation/_status` — the flow inventory's
  // surviving read. Door ④ retired the `GET /automation` flow list (the list is
  // `GET /meta/flow`), so that path no longer reaches this domain at all: the
  // host answers its method mismatch before any gate runs.
  it('anonymous GET /automation/_status is denied (401) — the flow inventory stays private', async () => {
    const r = await anon('GET', '/automation/_status');
    expect(r.status, 'anonymous flow-inventory read must be 401').toBe(401);
  });

  it('anonymous DELETE /automation/:name is denied (401) — the destructive one', async () => {
    const r = await anon('DELETE', `/automation/${FLOW}`);
    expect(r.status, 'anonymous flow deregistration must be 401').toBe(401);
    // [#26571] negative[0]'s read-back: the refused DELETE removed nothing. A
    // signed-in caller still reads the flow at its own route (the flow list is
    // retired, #19543), so a 401 that had deregistered it anyway would fail here.
    const after = await stack.apiAs(adminToken, 'GET', `/automation/${FLOW}`);
    expect(after.status, 'the flow is still registered after the anonymous DELETE').toBe(200);
  });

  it('an authenticated caller reaches the domain, which answers 200 — not 401', async () => {
    // [#22301] The served composition: the showcase's `requires: ['automation']`
    // mounts the service, as `objectstack serve` does.
    expect(
      stack.kernel.hasPlugin('com.objectstack.service-automation'),
      'the showcase requires automation, so the served composition mounts it',
    ).toBe(true);
    const r = await stack.apiAs(memberToken, 'GET', '/automation/_status');
    expect(r.status, 'authenticated flow-inventory read must clear the auth gate').not.toBe(401);
    // The domain's OWN answer on a stack with the automation service mounted.
    // Asserting it (rather than only `.not.toBe(401)`) is what proves the
    // anonymous 401 above is produced by the gate and not by the domain: drop
    // the gate and the anonymous cases collapse onto THIS status.
    expect(r.status, 'the mounted automation domain answers the member').toBe(200);
  });

  // ── /packages (dispatcher-mounted; runtime domains/packages.ts) — #7033/#7023 ─
  //
  // The LAST routed domain to join the baseline. Like /automation, the gate is
  // DOMAIN-WIDE and sits ahead of the ObjectQL registry probe, so the 401 an
  // anonymous caller gets cannot be confused with the 503 "Package service not
  // available" the domain answers when no registry is present. The `:id` is a
  // deliberately non-existent package: the floor is the FIRST statement of
  // `handlePackagesRequest`, so an anonymous request is refused before any
  // package is looked up. These four were all measured answering 200 to a
  // guest-principal caller before the fix — two of them DESTRUCTIVE.
  it('anonymous GET /packages is denied (401) — the id enumeration face stays private', async () => {
    const r = await anon('GET', '/packages');
    expect(r.status, 'anonymous package listing must be 401').toBe(401);
  });

  it('anonymous GET /packages/:id/export is denied (401)', async () => {
    const r = await anon('GET', '/packages/anon-probe-pkg/export');
    expect(r.status, 'anonymous package export must be 401').toBe(401);
  });

  it('anonymous POST /packages/:id/discard-drafts is denied (401) — the destructive one', async () => {
    const r = await anon('POST', '/packages/anon-probe-pkg/discard-drafts', {});
    expect(r.status, 'anonymous draft discard must be 401').toBe(401);
  });

  it('anonymous POST /packages/:id/publish-drafts is denied (401) — the #7023 route', async () => {
    const r = await anon('POST', '/packages/anon-probe-pkg/publish-drafts', {});
    expect(r.status, 'anonymous draft publish must be 401').toBe(401);
  });

  // ── /batch and /security/explain (@objectstack/rest) — #21060 ───────────
  it('anonymous POST /batch is denied (401) — before the body is judged', async () => {
    const r = await anon('POST', BATCH, BATCH_PROBE_BODY);
    expect(r.status, 'anonymous cross-object batch must be 401').toBe(401);
  });

  it('anonymous GET /security/explain is denied (401) — the access diagnosis stays private', async () => {
    const r = await anon('GET', EXPLAIN);
    expect(r.status, 'anonymous access explanation must be 401').toBe(401);
  });

  it.each([
    ['POST /batch', 'POST', BATCH, BATCH_PROBE_BODY],
    ['GET /security/explain', 'GET', EXPLAIN, undefined],
  ] as const)(
    'an authenticated member is NOT denied on %s — and is NOT 404, so the door is really there',
    async (seam, method, path, body) => {
      // The same two claims the /meta write-door contrast makes. `.not.toBe(401)`:
      // a session changes the answer, so the anonymous 401 is the auth floor.
      // `.not.toBe(404)`: the route is registered on this boot, so that 401 is
      // not vacuous. The member's exact status is the batch validator's or the
      // explain gate's business, deliberately not pinned here.
      const r = await stack.apiAs(memberToken, method, path, body);
      expect(r.status, `${seam}: an authenticated caller must clear the auth floor`).not.toBe(401);
      expect(r.status, `${seam}: the route must be registered — a 404 would make the 401 above vacuous`).not.toBe(404);
    },
  );

  it('an authenticated member reaches the packages domain — not 401 (the deny targets anonymity)', async () => {
    // Teeth for the anonymous cases above: the same route, with a session,
    // clears the auth floor. A plain member holds neither `studio.access` nor
    // `setup.access`, so the ADR-0106 D4 read gate then answers 403 — which is
    // exactly NOT 401, and proves the anonymous 401s are the floor's answer, not
    // the capability gate's (drop the floor and the anonymous cases collapse
    // onto the member's 403).
    const r = await stack.apiAs(memberToken, 'GET', '/packages');
    expect(r.status, 'authenticated package listing must clear the auth floor').not.toBe(401);
  });

  // ── analytics (dispatcher-mounted; runtime domains/analytics.ts) — #21061 ─
  //
  // The same domain-wide shape as /packages: the floor is the handler's first
  // statement, ahead of the service-availability probe and the body validator.
  // The member control is the teeth: the same face, with a session, answers
  // 200 — so the anonymous 401 is the floor's answer, and the face is really
  // mounted and serving on this boot (a 404 here would make the 401 vacuous).
  it.each(ANALYTICS_FACES)('an anonymous caller on $face is denied (401)', async (face) => {
    const r = await anon(face.method, face.path, face.body);
    expect(r.status, `${face.face}: an anonymous caller must be refused by the floor`).toBe(401);
  });

  it.each(ANALYTICS_FACES.filter((f) => f.malformed !== undefined))(
    'an anonymous caller on $face is still denied (401) with a malformed body — not the validator\'s 400',
    async (face) => {
      const r = await anon(face.method, face.path, face.malformed);
      expect(r.status, `${face.face}: the floor must run before the body validator`).toBe(401);
    },
  );

  it.each(ANALYTICS_FACES)('a signed-in member on $face is served 200 — the control', async (face) => {
    const r = await stack.apiAs(memberToken, face.method, face.path, face.body);
    expect(r.status, `${face.face}: an authenticated member must clear the floor and be served`).toBe(200);
  });

  it.each(ANALYTICS_FACES.filter((f) => f.malformed !== undefined))(
    'a signed-in member on $face still meets the validator (400) with a malformed body',
    async (face) => {
      // The other half of the ordering claim: the validator is still THERE for a
      // caller who clears the floor, so the anonymous 401 above is not the
      // validator having been removed.
      const r = await stack.apiAs(memberToken, face.method, face.path, face.malformed);
      expect(r.status, `${face.face}: a signed-in caller's malformed body is a 400`).toBe(400);
    },
  );

  // ── the API-description endpoints (@objectstack/rest) — #22430 ──────────
  //
  // The refusal is the handler's first act, so the anonymous body is the REST
  // seam's shared one, whole, and carries nothing of the document. The member
  // control is the teeth: the same endpoint, with a session, is served 200 on
  // this boot, so the 401 is the floor's answer and the endpoint is really
  // mounted here.
  it.each(API_DESCRIPTION_ENDPOINTS)('an anonymous caller on $endpoint is denied (401) and served nothing', async (ep) => {
    const r = await anon('GET', ep.path);
    expect(r.status, `${ep.endpoint}: an anonymous caller must be refused by the floor`).toBe(ANONYMOUS_DENY_STATUS);
    expect(r.headers.get('content-type') ?? '', `${ep.endpoint}: the refusal is JSON, never the page`).toContain('application/json');
    const body = await r.json();
    expect(body, `${ep.endpoint}: the refusal is the REST seam's shared body, whole`).toEqual(ANONYMOUS_DENY_BODY);
    expect(body, `${ep.endpoint}: nothing of the document rides on the refusal`).not.toHaveProperty('openapi');
    expect(body, `${ep.endpoint}: nothing of the document rides on the refusal`).not.toHaveProperty('paths');
  });

  it('a signed-in member is served the API-description document (200) — the control', async () => {
    const r = await stack.apiAs(memberToken, 'GET', '/openapi.json');
    expect(r.status, 'an authenticated member must clear the floor and be served the document').toBe(200);
    const body = await r.json();
    expect(body.openapi, 'the served body is the OpenAPI 3.1 document').toBe('3.1.0');
    expect(Object.keys(body.paths ?? {}).length, 'the document describes the mounted surface').toBeGreaterThan(0);
  });

  it('[#25104] the retired viewer page is routed NOWHERE — the host\'s ordinary 404 for everyone, not a 401', async () => {
    // Retired, the path must answer exactly what a path nothing ever served
    // answers on this boot, to an anonymous caller and to a member alike: a
    // 401 would mean a door is back (an auth floor only speaks for a door that
    // exists), and a 200 would mean the page is. The registrar-level absence
    // pin, on both route shapes, is `rest/src/rest-docs-viewer-retired.pin.test.ts`.
    const control = await anon('GET', NEVER_SERVED_PATH);
    expect(control.status, 'CONTROL: a path nothing serves is a 404 on this boot').toBe(404);
    const controlBody = await control.text();
    const anonRes = await anon('GET', RETIRED_VIEWER_PATH);
    expect(anonRes.status, 'the retired viewer path must be unrouted, not auth-refused').toBe(404);
    expect(await anonRes.text(), 'the retired path answers the ordinary not-found body').toBe(controlBody);
    const memberRes = await stack.apiAs(memberToken, 'GET', RETIRED_VIEWER_PATH);
    expect(memberRes.status, 'a session must not change the answer on a route that is gone').toBe(404);
    expect(memberRes.headers.get('content-type') ?? '', 'no page is served').not.toContain('text/html');
    expect(await memberRes.text(), 'the retired path answers the ordinary not-found body').toBe(controlBody);
    // [#26571] access-security.anonymous-floor-v18-doors acceptance[2] names
    // the ADMIN: the platform administrator's session finds no page either.
    const adminRes = await stack.apiAs(adminToken, 'GET', RETIRED_VIEWER_PATH);
    expect(adminRes.status, 'the admin is answered the same not-found').toBe(404);
    expect(adminRes.headers.get('content-type') ?? '', 'no page is served to the admin').not.toContain('text/html');
    expect(await adminRes.text(), 'the retired path answers the admin the ordinary not-found body').toBe(controlBody);
  });

  // ── a user's assigned work (@objectstack/rest) — #30205 ─────────────────
  //
  // The refusal is each handler's first act, so the anonymous body is the REST
  // seam's shared one, whole, and nothing is counted or moved. The member
  // controls are the teeth: with a session the count is served 200 and the
  // hand-over reaches its own target check (404), so both doors are mounted
  // on this boot and the 401 is the floor's answer.
  it.each(USER_WORK_FACES)('an anonymous caller on $face is denied (401) and served nothing', async (face) => {
    const r = await anon(face.method, face.path, face.body);
    expect(r.status, `${face.face}: an anonymous caller must be refused by the floor`).toBe(ANONYMOUS_DENY_STATUS);
    const body = await r.json();
    expect(body, `${face.face}: the refusal is the REST seam's shared body, whole`).toEqual(ANONYMOUS_DENY_BODY);
    expect(body, `${face.face}: nothing of the work rides on the refusal`).not.toHaveProperty('data');
  });

  it('a signed-in member is served the assigned-work count (200) — the control', async () => {
    const r = await stack.apiAs(memberToken, 'GET', USER_WORK_FACES[0].path);
    expect(r.status, 'an authenticated member must clear the floor and be served the count').toBe(200);
    const body = await r.json();
    expect(body.data, 'the served body is the count of a user who holds nothing').toMatchObject({
      userId: 'usr_nobody_30205', total: 0, objects: [],
    });
  });

  it('a signed-in member reaches the hand-over\'s own target check (404), and nothing moves — the control', async () => {
    const face = USER_WORK_FACES[1];
    const r = await stack.apiAs(memberToken, face.method, face.path, face.body);
    expect(r.status, 'an authenticated member must clear the floor and meet the target check').toBe(404);
    const body = await r.json();
    expect(body.error?.details?.fields?.[0], 'the refusal names the unknown target').toMatchObject({
      field: 'toUserId', code: 'reference_not_found',
    });
  });

  // ── the recycle bin's doors (@objectstack/rest) — #30237 ────────────────
  //
  // The refusal is each handler's first act after resolving the caller, so the
  // anonymous body is the REST seam's shared one, whole, and nothing is listed,
  // restored or removed. The admin controls are the teeth: with a session the
  // listing is served 200 and the restore and purge reach the engine's own
  // not-found (404), so the doors are mounted on this boot and the 401 is the
  // floor's answer. The empty door shares the listing's path and handler
  // registration; its anonymous refusal is driven, and its admin control
  // removes nothing a test here put in the bin.
  it.each(RECYCLE_BIN_FACES)('an anonymous caller on $face is denied (401) and served nothing', async (face) => {
    const r = await anon(face.method, face.path);
    expect(r.status, `${face.face}: an anonymous caller must be refused by the floor`).toBe(ANONYMOUS_DENY_STATUS);
    const body = await r.json();
    expect(body, `${face.face}: the refusal is the REST seam's shared body, whole`).toEqual(ANONYMOUS_DENY_BODY);
    expect(body, `${face.face}: nothing of the bin rides on the refusal`).not.toHaveProperty('data');
  });

  it('the admin is served the recycle-bin listing (200) — the control', async () => {
    const r = await stack.apiAs(adminToken, 'GET', RECYCLE_BIN_FACES[0].path);
    expect(r.status, 'an authenticated manager of the bin must clear the floor and be served the page').toBe(200);
    const body = await r.json();
    expect(body.data?.object, 'the served page is the addressed object\'s').toBe('showcase_task');
    expect(Array.isArray(body.data?.entries), 'the page carries its entries').toBe(true);
  });

  it.each([RECYCLE_BIN_FACES[1], RECYCLE_BIN_FACES[2]])('the admin reaches $face\'s own not-found (404), and nothing changes — the control', async (face) => {
    const r = await stack.apiAs(adminToken, face.method, face.path);
    expect(r.status, `${face.face}: an authenticated admin must clear the floor and meet the engine's not-found`).toBe(404);
    const body = await r.json();
    expect(body.error?.code, `${face.face}: the refusal names no entry`).toBe('RECORD_NOT_FOUND');
  });

  it('the admin is served the recycle-bin overview (200), counts beside the entries — the control', async () => {
    const r = await stack.apiAs(adminToken, 'GET', RECYCLE_BIN_FACES[4].path);
    expect(r.status, 'an authenticated manager must clear the floor and be served the overview, not the CRUD list of an object named recycle-bin').toBe(200);
    const body = await r.json();
    expect(Array.isArray(body.data?.counts), 'the overview carries its per-object counts').toBe(true);
    expect(Array.isArray(body.data?.entries), 'the overview carries its entries').toBe(true);
    expect(typeof body.data?.hasMore).toBe('boolean');
  });

  it('the admin empties the bin of an object with nothing in it (200) — the control', async () => {
    const r = await stack.apiAs(adminToken, 'DELETE', RECYCLE_BIN_FACES[3].path);
    expect(r.status, 'an authenticated manager of the bin must clear the floor and be answered').toBe(200);
    const body = await r.json();
    expect(body.data, 'the answer names the object and how many entries went').toMatchObject({ object: 'showcase_task' });
    expect(typeof body.data?.removed).toBe('number');
  });

  // ── the translation faces (dispatcher-mounted; runtime domains/i18n.ts) — #22432
  //
  // The same domain-wide shape as analytics: the floor is the handler's first
  // statement, ahead of the provider probe and every face. The member control
  // is the teeth: the same face, with a session, is served 200 with the
  // showcase's own bundle, so the anonymous 401 is the floor's answer and the
  // face is really mounted and serving on this boot.
  it.each(I18N_FACES)('an anonymous caller on $face is denied (401) and served nothing of the bundle', async (face) => {
    const r = await anon('GET', face.path);
    expect(r.status, `${face.face}: an anonymous caller must be refused by the floor`).toBe(ANONYMOUS_DENY_STATUS);
    const body = await r.json();
    expect(declaredFamiliesOf(body), `${face.face}: the refusal is the dispatcher wrapper — got ${JSON.stringify(body)}`).toEqual(['dispatcher-wrapper']);
    const { code } = readDenial('dispatcher-wrapper', body);
    expect(code, `${face.face}: machine code must be ANONYMOUS_DENY_CODE`).toBe(ANONYMOUS_DENY_CODE);
    expect(body, `${face.face}: nothing of the bundle rides on the refusal`).not.toHaveProperty('data');
    const wire = JSON.stringify(body);
    for (const leaked of ['translations', 'locales', 'labels', '任务', '标题']) {
      expect(wire, `${face.face}: the refusal must not carry ${leaked}`).not.toContain(leaked);
    }
  });

  it.each(I18N_FACES)('a signed-in member on $face is served 200 — the control', async (face) => {
    const r = await stack.apiAs(memberToken, 'GET', face.path);
    expect(r.status, `${face.face}: an authenticated member must clear the floor and be served`).toBe(200);
    const body = (await r.json()) as { success?: boolean; data?: Record<string, any> };
    expect(body.success).toBe(true);
    face.expectServed(body.data ?? {});
  });

  // ── one code, one message — two wrappers ───────────────────────────────
  it('every denied surface answers the SAME code and message (the wrappers differ)', async () => {
    const rest = await Promise.all([
      anon('GET', '/meta').then((r) => r.json()),
      anon('GET', OBJ).then((r) => r.json()),
    ]);
    const dispatcher = await Promise.all([
      anon('POST', ACTION, { params: {} }).then((r) => r.json()),
      anon('POST', `/automation/${FLOW}/trigger`, {}).then((r) => r.json()),
      anon('GET', '/automation/_status').then((r) => r.json()),
      anon('DELETE', `/automation/${FLOW}`).then((r) => r.json()),
      anon('GET', '/packages').then((r) => r.json()),
      anon('POST', '/packages/anon-probe-pkg/discard-drafts', {}).then((r) => r.json()),
      ...ANALYTICS_FACES.map((f) => anon(f.method, f.path, f.body).then((r) => r.json())),
      ...I18N_FACES.map((f) => anon('GET', f.path).then((r) => r.json())),
    ]);

    // Each family is read in ITS OWN declared shape — no `??` chain across the
    // two, because a tolerant reader here would hide the day one of them
    // changes. `@objectstack/rest` returns the flat `ANONYMOUS_DENY_BODY`
    // (`{ error: <CODE>, code: <CODE>, message }` — `code` added by #9487,
    // additive, aligning the 401 family to the `{ error, code }` shape every
    // other REST error family answers); the dispatcher returns its standard
    // wrapper (`{ success: false, error: { code, message, httpStatus } }`).
    for (const body of rest) {
      expect(body).toEqual({
        error: 'UNAUTHENTICATED',
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required to access this endpoint.',
      });
    }
    for (const body of dispatcher) {
      expect(body).toMatchObject({
        success: false,
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication is required to access this endpoint.',
          httpStatus: 401,
        },
      });
    }

    // What is genuinely uniform — and what #2567 claims — is the SEMANTICS: one
    // status, one code, one message, whichever surface you knock on. The two
    // wrappers are a known, pre-existing platform-wide split (ADR-0112's
    // amendment records `@objectstack/rest`'s flat envelope and the dispatcher's
    // wrapped one as the two live shapes). Pinned here so that split cannot
    // quietly widen into two different DENIALS.
    const codes = new Set([
      ...rest.map((b: any) => b.error),
      ...dispatcher.map((b: any) => b.error.code),
    ]);
    const messages = new Set([
      ...rest.map((b: any) => b.message),
      ...dispatcher.map((b: any) => b.error.message),
    ]);
    expect([...codes]).toEqual(['UNAUTHENTICATED']);
    expect([...messages]).toEqual(['Authentication is required to access this endpoint.']);
  });

  // ── #5632: every 401 body is IN, and only in, one declared envelope ──────
  //
  // The ownership map. `owner` names the producer, so a failure reads as "this
  // seam changed family" rather than "some assertion moved".
  //
  // Coverage, stated as measured rather than as assumed: the dispatcher
  // domains holding an anonymous gate include ai / meta / security / actions /
  // automation / analytics / i18n (and /packages, driven above); of those seven
  // only actions, automation, analytics (#21061) and i18n (#22432) are drivable
  // on THIS boot —
  // probed on the same shared showcase stack these cases use:
  //   - `GET /ai/status` answers 501 `NOT_IMPLEMENTED` (no
  //     `@objectstack/service-ai` ships in the open framework, and that
  //     domain's gate sits BEHIND its route match, so it never runs here);
  //   - `GET /security/permissions` answers 404 (the showcase registration
  //     path mounts no dispatcher `/security` domain — `/security/explain`
  //     below is a different owner, `@objectstack/rest`, in the flat family);
  //   - `/meta` on this stack is served by `@objectstack/rest`, so it exercises
  //     the flat family, not the dispatcher's meta domain.
  // The wrapper family is therefore represented by actions + automation +
  // analytics + i18n. Adding a row is the whole change needed the day another domain
  // becomes reachable.
  const DENIED_SEAMS: Array<{
    seam: string;
    owner: string;
    family: DenyFamily;
    call: () => Promise<Response>;
  }> = [
    { seam: 'GET /meta', owner: '@objectstack/rest enforceAuth', family: 'rest-flat', call: () => anon('GET', '/meta') },
    // [#11373] The six WRITE doors, classified alongside the read. This is what
    // makes the 401 cases above non-vacuous in the one dimension a status code
    // cannot show: if a `/meta` write route were ever unregistered, the hono
    // catch-all would hand it to `runtime/domains/meta.ts`, whose own anonymous
    // gate ALSO answers 401 — in the dispatcher-wrapper envelope. Same status,
    // different producer. Classifying the family is what tells the two apart,
    // so a silently relocated door fails here instead of passing everywhere.
    ...META_WRITE_DOORS.map((door) => ({
      seam: `anon ${door.seam}`,
      owner: '@objectstack/rest registerMetadataEndpoints guarded registrar',
      family: 'rest-flat' as DenyFamily,
      call: () => anon(door.method, door.path, door.body),
    })),
    { seam: `GET ${OBJ}`, owner: '@objectstack/rest enforceAuth', family: 'rest-flat', call: () => anon('GET', OBJ) },
    // [#21060] The two remaining REST families the checklist item names.
    { seam: 'POST /batch', owner: '@objectstack/rest enforceAuth', family: 'rest-flat', call: () => anon('POST', BATCH, BATCH_PROBE_BODY) },
    { seam: 'GET /security/explain', owner: '@objectstack/rest enforceAuth', family: 'rest-flat', call: () => anon('GET', EXPLAIN) },
    // [#22430] The API-description endpoint (one since #25104 retired the
    // viewer page), labelled by endpoint.
    ...API_DESCRIPTION_ENDPOINTS.map((ep) => ({
      seam: ep.endpoint,
      owner: '@objectstack/rest registerOpenApiEndpoints (enforceAuth)',
      family: 'rest-flat' as DenyFamily,
      call: () => anon('GET', ep.path),
    })),
    { seam: 'POST /actions/:object/:action/:id', owner: 'runtime domains/actions.ts', family: 'dispatcher-wrapper', call: () => anon('POST', ACTION, { params: {} }) },
    { seam: 'POST /automation/:name/trigger', owner: 'runtime domains/automation.ts', family: 'dispatcher-wrapper', call: () => anon('POST', `/automation/${FLOW}/trigger`, {}) },
    { seam: 'GET /automation/_status', owner: 'runtime domains/automation.ts', family: 'dispatcher-wrapper', call: () => anon('GET', '/automation/_status') },
    { seam: 'DELETE /automation/:name', owner: 'runtime domains/automation.ts', family: 'dispatcher-wrapper', call: () => anon('DELETE', `/automation/${FLOW}`) },
    // [#21061] Labelled by FACE, not by request — the pin rule for this family.
    ...ANALYTICS_FACES.map((f) => ({
      seam: f.face,
      owner: 'runtime domains/analytics.ts',
      family: 'dispatcher-wrapper' as DenyFamily,
      call: () => anon(f.method, f.path, f.body),
    })),
    // [#22432] Labelled by FACE, the same rule.
    ...I18N_FACES.map((f) => ({
      seam: f.face,
      owner: 'runtime domains/i18n.ts',
      family: 'dispatcher-wrapper' as DenyFamily,
      call: () => anon('GET', f.path),
    })),
  ];

  it.each(DENIED_SEAMS)(
    'anonymous $seam denies in exactly one declared envelope — $family, the one $owner writes (#5632)',
    async ({ seam, family, call }) => {
      const res = await call();
      expect(res.status, `${seam}: anonymous must be denied with the shared status`).toBe(ANONYMOUS_DENY_STATUS);

      const body = await res.json();

      // ∈ the two declared shapes, and in ONLY one of them. No match at all =
      // a third dialect reached the wire; the other family = this seam swapped
      // wrappers. Both are red, and the message carries the body that did it.
      expect(
        declaredFamiliesOf(body),
        `${seam}: body must satisfy the ${family} envelope and no other — got ${JSON.stringify(body)}`,
      ).toEqual([family]);

      // Only now the values, read through THAT family's own reader and compared
      // to the exported constants themselves — so this pin follows the constants
      // if they ever move, instead of quietly disagreeing with them.
      const { code, message } = readDenial(family, body);
      expect(code, `${seam}: machine code must be ANONYMOUS_DENY_CODE`).toBe(ANONYMOUS_DENY_CODE);
      expect(message, `${seam}: message must be ANONYMOUS_DENY_MESSAGE`).toBe(ANONYMOUS_DENY_MESSAGE);
    },
  );

  it('`ANONYMOUS_DENY_BODY` is the REST seam body, and NOT the dispatcher one (#5632)', async () => {
    const flat = await anon('GET', '/meta').then((r) => r.json());
    const wrapped = await anon('GET', '/automation/_status').then((r) => r.json());

    // The narrowed docstring's positive claim, on the wire: the exported
    // constant IS what the REST seam writes, whole.
    expect(flat, 'the REST seam must write ANONYMOUS_DENY_BODY verbatim').toEqual(ANONYMOUS_DENY_BODY);

    // ...and its negative half, which is the part that was missing. If the
    // envelope-convergence line (#3843 family) ever lands and the dispatcher
    // adopts the flat body, THIS is the case that goes red and says the comment
    // above `ANONYMOUS_DENY_BODY` is due for a rewrite — the constant would
    // have become platform-wide, which is exactly what it must not claim today.
    expect(wrapped, 'a dispatcher seam must NOT be writing the REST constant').not.toEqual(ANONYMOUS_DENY_BODY);
    expect(declaredFamiliesOf(wrapped)).toEqual(['dispatcher-wrapper']);
  });
});
