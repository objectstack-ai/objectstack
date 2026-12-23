// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D8] Scoped-invitation placement — issuance authorization + accept-time application.
 *
 * An invitation may carry PLACEMENT INTENT: the business unit the invitee
 * joins and, optionally, the positions they are assigned there on acceptance.
 * Two halves,
 * and they must ship together:
 *
 *   1. **Issuance is authorized** against the issuer's authority as the
 *      delegated-administration gate judges it (ADR-0090 D12) — a delegated
 *      admin may only invite into their own subtree and only attach positions
 *      whose permission sets are in their allowlist; an organization
 *      administrator (D12 as amended 2026-10-17) only into a unit of its own
 *      organization and only with positions inside the organization boundary
 *      (every set they carry: no `'*'` superuser bit, no `adminScope`, only
 *      `scope: 'org'` capabilities, none of the sets the ADR keeps outside by
 *      name). That boundary is the safety premise: acceptance writes the rows
 *      under system context, so an unchecked invitation payload would hand
 *      out exactly what the boundary withholds — `admin_full_access`, a
 *      platform capability, administration itself — through the invitation
 *      surface.
 *   2. **Acceptance applies it** — the `sys_business_unit_member` row and the
 *      `sys_user_position` rows are written right after the better-auth
 *      membership, so a plant admin's invitee arrives already in the right unit
 *      and role instead of waiting on a platform admin. Not in one transaction
 *      with it: better-auth's accept flow opens none on this adapter
 *      (`objectql-adapter.ts`). Each write is safe to run again, and the
 *      caller keeps the membership when one fails.
 *
 * The authorization check REUSES `DelegatedAdminGate` verbatim rather than
 * re-deriving subtree/allowlist logic: the issuance check is literally
 * "would this actor be allowed to write these `sys_user_position` rows?", so
 * it builds exactly that operation context and dry-runs the gate. An intent
 * with no position has no such row, so the gate judges its unit alone
 * (`assertUnitPlacement`), and judges it again at acceptance (`apply` says
 * why). Any future tightening of the gate tightens invitations in the same
 * commit — the two can never drift, which is what ADR-0105 D8 means by "the existing
 * anti-escalation gate, reused verbatim".
 *
 * Registered by `SecurityPlugin` as the `invitation-placement` service.
 * plugin-auth's invitation hooks consume it and REFUSE placement intent when
 * it is absent (an embedding without plugin-security has no gate, so it gets
 * no placement — fail closed, never a silently unchecked assignment).
 */

import { resolveUserAuthzGrants } from '@objectstack/core';
import { PermissionDeniedError } from './errors.js';

const SYSTEM_CTX = { isSystem: true } as const;

/** The kernel service name plugin-auth probes. */
export const INVITATION_PLACEMENT_SERVICE = 'invitation-placement';

/** Placement intent carried on a `sys_invitation` row (ADR-0092 extension fields). */
export interface InvitationPlacementIntent {
  /** Target `sys_business_unit.id` the invitee is placed under. */
  businessUnitId: string;
  /** `sys_position.name` values assigned on acceptance. Empty: the unit alone. */
  positions: string[];
}

export interface InvitationPlacementService {
  /**
   * Authorize ISSUANCE. Throws (the gate's `PermissionDeniedError`) when the
   * actor may not place into this unit / with these positions, and for every
   * actor when the unit does not exist, is switched off, or belongs to an
   * organization other than the invitation's.
   */
  assertIssuable(args: {
    intent: InvitationPlacementIntent;
    /**
     * The ISSUER's user id — authority is judged at issuance time, and the
     * grants behind it are resolved HERE (see below). A caller-supplied
     * context is deliberately not accepted: an invitation hook has no request
     * to resolve one from, and a hand-built one silently carries no grants.
     */
    actorUserId?: string | null;
    organizationId?: string | null;
  }): Promise<void>;

  /**
   * Apply placement for an accepted invitation: the unit membership, then the
   * position assignments. Idempotent: a row that already exists is not written
   * twice, so a retried/replayed acceptance converges instead of duplicating
   * rows.
   *
   * Nothing is written when the unit does not exist, is switched off or belongs
   * to another organization, or, for an intent with no position, when the issuer
   * (`grantedBy`) may not place into the unit now. Past that, a row that cannot
   * be written does not hold back the others. Either way it throws once, with
   * every reason in the message; the caller adds whose invitation it was.
   *
   * `created` / `skipped` count the position assignments.
   */
  apply(args: {
    intent: InvitationPlacementIntent;
    userId: string;
    organizationId?: string | null;
    /** Issuer id, stamped as `granted_by` for the audit trail. */
    grantedBy?: string | null;
  }): Promise<{ created: number; skipped: number }>;
}

/**
 * Normalize placement intent off a raw `sys_invitation` row.
 *
 * `positions` round-trips as JSON through some drivers, so a string payload is
 * parsed. Returns `null` when the row names no unit — an invitation without
 * placement is the ordinary case, not an error. A unit with no position is an
 * intent.
 */
export function readPlacementIntent(row: unknown): InvitationPlacementIntent | null {
  const r = (row ?? {}) as Record<string, unknown>;
  const buRaw = r.business_unit_id ?? r.businessUnitId;
  const businessUnitId = typeof buRaw === 'string' && buRaw !== '' ? buRaw : null;

  let posRaw: unknown = r.positions;
  if (typeof posRaw === 'string') {
    try {
      posRaw = JSON.parse(posRaw);
    } catch {
      // A bare, non-JSON string is a single position name.
      posRaw = [posRaw];
    }
  }
  const positions = Array.isArray(posRaw)
    ? posRaw.filter((p): p is string => typeof p === 'string' && p !== '')
    : [];

  if (!businessUnitId) return null;
  return { businessUnitId, positions };
}

export interface InvitationPlacementDeps {
  /** ObjectQL engine handle. */
  ql: any;
  /** The live `DelegatedAdminGate` (ADR-0090 D12). */
  gate: {
    assert(opCtx: unknown, options?: { inviteePending?: boolean }): Promise<void>;
    assertUnitPlacement(businessUnitId: string, callerContext: unknown): Promise<void>;
  };
  logger?: { info?: (msg: string, meta?: any) => void; warn?: (msg: string, meta?: any) => void };
}

export function createInvitationPlacementService(
  deps: InvitationPlacementDeps,
): InvitationPlacementService {
  const { ql, gate, logger } = deps;

  /**
   * The `sys_user_position` rows this intent would create. Used BOTH as the
   * gate's dry-run payload and as the apply payload, so authorization and
   * effect are computed from one shape — an issuance check can never approve
   * something different from what acceptance writes.
   */
  const rowsFor = (
    intent: InvitationPlacementIntent,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown>[] =>
    intent.positions.map((position) => ({
      position,
      business_unit_id: intent.businessUnitId,
      ...extra,
    }));

  /** Does the user hold a primary unit membership in `organizationId`? */
  const hasPrimaryIn = async (userId: string, organizationId: string | null): Promise<boolean> => {
    const primaries = await ql.find(
      'sys_business_unit_member',
      { where: { user_id: userId, is_primary: true } },
      { context: SYSTEM_CTX },
    );
    const unitIds = [...new Set((primaries ?? []).map((m: any) => m?.business_unit_id).filter(Boolean))];
    if (unitIds.length === 0) return false;
    if (!organizationId) return true;
    // Judged on the unit's organization, not the membership row's own stamp,
    // which a row written without one does not carry.
    const units = await ql.find(
      'sys_business_unit',
      { where: { id: { $in: unitIds } } },
      { context: SYSTEM_CTX },
    );
    return (units ?? []).some((u: any) => !u?.organization_id || String(u.organization_id) === organizationId);
  };

  /**
   * The unit the intent names, when an invitation to `invitedTo` may name it:
   * it exists, its organization, where it has one, is the invitation's, and it
   * is not switched off (`active: false`, which a SQL driver hands back as `0`).
   */
  const invitableUnit = async (businessUnitId: string, invitedTo: string | null): Promise<any> => {
    const unit = await ql.findOne('sys_business_unit', { where: { id: businessUnitId } }, { context: SYSTEM_CTX });
    // A missing unit and one of another organization answer alike.
    const reason = !unit || (unit.organization_id && invitedTo && String(unit.organization_id) !== invitedTo)
      ? 'does not exist in the organization the invitation is for'
      : unit.active === false || unit.active === 0
        ? 'is switched off, so nobody can be placed in it; switch it on first, or name another unit'
        : null;
    if (reason) {
      throw new PermissionDeniedError(
        `[Security] Access denied: business unit '${businessUnitId}' ${reason}.`,
        { businessUnitId, organizationId: invitedTo },
      );
    }
    return unit;
  };

  /**
   * The issuer's grants as they are now, resolved through the one authz
   * resolver. The gate judges authority from `context.positions` /
   * `context.permissions` (`resolvePermissionSetsForContext`), so a hand-built
   * `{ userId, tenantId }` resolves to the additive baseline and NOTHING else —
   * every delegate would be refused, and the feature would be fail-closed but
   * dead. There is no request here to resolve a context from, so we ask the
   * userId-driven half of the shared resolver for exactly the envelope a
   * transport would have carried. No user, an empty context: the gate owns that
   * refusal.
   */
  const issuerContext = async (
    issuerId: string | null | undefined,
    organizationId: string | null | undefined,
  ): Promise<Record<string, unknown>> => {
    if (typeof issuerId !== 'string' || issuerId === '') return {};
    const grants = await resolveUserAuthzGrants(ql, issuerId, { tenantId: organizationId ?? undefined });
    return { ...grants, userId: issuerId, ...(organizationId ? { tenantId: organizationId } : {}) };
  };

  /**
   * Write the `sys_business_unit_member` row. It is the primary one when the
   * user has no other in the unit's organization (at most one per person and
   * organization), and `is_primary` is always written: the column defaults to
   * true. A read that fails throws, because without it neither value is safe.
   */
  const joinUnit = async (
    businessUnitId: string,
    userId: string,
    organizationId: string | null,
  ): Promise<'created' | 'made-primary' | 'unchanged'> => {
    const existing = await ql.findOne(
      'sys_business_unit_member',
      { where: { user_id: userId, business_unit_id: businessUnitId } },
      { context: SYSTEM_CTX },
    );
    if (existing?.is_primary) return 'unchanged';
    const isPrimary = !(await hasPrimaryIn(userId, organizationId));
    if (existing) {
      if (!isPrimary) return 'unchanged';
      await ql.update('sys_business_unit_member', { id: existing.id, is_primary: true }, { context: SYSTEM_CTX });
      return 'made-primary';
    }
    await ql.insert(
      'sys_business_unit_member',
      {
        user_id: userId,
        business_unit_id: businessUnitId,
        is_primary: isPrimary,
        ...(organizationId ? { organization_id: organizationId } : {}),
      },
      { context: SYSTEM_CTX },
    );
    return 'created';
  };

  return {
    async assertIssuable({ intent, actorUserId, organizationId }) {
      const context = await issuerContext(actorUserId, organizationId);

      // No position, no assignment row to dry-run: the unit is what is judged.
      if (intent.positions.length === 0) {
        await gate.assertUnitPlacement(intent.businessUnitId, context);
        await invitableUnit(intent.businessUnitId, organizationId ?? null);
        return;
      }

      // Dry-run the REAL gate against the REAL operation shape. No user_id is
      // supplied — the invitee may not even have an account yet — so the call
      // says so (`inviteePending`), and `assertAssignmentWrite` judges the unit
      // + the positions' bound sets; an assignment write that names no user is
      // refused everywhere else. A principal-less call passes an empty
      // context on purpose: the gate owns that refusal too, so there is exactly
      // one place an issuance can be denied.
      await gate.assert({
        object: 'sys_user_position',
        operation: 'insert',
        data: rowsFor(intent, organizationId ? { organization_id: organizationId } : {}),
        context,
      }, { inviteePending: true });
      await invitableUnit(intent.businessUnitId, organizationId ?? null);
    },

    async apply({ intent, userId, organizationId, grantedBy }) {
      const unit = await invitableUnit(intent.businessUnitId, organizationId ?? null);
      if (intent.positions.length === 0) {
        // Judged again, on the authority the issuer holds now. An invitation
        // with positions is judged at issuance only. One with a unit alone was
        // not judged at all before this check existed, and its stored row does
        // not say which kind it is, so every such row is judged here.
        await gate.assertUnitPlacement(intent.businessUnitId, await issuerContext(grantedBy, organizationId));
      }

      const failures: string[] = [];
      const failed = (what: string, err: unknown) =>
        failures.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);

      let unitMembership: 'created' | 'made-primary' | 'unchanged' | undefined;
      try {
        unitMembership = await joinUnit(
          intent.businessUnitId,
          userId,
          unit.organization_id ? String(unit.organization_id) : organizationId ?? null,
        );
      } catch (err) {
        failed('unit membership', err);
      }

      let created = 0;
      let skipped = 0;
      for (const row of rowsFor(intent)) {
        const where: Record<string, unknown> = {
          user_id: userId,
          position: row.position,
          business_unit_id: row.business_unit_id,
        };
        if (organizationId) where.organization_id = organizationId;

        // Idempotence: the acceptance hook is failure-isolated and may be
        // replayed, so an already-placed invitee must converge, not duplicate.
        let existing: unknown;
        try {
          existing = await ql.findOne('sys_user_position', { where }, { context: SYSTEM_CTX });
        } catch {
          existing = undefined;
        }
        if (existing) {
          skipped++;
          continue;
        }

        try {
          await ql.insert(
            'sys_user_position',
            {
              user_id: userId,
              ...row,
              ...(organizationId ? { organization_id: organizationId } : {}),
              ...(grantedBy ? { granted_by: grantedBy } : {}),
            },
            { context: SYSTEM_CTX },
          );
          created++;
        } catch (err) {
          failed(`position '${String(row.position)}'`, err);
        }
      }
      if (failures.length > 0) throw new Error(failures.join('; '));
      logger?.info?.('[security] invitation placement applied', {
        userId,
        businessUnitId: intent.businessUnitId,
        unitMembership,
        created,
        skipped,
      });
      return { created, skipped };
    },
  };
}
