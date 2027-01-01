// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0092 D2 — generic identity write guard.
 *
 * `managedBy: 'better-auth'` promises that identity tables are only written
 * through the better-auth pipeline, but until this guard that promise was
 * enforced by nothing except UI affordances and default permission sets —
 * `admin_full_access` (wildcard, no RLS) could raw-write any column of any
 * identity table through the generic data API (ADR-0049 violation).
 *
 * The guard registers engine `beforeInsert` / `beforeUpdate` / `beforeDelete`
 * hooks that fail-closed reject USER-CONTEXT writes to every object whose
 * registered schema declares `managedBy: 'better-auth'`. The flag is read
 * from the schema registry at evaluation time — there is no hardcoded table
 * list to drift from the schemas.
 *
 * What passes untouched:
 *  - the better-auth adapter (its engine calls carry no caller context);
 *  - plugin / system writes (`isSystem` contexts, e.g. import, sign-in
 *    stamps, provenance hooks);
 *  - the engine's own clear of a lookup in {@link ENGINE_CLEARED_LOOKUPS}, when
 *    the record it names is deleted ({@link isEngineClearOfListedLookup}).
 *
 * For a person's own write of the platform's columns the only opening is a
 * per-object UPDATE whitelist ({@link registerManagedUpdateWhitelist}), beside
 * the engine's clear of a listed lookup named above; other keys are
 * stripped, and a payload that strips to nothing throws — a loud failure,
 * not a silent no-op. First registration:
 * `sys_user → SYS_USER_PROFILE_EDIT_FIELDS` (name, image, locale — `locale`
 * added by the maintainer ruling of 2026-09-03).
 *
 * [ADR-0092 D2 Amendment] A field an installed code package, or an
 * administrator in the interface (ADR-0146 D3), adds to `sys_user` or
 * `sys_organization` is not the platform's column, so the guard lets it through ({@link packageAddedFields}). It adds no rule about who may
 * write it: `readonly`, record access and field permissions decide, as on any
 * other object.
 *
 * A key stripped from a write that goes on is reported on the write's own
 * `onFieldsDropped` listener, so the caller's answer names it in
 * `droppedFields` beside the read-only fields the engine drops.
 *
 * Rejections use `code: 'PERMISSION_DENIED'` + `status: 403`, which the REST
 * layer's `mapDataError` / `sendError` already translate — same pattern as
 * plugin-audit's FEEDS_DISABLED / FILES_DISABLED capability gates.
 *
 * ADR-0092 D6 — a companion `afterUpdate` hook keeps better-auth's
 * secondary-storage session snapshots coherent after a guarded profile edit,
 * mirroring better-auth's own `refreshUserSessions`: each cached
 * `{session, user}` entry for the affected user is re-written (same TTL)
 * with the changed fields merged in. It rewrites, never deletes — deleting
 * would sign the user out when sessions live only in the cache.
 */

import { packageAddedFields } from './package-added-fields.js';

type LoggerLike = {
  info(msg: string): void;
  warn(msg: string): void;
  debug?(msg: string): void;
};

/** Shape of better-auth's `secondaryStorage`. */
export interface SecondaryStorageLike {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string, ttl?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface IdentityWriteGuardOptions {
  packageId: string;
  logger?: LoggerLike;
  /**
   * Resolves the EFFECTIVE better-auth secondaryStorage. Undefined /
   * throwing = session caching not wired = the D6 refresh is a no-op.
   * `AuthPlugin` passes none: sessions live in the database only, and the
   * host session store option is retired (`host-session-cache-retired.ts`),
   * so on the platform this refresh never has a snapshot to keep coherent.
   */
  getSecondaryStorage?: () => SecondaryStorageLike | undefined;
}

// ---------------------------------------------------------------------------
// Update whitelist registry (ADR-0092 D2)
// ---------------------------------------------------------------------------

const updateWhitelists = new Map<string, ReadonlySet<string>>();

/**
 * Open a per-object UPDATE whitelist on a better-auth-managed table. The
 * listed fields become editable through the generic data path for callers
 * the permission layer already admits; everything else stays stripped.
 * Registering is the ONLY way to open a managed table to a caller's own write —
 * absence = deny. The engine's own clear of a lookup in
 * {@link ENGINE_CLEARED_LOOKUPS} is the one other write that passes.
 *
 * A call REPLACES the object's whole list. A host needs no call for a field
 * its own package adds: the guard reads those from the registry.
 */
export function registerManagedUpdateWhitelist(object: string, fields: Iterable<string>): void {
  updateWhitelists.set(object, new Set(fields));
}

/** Test seam / introspection. */
export function getManagedUpdateWhitelist(object: string): ReadonlySet<string> | undefined {
  return updateWhitelists.get(object);
}

// ---------------------------------------------------------------------------
// Guard internals
// ---------------------------------------------------------------------------

/**
 * A write is user-context when the operation context carries a real user and
 * is not system-elevated. better-auth's own adapter calls pass no context at
 * all (no session → not user-context), and plugin/system writes stamp
 * `isSystem` — both bypass by construction.
 */
function isUserContextWrite(session: any): boolean {
  return Boolean(session?.userId) && session?.isSystem !== true;
}

function forbidden(object: string, message: string): Error {
  const err: any = new Error(`PERMISSION_DENIED: ${message}`);
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.object = object;
  return err;
}

/**
 * The identity lookups the engine may clear while a person deletes the record
 * they name: object, then field. A lookup that is not here keeps the guard's
 * refusal, and with it the record it names.
 *
 * - `sys_invitation.business_unit_id`: a pending, unexpired invitation refuses
 *   the unit's delete before any clear
 *   (plugin-security's `business-unit-pending-invitation-delete-refusal.ts`), so
 *   the ones that reach a clear are history and must not keep the unit. That
 *   refusal is plugin-security's: a host that runs this plugin without it
 *   would clear the unit of a pending invitation too.
 *
 * `sys_user.primary_business_unit_id` is the other identity lookup at an object
 * a person may delete, and is left out on purpose: a unit that is somebody's
 * primary one is not deleted. Every other `set_null` lookup on an identity
 * table names an identity record, which a person cannot delete here at all.
 */
const ENGINE_CLEARED_LOOKUPS: Readonly<Record<string, ReadonlySet<string>>> = {
  sys_invitation: new Set(['business_unit_id']),
};

/**
 * Is this update the engine's `set_null` clear of a listed lookup, and nothing
 * beside it?
 *
 * `ctx.referentialFieldClear` is the hook contract's own statement about this
 * one write. The engine sets it from its record of the clear it issued, never
 * from the caller's context or options, so neither a request nor a write that a
 * hook makes during the clear carries it.
 */
function isEngineClearOfListedLookup(ctx: any): boolean {
  if (ctx.referentialFieldClear !== true) return false;
  const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
  const written = Object.keys(data).filter((key) => key !== 'id' && !LIFECYCLE_PASSTHROUGH.has(key));
  return written.length === 1
    && data[written[0]] === null
    && ENGINE_CLEARED_LOOKUPS[ctx.object]?.has(written[0]) === true;
}

const DEDICATED_SURFACE_HINT =
  'use the dedicated auth surface instead (invite / create-user / admin endpoints, or the better-auth API)';

/**
 * Engine-owned lifecycle stamps the WRITE PATH itself injects (the REST data
 * routes stamp `updated_at`/`updated_by` on every update, for every object).
 * They pass through the whitelist filter — stripping them would freeze the
 * row's audit freshness on guarded edits — but they do NOT count as "a field
 * the caller may edit": an update whose only surviving keys are lifecycle
 * stamps is still rejected, otherwise an email-only PATCH would silently
 * degrade into a timestamp touch instead of failing loudly.
 */
const LIFECYCLE_PASSTHROUGH = new Set(['updated_at', 'updated_by']);

/**
 * [ADR-0092 D6] The `sys_user` columns whose values better-auth ALSO keeps in
 * its cached `{session, user}` snapshots — and therefore the only ones the
 * companion `afterUpdate` hook merges into those snapshots after a guarded
 * edit.
 *
 * This used to be "whatever the update whitelist admits", which was true only
 * while the whitelist and better-auth's user model happened to coincide
 * (`name → name`, `image → image`). The 2026-09-03 ruling separated them: it
 * added `locale`, a column better-auth is DELIBERATELY oblivious to — not one
 * of its own fields and not an `additionalFields` entry, because declaring it
 * there would make `getSession` SELECT a column an environment that has not
 * run schema-sync does not have (the `ai_access` note in `auth-manager.ts`).
 *
 * So `locale` is excluded, and the exclusion is the CORRECT behaviour rather
 * than a deferral. D6 exists to stop a cached snapshot going stale against the
 * row; a column better-auth never reads into the snapshot has no stale copy to
 * repair. Merging it anyway would do the opposite of D6's job — it would
 * MANUFACTURE an incoherence, a `user.locale` key present on sessions that
 * happen to be cached and absent on sessions that are not, appearing only
 * after a profile edit and differing per session between two callers of the
 * same endpoint.
 *
 * ⚠️ Widening the update whitelist does not widen this set. Add a column here
 * only when better-auth actually carries it on its user model (its own field,
 * or a declared `additionalFields` entry), and then only under the name
 * better-auth uses — a snake_case ObjectStack column whose better-auth
 * spelling is camelCase needs a translation, not an entry.
 */
const SESSION_SNAPSHOT_MIRRORED_FIELDS: ReadonlySet<string> = new Set(['name', 'image']);

/**
 * Register the identity write guard on an ObjectQL engine. Idempotent per
 * package: callers re-binding after hot reload should first run
 * `engine.unregisterHooksByPackage(packageId)` (the engine's standard
 * re-bind contract).
 *
 * Priority 10 (< default 100) so a rejection fires before plugin-audit's
 * `beforeUpdate` prior-snapshot fetch and any other default-priority hooks
 * spend work on a doomed write.
 */
export function registerIdentityWriteGuard(engine: any, opts: IdentityWriteGuardOptions): void {
  const { packageId, logger } = opts;

  const isManaged = (object: string): boolean => {
    try {
      return engine.getSchema?.(object)?.managedBy === 'better-auth';
    } catch {
      return false;
    }
  };

  const rejectWrite = (operation: 'create' | 'delete') => async (ctx: any) => {
    if (!isManaged(ctx.object) || !isUserContextWrite(ctx.session)) return;
    throw forbidden(
      ctx.object,
      `Identity table '${ctx.object}' is managed by better-auth (ADR-0092): ` +
        `direct ${operation} via the data API is disabled — ${DEDICATED_SURFACE_HINT}.`,
    );
  };

  /**
   * Name the keys THIS guard stripped to the write's caller, through the
   * listener the engine's own strips report to. The engine-refused ones are
   * already reported there, so only `stripped` goes out, and only what the
   * caller sent: a key an earlier hook put in the payload is not its loss.
   * Under `strictReadonlyWrites` nothing goes out: that listener never fires on
   * a strict write.
   */
  const reportStripped = (ctx: any, stripped: string[], submitted: Record<string, unknown> | undefined): void => {
    const options = ctx.input?.options;
    if (typeof options?.onFieldsDropped !== 'function' || options.strictReadonlyWrites === true) return;
    const fields = submitted ? stripped.filter((key) => Object.prototype.hasOwnProperty.call(submitted, key)) : stripped;
    if (fields.length === 0) return;
    try {
      options.onFieldsDropped({ object: ctx.object, fields, reason: 'readonly' });
    } catch (e) {
      logger?.warn(`[IdentityWriteGuard] onFieldsDropped listener threw — ignored: ${(e as Error)?.message ?? e}`);
    }
  };

  const guardUpdate = async (ctx: any) => {
    if (!isManaged(ctx.object) || !isUserContextWrite(ctx.session)) return;
    if (isEngineClearOfListedLookup(ctx)) return;

    const whitelist = updateWhitelists.get(ctx.object);
    if (!whitelist) {
      throw forbidden(
        ctx.object,
        `Identity table '${ctx.object}' is managed by better-auth (ADR-0092): ` +
          `direct update via the data API is disabled — ${DEDICATED_SURFACE_HINT}.`,
      );
    }

    const packageFields = packageAddedFields(engine, ctx.object);
    const data: Record<string, unknown> = (ctx.input?.data ?? {}) as Record<string, unknown>;
    const stripped: string[] = [];
    let editableRemaining = 0;
    for (const key of Object.keys(data)) {
      // `id` is the row address, not a field write — the engine has already
      // extracted it into `input.id`; leaving it in place changes nothing.
      if (key === 'id') continue;
      if (LIFECYCLE_PASSTHROUGH.has(key)) continue;
      if (whitelist.has(key) || packageFields.has(key)) {
        editableRemaining += 1;
      } else {
        delete data[key];
        stripped.push(key);
      }
    }

    // ── [#16344] What the CALLER submitted, for the DIAGNOSTIC half only ────
    //
    // `input.data` is the record the engine intends to persist, and since
    // #16344 that excludes a statically `readonly` field the caller supplied a
    // value for: the engine strips it before this hook runs. ENFORCEMENT is
    // unaffected — a field that never reaches the row cannot be written, and
    // the loop above still deletes every non-whitelisted key that DID reach it.
    //
    // What WOULD have degraded is this guard's whole reason for naming things.
    // Measured on the pre-#16344 engine and pinned in
    // `identity-write-guard.test.ts`: `update sys_user { id, role: 'admin' }`
    // — `role` read-only and not whitelisted — answered
    // `403 None of the submitted fields (role) are editable`. With the strip
    // moved ahead of the hooks and this guard still reading only `input.data`,
    // the identical request answers `(—)`: as strong a refusal, saying nothing
    // about what was refused. That degradation is the reason the ruling paired
    // the strip move with a channel, and this is the migration onto it.
    //
    // So the field LIST is composed from `ctx.submitted` — the caller's
    // payload as sent, which the engine publishes for exactly this
    // (`HookContextSchema.submitted`: "diagnostics only, never the persist
    // image"). ⛔ Never written back into `data`: re-applying a value the
    // engine refused, from inside a hook, is the forgery #14088's write
    // provenance exists to make impossible.
    //
    // UNION, not replacement, and both halves are load-bearing: `submitted`
    // carries fields the ENGINE refused before this hook ever saw them,
    // `stripped` carries the ones THIS guard refused, and only their union is
    // "what you sent that is not editable here". Absent `submitted` — a
    // non-update event, or an engine that does not publish it — degrades to
    // today's list rather than to nothing.
    const submitted = ctx.submitted as Record<string, unknown> | undefined;
    const refused = new Set(stripped);
    if (submitted && typeof submitted === 'object') {
      for (const key of Object.keys(submitted)) {
        if (key === 'id') continue;
        if (LIFECYCLE_PASSTHROUGH.has(key)) continue;
        if (whitelist.has(key)) continue;
        // A package's field the engine left in the payload is being written; one
        // it took out (`readonly: true`) was refused, and is named like the rest.
        if (packageFields.has(key) && Object.prototype.hasOwnProperty.call(data, key)) continue;
        refused.add(key);
      }
    }
    const refusedFields = [...refused];

    if (editableRemaining === 0) {
      throw forbidden(
        ctx.object,
        `None of the submitted fields (${refusedFields.join(', ') || '—'}) are editable on ` +
          `'${ctx.object}' via the data API (ADR-0092). Editable fields: ` +
          `${[...whitelist].join(', ')}` +
          // The names stay out: field permissions may hide one from this caller.
          `${packageFields.size > 0 ? ', and the writable fields an installed package or an administrator adds' : ''}. ` +
          `For anything else, ${DEDICATED_SURFACE_HINT}.`,
      );
    }
    reportStripped(ctx, stripped, submitted);
    if (refusedFields.length > 0) {
      logger?.warn(
        `[IdentityWriteGuard] stripped non-whitelisted field(s) from user-context update to ` +
          `'${ctx.object}': ${refusedFields.join(', ')} (ADR-0092)`,
      );
    }
  };

  engine.registerHook('beforeInsert', rejectWrite('create'), { priority: 10, packageId });
  // [#46908] A recompute of a roll-up is a system write, which the guard lets through.
  engine.registerHook('beforeUpdate', guardUpdate, { priority: 10, packageId, settledRollUps: true });
  engine.registerHook('beforeDelete', rejectWrite('delete'), { priority: 10, packageId });

  // ── ADR-0092 D6 — session-snapshot coherence after guarded profile edits ──
  //
  // better-auth caches `{session, user}` per session token in secondary
  // storage, plus an `active-sessions-${userId}` index. Its OWN update paths
  // re-write those snapshots (internal-adapter `refreshUserSessions`); a
  // guarded engine write bypasses that, so we mirror it here for the fields
  // better-auth actually caches — `SESSION_SNAPSHOT_MIRRORED_FIELDS` above,
  // NOT the update whitelist. The two were the same set (name → name,
  // image → image) until the 2026-09-03 ruling admitted `locale`, a column
  // better-auth does not carry on its user model at all; see that constant for
  // why mirroring it would manufacture an incoherence rather than repair one.
  const refreshSessionSnapshots = async (ctx: any) => {
    try {
      if (ctx.object !== 'sys_user' || !isUserContextWrite(ctx.session)) return;
      const storage = opts.getSecondaryStorage?.();
      if (!storage) return;

      const data: Record<string, unknown> = (ctx.input?.data ?? {}) as Record<string, unknown>;
      const whitelist = updateWhitelists.get('sys_user');
      const changed: Record<string, unknown> = {};
      for (const key of Object.keys(data)) {
        // BOTH tests, and they are different questions: the whitelist answers
        // "did the guard let this write through" (a key it stripped never
        // reached the row, so mirroring it would cache a value the database
        // does not hold), and the mirror set answers "does better-auth keep
        // this column in the snapshot at all".
        if (key === 'id') continue;
        if (!whitelist?.has(key)) continue;
        if (!SESSION_SNAPSHOT_MIRRORED_FIELDS.has(key)) continue;
        changed[key] = data[key];
      }
      if (Object.keys(changed).length === 0) return;

      const userId = ctx.input?.id ?? data.id;
      if (!userId) {
        // Multi-row user-context update — no single user to refresh. Rare
        // (bulk profile edits); snapshots then age out on their TTL.
        logger?.warn(
          '[IdentityWriteGuard] multi-row sys_user update: session snapshots not refreshed (TTL will age them out)',
        );
        return;
      }

      const listRaw = await storage.get(`active-sessions-${String(userId)}`);
      if (!listRaw) return;
      let list: Array<{ token: string; expiresAt: number }> = [];
      try {
        list = JSON.parse(listRaw) ?? [];
      } catch {
        return;
      }
      const now = Date.now();
      await Promise.all(
        list
          .filter((s) => s && typeof s.token === 'string' && s.expiresAt > now)
          .map(async ({ token }) => {
            const cached = await storage.get(token);
            if (!cached) return;
            let parsed: any;
            try {
              parsed = JSON.parse(cached);
            } catch {
              return;
            }
            if (!parsed?.session || !parsed?.user) return;
            const ttl = Math.floor((new Date(parsed.session.expiresAt).getTime() - now) / 1000);
            if (!Number.isFinite(ttl) || ttl <= 0) return;
            await storage.set(
              token,
              JSON.stringify({ session: parsed.session, user: { ...parsed.user, ...changed } }),
              ttl,
            );
          }),
      );
    } catch (e) {
      // Snapshot refresh must never fail the write — worst case the cached
      // profile is stale until the session entry's TTL expires.
      logger?.warn(
        `[IdentityWriteGuard] session snapshot refresh failed: ${(e as Error)?.message ?? e}`,
      );
    }
  };

  engine.registerHook('afterUpdate', refreshSessionSnapshots, { object: 'sys_user', packageId });

  logger?.info(
    '[IdentityWriteGuard] managedBy:better-auth write guard registered (ADR-0092 D2/D6)',
  );
}
