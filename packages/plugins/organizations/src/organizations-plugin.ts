// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Plugin, PluginContext, DEFAULT_ORGANIZATION_SLUG } from '@objectstack/core';
import type { OrgScopingEngine } from './org-scoping-engine.js';
import { createEnsureDefaultOrganizationOnce, isDefaultOrganizationBootstrapTrigger } from '@objectstack/plugin-auth';
import { claimOrgSeedOwnership } from './claim-org-seed-ownership.js';
import { SEED_SETTLEMENT_SERVICE, type ISeedSettlementService } from '@objectstack/spec/contracts';
import { assertWalledMembershipPolicyDeclared } from './membership-policy-gate.js';
import {
  organizationsObjects,
  organizationsPluginManifestHeader,
} from './manifest.js';

/**
 * Resolve a kernel service that may be registered ASYNC (a service factory).
 *
 * The real kernel's sync `getService` THROWS "Service '<name>' is async - use
 * await" for factory-registered services — which silently disabled the
 * primary per-org seed-replay path on every boot (the `seed-replayer`
 * callable AppPlugin registers is async; #881). Prefer `getServiceAsync`
 * when the host exposes it; fall back to the sync lookup for embeddings and
 * tests that register plain values. Returns `undefined` when the service is
 * not registered either way — callers decide how loudly that matters.
 */
/**
 * [#23354] The rows an organization's seed replay landed on, per object —
 * read through the published `seed-settlement` contract, bound to the
 * organization the owner bind is claiming for. `undefined` when no host
 * publishes the reading; `claimOrgSeedOwnership` then re-owns nothing, because
 * a NULL-owner row it cannot name as seeded keeps no owner (ADR-0138 D1).
 */
function readSeededRecordIds(
  ctx: PluginContext,
  organizationId: string,
): ((objectName: string) => readonly string[]) | undefined {
  try {
    const svc = (ctx as any).getService?.(SEED_SETTLEMENT_SERVICE) as ISeedSettlementService | undefined;
    if (!svc || typeof svc.seededRecordIds !== 'function') return undefined;
    return (objectName: string) => svc.seededRecordIds!(objectName, organizationId);
  } catch {
    return undefined;
  }
}

/**
 * [#34038] How long an organization better-auth created may wait for its first
 * `sys_member` row before Middleware B stops waiting and says so. better-auth
 * writes that row in the same request, milliseconds later; an entry this old
 * belongs to a create that failed between the two writes.
 */
const FIRST_MEMBER_WAIT_MS = 10 * 60_000;

async function resolveKernelService(kernel: any, name: string): Promise<any> {
  if (typeof kernel?.getServiceAsync === 'function') {
    try {
      const svc = await kernel.getServiceAsync(name);
      if (svc != null) return svc;
    } catch {
      /* not registered async — try the sync path below */
    }
  }
  try {
    return kernel?.getService?.(name);
  } catch {
    return undefined;
  }
}

export interface OrganizationsPluginOptions {
  /**
   * Whether to auto-create a `Default Organization` (slug `default`)
   * and bind the first platform admin as `owner` when they have zero
   * memberships. Set to `false` for deployments that fully self-manage
   * org provisioning via invitation links or a custom onboarding flow.
   *
   * @default true
   */
  ensureDefaultOrganization?: boolean;

  // ⛔ There is deliberately NO option here for cloning one organization's
  // rows into another (cloud#1345). `cloneSeedDataUnderGroupPosture` used to
  // sit at this spot, gating a donor-org clone that ran by default under
  // `isolated`. Both the option and the clone are gone: the maintainer's
  // ruling denies the REQUIREMENT, not merely the default, so there is no
  // knob to re-enable and none is to be re-added. Demo data on signup is the
  // app's own seed definitions replayed per tenant (`seed-datasets` /
  // `seed-replayer`).
}

/**
 * The `objectql` slot's surface THIS plugin uses, written structurally.
 *
 * Not `any`: `pnpm check:slot-lookup` refuses erasing a service lookup to `any`
 * (#4251), and the baseline it ratchets never grows — so a file arriving in this
 * repository types its lookups rather than inheriting a grandfather clause it is
 * not on. Structural rather than the engine's full contract for the same reason
 * `membership-policy-gate.ts` states about ITS probes: this plugin needs three
 * members, and the `catch` arms below already treat every one of them as
 * possibly absent.
 *
 * It extends `OrgScopingEngine` because this plugin does not only CALL the slot,
 * it FORWARDS it: the default-org bootstrap below hands this very value to
 * `claimOrgSeedOwnership`, which writes through it. While that parameter was
 * `any` the forwarded doors were a coupling the types did not state and the
 * tenant-audit census could not read. Naming them here is the narrow claim --
 * only the doors that are actually forwarded, not the engine's full contract.
 */
interface OrgScopingQuerySlot extends OrgScopingEngine {
  registerMiddleware(mw: (opCtx: any, next: () => Promise<void>) => Promise<void>): void;
  getSchema?(object: string): any;
}

/** The `metadata` slot's surface this plugin uses. Structural, same reasoning. */
interface OrgScopingMetadataSlot {
  get?(type: string, name: string): Promise<any>;
}

/**
 * OrganizationsPlugin — the multi-organization runtime, in open core
 * (ADR-0132; cloud ADR-0081 D2 had moved it to the commercial runtime and
 * this is the round trip back). The machinery shipped here originally as
 * `plugin-org-scoping`, was migrated verbatim into the closed
 * `@objectstack/organizations`, and has now returned under that second name —
 * the service name `org-scoping` was kept on purpose through both moves, so
 * no consumer ever had to follow it. What stays commercial is the
 * ENTITLEMENT and nothing else.
 *
 * ⚠️ A package with this exact name also exists, private, in the commercial
 * repo, and that is the DESIGN, not a collision to repair. It subclasses this
 * class and calls its licence gate in its own constructor; every commercial
 * host declares the name as `workspace:*`, which pnpm can only resolve to
 * that local package — never to the registry — so a commercial deployment
 * mounts the gated subclass while an open deployment, declaring the same name
 * from npm, mounts this one. One spelling, resolved from the manifest that
 * declares it. ⛔ Do not "de-duplicate" the two by giving this class a way to
 * know which it is.
 *
 * Makes `sys_organization` a first-class row-level isolation boundary:
 *
 *   1. **insert auto-stamp** — on every authenticated `insert` whose
 *      target object declares `organization_id`, fill the column from
 *      `ExecutionContext.tenantId`. Without this, freshly-created
 *      rows have `organization_id = NULL` and the default
 *      `tenant_isolation` RLS policy hides them from the very user
 *      who just created them.
 *
 *   2. **per-org seed replay** — after `sys_organization` insert (for an
 *      organization better-auth creates, after its founder's `sys_member`
 *      row, so the seed's person references resolve them), load
 *      the APP's own demo seed data into the new org, by replaying the
 *      registered `seed-datasets` through the kernel-level
 *      `seed-replayer` callable (set by AppPlugin). It reads no other
 *      organization's rows, and that is the INVARIANT (cloud#1345): a
 *      new organization's data comes from the app's seed definitions,
 *      or the organization starts empty.
 *      Two other paths used to exist, and both are retired, not
 *      disabled. `cloneOrgSeedData` shallow-cloned the FIRST
 *      organization's business rows into every subsequent one: on a
 *      self-serve SaaS deployment it handed customer #2 a copy of
 *      customer #1's records. ⛔ Do not re-add a donor-clone path here
 *      in any form. `claimOrphanOrgRows` gave every organization-less
 *      application row to the FIRST organization created — an owner by
 *      guess, which ADR-0131 D9 and D10 forbid: being created first is
 *      not an anchor. ⛔ Do not re-add it either. An organization-less
 *      row belongs to the organization-ownership ceremony
 *      (`os migrate organization-ownership`), which attributes it where
 *      an anchor or the `single` posture names the owner and otherwise
 *      leaves it NULL and reports it.
 *
 *   3. **default-org bootstrap** — on `kernel:ready` and after every
 *      `sys_user_permission_set` insert, ensure the platform admin has
 *      a Default Organization to operate in (idempotent on slug
 *      `default` + admin's existing memberships).
 *
 * Why split from plugin-security:
 *   - plugin-security is a single-tenant-aware RBAC + RLS engine; it
 *     should not know about Organization-specific seed flows.
 *   - This plugin is purely opt-in: not installing it gives a
 *     single-ORG deployment (no `organization_id` injection, no per-org
 *     seed replay; the member-management BASICS — single-org default-org
 *     bootstrap + better-auth invitations — stay in the open plugin-auth,
 *     cloud ADR-0081 D1). plugin-security detects this plugin's presence via
 *     `getService('org-scoping')` and adjusts RLS policy stripping
 *     accordingly.
 *
 * Naming note: "org-scoping" deliberately avoids the word "tenant"
 * because in ObjectStack "tenant" already means *physical isolation*
 * (one Environment = one database, per ADR-0002 and driver-turso's
 * multi-tenant router). This plugin is about LOGICAL row-level
 * scoping inside a single database — orthogonal to physical tenancy.
 *
 * Dependencies:
 *   - `objectql` (engine middleware host)
 */
export class OrganizationsPlugin implements Plugin {
  name = 'com.objectstack.organizations';
  type = 'standard' as const;
  version = '1.0.0';
  dependencies = ['com.objectstack.engine.objectql'];
  /**
   * Services `init()` UNCONDITIONALLY registers (ADR-0116 D2). `org-scoping` is
   * registered first thing in `init()`, so every plugin's `start()` reads the
   * final answer — the engine's schema sync included, which plans each object's
   * columns from this service's `platformGlobalObjects` declaration (ADR-0131
   * D7: a declared object gets no organization column on this deployment).
   * A subclass that moved the registration out of `init()` would break that
   * order; the engine refuses such a boot at `kernel:ready`.
   */
  readonly providesServices = ['org-scoping'];

  /**
   * [ADR-0105 D12, as amended by ADR-0132] Which tenancy postures THIS runtime
   * entitles.
   *
   * The core reads this off the `org-scoping` service and fails closed on any
   * posture not listed (`OrgScopingEntitlement` in
   * `@objectstack/spec/security`). ADR-0105 D12 argued this declaration into
   * the commercial runtime, on the reasoning that "which shapes of multi-org"
   * is a PACKAGING question open core should not answer. ADR-0132 settles it
   * the other way for the open package: **an open install is entitled to both
   * walled postures by construction.** There is no packaging question left to
   * answer here — an installation that has this package has the wall, in both
   * of the shapes the wall comes in — so the declaration below is the
   * open runtime's own constant, not a tier.
   *
   * Declared explicitly even though it matches the core default (omitting the
   * field entitles every walled posture), because the two `readonly` names are
   * what `OrgScopingEntitlement` reads and a silent default is harder to trace
   * from a boot refusal than a literal is. Removing a posture makes every
   * deployment that requested it refuse to boot (ADR-0093 D5).
   *
   * ⛔ And this is NOT the place a tier is drawn. The sentence that used to
   * stand here invited the opposite — narrowing the boundary later, "gating it
   * behind a licence flag", was advertised as a one-line edit at this spot.
   * That edit is now forbidden in this file and in this package: ADR-0132
   * boundary 3 is that the open package carries no licence check of any kind,
   * offers no hook for one, and takes no entitlement callback. A deployment
   * that wants multi-org gated buys that from the commercial runtime, which
   * subclasses this class and answers its own gate in its own constructor —
   * cloud code, cloud gate, on cloud's side of the split.
   *
   * - `isolated` — the hard legal-entity wall (`organization_id = active org`).
   * - `group` — organizations as membership boundaries over one shared dataset,
   *   with union read access (`organization_id IN accessible_org_ids`).
   */
  readonly supportedPostures: readonly ('single' | 'group' | 'isolated')[] = ['group', 'isolated'];

  /** Per-object field-name cache; same shape as SecurityPlugin's. */
  private readonly fieldNamesCache = new Map<string, Set<string> | null>();

  private readonly opts: Required<OrganizationsPluginOptions>;

  // ⛔ NO LICENCE GATE HERE, and none is to be added (ADR-0132 boundary 3).
  // The closed package's constructor opened with `assertMultiOrgEntitled()`;
  // that call and its gate stayed in `@objectstack/organizations` when the
  // rest of this file moved. Constructing this plugin is enough to run
  // multi-org, on purpose — that IS the decision, not an omission someone
  // should repair. The commercial runtime keeps the refusal by SUBCLASSING:
  // its own `OrganizationsPlugin extends` this one and calls its gate in its
  // own constructor, so the entitlement is answered at construction exactly
  // as before (cloud#1020's requirement) with no seam on this side.
  // ⛔ Do not add an `assertEntitled` option, a hook, a callback, or a
  // protected method for a subclass to override "for" gating — any of those
  // is the hook boundary 3 forbids, and a host could reach it.
  constructor(options: OrganizationsPluginOptions = {}) {
    this.opts = {
      ensureDefaultOrganization: options.ensureDefaultOrganization !== false,
    };
  }

  async init(ctx: PluginContext): Promise<void> {
    ctx.logger.info('Initializing Organizations Plugin...');
    // The service name stays 'org-scoping' ON PURPOSE (cloud ADR-0081 D2, kept by ADR-0132): it is
    // plugin-security's "multi-tenant mode is on" probe (SecurityPlugin
    // queries `getService('org-scoping')` and keeps wildcard
    // `current_user.organization_id` RLS policies when this returns) AND the
    // `requiresService: 'org-scoping'` nav-gate anchor. Renaming it would
    // silently flip RLS posture and nav visibility across every deployment.
    ctx.registerService('org-scoping', this);

    ctx
      .getService<{ register(m: any): void }>('manifest')
      .register({
        ...organizationsPluginManifestHeader,
        objects: organizationsObjects,
      });
    ctx.logger.info('Organizations Plugin initialized');
  }

  async start(ctx: PluginContext): Promise<void> {
    ctx.logger.info('Starting Organizations Plugin...');

    // ── MEMBERSHIP-POLICY gate (cloud#1092) ──────────────────────────
    // A walled deployment must DECLARE what a new user joins; running
    // the framework default `auto` because nobody said otherwise is
    // refused. See membership-policy-gate.ts for what counts as a
    // declaration and why the undeclared case is fatal rather than a
    // warning.
    //
    // FIRST statement of start(), above the ObjectQL probe below, so no
    // early return can skip it — the wall is being mounted either way.
    //
    // On `kernel:bootstrapped`, not here and not `kernel:ready`:
    //   • the answer lives in the `auth` settings namespace, and
    //     SettingsServicePlugin late-binds its DATA ENGINE inside its own
    //     `kernel:ready` handler. Reading during Phase 2 — or from an
    //     earlier `kernel:ready` handler, since hook order is registration
    //     order — sees env + manifest defaults only, so a deployment that
    //     configured `invite-only` through Setup (a stored `sys_setting`
    //     row) would be refused for not having configured it.
    //   • `kernel:bootstrapped` is the framework's documented "all
    //     synchronous bootstrap has settled" anchor and it fires BEFORE
    //     `kernel:listening` opens the socket — so this is still a boot
    //     refusal, not a runtime one. No request is ever served by a
    //     deployment this rejects.
    //
    // Throwing (not `process.exit`) is deliberate: kernel bootstrap
    // propagates it, `objectstack serve` prints the message verbatim and
    // exits 1, and a multi-tenant host embedding this plugin can catch it
    // per-kernel instead of taking down every other environment it serves.
    const runMembershipPolicyGate = () => assertWalledMembershipPolicyDeclared(ctx);
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:bootstrapped', runMembershipPolicyGate);
    } else {
      // No hook seam (a lean embedding / test kernel). Run it inline: a
      // deployment that cannot be asked later must still be asked.
      await runMembershipPolicyGate();
    }

    let ql: OrgScopingQuerySlot | undefined;
    let metadata: OrgScopingMetadataSlot | undefined;
    try {
      ql = ctx.getService('objectql');
      try {
        metadata = ctx.getService('metadata');
      } catch {
        metadata = undefined;
      }
    } catch {
      ctx.logger.warn(
        'ObjectQL service not available, org-scoping middleware not registered',
      );
      return;
    }
    if (!ql || typeof ql.registerMiddleware !== 'function') {
      ctx.logger.warn(
        'ObjectQL engine does not support middleware, org-scoping middleware not registered',
      );
      return;
    }

    // ── Middleware A: auto-stamp `organization_id` on insert ──────────
    ql.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      if (opCtx.context?.isSystem) return next();
      if (
        opCtx.operation === 'insert' &&
        opCtx.data &&
        typeof opCtx.data === 'object' &&
        !Array.isArray(opCtx.data) &&
        opCtx.context?.tenantId
      ) {
        const fields = await this.getObjectFieldNames(metadata, opCtx.object, ql);
        if (fields && fields.has('organization_id')) {
          const data = opCtx.data as Record<string, unknown>;
          // FILL-ONLY, for every non-system context — a user's included
          // (ADR-0105 D5: the engine "stamps `organization_id` from
          // `ctx.tenantId` (active org) when absent, and validates any explicit
          // value"). This middleware owns the first half and nothing more: an
          // ABSENT or empty value becomes the caller's active organization.
          //
          // A SUPPLIED value is never touched here. It goes on to the Layer 0
          // write wall in `@objectstack/plugin-security` (step 3.7, ADR-0095
          // D1), the same wall an UPDATE that re-points `organization_id`
          // meets, and gets the same answer: admitted where the caller's
          // organization scope (or a platform administrator's posture
          // exemption) admits it, otherwise refused `403 PERMISSION_DENIED`.
          // A forged value from a member (#2937) is therefore REFUSED, loudly,
          // rather than rewritten. Rewriting it — what this line did for user
          // contexts until #21666 — answered one operation two ways: the
          // create replied 201 with the row stored in an organization the
          // caller never named, while the equivalent PATCH and the array
          // insert (which this middleware never touched) were refused. ⛔ Do
          // not reintroduce a rewrite on any posture: a silently replaced
          // input is exactly what an AI author or a script cannot detect.
          //
          // `isSystem` short-circuited above, so the legitimate writers that
          // deliberately name another organization — the per-org seed replay,
          // imports, migrations — run under SYSTEM_CTX and meet neither this
          // stamp nor the wall.
          if (data.organization_id == null || data.organization_id === '') {
            data.organization_id = opCtx.context.tenantId;
          }
        }
      }
      await next();
    });

    // ── Middleware B: per-org seed pipeline on sys_organization insert ─
    //
    // [#34038] WHEN the replay runs depends on who created the organization.
    //
    // better-auth's `organization/create` writes the `sys_organization` row and
    // THEN the founder's `sys_member` row, as two separate adapter writes. An
    // organization-scoped seed load resolves a person through membership in the
    // load organization (`Field.user()`, `Field.lookup('sys_user')`, the injected
    // `owner_id`), so a replay run on the organization insert finds no member at
    // all: every person reference the seed declared, the founder's included,
    // landed NULL with "not a member of organization ORG". better-auth's create
    // is the only `sys_organization` insert that carries `attributedUserId` (the
    // adapter's `withSystemContext` stamps the signed-in creator), and it always
    // writes the creator's member row next. So an organization insert attributed to a person waits for the
    // organization's FIRST `sys_member` insert and replays inside it, after that
    // row is stored. better-auth's create runs no database transaction here, so
    // the stored row is what the replay's membership probe reads. Everything a
    // host's `onOrganizationCreated` observes is unchanged: it runs from
    // `afterCreateOrganization`, after the member write, so the seed rows are
    // there before it either way.
    //
    // [#34425] The default-organization bootstrap below is the second writer
    // with the same two-write shape: it inserts the `default` organization as
    // SYSTEM, with no person behind it, and THEN binds the platform owner's
    // `sys_member` row. Replayed on the insert, its seed found no member, so a
    // `Field.user()` column naming the owner landed NULL (the seed-ownership
    // handoff after the bind re-owns NULL `owner_id` only). So the `default`
    // organization that bootstrap inserts waits the same way, and its replay
    // runs inside the owner's member insert, with the bound owner as the locale
    // user. When the bootstrap binds nobody (the bind was decided earlier, or
    // the member write failed), the last bootstrap call to finish replays it
    // with no person, which is the order it had before.
    //
    // Every other organization insert replays on the insert, exactly as before:
    // a SYSTEM insert with no person behind it (imports; migrations) gets no
    // member write it could wait for.
    //
    // ⛔ One replay per organization: the entry is removed before the replay
    // runs, so a second member never replays again.
    const awaitingFirstMember = new Map<
      string,
      { founderId: string | undefined; since: number; fromDefaultOrgBootstrap?: true }
    >();
    let defaultOrgBootstrapsInFlight = 0;
    const forgetAbandonedCreates = (now: number) => {
      for (const [organizationId, entry] of awaitingFirstMember) {
        if (now - entry.since < FIRST_MEMBER_WAIT_MS) continue;
        awaitingFirstMember.delete(organizationId);
        ctx.logger.warn(
          `[org-scoping] organization ${organizationId} was created by ${entry.founderId ?? 'the default-organization bootstrap'}, but no member row ` +
            `followed within ${FIRST_MEMBER_WAIT_MS / 60_000} minutes, so its seed was not replayed. ` +
            'The create did not finish; an organization with no member has nobody to see the data. ' +
            'Once it has a member, the seed-replayer service called with its id loads the seed.',
          { organizationId, founderId: entry.founderId },
        );
      }
    };
    ql.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      await next();
      if (opCtx?.operation !== 'create' && opCtx?.operation !== 'insert') return;

      if (opCtx?.object === 'sys_member') {
        if (awaitingFirstMember.size === 0) return;
        const organizationId = opCtx?.result?.organization_id ?? opCtx?.data?.organization_id;
        const waiting = typeof organizationId === 'string' ? awaitingFirstMember.get(organizationId) : undefined;
        if (!waiting) return;
        awaitingFirstMember.delete(organizationId);
        // A bootstrap entry names nobody until its first member: the owner
        // that member row binds.
        const memberUserId = opCtx?.result?.user_id ?? opCtx?.data?.user_id;
        await replayOrganizationSeed(
          organizationId,
          waiting.founderId ?? (typeof memberUserId === 'string' && memberUserId !== '' ? memberUserId : undefined),
        );
        return;
      }

      if (opCtx?.object !== 'sys_organization') return;
      const newOrgId = opCtx?.result?.id ?? opCtx?.data?.id;
      if (!newOrgId) return;

      const attributedFounder = opCtx?.context?.attributedUserId;
      if (typeof attributedFounder === 'string' && attributedFounder !== '') {
        const now = Date.now();
        forgetAbandonedCreates(now);
        awaitingFirstMember.set(String(newOrgId), { founderId: attributedFounder, since: now });
        return;
      }
      const userId = opCtx?.context?.userId;
      const hasUser = typeof userId === 'string' && userId !== '';
      const slug = opCtx?.result?.slug ?? opCtx?.data?.slug;
      if (defaultOrgBootstrapsInFlight > 0 && !hasUser && slug === DEFAULT_ORGANIZATION_SLUG) {
        const now = Date.now();
        forgetAbandonedCreates(now);
        awaitingFirstMember.set(String(newOrgId), { founderId: undefined, since: now, fromDefaultOrgBootstrap: true });
        return;
      }
      await replayOrganizationSeed(newOrgId, hasUser ? userId : undefined);
    });

    const replayOrganizationSeed = async (newOrgId: string, founderId: string | undefined): Promise<void> => {
      const kernel: any = (ctx as any).kernel ?? ctx;
      const datasetsRaw = await resolveKernelService(kernel, 'seed-datasets');
      const datasets: any[] | undefined =
        Array.isArray(datasetsRaw) && datasetsRaw.length > 0 ? datasetsRaw : undefined;

      // Primary path: SeedLoader replay scoped to newOrgId.
      let replayed = false;
      try {
        const replayer: any = await resolveKernelService(kernel, 'seed-replayer');
        if (typeof replayer === 'function') {
          // [#30281] The founder, so the replay can seed in their language
          // when the organization has no Localization setting yet (it has no
          // row of its own at this moment). better-auth's create runs as
          // SYSTEM with the signed-in creator as `attributedUserId`; a
          // system insert with no person behind it names nobody, and the
          // replay falls back to the app's declared default locale.
          const summary =
            typeof founderId === 'string' && founderId !== ''
              ? await replayer(newOrgId, { userId: founderId })
              : await replayer(newOrgId);
          const total = (summary?.inserted ?? 0) + (summary?.updated ?? 0);
          const replayErrors: any[] = Array.isArray(summary?.errors) ? summary.errors : [];
          const replaySummary = `[org-scoping] per-org seed replay for ${newOrgId}: +${summary?.inserted ?? 0} inserted, ${summary?.updated ?? 0} updated, ${replayErrors.length} error(s)`;
          if (replayErrors.length > 0) {
            // A refused seed row leaves the org partly (or wholly) unseeded, so an
            // operator must be able to see it: warn, naming the object and the
            // first error (the org id is in the prefix and the context).
            const first = replayErrors[0];
            ctx.logger.warn(
              `${replaySummary}; first error on ${first?.sourceObject ?? 'unknown object'}: ${first?.message ?? String(first)}`,
              { organizationId: newOrgId, errors: replayErrors.slice(0, 5) },
            );
          } else {
            ctx.logger.info(replaySummary, { organizationId: newOrgId, errors: [] });
          }
          if (total > 0) replayed = true;
        } else if (datasets) {
          ctx.logger.warn(
            '[org-scoping] per-org seed: datasets present but no replayer registered',
            { organizationId: newOrgId },
          );
        }
      } catch (e) {
        ctx.logger.warn(
          '[org-scoping] per-org seed replay failed, falling back',
          { organizationId: newOrgId, error: (e as Error).message },
        );
      }
      if (replayed) return;

      // ⛔ NO ORPHAN CLAIM (ADR-0131 D9, D10). There used to be a
      // "Fallback A" here: for the FIRST organization, `claimOrphanOrgRows`
      // wrote this organization's id onto every `organization_id IS NULL`
      // row of every application object. Being created first names no
      // owner, so under a wall it handed rows the ceremony refuses to
      // attribute to whichever organization happened to exist. Those rows
      // belong to `os migrate organization-ownership`, never to this
      // middleware.
      //
      // ⛔ NO DONOR CLONE (cloud#1345). There used to be a "Fallback B"
      // here: for every org after the first, `cloneOrgSeedData`
      // shallow-copied the FIRST organization's business rows into the
      // new one. On a self-serve SaaS deployment — one database, orgs
      // that are real customers (cloud#1331) — that meant customer #2's
      // signup cloned customer #1's accounts, contacts and
      // opportunities into their org. The wall then isolated the two
      // copies correctly; the disclosure had already happened at clone
      // time.
      //
      // The maintainer's ruling (2026-08-16) denies the REQUIREMENT,
      // not merely the default: 「每个新组织注册时克隆第一个组织的全部
      // 业务行，没有这个需求啊，比如 hotcrm seed 数据应该从代码中加载。」
      // So it is removed rather than defaulted off — a template-donor
      // variant is equally unwanted, and a disabled copy is a permanent
      // maintenance obligation bought for nothing.
      //
      // Where a populated-on-signup experience IS wanted, it comes from
      // the app's own seed definitions replayed per tenant — the
      // primary path above. An org whose deployment ships no seed
      // datasets simply starts EMPTY, which is the correct outcome.
      ctx.logger.info(
        `[org-scoping] organization ${newOrgId} starts empty: no app seed datasets replayed. ` +
          // The invariant's tracker id (cloud#1345) stays in the comment block
          // above and out of the log line — a log reader cannot resolve it.
          'Demo data on signup comes from the app\'s own seed definitions — never from another organization\'s rows.',
        { organizationId: newOrgId },
      );
    };

    // ── Default-org bootstrap on kernel:ready + on admin grant ────────
    if (this.opts.ensureDefaultOrganization) {
      // ADR-0093 D7 — the SAME once-gate the single-org AuthPlugin uses: the
      // owner bind (and the seed-ownership handoff that follows it) is decided
      // once, recorded in the `sys_migration` ledger and latched in-process;
      // after that a missing default organization is recreated without
      // binding anyone, so a removed owner's membership stays removed.
      const ensureOnce = createEnsureDefaultOrganizationOnce({
        logger: ctx.logger,
        // [#23354] The claim re-owns only the rows the organization's seed
        // replay landed on — which ran moments earlier, inside the owner's
        // `sys_member` insert that the bind just wrote (Middleware B above,
        // #34425).
        claimSeedOwnership: (engine, organizationId, ownerUserId, claimOptions) =>
          claimOrgSeedOwnership(engine, organizationId, ownerUserId, {
            ...claimOptions,
            seededRecordIds: readSeededRecordIds(ctx, organizationId),
          }),
      });
      const runEnsure = async () => {
        // [#34425] Counted, not flagged: the owner bind re-enters this
        // bootstrap from inside the deciding call (`default-org-bootstrap-once.ts`).
        defaultOrgBootstrapsInFlight += 1;
        try {
          const res = await ensureOnce(ql);
          if (res.defaultOrgCreated) {
            ctx.logger.info(
              `[org-scoping] created Default Organization ${res.defaultOrgId} for platform admin`,
            );
          }
        } catch (e) {
          ctx.logger.warn?.('[org-scoping] ensureDefaultOrganization failed', {
            error: (e as Error).message,
          });
        } finally {
          defaultOrgBootstrapsInFlight -= 1;
        }
        if (defaultOrgBootstrapsInFlight > 0) return;
        // No bootstrap call is left to bind an owner: a `default` organization
        // still waiting gets no member from it, so it replays now, with no person.
        for (const [organizationId, entry] of awaitingFirstMember) {
          if (!entry.fromDefaultOrgBootstrap) continue;
          awaitingFirstMember.delete(organizationId);
          await replayOrganizationSeed(organizationId, undefined);
        }
      };
      if (typeof (ctx as any).hook === 'function') {
        (ctx as any).hook('kernel:ready', runEnsure);
      } else {
        void runEnsure();
      }
      // Re-run after every write that can move the "who is the platform
      // admin" answer, asking the framework's OWN predicate rather than a
      // second opinion about it (#13685 exports it for exactly
      // this — "every wiring consumes the SAME predicate instead of
      // re-deriving it", the `shouldReplayBootstrapFor` pattern).
      //
      // Why this stopped being "on admin grant" alone: #13514
      // (L4) retired the walled grant row, so on a walled deployment the
      // grant-insert arm never fires again and `kernel:ready` (which runs
      // before any user exists) was the only run left — the default org
      // never appeared, which is how cloud's guided-path suite caught it.
      // The declared owner becomes resolvable on the `sys_user` write that
      // creates the row or moves `email`/`email_verified`, and those arms
      // are in the predicate. The helper is idempotent and short-circuits in
      // one query once the org exists, so the extra re-runs are cheap.
      ql.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
        await next();
        if (isDefaultOrganizationBootstrapTrigger(opCtx ?? {})) {
          await runEnsure();
        }
      });
    }

    ctx.logger.info('Organizations middleware registered on ObjectQL engine');
  }

  async destroy(): Promise<void> {
    // No cleanup needed
  }

  /**
   * Resolve the column-name set for an object (mirrors SecurityPlugin's
   * loader so the two plugins behave consistently). Returns `null` if
   * the schema can't be loaded — caller skips injection.
   */
  private async getObjectFieldNames(
    metadata: OrgScopingMetadataSlot | undefined,
    objectName: string,
    ql?: OrgScopingQuerySlot,
  ): Promise<Set<string> | null> {
    if (this.fieldNamesCache.has(objectName)) {
      return this.fieldNamesCache.get(objectName) ?? null;
    }
    const result = await this.loadObjectFieldNames(metadata, objectName, ql);
    if (result) this.fieldNamesCache.set(objectName, result);
    return result;
  }

  private async loadObjectFieldNames(
    metadata: OrgScopingMetadataSlot | undefined,
    objectName: string,
    ql?: OrgScopingQuerySlot,
  ): Promise<Set<string> | null> {
    try {
      let obj: any =
        typeof ql?.getSchema === 'function' ? ql.getSchema(objectName) : null;
      if (!obj || !obj.fields) {
        obj = await metadata?.get?.('object', objectName);
      }
      if (!obj || !obj.fields) return null;
      const set = new Set<string>(['id']);
      if (Array.isArray(obj.fields)) {
        for (const f of obj.fields) {
          if (f?.name) set.add(String(f.name));
        }
      } else if (typeof obj.fields === 'object') {
        for (const key of Object.keys(obj.fields)) {
          set.add(key);
          const v = (obj.fields as Record<string, any>)[key];
          if (v && typeof v === 'object' && v.name) set.add(String(v.name));
        }
      } else {
        return null;
      }
      return set;
    } catch {
      return null;
    }
  }
}
