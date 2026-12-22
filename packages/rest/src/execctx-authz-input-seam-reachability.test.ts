// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#13906] REACHABILITY of the two `computeExecCtx` seams that absorb a
 * FAILURE into the same `undefined` an ABSENT wiring produces — and both feed
 * AUTHORIZATION inputs: the tenancy posture and the ADR-0069 auth gate.
 *
 * ## This file WAS a measurement. The ruling landed, and the pins are re-aimed.
 *
 * Phase 1 pinned what the tree DID — including the permissive answers — under
 * a standing instruction: "if a later ruling repairs a seam, invert the pin IN
 * PLACE and quote the superseded text beside it". ⭐ That is what happened, and
 * every re-aimed assertion below carries its SUPERSEDED text in a comment, so
 * the change is legible from this file alone rather than only from git.
 *
 * **Maintainer ruling, 2026-09-02** (director seat, summon #8; verbatim
 * 「14324 等我发版，其他同意」 adopting the recommendation as presented):
 *
 *  - **Decision 1 — tenancy posture: A.** Absorb ONLY the branded
 *    not-registered rejection (`isServiceNotRegisteredError`, the
 *    discriminator the shipped `objectQLProvider` already uses one layer
 *    down); every unbranded failure fails closed instead of collapsing into
 *    the absent-posture path. ⛔ Option B (wiring a tenancy provider into the
 *    single-kernel path) was NOT taken. ⭐ The 2026-09-02 ruling also carried
 *    a B′ half — a BOOT refusal of a wall-enforcing posture on the
 *    single-kernel wiring — and the **2026-09-04 ruling WITHDREW it**; see
 *    the note below.
 *  - **Decision 2 — ADR-0069 auth gate: B.** Fail closed in the measured
 *    window ONLY: `isAuthGateActive()` answered `true` AND the gate re-read
 *    then failed. ⛔ The common inactive path, and a probe that throws, are
 *    untouched.
 *
 * ⚠️ Both halves are runtime authorization behaviour on the MANUAL FLOOR (the
 * 2026-08-28 negative-boundary ruling); the ruling above is the control. ⛔ Do
 * not widen either repair on the strength of this file — the narrowness
 * controls below exist precisely to make widening fail.
 *
 * **Maintainer ruling, 2026-09-04** (live chat, verbatim
 * 「按照你的建议，你帮我跟进处理15020」, recorded on the card):
 * decision 1 narrows to **A alone**; **B′ is WITHDRAWN** and its plugin block
 * and dedicated test file are removed. It supersedes only the B′ half of the
 * 2026-09-02 ruling — A and decision 2 stand exactly as ruled there.
 *
 * Why: the only registrar of a `kernel-manager` service in this repository was
 * B′'s own narrowness control, so the refusal fired on every real walled
 * composition the open core can build (`os serve` under `isolated`, the
 * ADR-0105 harness, seven dogfood suites), and its premise was false where it
 * fired — a wall-enforcing effective posture REQUIRES `org-scoping`, which is
 * exactly what keeps the platform's `organization_id` row policies standing
 * (ADR-0105 D3). B′'s underlying question — what the single-kernel provider
 * wiring actually skips — survives as its own measurement card, #15163.
 *
 * ⚠️ §3 below therefore measures 200 on the provider wiring, and that stays
 * CORRECT and stays PINNED: withdrawing B′ returns that wiring to `main`'s
 * behaviour, and neither ruling changed `computeExecCtx`, which still never
 * reads a posture there. ⛔ That 200 is the subject of #15163, not a
 * regression introduced here.
 *
 * ## Why this card is not its siblings, and why the direction matters
 *
 * #13476 / #13904 recorded CONSERVATIVE collapses: an unknown became an extra
 * refusal (403/503). The two seams here point the OTHER way:
 *
 *  1. **Tenancy posture** — `resolveAuthzContext` runs two Layer 0 refusals
 *     ONLY when `input.tenancyPosture` is present (`organization_required` at
 *     admission, `organization_membership_ended` after grants). An absorbed
 *     posture-probe failure therefore SKIPS refusals rather than adding one.
 *  2. **Auth gate** — `authGate === undefined` means both "no gate is active"
 *     and "the gate probe / session re-read FAILED", and `enforceAuth` blocks
 *     only on a present gate.
 *
 * ## Reading discipline (the #13476 bar)
 *
 *  - Every fault is driven beside a POSITIVE CONTROL that is the same wiring
 *    with the one fault removed, so "the refusal was skipped" is
 *    distinguishable from "the refusal did not apply".
 *  - Faults are driven at PRODUCTION seams — a real `ObjectKernel` whose
 *    `tenancy` factory throws (the registry's own "registered and FAILED to
 *    construct" rejection, #13905), a service that was genuinely never
 *    registered (the branded rejection), an auth service whose session
 *    re-read fails — never by throwing hand-made errors into the seam under
 *    measurement.
 *  - The enumeration criterion (§0) is shown to have power on today's tree:
 *    it must flag the two seams this card names (known positives) and must
 *    NOT flag the engine seam #13476 repaired (`wiredEngineOrLoud`, the known
 *    kept-apart site). The historical half of that control — the same
 *    criterion flagging the engine seam at the pre-#13910 merge base — runs
 *    outside vitest (it needs git history) and is recorded on the card.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
// The source under test reaches `@objectstack/objectql` only through a dynamic import inside a
// handler; paid here at module scope so the first load lands during collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/objectql';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  ObjectKernel,
  hashApiKey,
  resolveAuthzContext,
  isServiceNotRegisteredError,
  ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_STATUS,
} from '@objectstack/core';
import type { RouteHandler } from '@objectstack/spec/contracts';
import { registerPackageRoutes } from './package-routes.js';
import { RestServer } from './rest-server.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

// [#17865] This file observes the REST fault log, so it declares the level it
// asserts against instead of inheriting the suite's quiet one. 'info' is the
// SHIPPED default — what a real caller gets. Paired by
// scripts/check-rest-log-spy-declared.mjs: an observer that declares nothing
// is a finding by name.
beforeAll(() => { vi.stubEnv('OS_REST_LOG', 'info'); });
afterAll(() => { vi.unstubAllEnvs(); });

const PKGS = '/api/v1/packages';
const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(resolve(HERE, 'rest-server.ts'), 'utf8');

// ---------------------------------------------------------------------------
// §0 — The enumeration criterion, and its in-file power controls.
//
// The card's premise moved twice after it was written (#13811, #13910, #14120
// all landed on rest-server.ts on 09-01; #14250 repaired the shipped provider
// one layer earlier). So the two seams' liveness is DERIVED from today's
// source here, by symbol, rather than inherited from the card's quotes.
// ---------------------------------------------------------------------------

/** The full `computeExecCtx` method text, sliced by brace counting. */
function computeExecCtxBody(source: string): string {
  const start = source.indexOf('private async computeExecCtx(');
  if (start < 0) throw new Error('computeExecCtx not found — locate by symbol failed');
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('computeExecCtx: unbalanced braces');
}

/**
 * The absorb criterion: a seam is ABSORB when its failure resolves to
 * `undefined` instead of rejecting. Mechanically, inside `computeExecCtx`:
 * every `seamOrUndefined(` call site, every `try` whose catch either assigns
 * `undefined` or swallows into a comment-only body, and every `.catch(` that
 * resolves the chain. `wiredEngineOrLoud(` is the KNOWN kept-apart spelling
 * (#13476's repair) and must never be counted as absorb.
 */
function enumerateAbsorbSites(body: string): string[] {
  const sites: string[] = [];
  const lines = body.split('\n');
  lines.forEach((line, i) => {
    if (line.includes('seamOrUndefined(')) sites.push(`L${i}: ${line.trim()}`);
    // `catch` blocks that produce undefined: assignment or comment-only swallow.
    if (/catch\s*(\(|\{)/.test(line)) {
      const tail = lines.slice(i, i + 3).join('\n');
      if (/=\s*undefined/.test(tail) || /catch\s*\{\s*\/\*/.test(tail) || /catch\s*\{\s*$/.test(line)) {
        sites.push(`L${i}: ${line.trim()}`);
      }
    }
    if (/\.catch\(/.test(line)) sites.push(`L${i}: ${line.trim()}`);
  });
  return sites;
}

describe('[#13906] §0 — the two seams are LIVE on today\'s tree, by symbol', () => {
  const body = computeExecCtxBody(SOURCE);
  const sites = enumerateAbsorbSites(body);

  it('REPAIRED [decision 1 A]: the tenancy-posture seam keeps not-registered apart from failed', () => {
    // SUPERSEDED PIN, quoted so the change is legible rather than lost.
    // Before the 2026-09-02 ruling this asserted the collapse:
    //     expect(body).toMatch(/catch\s*\{\s*\n\s*tenancyPosture = undefined;/);
    // i.e. EVERY rejection became `undefined`. It now must not match, because
    // only the branded not-registered rejection may take that path.
    expect(body).not.toMatch(/catch\s*\{\s*\n\s*tenancyPosture = undefined;/);
    // SUPERSEDED PINS, quoted for the same reason. [#16013] folded the
    // classification onto ONE shared function (`classifyAdmissionTenancyPosture`,
    // @objectstack/core), so the two hand-written copies these matched are gone
    // from this file:
    //     expect(body).toMatch(/tenancyPosture = effectiveTenancyPosture\(await kernel\.getServiceAsync\('tenancy'\)/);
    //     expect(body).toMatch(/if \(!isServiceNotRegisteredError\(err\)\) \{\s*\n\s*throw new AuthzStoreUnavailableError\('tenancy', err\);/);
    //     expect(body).toMatch(/tenancyPosture = effectiveTenancyPosture\(\s*\n?\s*await this\.tenancyServiceProvider\(environmentId\)/);
    // ⭐ RE-AIMED, not deleted. What this pin is ABOUT is unchanged: BOTH
    // wirings classify, and neither absorbs. The classification's own two
    // directions (branded ⇒ quiet, unbranded ⇒ loud) are now pinned where the
    // decision lives — `packages/core/src/security/admission-tenancy-posture.test.ts`
    // — and the behavioural §2/§3 drives below still measure this file's wire
    // answer end to end. What stays THIS file's to hold is that each branch
    // REACHES the shared classification, and that neither grew a `catch` of its
    // own again. The discriminator is still the REGISTRY's brand, never message
    // text (#13905); it is asserted at its new home.
    //
    // SUPERSEDED PINS, quoted for the same reason. [#23217 slice 2, ruling
    // record 6227928430 letter A] the door calls the ONE request-to-context
    // composition (`resolveRequestExecutionContext`, @objectstack/core), which
    // runs the classification itself on the thunk the door hands it, so the
    // two `await` sites these matched are gone from this file:
    //     expect(body).toMatch(/tenancyPosture = await classifyAdmissionTenancyPosture\(\s*\n?\s*\(\) => kernel\.getServiceAsync\('tenancy'\)/);
    //     expect(body).toMatch(/tenancyPosture = await classifyAdmissionTenancyPosture\(\s*\n?\s*\(\) => this\.tenancyServiceProvider!\(environmentId\)/);
    // ⭐ RE-AIMED again, and the subject still has not moved: BOTH wirings
    // reach the shared classification. Each branch now builds the thunk, and
    // the thunk is what the composition is handed; that the composition
    // classifies whatever it is handed is pinned in
    // `packages/core/src/security/request-execution-context.test.ts` (its
    // tenancy cases), and §2/§3 below still drive the wire answer end to end.
    expect(body).toMatch(/tenancy = \(\) => kernel\.getServiceAsync\('tenancy'\)/);
    expect(body).toMatch(/tenancy = \(\) => this\.tenancyServiceProvider!\(environmentId\)/);
    expect(body).toMatch(/resolveRequestExecutionContext\(\{[\s\S]*?\n\s*tenancy,\n/);
    // ⛔ NARROWNESS CONTROL for the fold: the seam region itself holds NO
    // `catch`. A local `catch` reappearing here is exactly the silent-`catch`
    // degradation #13906 decision 1 option A forbids, and it would be invisible
    // to the delegation pins above.
    const tenancySeam = body.slice(
      body.indexOf('let tenancy: TenancyServiceResolver | undefined;'),
      body.indexOf('const base = await resolveRequestExecutionContext('),
    );
    expect(tenancySeam.length).toBeGreaterThan(0);
    expect(tenancySeam).not.toMatch(/catch/);
    // ⛔ And the WIRING fact is asked of `kernel`'s presence AND of the async
    // accessor's — never inferred from the returned value (the #13476
    // discipline this repair inherits). The accessor half matters on its own:
    // a `KernelBase`-shaped host (`LiteKernel`) has no `getServiceAsync`, and
    // without this guard the dereference would raise an unbranded `TypeError`
    // and turn that host shape into a 503.
    expect(body).toMatch(/let tenancy: TenancyServiceResolver \| undefined;\s*\n\s*if \(kernel && typeof kernel\.getServiceAsync === 'function'\) \{/);
    // [#15256 / 1A] …and the OTHER wiring now has a leg of its own, with the
    // same classification. Before this card the `if` above was the whole
    // block, so on the single-kernel wiring `tenancyPosture` stayed the
    // declaration's `undefined` and no refusal could fire.
    expect(body).toMatch(/\} else if \(this\.tenancyServiceProvider\) \{/);
  });

  it('[#15256 / 1A] the withdrawn B-prime BOOT refusal is no longer cited as this seam\'s remedy', () => {
    // The cloud reading (cloud#1982) found `rest-server.ts` pointing at a remedy
    // that had been pulled: it said the single-kernel half was refused at
    // startup by `rest-api-plugin.ts`, which never carried such a refusal — a p0
    // seam documenting itself as covered when it was not.
    //
    // ⚠️ The forbidden phrase appears exactly ONCE in this repository, in the
    // regex below. That is deliberate: a pin must name what it forbids, but a
    // second copy anywhere — including a "superseded text, quoted" comment in
    // the file being corrected — answers the greps that hunt for the withdrawn
    // remedy, and one such copy already caused this seam to be re-read as
    // unrepaired after it had been fixed.
    expect(body).not.toMatch(/is refused at BOOT instead/);
    // Positive control for the reading: the file IS the one that carried it,
    // and the surrounding paragraph is still here.
    expect(body).toMatch(/The WIRING fact is taken from `kernel`'s PRESENCE/);
    // And the plugin really has no such refusal, so nothing may point at one.
    //
    // ⚠️ Matched on what a refusal would be SPELLED as, never on the words
    // "boot refusal": that phrase is how the ⛔ notes in both files say the
    // remedy stays withdrawn, and a pin that reddens on a correct note teaches
    // authors to delete the note.
    const plugin = readFileSync(resolve(HERE, 'rest-api-plugin.ts'), 'utf8');
    expect(plugin).not.toMatch(/Refusing to start|refuseBoot|refuseAtBoot/);
    // Positive control for THAT reading (the cloud comment's own): the symbol
    // this seam does wire is present, twice — the closure and the argument.
    expect(plugin.match(/tenancyServiceProvider/g) ?? []).toHaveLength(2);
  });

  it('REPAIRED [decision 2 B]: the auth-gate seam fails closed in the measured window only', () => {
    // SUPERSEDED PIN, quoted:
    //     expect(body).toMatch(/catch\s*\{\s*\/\*\s*gate is best-effort/);
    // the comment-only swallow that made a FAILED re-read of an ACTIVE gate
    // indistinguishable from gate-off. That swallow is gone.
    expect(body).not.toMatch(/catch\s*\{\s*\/\*\s*gate is best-effort/);
    // SUPERSEDED PINS, quoted. [#23217 slice 2, ruling record 6227928430
    // letter A] the gate decision left this file for the ONE request-to-context
    // composition, so the door's own copy of it these matched is gone:
    //     expect(body).toMatch(/isAuthGateActive === 'function'\s*\n?\s*&& authService\.isAuthGateActive\(\) === true/);
    //     expect(body).toMatch(/gatedSession = await api\.getSession\(inProcessSessionReadInput\(headers\)\);/);
    //     expect(body).toMatch(/throw new AuthzStoreUnavailableError\('auth_gate', err\);/);
    //     expect(body).toMatch(/\} catch \{\s*\n\s*gateActive = false;\s*\n\s*\}/);
    // ⭐ RE-AIMED to what stays this door's: it declares the decision the
    // ruling made for it, `'reread-when-active'` (an active gate's re-read is
    // the raw, throwing read and fails as `AuthzStoreUnavailableError('auth_gate')`;
    // a probe that throws reads as inactive; a key keeps its own posture), and
    // it holds no second copy of that decision. The decision's own window, both
    // legs, is pinned where it lives (`packages/core/src/security/request-execution-context.test.ts`,
    // choice 2), and §4 below still drives every leg through this door's wire.
    expect(body).toMatch(/resolveRequestExecutionContext\(\{[\s\S]*?\n\s*authGate: 'reread-when-active',\n/);
    // ⛔ NARROWNESS CONTROL for the move: no local gate probe or re-read came
    // back beside the call. A copy here would drift from the composition's
    // window exactly as the copies this card retired did. Read on the CODE
    // lines only: the door's comments still name the probe to explain the
    // parameter.
    const code = body.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    expect(code).toMatch(/authGate: 'reread-when-active'/);
    expect(code).not.toMatch(/isAuthGateActive|gatedSession|getSession\(/);
  });

  it('KNOWN NEGATIVE: the engine seam #13476 repaired is NOT flagged as absorb', () => {
    // The provider branch resolves through the loud spelling…
    expect(body).toMatch(/wiredEngineOrLoud\(/);
    // …and the criterion never lists a wiredEngineOrLoud line as an absorb site.
    expect(sites.filter((s) => s.includes('wiredEngineOrLoud'))).toEqual([]);
  });

  it('the local `kernel` is assigned ONLY on kernelManager branches — the single-kernel provider path never sets it', () => {
    // Mechanical basis for §3: every assignment to the local `kernel` sits
    // behind `this.kernelManager`. If a new branch ever assigns it elsewhere,
    // this pin goes red and §3's reading must be re-derived.
    const assignments = body.split('\n').filter((l) => /\bkernel = /.test(l));
    expect(assignments.length).toBeGreaterThan(0);
    for (const a of assignments) {
      expect(a).toMatch(/kernelManager\.getOrCreate/);
    }
  });
});

// ---------------------------------------------------------------------------
// Harness — the REAL supplier and the REAL registrar, wired the production
// way (same pattern as package-door-execctx-fault-reachability.test.ts:
// constructor seams only, nothing private replaced).
// ---------------------------------------------------------------------------

interface Wiring {
  kernelManager?: any;
  defaultEnvironmentIdProvider?: any;
  authServiceProvider?: any;
  objectQLProvider?: any;
  /** [#15256 / 1A] The single-kernel posture seam this card wired. */
  tenancyServiceProvider?: any;
}

function serverWith(w: Wiring): RestServer {
  return new RestServer(
    { get: () => {}, post: () => {}, put: () => {}, delete: () => {}, patch: () => {}, use: () => {} } as any,
    {} as any,
    {} as any,
    w.kernelManager,
    undefined,
    w.defaultEnvironmentIdProvider,
    w.authServiceProvider,
    w.objectQLProvider,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    // metadataServiceProvider — unused here, named so the seam below is not
    // silently bound to the wrong positional slot.
    undefined,
    w.tenancyServiceProvider,
  );
}

interface Captured { status: number; body: any }

function mount(rest: RestServer): Map<string, RouteHandler> {
  const routes = new Map<string, RouteHandler>();
  const server = {
    get: (p: string, h: RouteHandler) => { routes.set(`GET:${p}`, h); },
    post: (p: string, h: RouteHandler) => { routes.set(`POST:${p}`, h); },
    put: (p: string, h: RouteHandler) => { routes.set(`PUT:${p}`, h); },
    delete: (p: string, h: RouteHandler) => { routes.set(`DELETE:${p}`, h); },
    patch: () => {}, use: () => {}, listen: async () => {}, close: async () => {},
  } as any;
  // [#14503] The instrument is `POST /packages/publish` — the one route the
  // registrar mounts now (the read routes it used to drive here are the
  // dispatcher domain's alone). Same resolver, same gate, same seam; the write
  // cohort (`manage_metadata`) is what the fixture's permission set grants.
  registerPackageRoutes(
    server,
    () => ({ publish: async () => ({ success: true }) }) as any,
    '/api/v1',
    { resolveTenancyPosture: async () => undefined, resolveExecutionContext: (req: any) => rest.resolvePackageRouteExecutionContext(req) } as any,
  );
  return routes;
}

const PUBLISH_PATH = `${PKGS}/publish`;
const PUBLISH_BODY = { manifest: { id: 'com.acme.crm', version: '1.0.0' }, metadata: {} };

async function drive(
  routes: Map<string, RouteHandler>,
  headers: Record<string, string>,
): Promise<Captured> {
  const handler = routes.get(`POST:${PUBLISH_PATH}`);
  if (!handler) throw new Error(`no handler for POST ${PUBLISH_PATH}`);
  const captured: Captured = { status: 0, body: undefined };
  const res: any = {
    json(data: any) { captured.body = data; },
    send() {},
    status(code: number) { captured.status = code; return res; },
    header() { return res; },
  };
  await handler({ params: {}, query: {}, body: PUBLISH_BODY, headers, method: 'POST', path: PUBLISH_PATH } as any, res);
  return captured;
}

// --- Fixtures ---------------------------------------------------------------

const RAW_MEMBER_KEY = 'osk_member_key_fixture';
const RAW_EXMEMBER_KEY = 'osk_exmember_key_fixture';
const RAW_ORGLESS_KEY = 'osk_orgless_key_fixture';

/**
 * The fixture's ONE hand-written where-matcher: equality plus `$in` — the two
 * shapes the shared resolver actually issues — and it REFUSES every other
 * shape loudly instead of silently matching (the check:where-matcher
 * convention: a combinator or operator this fixture does not implement must
 * never read as a field that happened not to match).
 */
function matchesWhere(row: any, where: any): boolean {
  for (const [field, cond] of Object.entries(where ?? {})) {
    if (field.startsWith('$')) {
      throw new Error(`fixture where-matcher: unsupported combinator '${field}'`);
    }
    if (cond !== null && typeof cond === 'object') {
      const ops = Object.keys(cond as object);
      if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((cond as any).$in)) {
        throw new Error(`fixture where-matcher: unsupported operator shape on '${field}'`);
      }
      if (!(cond as any).$in.includes(row[field])) return false;
      continue;
    }
    // An absent column reads as NULL, as it does in SQL (`organization_id: null`).
    if (cond === null) {
        if ((row[field] ?? null) !== null) return false;
        continue;
    }
    if (row[field] !== cond) return false;
  }
  return true;
}

/**
 * A permission store with the SHIPPED aggregation shapes: API keys in
 * `sys_api_key`, memberships in `sys_member`, capabilities through
 * `sys_user_permission_set` → `sys_permission_set`. Every read filters
 * through the one refusing matcher above, and the caller's `limit` bound is
 * held BY PRESENCE (check:objectql-double-limit). Every grant is owned by
 * `org_A`, the organization the stamped keys act in — a grant applies only in
 * its own organization.
 */
function qlWith(opts: { memberships: Array<{ user_id: string; organization_id: string }> }) {
  const tables: Record<string, any[]> = {
    sys_api_key: [
      { key: hashApiKey(RAW_MEMBER_KEY), user_id: 'u_member', active_organization_id: 'org_A', revoked: false },
      { key: hashApiKey(RAW_EXMEMBER_KEY), user_id: 'u_exmember', active_organization_id: 'org_A', revoked: false },
      { key: hashApiKey(RAW_ORGLESS_KEY), user_id: 'u_orgless', revoked: false },
    ],
    sys_member: opts.memberships,
    sys_user: [
      { id: 'u_member', email: 'u_member@example.com' },
      { id: 'u_exmember', email: 'u_exmember@example.com' },
      { id: 'u_orgless', email: 'u_orgless@example.com' },
      { id: 'u_gated', email: 'u_gated@example.com' },
    ],
    sys_user_permission_set: [
      { user_id: 'u_member', permission_set_id: 'ps_pkg', permission_set: 'pkg_admin', organization_id: 'org_A' },
      { user_id: 'u_exmember', permission_set_id: 'ps_pkg', permission_set: 'pkg_admin', organization_id: 'org_A' },
      { user_id: 'u_orgless', permission_set_id: 'ps_pkg', permission_set: 'pkg_admin', organization_id: 'org_A' },
    ],
    sys_permission_set: [
      { id: 'ps_pkg', name: 'pkg_admin', system_permissions: ['manage_metadata', 'studio.access'] },
    ],
  };
  return bindCatalogFromTables({
    find: async (object: string, q: any = {}) => {
      const rows = (tables[object] ?? []).filter((row: any) => matchesWhere(row, q?.where));
      return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
    },
  }, tables);
}

/** A real kernel, as `kernelManager.getOrCreate` would hand back. */
function kernelWith(opts: {
  ql: any;
  tenancy?: 'healthy-isolated' | 'factory-throws' | 'unregistered' | { recording: { calls: number } };
}): ObjectKernel {
  // `gracefulShutdown: false` — a fixture kernel must not hook the test
  // runner's process signals (the default registers SIGTERM/SIGINT handlers).
  const kernel = new ObjectKernel({ skipSystemValidation: true, gracefulShutdown: false } as any);
  kernel.registerService('auth', { api: { getSession: async () => null } });
  kernel.registerService('objectql', opts.ql);
  if (opts.tenancy === 'healthy-isolated') {
    kernel.registerService('tenancy', { posture: 'isolated' });
  } else if (opts.tenancy === 'factory-throws') {
    // The REAL failure class (#13905: "registered and FAILED to construct"):
    // the registry's own unbranded rejection, not a hand-thrown stub error at
    // the seam under measurement.
    kernel.registerServiceFactory('tenancy', () => {
      throw new Error('tenancy backend unavailable');
    });
  } else if (opts.tenancy && typeof opts.tenancy === 'object') {
    const rec = opts.tenancy.recording;
    kernel.registerServiceFactory('tenancy', () => {
      rec.calls++;
      return { posture: 'isolated' };
    });
  }
  // 'unregistered' → nothing: the branded not-registered rejection.
  return kernel;
}

/** kernelManager-path wiring: the multi-tenant shape. */
function viaKernelManager(kernel: ObjectKernel): Wiring {
  return {
    kernelManager: { getOrCreate: async () => kernel },
    defaultEnvironmentIdProvider: () => 'env1',
  };
}

/**
 * Single-kernel provider-path wiring, byte-faithful to `rest-api-plugin.ts`
 * (#14250 shape): the auth provider absorbs, the objectql provider absorbs
 * ONLY the branded not-registered rejection. No kernelManager.
 *
 * [#15256 / 1A] Plus the TENANCY provider the card added — same classification
 * as the objectql one, for the same reason (decision 1 option A governs both
 * halves of the posture seam). `omitTenancy` is the ABLATION handle: it removes
 * exactly the one thing this card wired and nothing else.
 */
function viaProviders(kernel: ObjectKernel, opts: { omitTenancy?: boolean } = {}): Wiring {
  return {
    authServiceProvider: async () => {
      try { return kernel.getService('auth'); } catch { return undefined; }
    },
    objectQLProvider: async () => {
      try {
        return await kernel.getServiceAsync('objectql');
      } catch (err) {
        if (isServiceNotRegisteredError(err)) return undefined;
        throw err;
      }
    },
    ...(opts.omitTenancy ? {} : {
      tenancyServiceProvider: async () => {
        try {
          return await kernel.getServiceAsync('tenancy');
        } catch (err) {
          if (isServiceNotRegisteredError(err)) return undefined;
          throw err;
        }
      },
    }),
  };
}

const MEMBER_ROWS = [
  { user_id: 'u_member', organization_id: 'org_A' },
  // u_exmember holds NO current membership in org_A — the key outlived it.
  { user_id: 'u_exmember', organization_id: 'org_B' },
];

// ---------------------------------------------------------------------------
// §1 — Instrument controls: the harness can serve and can refuse.
// ---------------------------------------------------------------------------

describe('[#13906] §1 — instrument controls', () => {
  it('CONTROL 200: a CURRENT member\'s org-stamped key is served under a healthy, wall-enforcing tenancy service', async () => {
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'healthy-isolated' });
    const captured = await drive(mount(serverWith(viaKernelManager(kernel))), { 'x-api-key': RAW_MEMBER_KEY });
    expect(captured.status).toBe(200);
    expect(captured.body?.success).toBe(true);
  });

  it('CONTROL 401: with no credential at all the door refuses on the anonymous floor', async () => {
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'healthy-isolated' });
    const captured = await drive(mount(serverWith(viaKernelManager(kernel))), {});
    expect(captured.status).toBe(ANONYMOUS_DENY_STATUS);
    expect(captured.body?.error?.code).toBe(ANONYMOUS_DENY_CODE);
  });
});

// ---------------------------------------------------------------------------
// §2 — SEAM 1 (tenancy posture), kernelManager path: is the permissive path
// reachable? The refusal is shown to APPLY (positive control), then the ONE
// changed condition is the tenancy service's health.
// ---------------------------------------------------------------------------

describe('[#13906] §2 — the Layer 0 ex-member refusal, and what a failed posture probe does to it', () => {
  it('POSITIVE CONTROL: healthy `isolated` tenancy → the ex-member key IS refused (401 on the wire)', async () => {
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'healthy-isolated' });
    const captured = await drive(mount(serverWith(viaKernelManager(kernel))), { 'x-api-key': RAW_EXMEMBER_KEY });
    // The refusal collapses to "no principal" at this transport, so the wire
    // answer is the anonymous floor — the REASON never reaches the wire.
    expect(captured.status).toBe(ANONYMOUS_DENY_STATUS);
    expect(captured.body?.error?.code).toBe(ANONYMOUS_DENY_CODE);
  });

  it('POSITIVE CONTROL (mechanism): the 401 above IS the membership refusal — the resolver names it', async () => {
    // Same fixtures, same real resolver, posture present: the refusal fires
    // and carries its reason. This is what distinguishes "the refusal was
    // skipped" (§ next) from "the refusal never applied to this fixture".
    // [#14273 A1] `ResolvedAuthzContext` carries no refusal field any more
    // (zero readers; removed). The ONE surface that names the refusal is the
    // server-side `warnApiKeyRefusal` line (#15256 / 2A), so the mechanism
    // control reads that — and the wire above still answers the anonymous floor.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const headers = new Headers({ 'x-api-key': RAW_EXMEMBER_KEY });
      const authz = await resolveAuthzContext({
        userAuthGates: undefined,
        apiKeyLifecycle: undefined,
        ql: qlWith({ memberships: MEMBER_ROWS }),
        headers,
        getSession: async () => undefined,
        tenancyPosture: 'isolated',
      } as any);
      expect(authz.userId).toBeUndefined();
      const refused = warnSpy.mock.calls
        .map((c: unknown[]) => c.map(String).join(' '))
        .filter((l: string) => l.includes('API key refused'));
      expect(refused).toHaveLength(1);
      expect(refused[0]).toContain('API key refused (organization_membership_ended)');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('REPAIRED [decision 1 A]: tenancy REGISTERED AND FAILING (factory throws) → 503 outage, no longer a served 200', async () => {
    // SUPERSEDED PIN, quoted — this is the row the card was filed for:
    //     expect(captured.status).toBe(200);
    //     expect(captured.body?.success).toBe(true);
    // A tenancy service that could not be CONSTRUCTED skipped the Layer 0
    // refusal, so an ex-member's org-stamped key was SERVED with full grants.
    //
    // ONE condition changed from the positive control: the tenancy service
    // fails to construct — the registry's own UNBRANDED rejection.
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'factory-throws' });
    const captured = await drive(mount(serverWith(viaKernelManager(kernel))), { 'x-api-key': RAW_EXMEMBER_KEY });
    expect(captured.status).toBe(503);
    // ⭐ And it answers as an OUTAGE, not as a permission denial — the
    // distinction commit 6a180e42d drew and this repair reuses rather than reinvents.
    expect(captured.body?.success).not.toBe(true);
  });

  it('[ADR-0093 D8.1, as amended] with the posture absent, a key its owner\'s membership no longer backs is refused all the same', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const headers = new Headers({ 'x-api-key': RAW_EXMEMBER_KEY });
      const authz = await resolveAuthzContext({
        userAuthGates: undefined,
        apiKeyLifecycle: undefined,
        ql: qlWith({ memberships: MEMBER_ROWS }),
        headers,
        getSession: async () => undefined,
        tenancyPosture: undefined,
      } as any);
      // The membership rule reads no posture: the same refusal, said out loud
      // the same way, as under `isolated` above.
      expect(authz.userId).toBeUndefined();
      const refused = warnSpy.mock.calls
        .map((c: unknown[]) => c.map(String).join(' '))
        .filter((l: string) => l.includes('API key refused'));
      expect(refused).toHaveLength(1);
      expect(refused[0]).toContain('API key refused (organization_membership_ended)');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('THE COLLAPSE IS ENDED: "registered and failed" and "never registered" no longer answer alike', async () => {
    // SUPERSEDED PIN, quoted — the card's subject in one assertion:
    //     expect(a).toEqual(b);
    //     expect(a.status).toBe(200);
    const failed = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'factory-throws' });
    const absent = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'unregistered' });
    // Driven with a CURRENT member's key: since ADR-0093 D8.1 was amended the
    // ex-member's key is refused on the `unregistered` leg too, and an
    // outage is not selective, so the member's key tells the two legs apart.
    const a = await drive(mount(serverWith(viaKernelManager(failed))), { 'x-api-key': RAW_MEMBER_KEY });
    const b = await drive(mount(serverWith(viaKernelManager(absent))), { 'x-api-key': RAW_MEMBER_KEY });
    expect(a).not.toEqual(b);
    // Registered and FAILED ⇒ the outage it is.
    expect(a.status).toBe(503);
    // ⭐ THE OTHER HALF, and the one that keeps this repair honest: the
    // `unregistered` leg is the SUPPORTED no-tenancy composition (no wall
    // exists; a current member's key working there is by design) and it must
    // be completely UNCHANGED. A repair that made this 503 too would have
    // broken every single-tenant embedder — that is why the brand, not the
    // catch, is the discriminator.
    expect(b.status).toBe(200);
    expect(b.body?.success).toBe(true);
  });

  it('SIBLING REFUSAL, same gate [decision 1 A]: the org-less-key refusal under `isolated` is no longer skipped when the probe FAILS', async () => {
    // `resolveApiKeyAdmission` refuses an org-less key under a walled,
    // non-union posture (`organization_required`) — also only when the
    // posture is PRESENT. Note api-key.ts DOCUMENTS absent-posture-admit as a
    // deliberate decision for THIS refusal ("refusing on an unknown posture
    // would break every org-less key on every `single` deployment"). What
    // that comment does not distinguish is "no tenancy service" from "the
    // tenancy service failed": both arrive as the same absent posture.
    const healthy = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'healthy-isolated' });
    const refused = await drive(mount(serverWith(viaKernelManager(healthy))), { 'x-api-key': RAW_ORGLESS_KEY });
    expect(refused.status).toBe(ANONYMOUS_DENY_STATUS);

    // SUPERSEDED PIN, quoted:  expect(admitted.status).toBe(200);
    // The org-less key was ADMITTED when the posture probe failed. api-key.ts
    // documents absent-posture-admit as deliberate for THIS refusal — and that
    // reasoning still holds for a tenancy service that is genuinely ABSENT.
    // What it never meant to cover is a service that FAILED, which is the only
    // leg this repair moves.
    const failing = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'factory-throws' });
    const nowLoud = await drive(mount(serverWith(viaKernelManager(failing))), { 'x-api-key': RAW_ORGLESS_KEY });
    expect(nowLoud.status).toBe(503);
  });
});

// ---------------------------------------------------------------------------
// §3 — SEAM 1 (tenancy posture), single-kernel provider path: the card's
// sharper claim. `kernel` is a LOCAL that only kernelManager branches assign
// (§0 pins that mechanically), so on the shipped single-kernel wiring the
// posture probe used to dereference nothing and the posture was ALWAYS absent —
// not an edge case on failure, the NORMAL state of that wiring.
//
// [#15256 — maintainer ruling 2026-09-04, decision 1A] ⭐ REPAIRED, and the
// pins are re-aimed IN PLACE with their superseded text quoted beside them
// (this file's standing convention). The single-kernel branch now derives the
// posture from a provider `rest-api-plugin` wires to the lone local kernel's
// `tenancy` service — the option the 2026-09-02 ruling declined, re-opened on
// the #15163 / cloud#1982 measurement. ⛔ B′ (a boot refusal) stays withdrawn.
// ---------------------------------------------------------------------------

describe('[#15256] §3 — single-kernel provider path: the posture is derived, and both wirings answer alike', () => {
  it('REPAIRED [decision 1A]: the SAME deployment facts now answer 401 on BOTH shipped wirings — and the healthy tenancy service IS invoked on the provider path', async () => {
    // ONE real kernel: healthy, wall-enforcing tenancy (a RECORDING factory),
    // same engine fixture, same ex-member key. The only variable is which of
    // the two shipped wiring shapes the host used — and that variable no
    // longer changes the answer, which is the whole point of the repair.
    const recA = { calls: 0 };
    const viaManager = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: { recording: recA } });
    const refused = await drive(mount(serverWith(viaKernelManager(viaManager))), { 'x-api-key': RAW_EXMEMBER_KEY });
    expect(refused.status).toBe(ANONYMOUS_DENY_STATUS);
    expect(recA.calls).toBeGreaterThan(0); // the wall consulted the posture

    // SUPERSEDED PINS, quoted — the leak this card was filed for:
    //     expect(served.status).toBe(200);
    //     expect(recB.calls).toBe(0);
    // The tenancy service was healthy and registered, and was never asked;
    // both posture-conditional refusals were therefore skipped and an
    // ex-member's org-stamped key was SERVED with full grants.
    const recB = { calls: 0 };
    const viaProvider = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: { recording: recB } });
    const nowRefused = await drive(mount(serverWith(viaProviders(viaProvider))), { 'x-api-key': RAW_EXMEMBER_KEY });
    expect(nowRefused.status).toBe(ANONYMOUS_DENY_STATUS);
    expect(nowRefused.body?.error?.code).toBe(ANONYMOUS_DENY_CODE);
    expect(recB.calls).toBeGreaterThan(0);
  });

  it('ABLATION: remove the provider and the organization-less key is no longer refused at the door — the posture-conditional refusal is not decided', async () => {
    // The one thing removed is the provider this card wired; every other fact
    // — the healthy `isolated` tenancy service, the engine fixture, the route
    // — is byte-identical to the leg above. A pin that cannot go red has
    // measured nothing, and this is the leg that shows it can. Since ADR-0093
    // D8.1 was amended the membership rule reads no posture, so the refusal
    // the provider still decides is the org-less key's `organization_required`.
    const wired = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'healthy-isolated' });
    const refused = await drive(mount(serverWith(viaProviders(wired))), { 'x-api-key': RAW_ORGLESS_KEY });
    expect(refused.status).toBe(ANONYMOUS_DENY_STATUS);
    const rec = { calls: 0 };
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: { recording: rec } });
    const admitted = await drive(
      mount(serverWith(viaProviders(kernel, { omitTenancy: true }))),
      { 'x-api-key': RAW_ORGLESS_KEY },
    );
    expect(admitted.status).not.toBe(ANONYMOUS_DENY_STATUS);
    expect(admitted.status).not.toBe(503);
    expect(rec.calls).toBe(0);
  });

  it('[ADR-0093 D8.1, as amended] with the provider removed, the ex-member key stays refused at the door — 401', async () => {
    const rec = { calls: 0 };
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: { recording: rec } });
    const refused = await drive(
      mount(serverWith(viaProviders(kernel, { omitTenancy: true }))),
      { 'x-api-key': RAW_EXMEMBER_KEY },
    );
    expect(refused.status).toBe(ANONYMOUS_DENY_STATUS);
    expect(rec.calls).toBe(0);
  });

  it('NARROWNESS CONTROL: a CURRENT member is still served on the provider wiring — the repair refuses the ex-member, not the wiring', async () => {
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'healthy-isolated' });
    const served = await drive(mount(serverWith(viaProviders(kernel))), { 'x-api-key': RAW_MEMBER_KEY });
    expect(served.status).toBe(200);
    expect(served.body?.success).toBe(true);
  });

  it('UNCHANGED: with NO tenancy service registered the provider path still serves a current member — the supported no-tenancy composition', async () => {
    // The other half of decision 1 option A, at this seam: "never registered"
    // is branded and stays quiet. A repair that made this a 503 (or a 401)
    // would have broken every embedder composing a kernel without tenancy.
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'unregistered' });
    const served = await drive(mount(serverWith(viaProviders(kernel))), { 'x-api-key': RAW_MEMBER_KEY });
    expect(served.status).toBe(200);
    expect(served.body?.success).toBe(true);
  });

  it('[ADR-0093 D8.1, as amended] with NO tenancy service registered, a key its owner\'s membership no longer backs is refused — 401', async () => {
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'unregistered' });
    const refused = await drive(mount(serverWith(viaProviders(kernel))), { 'x-api-key': RAW_EXMEMBER_KEY });
    expect(refused.status).toBe(ANONYMOUS_DENY_STATUS);
  });

  it('REGISTERED AND FAILING on the provider path is a 503 outage — decision 1 option A, both halves of the seam', async () => {
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: 'factory-throws' });
    const captured = await drive(mount(serverWith(viaProviders(kernel))), { 'x-api-key': RAW_EXMEMBER_KEY });
    expect(captured.status).toBe(503);
    expect(captured.body?.success).not.toBe(true);
  });
});

// ---------------------------------------------------------------------------
// §3b — [#15256 ruling, item 4a] EVERY `computeExecCtx` branch supplies a
// posture when a `tenancy` service is registered.
//
// The card's mechanism was not "one branch is wrong", it was "one branch was
// never asked". So the pin is over the BRANCH SET rather than over the branch
// that leaked: enumerate every wiring shape that can resolve an auth service,
// drive each one, and require that the registered tenancy service was actually
// CONSULTED and that the refusal it enables actually fired. A new branch that
// forgets the posture reds here even if it never touches the two above.
// ---------------------------------------------------------------------------

describe('[#15256] §3b — every computeExecCtx branch derives the posture', () => {
  /**
   * The three branches, in `computeExecCtx`'s own order:
   *
   *  1. scoped kernelManager — `environmentId && environmentId !== 'platform'
   *     && this.kernelManager`, driven by `req.params.environmentId`.
   *  2. default-environment kernelManager — reached when (1) resolved no auth
   *     service, via `defaultEnvironmentIdProvider`.
   *  3. single-kernel providers — no kernelManager at all. THE CARD'S BRANCH.
   */
  const BRANCHES: Array<{
    name: string;
    wiring: (kernel: ObjectKernel) => Wiring;
    params?: Record<string, string>;
  }> = [
    {
      name: '1 · scoped kernelManager (params.environmentId)',
      wiring: (k) => ({ kernelManager: { getOrCreate: async () => k } }),
      params: { environmentId: 'env1' },
    },
    {
      name: '2 · default-environment kernelManager',
      wiring: (k) => viaKernelManager(k),
    },
    {
      name: '3 · single-kernel providers',
      wiring: (k) => viaProviders(k),
    },
  ];

  /** Same driver as `drive`, with `params` so branch 1 is reachable. */
  async function driveWithParams(
    routes: Map<string, RouteHandler>,
    headers: Record<string, string>,
    params: Record<string, string>,
  ): Promise<Captured> {
    const handler = routes.get(`POST:${PUBLISH_PATH}`);
    if (!handler) throw new Error(`no handler for POST ${PUBLISH_PATH}`);
    const captured: Captured = { status: 0, body: undefined };
    const res: any = {
      json(data: any) { captured.body = data; },
      send() {},
      status(code: number) { captured.status = code; return res; },
      header() { return res; },
    };
    await handler({ params, query: {}, body: PUBLISH_BODY, headers, method: 'POST', path: PUBLISH_PATH } as any, res);
    return captured;
  }

  it.each(BRANCHES)('branch $name consults the registered tenancy service and the refusal fires', async (branch) => {
    const rec = { calls: 0 };
    const kernel = kernelWith({ ql: qlWith({ memberships: MEMBER_ROWS }), tenancy: { recording: rec } });
    const routes = mount(serverWith(branch.wiring(kernel)));

    // ANTI-VACUITY CONTROL first: this branch really does authenticate. Without
    // it, a wiring that resolved no auth service at all would "pass" the
    // refusal assertion below for the wrong reason — 401 because nobody was
    // authenticated, not 401 because the posture refused.
    const member = await driveWithParams(routes, { 'x-api-key': RAW_MEMBER_KEY }, branch.params ?? {});
    expect(member.status).toBe(200);
    expect(member.body?.success).toBe(true);

    const exMember = await driveWithParams(routes, { 'x-api-key': RAW_EXMEMBER_KEY }, branch.params ?? {});
    expect(exMember.status).toBe(ANONYMOUS_DENY_STATUS);
    expect(exMember.body?.error?.code).toBe(ANONYMOUS_DENY_CODE);

    // The posture was DERIVED, not defaulted: the registered service was asked.
    expect(rec.calls).toBeGreaterThan(0);
  });

  it('the branch set is COMPLETE — every `authService = ` assignment in computeExecCtx is one of the three above', async () => {
    // Mechanical completeness, so the enumeration above cannot silently fall
    // behind the source. `computeExecCtx` resolves an auth service in exactly
    // three places; if a fourth appears, this reds and the table needs a row.
    const body = computeExecCtxBody(SOURCE);
    const assignments = body.split('\n').filter((l) => /^\s*(let )?authService = /.test(l));
    expect(assignments).toHaveLength(3);
    // …and the third is the single-kernel provider, the one that carried no
    // posture until this card.
    expect(assignments[2]).toMatch(/this\.authServiceProvider!\(environmentId\)/);
  });
});

// ---------------------------------------------------------------------------
// §4 — SEAM 2 (ADR-0069 auth gate): are a FAILED probe and an INACTIVE gate
// distinguishable in the wire answer? Driven at the producer
// (`computeExecCtx`, via its public entry) and read at the real consumer
// (`enforceAuth`) — the same composition the data routes run.
// ---------------------------------------------------------------------------

describe('[#13906] §4 — auth gate: failed probe vs inactive gate', () => {
  const GATED_USER = {
    id: 'u_gated',
    authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' },
  };

  function gateWiring(authService: any): RestServer {
    return serverWith({
      authServiceProvider: async () => authService,
      objectQLProvider: async () => qlWith({ memberships: [] }),
    });
  }

  /** Resolve the context through the public entry, then run the REAL consumer. */
  async function driveGate(rest: RestServer) {
    const req = { params: {}, query: {}, headers: { cookie: 'session=s1' }, method: 'GET', path: '/api/v1/data/sys_user' };
    const ctx = await rest.resolvePackageRouteExecutionContext(req);
    const state: any = { status: 0, body: undefined };
    const res: any = {
      status: (c: number) => { state.status = c; return res; },
      json: (b: any) => { state.body = b; },
      header: () => res, send: () => {},
    };
    const blocked = (rest as any).enforceAuth(req, res, ctx);
    return { ctx, blocked, state };
  }

  it('POSITIVE CONTROL: an ACTIVE gate with a healthy re-read BLOCKS the gated user — 403, gate code + message', async () => {
    const auth = {
      isAuthGateActive: () => true,
      api: { getSession: async () => ({ user: GATED_USER }) },
    };
    const r = await driveGate(gateWiring(auth));
    expect(r.ctx?.userId).toBe('u_gated');
    expect(r.ctx?.authGate).toEqual({ code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' });
    expect(r.blocked).toBe(true);
    expect(r.state.status).toBe(403);
    expect(r.state.body?.error?.code).toBe('PASSWORD_EXPIRED');
  });

  it('BASELINE: an INACTIVE gate does not block — the common, correct case', async () => {
    const auth = {
      isAuthGateActive: () => false,
      api: { getSession: async () => ({ user: GATED_USER }) },
    };
    const r = await driveGate(gateWiring(auth));
    expect(r.ctx?.userId).toBe('u_gated');
    expect(r.ctx?.authGate).toBeUndefined();
    expect(r.blocked).toBe(false);
  });

  it('⚠️ MEASURED: a THROWING probe (isAuthGateActive faults) is indistinguishable from the inactive gate — same context field, same consumer verdict, nothing on the wire', async () => {
    const inactive = await driveGate(gateWiring({
      isAuthGateActive: () => false,
      api: { getSession: async () => ({ user: GATED_USER }) },
    }));
    const probeThrows = await driveGate(gateWiring({
      isAuthGateActive: () => { throw new Error('gate config read failed'); },
      api: { getSession: async () => ({ user: GATED_USER }) },
    }));
    expect(probeThrows.ctx?.authGate).toBeUndefined();
    expect(probeThrows.blocked).toBe(false);
    // Byte-level: the observable triple is identical to the inactive gate's.
    expect({ authGate: probeThrows.ctx?.authGate, blocked: probeThrows.blocked, wire: probeThrows.state })
      .toEqual({ authGate: inactive.ctx?.authGate, blocked: inactive.blocked, wire: inactive.state });
  });

  it('REPAIRED [decision 2 B]: a FAILED session re-read under an ACTIVE gate is now a 503 outage, not a silent admission', async () => {
    // The transient class: identity resolution succeeds (first read), the
    // gate's re-read fails (second read) — a session-backend fault between
    // the two reads of one request.
    let reads = 0;
    const auth = {
      isAuthGateActive: () => true,
      api: {
        getSession: async () => {
          reads++;
          if (reads > 1) throw new Error('session backend unavailable');
          return { user: GATED_USER };
        },
      },
    };
    // SUPERSEDED PINS, quoted — the measured fail-OPEN this card was filed for:
    //     expect(rereadFails.ctx?.authGate).toBeUndefined();
    //     expect(rereadFails.blocked).toBe(false);
    //     expect({ authGate, blocked, wire }).toEqual({ …inactive… });
    // A gate the deployment DECLARED active vanished silently, deep-equal to
    // gate-off, and the gated user was admitted with no trace on the wire.
    await expect(driveGate(gateWiring(auth))).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      object: 'auth_gate',
    });
    // The gate DID probe — the counter is what proves the re-read was reached
    // and is the anti-vacuity control for this leg: without it a repair that
    // never probed at all would also "pass".
    expect(reads).toBeGreaterThan(1);
  });

  it('NARROWNESS CONTROL [decision 2 B]: a SUCCESSFUL re-read carrying no gate still admits — only the FAILED re-read is loud', async () => {
    // The window the ruling named has two conditions, and this is the leg that
    // proves the second one is really required rather than approximated. An
    // ACTIVE gate whose re-read SUCCEEDS but returns a user with no gate is
    // not a failure — that user is simply not gated — and must still be served.
    // ⛔ A repair keyed on "active gate + no authGate value" instead of
    // "active gate + the re-read THREW" would refuse this caller. It does not.
    const r = await driveGate(gateWiring({
      isAuthGateActive: () => true,
      api: { getSession: async () => ({ user: { id: 'u_ungated' } }) },
    }));
    expect(r.ctx?.userId).toBe('u_ungated');
    expect(r.ctx?.authGate).toBeUndefined();
    expect(r.blocked).toBe(false);
  });
});
