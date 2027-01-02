// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the sharing plugin installs around the hierarchy resolver (ADR-0057): the
 * resolver every deployment has, and the guards that belong to it.
 *
 * ## Whose resolver answers
 *
 * A distribution may register its own `hierarchy-scope-resolver`, as a service or
 * as a factory. It wins, whatever the order of the plugins:
 * {@link InstalledHierarchy.resolverInUse} asks the registry at each question
 * and falls back to the platform's own resolver only while nothing is registered
 * under the name. The platform's own is entered in the registry at
 * `kernel:bootstrapped`, after every plugin's `start()` and `kernel:ready`, and
 * only when the name is free, so whoever reads the registry (discovery, the
 * access explanation, the authoring gates) sees a resolver on every deployment.
 *
 * So a distribution registers its own in `init()`, in `start()` or at
 * `kernel:ready`. From `kernel:bootstrapped` on the name is taken, and the kernel
 * refuses a second `registerService` out loud; `replaceService` is the call that
 * puts another resolver in its place, and the next question asks that one.
 *
 * A factory is built at `kernel:bootstrapped`. Until then, and when it cannot be
 * built, there is no resolver to ask and a depth leaves a person at their own
 * records: the platform's own does not answer in the place of one that was
 * registered.
 *
 * ## The guards
 *
 * They hold whoever's resolver answers, so they are installed always:
 *
 *  - a `sys_user.manager_id` may not cross an organization boundary
 *    (`manager-chain-org-gate.ts`), judged on the write;
 *  - a private object given a hierarchy depth must carry `organization_id`
 *    (`tenant-scope-gate.ts`), judged at `kernel:bootstrapped`, when every
 *    plugin has registered its objects and permission sets and no request is
 *    served yet; with `OS_SECURITY_STRICT_TENANT_GATE=1` a finding refuses the
 *    boot;
 *  - the manager links that cross an organization already are named once per
 *    boot (`crossing-manager-audit.ts`). It reads, and repairs nothing.
 *
 * Once per deployment, the first boot on which the depths apply says for which
 * permission sets (`first-boot-notice.ts`).
 *
 * Beside them, every write to an object that shapes the hierarchy drops the
 * resolver's cached owner sets.
 */

import { runAfterBoot, type PluginContext } from '@objectstack/core';
import type { IHierarchyScopeResolver } from '@objectstack/spec/contracts';
import { auditCrossingManagerLinks, formatCrossingManagerAuditReport } from './crossing-manager-audit.js';
import { isNewDatabase, noticeRecordDepthsApply, readPermissionSets, type NoticeEngine } from './first-boot-notice.js';
import { installManagerChainOrgGuard, type GuardableEngine } from './manager-chain-org-gate.js';
import { HierarchyScopeResolver, incompleteReadNotice, unreadDepthLegNotice } from './resolver.js';
import { validatePrivateHierarchyTenantScoping } from './tenant-scope-gate.js';

/** The kernel service a hierarchy resolver is registered under. */
export const HIERARCHY_SCOPE_RESOLVER_SERVICE = 'hierarchy-scope-resolver';

/** Set to `1`, a finding of the tenant-scope gate refuses the boot. */
const STRICT_TENANT_GATE_ENV = 'OS_SECURITY_STRICT_TENANT_GATE';

/** The objects whose rows decide who a hierarchy depth reaches. */
const STRUCTURAL = new Set(['sys_business_unit', 'sys_business_unit_member', 'sys_user_position', 'sys_user', 'sys_member']);
const MUTATIONS = new Set(['insert', 'create', 'update', 'delete', 'remove', 'upsert']);

export interface InstalledHierarchy {
  /**
   * The resolver that answers now: the registered one, the platform's own while
   * nothing is registered, or `null` while a registered factory is not built.
   */
  resolverInUse(): IHierarchyScopeResolver | null;
}

/** The service registered under `name`, or `null` while there is none. */
function serviceOrNull<T>(ctx: PluginContext, name: string): T | null {
  try {
    return ctx.getService<T>(name) ?? null;
  } catch {
    return null;
  }
}

/** What the registry holds under the resolver's name; `unbuilt` is a factory nothing has built yet. */
function registeredResolver(ctx: PluginContext): IHierarchyScopeResolver | 'none' | 'unbuilt' {
  try {
    return ctx.getService<IHierarchyScopeResolver>(HIERARCHY_SCOPE_RESOLVER_SERVICE) ?? 'none';
  } catch (err) {
    // The kernel keeps this wording for the callers that tell the two apart.
    return err instanceof Error && err.message.includes('is async') ? 'unbuilt' : 'none';
  }
}

/** Enter the platform's own resolver where the name is free, and build a distribution's factory where one holds it. */
async function settleResolver(ctx: PluginContext, own: IHierarchyScopeResolver): Promise<void> {
  const registered = registeredResolver(ctx);
  if (registered === 'none') ctx.registerService(HIERARCHY_SCOPE_RESOLVER_SERVICE, own);
  if (registered !== 'unbuilt') return;
  let reason = 'its factory does not give one shared instance';
  try {
    const kernel = ctx.getKernel() as { getServiceAsync?(name: string): Promise<unknown> };
    await kernel.getServiceAsync?.(HIERARCHY_SCOPE_RESOLVER_SERVICE);
  } catch (err) {
    reason = (err as Error)?.message ?? String(err);
  }
  if (registeredResolver(ctx) !== 'unbuilt') return;
  ctx.logger.error(
    `[sharing] the registered '${HIERARCHY_SCOPE_RESOLVER_SERVICE}' could not be built (${reason}): the record depths ` +
      'unit, unit_and_below and own_and_reports leave each person at their own records until it can.',
  );
}

/**
 * Install the resolver and its guards on `engine`. Called from the sharing
 * plugin's `start()`, where the engine is up, so that a write another plugin
 * makes while the kernel starts is judged too.
 */
export function installHierarchy(ctx: PluginContext, engine: GuardableEngine): InstalledHierarchy {
  const own = new HierarchyScopeResolver(engine, {
    onFailClosed: (event) => ctx.logger.warn(
      `[sharing] SECURITY: hierarchy scope '${event.scope}' FAILED CLOSED for user ${event.userId} — ` +
        `HierarchyScopeContext.organizationId (authoritative tenancy field) is absent under ` +
        `posture=${JSON.stringify(event.supplied.posture)}, which is not 'single'; returning owner-only. ` +
        `Supplied organizationId=${JSON.stringify(event.supplied.organizationId)}, ` +
        `tenantId=${JSON.stringify(event.supplied.tenantId)} (deprecated alias, NOT consulted).`,
    ),
    onUnreadDepthLeg: (event) => ctx.logger.warn(unreadDepthLegNotice(event)),
    onIncompleteRead: (event) => ctx.logger.warn(incompleteReadNotice(event)),
  });
  const resolverInUse = (): IHierarchyScopeResolver | null => {
    const registered = registeredResolver(ctx);
    return registered === 'none' ? own : registered === 'unbuilt' ? null : registered;
  };
  installCacheInvalidation(ctx, engine, own);
  const guarded = installManagerChainOrgGuard(engine, ({ userId, managerId, userOrganizationIds, managerOrganizationIds }) =>
    ctx.logger.warn(
      `[sharing] refused sys_user.manager_id: user ${userId} [orgs: ${userOrganizationIds.join(', ')}] ` +
        `-> manager ${managerId} [orgs: ${managerOrganizationIds.join(', ')}] share no organization`,
    ));
  if (!guarded) {
    ctx.logger.warn(
      '[sharing] engine has no registerMiddleware — cross-organization sys_user.manager_id is NOT refused at write ' +
        'time; the resolver still screens the chain at read time',
    );
  }

  const notice = () => noticeRecordDepthsApply({
    engine: engine as unknown as NoticeEngine,
    metadata: serviceOrNull(ctx, 'metadata'),
    distributionResolver: resolverInUse() !== own,
    logger: ctx.logger,
  });
  let noticeSettled = false;
  ctx.hook('kernel:bootstrapped', async () => {
    await settleResolver(ctx, own);
    // Only this boot can tell that the database is new, and a shutdown drops the
    // after-boot tasks that have not started. Before the gate, which can refuse the boot.
    if (isNewDatabase(engine as unknown as NoticeEngine)) {
      await notice();
      noticeSettled = true;
    }
    await runTenantScopeGate(ctx, engine);
  });
  // Reads a whole table, so it does not hold the boot.
  runAfterBoot(ctx, 'sharing: manager links across organizations', () => runCrossingManagerAudit(ctx, engine));
  runAfterBoot(ctx, 'sharing: the record depths that begin to apply', () => (noticeSettled ? undefined : notice()));

  return { resolverInUse };
}

/**
 * Drop the whole owner-set cache after a write to a {@link STRUCTURAL} object.
 * Such writes are rare and one of them can shift many people's reach, so the
 * coarse drop is both correct and cheap. Without `registerMiddleware` the cache
 * heals through its TTL.
 */
function installCacheInvalidation(ctx: PluginContext, engine: GuardableEngine, resolver: HierarchyScopeResolver): void {
  if (typeof engine.registerMiddleware !== 'function') {
    ctx.logger.warn('[sharing] engine has no registerMiddleware — the hierarchy cache relies on its TTL only');
    return;
  }
  engine.registerMiddleware(async (opCtx, next) => {
    // AFTER the write, so a resolve that begins later reads the new state; one
    // that began before is not stored (`OwnerScopeCache#set`).
    await next();
    const { object, operation } = (opCtx ?? {}) as { object?: string; operation?: unknown };
    if (STRUCTURAL.has(object ?? '') && MUTATIONS.has(String(operation ?? '').toLowerCase())) resolver.invalidate();
  });
}

/** Every object of the deployment: the engine's registry, and what the metadata service holds beside it. */
async function readObjects(engine: GuardableEngine, metadata: any): Promise<unknown[] | null> {
  const registry = (engine as { registry?: { getAllObjects?(): readonly unknown[] } }).registry;
  const registered = registry?.getAllObjects?.();
  const held = typeof metadata?.listObjects === 'function' ? await metadata.listObjects() : await metadata?.list?.('object');
  if (!Array.isArray(registered) && !Array.isArray(held)) return null;
  const byName = new Map<unknown, unknown>();
  // The registry last: what it holds is what the engine runs on.
  for (const object of [...(held ?? []), ...(registered ?? [])]) byName.set((object as { name?: unknown } | null)?.name, object);
  return [...byName.values()];
}

/**
 * Judge every object and permission set of the deployment by the tenant-scope
 * gate, the sets read where every other reader of them reads them
 * ({@link readPermissionSets}). Loud on a finding, a refusal of the boot in
 * strict mode, and there also when either cannot be read.
 */
async function runTenantScopeGate(ctx: PluginContext, engine: GuardableEngine): Promise<void> {
  const strict = String(process.env[STRICT_TENANT_GATE_ENV] ?? '') === '1';
  try {
    const metadata = serviceOrNull<any>(ctx, 'metadata');
    const objects = await readObjects(engine, metadata);
    const permissions = await readPermissionSets({ engine: engine as unknown as NoticeEngine, metadata });
    if (objects === null || permissions === null) {
      throw new Error('[sharing] tenant-scope gate: the objects or the permission sets of the deployment could not be read');
    }
    const findings = validatePrivateHierarchyTenantScoping({ objects, permissions });
    if (findings.length === 0) return;
    const summary =
      `[sharing] SECURITY: ${findings.length} private hierarchy-scoped object(s) are NOT tenant-scoped ` +
      `(no organization_id column) — cross-tenant leak risk (fail-closed):\n` +
      findings.map((f) => `  - ${f.where}: ${f.message}`).join('\n');
    if (strict) throw new Error(summary);
    ctx.logger.error(summary);
  } catch (err) {
    if (strict) throw err;
    ctx.logger.warn(`[sharing] tenant-scope gate did not run, so nothing is known about private hierarchy-scoped objects: ${(err as Error)?.message ?? err}`);
  }
}

/**
 * Name the manager links that cross an organization already. The write-side gate
 * refuses new ones and the resolver's screen keeps existing ones out of an owner
 * set, and neither says a word about one, so without this line the scope quietly
 * excludes a person the org chart shows. Never throws and never fails a boot.
 */
async function runCrossingManagerAudit(ctx: PluginContext, engine: GuardableEngine): Promise<void> {
  try {
    const result = await auditCrossingManagerLinks(engine);
    const report = formatCrossingManagerAuditReport(result);
    if (!report) return; // a clean, complete scan
    if (result.findings.length > 0) ctx.logger.warn(report);
    else ctx.logger.info(report);
  } catch (err) {
    ctx.logger.warn(
      `[sharing] cross-organization manager_id audit failed to run — this is NOT an all-clear: ${(err as Error)?.message ?? err}`,
    );
  }
}
