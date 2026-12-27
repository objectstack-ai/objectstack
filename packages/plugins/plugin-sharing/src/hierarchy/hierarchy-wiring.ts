// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the sharing plugin installs around the hierarchy resolver (ADR-0057): the
 * resolver every deployment has, and the guards that belong to it.
 *
 * ## Whose resolver answers
 *
 * A distribution may register its own `hierarchy-scope-resolver`. It wins,
 * whenever it is registered and whatever the order of the plugins:
 * {@link InstalledHierarchy.resolverInUse} asks the registry at each question
 * and falls back to the platform's own resolver only while the registry has
 * none. The platform's own is entered in the registry at `kernel:bootstrapped`,
 * after every plugin's `start()` and `kernel:ready`, and only when the name is
 * free, so whoever reads the registry (discovery, the access explanation, the
 * authoring gates) sees a resolver on every deployment and no registration is
 * ever refused as a duplicate.
 *
 * ## The guards
 *
 * They hold whoever's resolver answers, so they are installed always:
 *
 *  - a `sys_user.manager_id` may not cross an organization boundary
 *    (`manager-chain-org-gate.ts`), judged on the write;
 *  - a private object given a hierarchy depth must carry `organization_id`
 *    (`tenant-scope-gate.ts`), judged at `kernel:ready`; with
 *    `OS_SECURITY_STRICT_TENANT_GATE=1` a finding refuses the boot;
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
import { noticeRecordDepthsApply, type NoticeEngine } from './first-boot-notice.js';
import { installManagerChainOrgGuard, type GuardableEngine } from './manager-chain-org-gate.js';
import { HierarchyScopeResolver, unreadDepthLegNotice } from './resolver.js';
import { validatePrivateHierarchyTenantScoping } from './tenant-scope-gate.js';

/** The kernel service a hierarchy resolver is registered under. */
export const HIERARCHY_SCOPE_RESOLVER_SERVICE = 'hierarchy-scope-resolver';

/** Set to `1`, a finding of the tenant-scope gate refuses the boot. */
const STRICT_TENANT_GATE_ENV = 'OS_SECURITY_STRICT_TENANT_GATE';

/** The objects whose rows decide who a hierarchy depth reaches. */
const STRUCTURAL = new Set(['sys_business_unit', 'sys_business_unit_member', 'sys_user_position', 'sys_user', 'sys_member']);
const MUTATIONS = new Set(['insert', 'create', 'update', 'delete', 'remove', 'upsert']);

export interface InstalledHierarchy {
  /** The resolver that answers now: the registered one, else the platform's own. */
  resolverInUse(): IHierarchyScopeResolver;
}

/** The service registered under `name`, or `null` while there is none. */
function serviceOrNull<T>(ctx: PluginContext, name: string): T | null {
  try {
    return ctx.getService<T>(name) ?? null;
  } catch {
    return null;
  }
}

const registeredResolver = (ctx: PluginContext): IHierarchyScopeResolver | null =>
  serviceOrNull<IHierarchyScopeResolver>(ctx, HIERARCHY_SCOPE_RESOLVER_SERVICE);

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
  });
  installCacheInvalidation(ctx, engine, own);
  if (!installManagerChainOrgGuard(engine)) {
    ctx.logger.warn(
      '[sharing] engine has no registerMiddleware — cross-organization sys_user.manager_id is NOT refused at write ' +
        'time; the resolver still screens the chain at read time',
    );
  }

  ctx.hook('kernel:ready', () => runTenantScopeGate(ctx));
  ctx.hook('kernel:bootstrapped', () => {
    if (registeredResolver(ctx) === null) ctx.registerService(HIERARCHY_SCOPE_RESOLVER_SERVICE, own);
  });
  // Reads a whole table, so it does not hold the boot.
  runAfterBoot(ctx, 'sharing: manager links across organizations', () => runCrossingManagerAudit(ctx, engine));
  runAfterBoot(ctx, 'sharing: the record depths that begin to apply', () => noticeRecordDepthsApply({
    engine: engine as unknown as NoticeEngine,
    metadata: serviceOrNull(ctx, 'metadata'),
    distributionResolver: (registeredResolver(ctx) ?? own) !== own,
    logger: ctx.logger,
  }));

  return { resolverInUse: () => registeredResolver(ctx) ?? own };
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

/**
 * Judge every registered object and permission set by the tenant-scope gate.
 * Loud on a finding, a refusal of the boot in strict mode. A kernel with no
 * readable metadata registry is not judged here: the validator is the same one a
 * build runs.
 */
async function runTenantScopeGate(ctx: PluginContext): Promise<void> {
  const strict = String(process.env[STRICT_TENANT_GATE_ENV] ?? '') === '1';
  try {
    const meta = serviceOrNull<any>(ctx, 'metadata');
    if (typeof meta?.list !== 'function') return;
    const objects = typeof meta.listObjects === 'function' ? await meta.listObjects() : await meta.list('object');
    const permissions = await meta.list('permission');
    if (!Array.isArray(objects) || !Array.isArray(permissions)) return;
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
    ctx.logger.info(`[sharing] tenant-scope gate skipped (registry not available): ${(err as Error)?.message ?? err}`);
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
