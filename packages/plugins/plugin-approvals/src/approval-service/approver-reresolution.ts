// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6, the note of 2026-12-27] The pending steps an organization
 * already has when its second company starts to count.
 *
 * Until then a position's approvers are every holder in the organization. From
 * then on they are the holders the record's company leads to
 * (`approver-company-levels.ts`), so a step that opened before is looked up
 * again, once: when the write that makes the second company count lands, and at
 * start for an organization that has several already. A request whose positions
 * were looked up by company carries {@link BY_COMPANY_SNAPSHOT_KEY} and is not
 * looked up again.
 *
 * ## Which slots change
 *
 * Only a person's slot that came from a position and that nobody acted on. An
 * approval already given stands. A slot handed to someone by hand stays with
 * them, and so does a slot any other approver of the step names. A
 * `position:<p>` slot on a slate names the position and no person: the doors
 * read it by the record's company (`ApproverHolders.positionSlotsOpenTo`), so
 * it is left as it is. After an escalation that handed the step to a position,
 * that position is the one looked up.
 *
 * An entry that names another organization (ADR-0105 D9) is not looked up: the
 * companies of this one say nothing of it, and a deployment may no longer offer
 * the lookup it was opened with. Whom it asked stays, and so does the slot it
 * left. Where the step names the same position in both organizations, a recorded
 * origin does not say which entry asked, so whoever holds it in this one is
 * looked up and everyone else stays.
 *
 * A slate left with no person goes to the step's `fallbackApprovers` where it
 * declares `onEmptyApprovers: 'fallback'`, and to the organization's
 * administrators otherwise. `auto_approve` and `fail` say what becomes of a
 * step as it opens. This one is open and waiting on people, and saving a
 * business unit neither approves a record nor ends a flow run: an administrator
 * decides it.
 *
 * ## What a failure does
 *
 * One request that cannot be looked up again (a read that failed) keeps its
 * slate, is reported at `error`, and is tried again at the next such write or
 * start. The others go on.
 */

import { isObjectAbsentError, keysetWalk } from '@objectstack/types';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { approvalNotificationText } from '../approval-notification-text.js';
import { addressedPosition, slateNamesAPerson } from '../approver-address.js';
import {
  APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY, APPROVER_ORIGINS_SNAPSHOT_KEY, approverOriginRef, approverOriginsOnSlate, originLabelsFor,
} from '../approver-origins.js';
import { APPROVALS_HOOK_PACKAGE } from '../lifecycle-hooks.js';
import type { ApprovalActors } from './approval-actors.js';
import type { ApprovalDisplay } from './approval-display.js';
import type { ApprovalNotifier } from './approval-notifier.js';
import { BY_COMPANY_SNAPSHOT_KEY, subjectOfRequest } from './approver-company-levels.js';
import { ADMIN_RESCUE_GROUP } from './approver-directory.js';
import { replaceSlots, type SlotSnapshot } from './approver-groups.js';
import type { ApproverHolders } from './approver-holders.js';
import type { ApproverResolver } from './approver-resolver.js';
import { stepApproversOf, type StepApprover } from './cross-organization-slots.js';
import { uid } from './ids.js';
import { parseJson } from './parse-json.js';
import { CLAIM_ATTEMPTS, claimTransition, LostTransitionClaim, type TransitionHost } from './request-transition.js';
import { pendingSlateOf } from './rows.js';

/** What `ApprovalService` hands this module: its own parts, none of them built here. */
export interface ReresolutionDeps {
  readonly transitions: TransitionHost;
  readonly systemContext: ExecutionContext;
  readonly holders: ApproverHolders;
  readonly resolver: ApproverResolver;
  readonly actors: ApprovalActors;
  readonly display: ApprovalDisplay;
  readonly notifier: ApprovalNotifier;
  /** The package a request's flow is written in, which a `queue` approver's name is read from. */
  packageOf(request: any): Promise<string | null>;
  /** List the slate a request has now in the approver index. */
  syncMovedSlate(requestId: string, organizationId: string | null, now: string): Promise<void>;
  now(): Date;
}

/** What one pass did: the requests looked up again, how many of them changed, how many could not be. */
export interface ReresolutionReport {
  resolved: number;
  changed: number;
  failed: number;
}

/** One service's pass over the pending steps of an organization, or of every one. */
export type PositionStepSource = (organizationId?: string) => Promise<ReresolutionReport>;

const COMMENT = 'The organization has more than one company now, so the approvers of a position on this step were '
  + 'looked up again by the company of the record.';

/** Whether a step's configuration can have put a position's holders on a slate. */
function namesPosition(cfg: any): boolean {
  const listed = [...(cfg?.approvers ?? []), ...(cfg?.fallbackApprovers ?? [])];
  return listed.some((spec: any) => spec?.type === 'position' || spec?.resolveAs === 'position')
    || (cfg?.escalation?.action === 'reassign' && !!cfg.escalation.escalateTo);
}

interface NewSlate {
  readonly next: string[];
  readonly added: string[];
  readonly nodeConfig: Record<string, unknown>;
}

/** The slate of `raw` with its position slots looked up by company; `next` equals the old one where nothing moves. */
async function lookUpAgain(deps: ReresolutionDeps, raw: any): Promise<NewSlate> {
  const { engine } = deps.transitions;
  const context = deps.systemContext;
  const cfg = parseJson<any>(raw.node_config_json, {});
  const org: string | null = raw.organization_id ?? null;
  const pending = pendingSlateOf(raw);
  const stamped = { ...cfg, [BY_COMPANY_SNAPSHOT_KEY]: true };
  const unchanged: NewSlate = { next: pending, added: [], nodeConfig: stamped };

  const acts: any[] = await engine.find('sys_approval_action', {
    where: { request_id: raw.id, action: { $in: ['approve', 'reassign', 'escalate'] } },
    fields: ['id', 'action', 'acted_as', 'reassign_to'], limit: 1000, context,
  }) ?? [];
  const approved = new Set(acts.filter((a) => a.action === 'approve').map((a) => String(a.acted_as ?? '')));
  const byHand = new Set(acts.filter((a) => a.action === 'reassign').map((a) => String(a.reassign_to ?? '')));

  const declared = stepApproversOf(cfg);
  const entries = [...declared.approvers, ...declared.fallback];
  const named = entries.flatMap(({ organization }) => organization ?? []);
  const elsewhere = org ? await deps.holders.organizationsElsewhere(org, named) : new Set<string>();
  const crossing = new Set(entries.filter(({ organization }) => organization && elsewhere.has(organization)));
  /** The positions named in another organization, and those named in this one. */
  const there = new Set([...crossing].flatMap(({ position }) => position ?? []));
  const here = new Set(entries.flatMap((entry) => (crossing.has(entry) ? [] : entry.position ?? [])));
  const askedThere = new Set([...there].filter((position) => !here.has(position)).map((position) => approverOriginRef('position', position)));

  const origins = cfg[APPROVER_ORIGINS_SNAPSHOT_KEY] as Record<string, string[]> | undefined;
  const people = pending.filter((slot) => !slot.includes(':') && !byHand.has(slot) && !origins?.[slot]?.some((ref) => askedThere.has(ref)));

  /** Of `specs`, those naming a position of this organization with a slot nobody acted on, and those slots. */
  const openIn = async (specs: readonly StepApprover[]): Promise<{ specs: StepApprover[]; slots: Set<string> }> => {
    const open = { specs: [] as StepApprover[], slots: new Set<string>() };
    for (const entry of specs) {
      if (!entry.position || !people.length || crossing.has(entry)) continue;
      const ref = approverOriginRef('position', entry.position);
      const told = origins && entry.recordsOrigin && !there.has(entry.position);
      const holders = told ? undefined : await deps.holders.expandPositionUsers(entry.position, org);
      const slots = people.filter((slot) => (holders ? holders.includes(slot) : !!origins?.[slot]?.includes(ref)));
      if (slots.length) open.specs.push(entry);
      for (const slot of slots) open.slots.add(slot);
    }
    return open;
  };

  let step: readonly StepApprover[] = [];
  let open: Awaited<ReturnType<typeof openIn>> = { specs: [], slots: new Set() };
  const escalation = cfg.escalation;
  if (escalation?.action === 'reassign' && escalation.escalateTo && acts.some((a) => a.action === 'escalate')) {
    const held = [...new Set(people.flatMap((slot) => cfg.__approverGroups?.[slot] ?? []))];
    step = (held.length ? held : ['#0']).map((group) => ({
      spec: { type: 'position', value: escalation.escalateTo, group }, position: String(escalation.escalateTo), recordsOrigin: false,
    }));
    open = await openIn(step);
    if (open.slots.size < people.length) open = { specs: [], slots: new Set() };
  }
  if (!open.specs.length) open = await openIn(step = declared.approvers);
  if (!open.specs.length) open = await openIn(step = declared.fallback);
  if (!open.specs.length) return unchanged;

  // Everyone the step names now, position by position by the record's company.
  const [stored] = await engine.find(raw.object_name, { where: { id: raw.record_id }, limit: 1, context }) ?? [];
  const record = stored ?? parseJson(raw.payload_json, undefined);
  const now = deps.now().getTime();
  const callerPackageId = await deps.packageOf(raw);
  const submitter = await deps.actors.excludedSubmitterSlots(cfg, raw.submitter_id);
  const newOrigins: Record<string, string[]> = {};
  const newLabels: Record<string, string | null> = {};
  const slateOf = async (approvers: readonly unknown[], slotsFollowDelegation = true) => {
    const groups: Record<string, string[]> = {};
    const slate = await deps.resolver.expandApprovers({ approvers }, record, org, {
      now, groups, origins: newOrigins, originLabels: newLabels, callerPackageId, slotsFollowDelegation,
      subject: { ...subjectOfRequest(raw), record },
    });
    for (const slot of submitter) delete groups[slot];
    return { slate: [...new Set(slate)].filter((slot) => !submitter.includes(slot)), groups };
  };
  const looked = await slateOf(open.specs.map(({ spec }) => spec));
  const others = [...open.slots].every((slot) => looked.slate.includes(slot))
    ? { slate: [], groups: {} as Record<string, string[]> }
    : await slateOf(step.filter((entry) => !open.specs.includes(entry) && !crossing.has(entry)).map(({ spec }) => spec));

  /** The new slots with the groups they count for. */
  let fresh: Record<string, string[]> = {};
  const signed = (slot: string): boolean => approved.has(slot)
    && (looked.groups[slot] ?? []).every((group) => cfg.__approverGroups?.[slot]?.includes(group));
  for (const slot of looked.slate) if (!signed(slot)) fresh[slot] = looked.groups[slot] ?? [];
  for (const slot of open.slots) {
    if (others.slate.includes(slot)) fresh[slot] = [...new Set([...(fresh[slot] ?? []), ...(others.groups[slot] ?? [])])];
  }
  let replaced = [...open.slots];
  let next = [...new Set([...pending.filter((slot) => !open.slots.has(slot) || slot in fresh), ...Object.keys(fresh)])];

  if (!slateNamesAPerson(next)) {
    // Everyone found has approved: the step still waits for a decision, so they are asked again.
    let found = { slate: looked.slate.filter((slot) => approved.has(slot)), groups: looked.groups };
    if (!slateNamesAPerson(found.slate) && cfg.onEmptyApprovers === 'fallback') {
      found = await slateOf(declared.fallback.filter((entry) => !crossing.has(entry)).map(({ spec }) => spec));
    }
    if (!slateNamesAPerson(found.slate)) {
      const administrators = await deps.holders.organizationAdministrators(org);
      if ('failure' in administrators) throw new Error(`the organization's administrators could not be read: ${administrators.failure}`);
      found = await slateOf(
        administrators.ids.map((value) => ({ type: 'user', value, group: ADMIN_RESCUE_GROUP })), false,
      );
    }
    if (slateNamesAPerson(found.slate)) {
      // The slot an entry naming another organization left is no part of this look-up: it stays beside them.
      const addressed = pending.flatMap((slot) => {
        const position = addressedPosition(slot);
        return position === undefined ? [] : [{ request: raw, position, slot }];
      });
      const stay = [...await deps.holders.positionSlotsLeftElsewhere(String(org), addressed)].map(({ slot }) => slot);
      replaced = pending.filter((slot) => !stay.includes(slot));
      next = [...stay, ...found.slate.filter((slot) => !stay.includes(slot))];
      fresh = Object.fromEntries(found.slate.map((slot) => [slot, found.groups[slot] ?? []]));
    }
  }

  const added = next.filter((slot) => !pending.includes(slot));
  if (!added.length && next.length === pending.length) return unchanged;
  replaceSlots(stamped as SlotSnapshot, replaced, fresh, approved);
  const kept = Object.fromEntries(Object.entries(origins ?? {}).filter(([slot]) => !replaced.includes(slot)));
  const labels = { ...cfg[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY], ...newLabels };
  const slotOrigins = approverOriginsOnSlate({ ...kept, ...newOrigins }, next);
  stamped[APPROVER_ORIGINS_SNAPSHOT_KEY] = slotOrigins;
  stamped[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY] = originLabelsFor(labels, slotOrigins);
  return { next, added, nodeConfig: stamped };
}

/** Look one request up again and write what changed. Answers whether its slate did. */
async function reresolve(deps: ReresolutionDeps, listed: any): Promise<boolean> {
  const { engine } = deps.transitions;
  const context = deps.systemContext;
  for (let attempt = 1; ; attempt++) {
    const [raw] = await engine.find('sys_approval_request', { where: { id: listed.id, status: 'pending' }, limit: 1, context }) ?? [];
    if (!raw) return false;
    const { next, added, nodeConfig } = await lookUpAgain(deps, raw);
    const before = pendingSlateOf(raw);
    const changed = added.length > 0 || next.length !== before.length;
    const at = deps.now().toISOString();
    try {
      await claimTransition(deps.transitions, raw, {
        node_config_json: JSON.stringify(nodeConfig),
        ...(changed ? {
          pending_approvers: next.join(','), pending_approver_labels: await deps.display.slateLabels(next), updated_at: at,
        } : {}),
      });
    } catch (err) {
      if (err instanceof LostTransitionClaim && attempt < CLAIM_ATTEMPTS) continue;
      throw err;
    }
    if (!changed) return false;
    const org: string | null = raw.organization_id ?? null;
    await deps.syncMovedSlate(raw.id, org, at);
    await engine.insert('sys_approval_action', await deps.display.actionRow(raw, {
      id: uid('aact'), request_id: raw.id, organization_id: org,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'comment',
      actor_id: null, comment: COMMENT, created_at: at,
    }), { context });
    for (const approver of added.filter((slot) => !slot.includes(':'))) {
      await deps.notifier.notify({
        topic: 'approval.requested', organizationId: org, audience: [approver],
        source: { object: 'sys_approval_request', id: raw.id },
        dedupKey: `approval-requested-${raw.id}-${approver}`,
        about: { object: String(raw.object_name), recordId: String(raw.record_id) },
        text: (subject) => approvalNotificationText({
          title: 'approvalRequestedTitle', body: 'approvalRequestedBody', params: subject,
        }),
      });
    }
    await deps.notifier.clearActNoticesOfLeavers(raw.id, before, next);
    return true;
  }
}

/**
 * Look up again every pending step of `organizationId` (of every organization
 * when omitted) whose approvers were found while fewer than two companies
 * counted there. A read of the list itself that fails throws.
 */
export async function reresolvePositionSteps(deps: ReresolutionDeps, organizationId?: string): Promise<ReresolutionReport> {
  const { engine, logger } = deps.transitions;
  const report: ReresolutionReport = { resolved: 0, changed: 0, failed: 0 };
  if (organizationId !== undefined && !await deps.holders.companyLevels(organizationId)) return report;
  const several = new Map<string, boolean>();
  const listed: any[] = [];
  const walk = keysetWalk<Record<string, any>>(
    (page) => engine.find('sys_approval_request', {
      ...page, fields: ['id', 'organization_id', 'node_config_json'], context: deps.systemContext,
    }),
    { where: { status: 'pending', ...(organizationId !== undefined ? { organization_id: organizationId } : {}) }, pageSize: 500 },
  );
  try {
    for await (const rows of walk.pages()) {
      for (const row of rows) {
        const cfg = parseJson<any>(row.node_config_json, null);
        if (row.organization_id && cfg && !cfg[BY_COMPANY_SNAPSHOT_KEY] && namesPosition(cfg)) {
          listed.push({ id: row.id, organization_id: String(row.organization_id) });
        }
      }
    }
  } catch (err) {
    if (isObjectAbsentError(err, 'sys_approval_request')) return report;
    throw err;
  }
  for (const request of listed) {
    const org = request.organization_id;
    if (!several.has(org)) several.set(org, !!await deps.holders.companyLevels(org));
    if (!several.get(org)) continue;
    try {
      if (await reresolve(deps, request)) report.changed++;
      report.resolved++;
    } catch (err: any) {
      report.failed++;
      logger?.error?.(
        '[approvals] the approvers of a pending step could not be looked up again by the company of its record. It keeps '
        + 'the approvers found before the organization had several companies, who can still read and decide it. It is '
        + 'tried again when a company is added or moved, and at the next start; an administrator can reassign it now.',
        err instanceof Error ? err : undefined,
        { request: String(request.id), organizationId: org, error: err?.message ?? String(err) },
      );
    }
  }
  return report;
}

/** The engine seam the hook is registered at. */
interface HookEngine {
  registerHook(event: string, handler: (ctx: any) => Promise<void>, options: { object: string; packageId: string; priority: number }): void;
}

/**
 * [ADR-0117 D6, the note of 2026-12-27] A business unit was added, became
 * another kind or moved: where several companies count in its organization now,
 * the pending position steps opened before are looked up again, inside the
 * write.
 *
 * A failure here never fails the write of the unit: a request that could not be
 * looked up is reported there, and one that stops the whole pass here.
 */
export function bindCompanyStructureHook(engine: HookEngine, lookUpAgain: PositionStepSource, logger?: TransitionHost['logger']): void {
  const moved = async (ctx: any) => {
    const { previous } = ctx ?? {};
    const unit = ctx?.result && typeof ctx.result === 'object' ? ctx.result : ctx?.input?.data;
    const changed = (column: string) => (previous?.[column] ?? null) !== (unit?.[column] ?? null);
    if (!changed('kind') && !changed('parent_business_unit_id')) return;
    const organization = unit?.organization_id ?? previous?.organization_id;
    try {
      await lookUpAgain(organization ? String(organization) : undefined);
    } catch (err: any) {
      logger?.error?.(
        '[approvals] the pending approval steps could not be looked up by company after a business unit changed. Each '
        + 'keeps the approvers it has. It is tried again when a company is added or moved, and at the next start.',
        err instanceof Error ? err : undefined,
        { businessUnit: unit?.id ?? previous?.id, organizationId: organization ?? null, error: err?.message ?? String(err) },
      );
    }
  };
  for (const event of ['afterInsert', 'afterUpdate']) {
    engine.registerHook(event, moved, { object: 'sys_business_unit', packageId: APPROVALS_HOOK_PACKAGE, priority: 200 });
  }
}
