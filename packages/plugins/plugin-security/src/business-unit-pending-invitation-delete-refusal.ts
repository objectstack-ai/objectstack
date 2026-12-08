// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A business unit that a PENDING invitation places its invitee under cannot be
 * deleted (`409 DELETE_RESTRICTED`, naming `sys_invitation` and the count).
 *
 * `sys_invitation.business_unit_id` is the ADR-0105 D8 placement unit: on
 * acceptance the invitee lands in that unit with the positions the issuer
 * chose (`invitation-placement.ts`). The lookup takes the default
 * `set_null`, so deleting the unit used to answer 200 and null the reference,
 * and `readPlacementIntent` then answers `null` for the row: the invitee joined
 * with none of the positions, and nothing said so.
 *
 * Why a hook and not `deleteBehavior: 'restrict'` on the lookup: only a pending
 * invitation that has not expired carries live placement. An accepted,
 * rejected or canceled one is history, and one past `expires_at` is refused by
 * the accept route even while it still reads `pending` — none of them may keep
 * a unit from being deleted, and `restrict` cannot be conditioned on a row's
 * status. Those rows keep the default: the delete clears their reference.
 *
 * The sibling anchor, `sys_user_position.business_unit_id`, has no such split
 * (every assignment is live) and declares `restrict` on the object itself.
 *
 * The hook runs in `beforeDelete`, which the engine dispatches before its
 * referential pass on both delete paths — by id, and once per matched row of a
 * predicate delete — so a refusal here leaves every reference as it was. The
 * pending rows are read under the system identity, in the deleting
 * transaction, so an invitation the caller cannot read still blocks. The COUNT
 * is told only to a caller whose own read reaches the same rows, the rule the
 * engine's own `DELETE_RESTRICTED` follows; the object is named either way.
 */

import { renderOperationMessage } from '@objectstack/spec/system';

/** The object whose delete is judged. */
export const BUSINESS_UNIT_OBJECT = 'sys_business_unit';
/** The object whose pending rows block it. */
export const INVITATION_OBJECT = 'sys_invitation';
/** The placement lookup on {@link INVITATION_OBJECT}. */
export const INVITATION_PLACEMENT_FIELD = 'business_unit_id';
/** The one status that still carries live placement. */
export const PENDING_INVITATION_STATUS = 'pending';

/** The package id the hook is bound under, so a re-run of `start()` replaces it. */
export const BUSINESS_UNIT_PENDING_INVITATION_HOOK_PACKAGE =
  'plugin-security:business-unit-pending-invitation-delete-refusal';

/** Early, so the refusal comes before any other `beforeDelete` work on the unit. */
const HOOK_PRIORITY = 10;

interface RefusalEngine {
  registerHook?: (
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ) => void;
  unregisterHooksByPackage?: (packageId: string) => number;
  getSchema?: (name: string) => unknown;
  find?: (object: string, query: any) => Promise<any[]>;
}

type RefusalLogger = { warn?: (msg: string, meta?: any) => void };

/** What the plugin hands in to word the refusal in the caller's locale; both optional. */
export interface PendingInvitationRefusalWording {
  /** A deployment's `errors.<key>` override lookup (the i18n service's `t`). */
  translate?: (key: string, locale: string, params?: Record<string, unknown>) => string;
  /** The object document with its labels in `locale` (the metadata route's translator). */
  labelsIn?: <T extends { name: string; label?: string; fields?: Record<string, unknown> }>(doc: T, locale: string) => T;
}

/**
 * Is now still before `expiresAt`? The accept route's own reading: a value
 * that is no date reads as expired.
 */
function isBeforeExpiry(expiresAt: unknown, now: number): boolean {
  if (!(expiresAt instanceof Date) && typeof expiresAt !== 'string' && typeof expiresAt !== 'number') return false;
  const ms = new Date(expiresAt).getTime();
  return Number.isFinite(ms) && ms > now;
}

/** The pending, unexpired invitations placing into `unitId`, read as the system. */
async function livePlacements(engine: RefusalEngine, unitId: string, transaction: unknown): Promise<string[]> {
  const context: Record<string, unknown> = { isSystem: true };
  if (transaction !== undefined) context.transaction = transaction;
  const rows = await engine.find!(INVITATION_OBJECT, {
    where: { [INVITATION_PLACEMENT_FIELD]: unitId, status: PENDING_INVITATION_STATUS },
    fields: ['id', 'expires_at'],
    context,
  });
  const now = Date.now();
  return (rows ?? []).filter((row) => isBeforeExpiry(row?.expires_at, now)).map((row) => String(row?.id));
}

/**
 * May this caller be told how many rows block the delete? Only when its own
 * read reaches every one of them. A failed read withholds and says so: the
 * refusal stands either way, and a disclosure probe must never turn it into a
 * 500.
 */
async function countIsDisclosable(
  ctx: any,
  unitId: string,
  blocking: readonly string[],
  logger: RefusalLogger | undefined,
): Promise<boolean> {
  if (ctx?.session?.isSystem === true) return true;
  try {
    const repo = ctx?.api?.object?.(INVITATION_OBJECT);
    if (!repo || typeof repo.find !== 'function') return false;
    const own: any[] = (await repo.find({
      where: { [INVITATION_PLACEMENT_FIELD]: unitId, status: PENDING_INVITATION_STATUS },
      fields: ['id'],
    })) ?? [];
    const ownIds = new Set(own.map((row) => String(row?.id)));
    return blocking.every((id) => ownIds.has(id));
  } catch (error) {
    logger?.warn?.(
      `[security] could not determine whether the caller may be told how many pending '${INVITATION_OBJECT}' ` +
        'record(s) place into this business unit; withholding the count from the refusal (the refusal itself stands)',
      { error: (error as Error)?.message ?? String(error) },
    );
    return false;
  }
}

/** The labels the refusal names, in `locale` where the plugin can translate them. */
function labelsFor(
  engine: RefusalEngine,
  wording: PendingInvitationRefusalWording,
  locale: string | undefined,
): { object: string; dependentObject: string; field: string } {
  const declared = (name: string) => {
    const schema = (typeof engine.getSchema === 'function' ? engine.getSchema(name) : undefined) as any;
    return {
      name,
      ...(typeof schema?.label === 'string' ? { label: schema.label } : {}),
      fields: Object.fromEntries(
        Object.entries((schema?.fields ?? {}) as Record<string, any>)
          .filter(([key]) => key === INVITATION_PLACEMENT_FIELD)
          .map(([key, def]) => [key, { ...(typeof def?.label === 'string' ? { label: def.label } : {}) }]),
      ),
    };
  };
  const inLocale = <T extends { name: string; label?: string; fields?: Record<string, unknown> }>(doc: T): T =>
    locale && wording.labelsIn ? wording.labelsIn(doc, locale) : doc;
  const unit = inLocale(declared(BUSINESS_UNIT_OBJECT));
  const invitation = inLocale(declared(INVITATION_OBJECT));
  const fieldLabel = (invitation.fields as Record<string, { label?: string }> | undefined)?.[INVITATION_PLACEMENT_FIELD]?.label;
  return {
    object: unit.label || BUSINESS_UNIT_OBJECT,
    dependentObject: invitation.label || INVITATION_OBJECT,
    field: fieldLabel || INVITATION_PLACEMENT_FIELD,
  };
}

/** The refusal: the engine's `DELETE_RESTRICTED` envelope, from the same message catalog. */
function refusal(
  unitId: string,
  blocking: readonly string[],
  discloseCount: boolean,
  labels: { object: string; dependentObject: string; field: string },
  wording: PendingInvitationRefusalWording,
  locale: string | undefined,
): Error {
  const err: any = new Error(
    renderOperationMessage(
      {
        messageKey: discloseCount ? 'delete_restricted' : 'delete_restricted_opaque',
        params: { ...labels, ...(discloseCount ? { count: blocking.length } : {}) },
      },
      { ...(locale ? { locale } : {}), ...(wording.translate ? { translate: wording.translate } : {}) },
    ),
  );
  err.developerMessage =
    `Cannot delete ${BUSINESS_UNIT_OBJECT} (${unitId}): ` +
    `${discloseCount ? `${blocking.length} pending ${INVITATION_OBJECT} record(s) place` : `pending ${INVITATION_OBJECT} record(s) place`} ` +
    `their invitee in it via ${INVITATION_PLACEMENT_FIELD}. Cancel them or move them to another unit first; ` +
    'accepted, rejected, canceled and expired invitations do not block.';
  err.code = 'DELETE_RESTRICTED';
  err.status = 409;
  err.httpStatus = 409;
  err.object = BUSINESS_UNIT_OBJECT;
  err.dependentObject = INVITATION_OBJECT;
  if (discloseCount) err.dependentCount = blocking.length;
  return err;
}

async function onDelete(
  engine: RefusalEngine,
  wording: PendingInvitationRefusalWording,
  logger: RefusalLogger | undefined,
  ctx: any,
): Promise<void> {
  if (ctx?.object !== BUSINESS_UNIT_OBJECT) return;
  const id = ctx?.input?.id;
  if (id === undefined || id === null || id === '') return;
  // An embedding that ships no invitations has nothing to protect.
  if (typeof engine.getSchema === 'function' && !engine.getSchema(INVITATION_OBJECT)) return;
  const unitId = String(id);
  const blocking = await livePlacements(engine, unitId, ctx?.transaction);
  if (blocking.length === 0) return;
  const locale = typeof ctx?.session?.locale === 'string' && ctx.session.locale.length > 0 ? ctx.session.locale : undefined;
  const discloseCount = await countIsDisclosable(ctx, unitId, blocking, logger);
  throw refusal(unitId, blocking, discloseCount, labelsFor(engine, wording, locale), wording, locale);
}

/**
 * Bind the hook on the engine — idempotently: a re-run of the plugin's
 * `start()` on the same engine replaces the binding instead of doubling it.
 * Returns `false`, after saying so at `warn`, when the engine exposes no hook
 * registry or no read (a test double): the refusal is then not in force.
 */
export function registerBusinessUnitPendingInvitationDeleteRefusal(
  engine: RefusalEngine | null | undefined,
  logger?: RefusalLogger,
  wording: PendingInvitationRefusalWording = {},
): boolean {
  if (!engine || typeof engine.registerHook !== 'function' || typeof engine.find !== 'function') {
    logger?.warn?.(
      `[security] the ObjectQL engine exposes no hook registry — deleting a ${BUSINESS_UNIT_OBJECT} that a pending ` +
        `${INVITATION_OBJECT} places its invitee in is NOT refused, and the invitation loses its placement`,
    );
    return false;
  }
  engine.unregisterHooksByPackage?.(BUSINESS_UNIT_PENDING_INVITATION_HOOK_PACKAGE);
  engine.registerHook('beforeDelete', (ctx: any) => onDelete(engine, wording, logger, ctx), {
    object: BUSINESS_UNIT_OBJECT,
    priority: HOOK_PRIORITY,
    packageId: BUSINESS_UNIT_PENDING_INVITATION_HOOK_PACKAGE,
  });
  return true;
}
