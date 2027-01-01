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
 * them, and counts for whoever handed it on too: that person is not asked
 * again. So does a slot any other approver of the step names. A `position:<p>`
 * slot on a slate names the position and no person: the doors read it by the
 * record's company (`ApproverHolders.positionSlotsOpenTo`), so it is left as it
 * is. After an escalation that handed the step to a position, every slot came
 * from that position, and it is the one looked up.
 *
 * ## Which entry asked someone
 *
 * The request says so, by a recorded origin or by the group the slot counts
 * for, and where it stores neither, a step of positions alone says it. A person
 * who has left the position since is then looked up with the others. Failing
 * all three, it is a position they hold today. A slot that counts for several
 * groups is asked about for each of them, and stays for those of other entries.
 * Someone none of this places, and whom no other entry names today, keeps the
 * slot: that is said at `warn`, and the request is not marked as looked up, so
 * the next pass tries again.
 *
 * That pass reads what this one stored, so nothing stored here may answer for
 * somebody who was not placed. While there is one, the origins stay as the
 * request stored them, none where it had none: a map says of everyone who is
 * not in it that another entry asked them. And a `position:<p>` address on the
 * slate does not say that `<p>` asked nobody, because a pass that finds nobody
 * leaves that address too.
 *
 * An entry that names another organization (ADR-0105 D9, retired: only a request
 * opened before has one) is not looked up: the companies of this one say nothing
 * of it, and the look-up it was opened with is gone. Whom it asked stays, and so does the slot it
 * left. Where the step names the same position in both organizations, a recorded
 * origin does not say which entry asked, so whoever holds it in this one is
 * looked up and everyone else stays.
 *
 * A position nobody holds for the record leaves its address, as in a step that
 * opens with these companies. Where everyone else has answered and the
 * `behavior` needs that slot, the step waits on it and nobody is asked again:
 * who has to sign does not depend on who approved first. They are asked again
 * only where the approvals given satisfy the step as it stands now, because an
 * approval has to end it. A slot handed by hand to such a position stays too,
 * and is said at `warn`: nobody is told of it otherwise.
 *
 * A step whose entries lead to no person at all goes to its
 * `fallbackApprovers` where it declares `onEmptyApprovers: 'fallback'`, and to
 * the organization's administrators otherwise. `auto_approve` and `fail` say
 * what becomes of a step as it opens. This one is open and waiting on people,
 * and saving a business unit neither approves a record nor ends a flow run: an
 * administrator decides it. An `expression` in `fallbackApprovers` that was not
 * answered as the step opened is answered now, from the record and the submitted
 * copy. The flow's variables are not stored, so one that reads them names nobody.
 *
 * The entries of `fallbackApprovers` are answered one by one. One that cannot be
 * answered as it is written (an `expression` that cannot be evaluated, say) names
 * nobody and is said at `warn`, and the others are asked. A step that opens is
 * refused by the same entry. A read that failed is no answer to any of them: see
 * below.
 *
 * ## What a failure does
 *
 * One request that cannot be looked up again (a read that failed) keeps its
 * slate, is reported at `error`, and is tried again ({@link TRIED_AGAIN} says
 * when). The others go on: a read they share (the companies, the units at the
 * top) is kept for the pass once it answers, and asked again where it failed.
 */

import { collectCelRootIdentifiers } from '@objectstack/formula';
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
import { slotsName } from './actors.js';
import { BY_COMPANY_SNAPSHOT_KEY, groupedBy, subjectOfRequest, type ApproverCompanyLevels } from './approver-company-levels.js';
import { ADMIN_RESCUE_GROUP } from './approver-directory.js';
import { approvalsAskedAfter, APPROVALS_ASKED_SNAPSHOT_KEY, fillPlaces, openPlacesOf, STAND_INS_SNAPSHOT_KEY } from './excluded-places.js';
import { excludedUserIdsOf, slotsOfUsers } from './excluded-users.js';
import { openGroupsOf, replaceSlots, type ApproverGroups, type SlotSnapshot } from './approver-groups.js';
import type { ApproverHolders } from './approver-holders.js';
import { UnanswerableApproverError, type ApproverResolver } from './approver-resolver.js';
import { stepApproversOf, type StepApprover } from './cross-organization-slots.js';
import { uid } from './ids.js';
import { parseJson } from './parse-json.js';
import { CLAIM_ATTEMPTS, claimTransition, LostTransitionClaim, type TransitionHost } from './request-transition.js';
import { HANDING_ON_SNAPSHOT_KEY, handingOnOf } from './named-approvers.js';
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
  /** Whether `approved` satisfy the step's `behavior` over `slots`, counted by the groups of its snapshot. */
  isSatisfied(cfg: any, slots: string[], approved: Set<string>): boolean;
  /** List the slate a request has now in the approver index. */
  syncMovedSlate(requestId: string, organizationId: string | null, now: string): Promise<void>;
  now(): Date;
}

/** What one pass did: the requests looked up again, how many changed, how many could not be looked up, or not in full. */
export interface ReresolutionReport {
  resolved: number;
  changed: number;
  failed: number;
}

/** One service's pass over the pending steps of an organization, or of every one. */
export type PositionStepSource = (organizationId?: string) => Promise<ReresolutionReport>;

const COMMENT = 'The organization has more than one company now, so the approvers of a position on this step were '
  + 'looked up again by the company of the record.';

/** Added to it where the people the record's fields keep out leave a place that nobody can take. */
const PLACE_OPEN = ' The step asks for more approvals than the people left on it can give.';

/** When a request that was not looked up, or not in full, is looked up next: what {@link bindCompanyStructureHook} hears, and the start. */
const TRIED_AGAIN = 'It is tried again at the next start, and when a company is added, a unit becomes a company or stops being '
  + 'one, or a unit moves';

/** What the timeline entry of an escalation says where it found nobody to hand the step to. */
export const ESCALATION_NOT_APPLIED = ' — not applied: ';

/** Whether a step's configuration can have put a position's holders on a slate. */
function namesPosition(cfg: any): boolean {
  const listed = [...(cfg?.approvers ?? []), ...(cfg?.fallbackApprovers ?? [])];
  return listed.some((spec: any) => spec?.type === 'position' || spec?.resolveAs === 'position')
    || (cfg?.escalation?.action === 'reassign' && !!cfg.escalation.escalateTo);
}

interface NewSlate {
  readonly next: string[];
  readonly added: string[];
  /** The people on the slate changed, or the groups one of them counts for. */
  readonly changed: boolean;
  readonly nodeConfig: Record<string, unknown>;
  /** Who keeps a slot the request does not say the origin of: it is not marked as looked up. */
  readonly unplaced: string[];
  /** The positions somebody handed a slot to by hand and that nobody holds for the record: it waits on nobody. */
  readonly unheld: string[];
}

/** Whom a list of approvers names now, with the groups each counts for; `takenOff` has those of the people the record's fields keep out. */
interface LookedUp {
  slate: string[];
  groups: Record<string, string[]>;
  takenOff: Record<string, string[]>;
}

/** The slots of a step by where they came from. */
interface Placed {
  /** The position entries that asked `slots`, less those whose address is on the slate. */
  readonly specs: Set<StepApprover>;
  readonly slots: Set<string>;
  /** Of these, the groups that no position entry is known to have asked them for: they keep the slot for those. */
  readonly keeps: ApproverGroups;
  /** Those that a position entry may have asked, or another one. */
  readonly doubt: Set<string>;
  /** Those that no entry of the list can have asked. */
  readonly strange: Set<string>;
}
const nothingPlaced = (): Placed => ({ specs: new Set(), slots: new Set(), keeps: {}, doubt: new Set(), strange: new Set() });

/** The slate of `raw` with its position slots looked up by company; `next` equals the old one where nothing moves. */
async function lookUpAgain(deps: ReresolutionDeps, raw: any, levels: ApproverCompanyLevels): Promise<NewSlate> {
  const { engine } = deps.transitions;
  const context = deps.systemContext;
  const cfg = parseJson<any>(raw.node_config_json, {});
  const org: string | null = raw.organization_id ?? null;
  const pending = pendingSlateOf(raw);
  const stamped = { ...cfg, [BY_COMPANY_SNAPSHOT_KEY]: true };

  const acts: any[] = await engine.find('sys_approval_action', {
    where: { request_id: raw.id, action: { $in: ['approve', 'reassign', 'escalate'] } },
    fields: ['id', 'action', 'acted_as', 'reassign_from', 'reassign_to', 'comment', 'created_at'],
    orderBy: [{ field: 'created_at', order: 'asc' }], limit: 1000, context,
  }) ?? [];
  const approved = new Set(acts.filter((a) => a.action === 'approve').map((a) => String(a.acted_as ?? '')).filter(Boolean));
  const escalateTo = cfg.escalation?.action === 'reassign' ? String(cfg.escalation.escalateTo ?? '').trim() : '';
  const escalatedAt = escalateTo
    ? acts.findIndex((a) => a.action === 'escalate' && !String(a.comment ?? '').includes(ESCALATION_NOT_APPLIED)) : -1;
  // An escalation takes the slots handed on before it with all the others.
  const handOffs = acts.slice(escalatedAt + 1).filter((a) => a.action === 'reassign');
  const byHand = new Set(handOffs.map((a) => String(a.reassign_to ?? '')));
  const handedPositions = pending.filter((slot) => byHand.has(slot) && addressedPosition(slot) !== undefined);
  const unheld: string[] = [];
  for (const slot of handedPositions) {
    const asked = { ...subjectOfRequest(raw), record: parseJson(raw.payload_json, undefined), levels: Promise.resolve(levels) };
    if (!(await deps.holders.expandPositionUsers(addressedPosition(slot)!, org, asked)).length) unheld.push(slot);
  }
  const unchanged: NewSlate = { next: pending, added: [], changed: false, nodeConfig: stamped, unplaced: [], unheld };
  const handedBy = groupedBy(handOffs, (a) => String(a.reassign_from ?? ''));
  /** Everyone who got a slot `slot` handed on, and whoever they handed it on to. */
  const receiversOf = (slot: string): string[] => {
    const reached = new Set([slot]);
    for (const at of reached) for (const a of handedBy.get(at) ?? []) reached.add(String(a.reassign_to ?? ''));
    return [...reached].filter((at) => at && at !== slot);
  };

  const declared = stepApproversOf(cfg);
  const entries = [...declared.approvers, ...declared.fallback];
  const named = [...entries, ...(cfg.fallbackApprovers ?? [])].flatMap((entry) => entry?.organization ?? []);
  const elsewhere = org ? await deps.holders.organizationsElsewhere(org, named) : new Set<string>();
  const crossing = new Set(entries.filter(({ organization }) => organization && elsewhere.has(organization)));
  /** The positions named in another organization, and those named in this one. */
  const there = new Set([...crossing].flatMap(({ position }) => position ?? []));
  const here = new Set(entries.flatMap((entry) => (crossing.has(entry) ? [] : entry.position ?? [])));

  const origins = cfg[APPROVER_ORIGINS_SNAPSHOT_KEY] as Record<string, string[]> | undefined;
  // [#46497] Who stands in for somebody taken off the step was asked by no entry of it: they stay, as a slot handed on does.
  const standIns = new Set<string>(Array.isArray(cfg[STAND_INS_SNAPSHOT_KEY]) ? cfg[STAND_INS_SNAPSHOT_KEY] : []);
  const people = pending.filter((slot) => !slot.includes(':') && !byHand.has(slot) && !standIns.has(slot));
  // An escalation that names a person asks that person, and a step that opened on the administrators asked no holder.
  // [#47665] One that waits for them to hand it on, and not to decide it, is looked up: who the step names now decides it.
  const handingOn = escalatedAt < 0 ? handingOnOf(raw) : [];
  const waitsToBeHandedOn = handingOn.length > 0 && handingOn.length === pending.length;
  if (waitsToBeHandedOn) {
    // Asked below, once the look-up is ready.
  } else if (escalatedAt < 0 ? !people.length || cfg.__resolvedFrom?.['admin_rescue:reason'] : people.every((slot) => slot === escalateTo)) {
    return unchanged;
  }

  const [stored] = await engine.find(raw.object_name, { where: { id: raw.record_id }, limit: 1, context }) ?? [];
  const record = stored ?? parseJson(raw.payload_json, undefined);
  const now = deps.now().getTime();
  const callerPackageId = await deps.packageOf(raw);
  const excluded = await slotsOfUsers({ engine, systemContext: context }, excludedUserIdsOf(raw));
  const submitter = (await deps.actors.excludedSubmitterSlots(cfg, raw.submitter_id)).filter((slot) => !slotsName(excluded, slot));
  const newOrigins: Record<string, string[]> = {};
  const newLabels: Record<string, string | null> = {};
  const subject = { ...subjectOfRequest(raw), record, levels: Promise.resolve(levels) };
  /** Everyone `approvers` name now, a position by the record's company; `takenOff`, the places of those the record's fields keep out. */
  const slateOf = async (approvers: readonly unknown[], slotsFollowDelegation = cfg.namedApproversOnly !== true) => {
    const groups: Record<string, string[]> = {};
    const slate = await deps.resolver.expandApprovers({ approvers }, record, org, {
      now, groups, origins: newOrigins, originLabels: newLabels, callerPackageId, slotsFollowDelegation, subject,
      exprCtx: { trigger: parseJson(raw.payload_json, null) },
    });
    for (const slot of submitter) delete groups[slot];
    const takenOff: Record<string, string[]> = {};
    for (const slot of slate) {
      if (!slotsName(excluded, slot) || submitter.includes(slot)) continue;
      takenOff[slot] = groups[slot] ?? [];
      delete groups[slot];
    }
    return { slate: [...new Set(slate)].filter((slot) => !submitter.includes(slot) && !(slot in takenOff)), groups, takenOff };
  };

  /** {@link slateOf} of `approvers` one by one: one that cannot be answered as it is written names nobody. A failed read throws. */
  const slateOfAnswerable = async (approvers: readonly Record<string, any>[]) => {
    const all: LookedUp = { slate: [], groups: {}, takenOff: {} };
    for (const approver of approvers) {
      try {
        const found = await slateOf([approver]);
        all.slate = [...new Set([...all.slate, ...found.slate])];
        for (const part of ['groups', 'takenOff'] as const) {
          for (const [slot, of] of Object.entries(found[part])) all[part][slot] = [...new Set([...(all[part][slot] ?? []), ...of])];
        }
      } catch (err) {
        if (!(err instanceof UnanswerableApproverError)) throw err;
        deps.transitions.logger?.warn?.(
          '[approvals] an entry of the fallbackApprovers of a pending step cannot be answered as it is written, so it names '
          + 'nobody. The other entries are asked, and the organization\'s administrators where those lead to nobody. Correct it '
          + 'in the flow for the steps that open from now on; an administrator can reassign this request.',
          { request: String(raw.id), organizationId: org, approver: { type: approver.type, value: approver.value }, error: err.message },
        );
      }
    }
    return all;
  };

  if (waitsToBeHandedOn) {
    const ofThisOne = (list: readonly StepApprover[]) => list.filter((entry) => !crossing.has(entry)).map(({ spec }) => spec);
    let found: LookedUp = await slateOf(ofThisOne(declared.approvers));
    if (!slateNamesAPerson(found.slate) && cfg.onEmptyApprovers === 'fallback') found = await slateOfAnswerable(ofThisOne(declared.fallback));
    if (!slateNamesAPerson(found.slate)) return unchanged;
    const nodeConfig: Record<string, any> = structuredClone(stamped);
    replaceSlots(nodeConfig, handingOn, found.groups, approved);
    const asked = approvalsAskedAfter(
      cfg, { ...nodeConfig.__approverGroups, ...found.takenOff }, Object.keys(found.takenOff), { kept: cfg[APPROVALS_ASKED_SNAPSHOT_KEY] },
    );
    if (asked) nodeConfig[APPROVALS_ASKED_SNAPSHOT_KEY] = asked;
    // A place the people found cannot fill goes on waiting for somebody to be named.
    const open = asked && openPlacesOf(nodeConfig);
    const stay = open ? handingOn.filter((slot) => !found.slate.includes(slot)) : [];
    if (open) fillPlaces(nodeConfig, open, stay);
    nodeConfig[HANDING_ON_SNAPSHOT_KEY] = stay;
    nodeConfig[STAND_INS_SNAPSHOT_KEY] = stay;
    const next = [...found.slate, ...stay];
    const slotOrigins = approverOriginsOnSlate(newOrigins, next);
    nodeConfig[APPROVER_ORIGINS_SNAPSHOT_KEY] = slotOrigins;
    nodeConfig[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY] = originLabelsFor(newLabels, slotOrigins);
    // An administrator the step names now decides it: that is news to them.
    return { next, added: found.slate, changed: true, nodeConfig, unplaced: [], unheld };
  }

  const refOf = ({ spec }: StepApprover): string => approverOriginRef(String(spec.type), spec.value);
  /** Its position is on the slate as an address, for its group: that slot already goes to whoever the record's company leads to. */
  const hasAddress = (entry: StepApprover): boolean =>
    pending.includes(refOf(entry)) && !byHand.has(refOf(entry)) && !there.has(entry.position!)
    && (!cfg.__approverGroups || openGroupsOf(cfg, refOf(entry)).includes(entry.spec.group));
  const holding = new Map<string, Promise<string[]>>();
  const holds = (position: string, slot: string): Promise<boolean> => {
    if (!holding.has(position)) holding.set(position, deps.holders.expandPositionUsers(position, org));
    return holding.get(position)!.then((holders) => holders.includes(slot));
  };
  /**
   * The position entries of `list` the slot came from, for `group` where it
   * counts for one: none where another entry asked, or why that is not known.
   * `opened` says that the step is known to have opened on this list.
   */
  const cameFrom = async (
    list: readonly StepApprover[], slot: string, group: string | undefined, opened: boolean,
  ): Promise<StepApprover[] | 'doubt' | 'strange'> => {
    const possible = list.filter((entry) => {
      if (group !== undefined && entry.spec.group !== group) return false;
      return !origins || !entry.recordsOrigin || !(entry.position || entry.spec.type === 'queue') || !!origins[slot]?.includes(refOf(entry));
    });
    if (!possible.length) return 'strange';
    // An entry for another organization that is known to have asked them keeps them.
    const kept = possible.some((entry) => crossing.has(entry) && entry.recordsOrigin && origins && entry.position && !here.has(entry.position));
    const positions = kept ? [] : possible.filter((entry) => entry.position && !crossing.has(entry));
    if (!positions.length) return [];
    const told = positions.filter((entry) => !there.has(entry.position!) && origins?.[slot]?.includes(refOf(entry)));
    if (told.length) return told;
    const only = opened && positions.length === possible.length;
    if (only && positions.length === 1) return positions;
    const held: StepApprover[] = [];
    for (const entry of positions) if (await holds(entry.position!, slot)) held.push(entry);
    return held.length ? held : only ? positions : 'doubt';
  };
  const placeIn = async (list: readonly StepApprover[], opened: boolean): Promise<Placed> => {
    const placed = nothingPlaced();
    for (const slot of people) {
      const groups = openGroupsOf(cfg, slot);
      for (const group of groups.length ? groups : [undefined]) {
        const from = await cameFrom(list, slot, group, opened);
        if (typeof from === 'string') placed[from].add(slot);
        if (typeof from === 'string' || !from.length) {
          if (group !== undefined) (placed.keeps[slot] ??= []).push(group);
          continue;
        }
        placed.slots.add(slot);
        for (const entry of from) if (!hasAddress(entry)) placed.specs.add(entry);
      }
    }
    return placed;
  };

  let step: readonly StepApprover[] = [];
  let open = nothingPlaced();
  let onFallback = false;
  if (escalatedAt >= 0) {
    const held = [...new Set(people.flatMap((slot) => openGroupsOf(cfg, slot)))];
    step = (held.length ? held : ['#0']).map((group) => ({
      spec: { type: 'position', value: escalateTo, group }, position: escalateTo, recordsOrigin: false,
    }));
    open = { ...open, specs: new Set(step), slots: new Set(people) };
  } else {
    // Which list the step opened on: a fallback says so where it resolved a value, and `approvers` where they name somebody.
    let lists = cfg.onEmptyApprovers === 'fallback' ? [declared.approvers, declared.fallback] : [declared.approvers];
    if (Object.keys(cfg.__resolvedFrom ?? {}).some((key) => key.startsWith('fallback:'))) lists = [declared.fallback];
    else if (lists.length > 1 && !origins) {
      const { slate } = await slateOf(declared.approvers.filter((entry) => !entry.position && !crossing.has(entry)).map(({ spec }) => spec));
      if (people.some((slot) => slate.includes(slot))) lists = [declared.approvers];
    }
    // It did not open on a list that has no entry of a group somebody's slot counts for.
    lists = lists.filter((list) => people.every((slot) => {
      const groups = openGroupsOf(cfg, slot);
      return !groups.length || list.some(({ spec }) => groups.includes(spec.group));
    }));
    let strange = people;
    for (const list of lists) {
      const placed = await placeIn(list, lists.length === 1);
      step = [...step, ...list];
      if (placed.slots.size) {
        open = await placeIn(list, true);
        strange = [...open.strange];
        onFallback = list === declared.fallback;
        break;
      }
      for (const slot of placed.doubt) open.doubt.add(slot);
      strange = strange.filter((slot) => placed.strange.has(slot));
    }
    for (const slot of strange) open.doubt.add(slot);
  }
  if (!open.slots.size && !open.doubt.size) return unchanged;

  const looked = await slateOf([...open.specs].map(({ spec }) => spec));
  let othersNow: ReturnType<typeof slateOf> | undefined;
  const slateOfOthers = () => (
    othersNow ??= slateOf(step.filter((entry) => !open.specs.has(entry) && !crossing.has(entry)).map(({ spec }) => spec)));
  const others: { slate: string[]; groups: Record<string, string[]> } = [...open.slots, ...open.doubt].every((slot) => looked.slate.includes(slot))
    ? { slate: [], groups: {} }
    : await slateOfOthers();
  const unplaced = [...open.doubt].filter((slot) => !looked.slate.includes(slot) && !others.slate.includes(slot));
  if (unplaced.length) delete stamped[BY_COMPANY_SNAPSHOT_KEY];

  /** The new slots with the groups they count for. */
  let fresh: Record<string, string[]> = {};
  /**
   * They approved, or handed their slot on, for every group they are found for
   * now. A slot being looked up is not decided yet, whatever its person
   * approved before.
   */
  const signed = (slot: string): boolean => {
    const groupsOf: Record<string, string[]> | undefined = cfg.__approverGroups;
    const receivers = receiversOf(slot);
    const asked = open.slots.has(slot);
    if (!groupsOf) return receivers.length > 0 || (approved.has(slot) && !asked);
    const waiting = asked ? openGroupsOf(cfg, slot) : [];
    const groups = new Set([
      ...(approved.has(slot) ? groupsOf[slot] ?? [] : []).filter((group) => !waiting.includes(group)),
      ...receivers.flatMap((by) => [...(groupsOf[by] ?? []), ...openGroupsOf(cfg, by)]),
    ]);
    return (looked.groups[slot] ?? []).every((group) => groups.has(group));
  };
  for (const slot of looked.slate) if (!signed(slot)) fresh[slot] = looked.groups[slot] ?? [];
  for (const slot of open.slots) {
    if (slot in open.keeps || others.slate.includes(slot)) {
      fresh[slot] = [...new Set([...(fresh[slot] ?? []), ...(open.keeps[slot] ?? []), ...(others.groups[slot] ?? [])])];
    }
  }
  // [#47665] An administrator who stood in for a place and is named for one now decides the one they are named for: the other
  // is filled again below. On such a step one person never holds a place to decide and one to hand on.
  const namedNow = handingOn.filter((slot) => slot in fresh);
  for (const slot of namedNow) standIns.delete(slot);
  let replaced = [...open.slots, ...namedNow];
  let next = [...new Set([...pending.filter((slot) => !open.slots.has(slot) || slot in fresh), ...Object.keys(fresh)])];

  /** The request's snapshot with the new slots in the place of those looked up. */
  const withNewSlots = () => {
    const snapshot = structuredClone(stamped);
    replaceSlots(snapshot, replaced, fresh, approved);
    return snapshot;
  };
  /**
   * The step waits on a slot that names no person, as one that opened with
   * these companies does once everybody it asks has answered: who approved
   * before does not change who has to sign. Where its entries lead to nobody at
   * all it does not wait, it follows the rule for that.
   */
  const waitsOnPosition = async (): Promise<boolean> => {
    if (!next.length) return false;
    const named = [...looked.slate, ...(await slateOfOthers()).slate];
    if (!slateNamesAPerson(named)) return false;
    const left = withNewSlots();
    return !deps.isSatisfied(left, left.__approverGroups ? Object.keys(left.__approverGroups) : [...new Set([...named, ...next])], approved);
  };
  /**
   * Whom the step's `onEmptyApprovers` names where nobody is left: its
   * fallback, else the organization's administrators. `emptied` is a fallback
   * that named only people the record's fields keep out; `pastFallback` asks
   * the administrators alone.
   */
  const slateInstead = async (pastFallback = false): Promise<LookedUp & { from: 'fallback' | 'administrators'; emptied?: LookedUp }> => {
    let emptied: LookedUp | undefined;
    if (cfg.onEmptyApprovers === 'fallback' && !pastFallback) {
      // An expression the step did not answer as it opened; one that reads flow variables cannot be, no request stores them.
      const unanswered = (cfg.fallbackApprovers ?? []).flatMap((spec: any, at: number) => {
        if (spec?.type !== 'expression' || elsewhere.has(spec.organization) || cfg.__resolvedFrom?.[`fallback:expression#${at}`]) return [];
        const read = collectCelRootIdentifiers(String(spec.value ?? ''));
        return read.ok && read.roots.includes('vars') ? [] : [{ ...spec, group: spec.group || `#${at}` }];
      });
      const fallback = await slateOfAnswerable([...declared.fallback.filter((entry) => !crossing.has(entry)).map(({ spec }) => spec), ...unanswered]);
      if (slateNamesAPerson(fallback.slate)) return { ...fallback, from: 'fallback' };
      if (Object.keys(fallback.takenOff).length) emptied = fallback;
    }
    const administrators = await deps.holders.organizationAdministrators(org);
    if ('failure' in administrators) throw new Error(`the organization's administrators could not be read: ${administrators.failure}`);
    const found = await slateOf(
      administrators.ids.map((value) => ({ type: 'user', value, group: ADMIN_RESCUE_GROUP })), false,
    );
    return { ...found, from: 'administrators', emptied };
  };
  // [#46497] The places the step had with the people its record's fields keep out, and what it goes on asking.
  let asked = approvalsAskedAfter(
    cfg, { ...withNewSlots().__approverGroups as ApproverGroups | undefined, ...looked.takenOff }, Object.keys(looked.takenOff),
    { kept: cfg[APPROVALS_ASKED_SNAPSHOT_KEY] },
  );
  let replacedByOthers = false;
  /** Which list the whole slate was replaced from, where the step's own entries lead to nobody. */
  let insteadFrom: 'fallback' | 'administrators' | undefined;
  /** The open places are the fallback's own: they go to the administrators, not to the others of the fallback. */
  let shortOnFallback = onFallback;
  // A slot handed by hand to a position that has holders for the record is open: the step waits on them.
  if (!slateNamesAPerson(next) && handedPositions.length === unheld.length && !await waitsOnPosition()) {
    // Everyone found has approved, or whoever got their slot has, and nothing is open: they are asked again.
    const again: Record<string, string[]> = {};
    for (const slot of looked.slate) {
      for (const by of [slot, ...receiversOf(slot)]) {
        if (approved.has(by)) again[by] = [...new Set([...(again[by] ?? []), ...(looked.groups[slot] ?? [])])];
      }
    }
    let found: { slate: string[]; groups: Record<string, string[]> } = { slate: Object.keys(again), groups: again };
    let instead: Awaited<ReturnType<typeof slateInstead>> | undefined;
    if (!slateNamesAPerson(found.slate)) found = instead = await slateInstead();
    if (slateNamesAPerson(found.slate)) {
      // The slot an entry naming another organization left is no part of this look-up, and one handed on by hand stays: both beside them.
      const addressed = pending.flatMap((slot) => {
        const position = addressedPosition(slot);
        return position === undefined ? [] : [{ request: raw, position, slot }];
      });
      const left = [...await deps.holders.positionSlotsLeftElsewhere(String(org), addressed)].map(({ slot }) => slot);
      const stay = pending.filter((slot) => left.includes(slot) || byHand.has(slot));
      replaced = pending.filter((slot) => !stay.includes(slot));
      next = [...new Set([...stay, ...found.slate])];
      fresh = Object.fromEntries(found.slate.filter((slot) => !stay.includes(slot)).map((slot) => [slot, found.groups[slot] ?? []]));
      replacedByOthers = true;
      insteadFrom = instead?.from;
      // The slate that would have decided with these people on it is the one counted, as when a step opens.
      const counted = instead?.emptied ?? instead;
      if (!asked && counted) {
        const before = structuredClone(stamped);
        replaceSlots(before, replaced, { ...counted.groups, ...counted.takenOff }, approved);
        asked = approvalsAskedAfter(cfg, before.__approverGroups ?? {}, Object.keys(counted.takenOff), { everyGroup: !!instead!.emptied });
        shortOnFallback = !!asked && instead!.from === 'fallback';
      } else shortOnFallback = false;
    }
  }

  const nodeConfig = withNewSlots();
  if (namedNow.length) nodeConfig[STAND_INS_SNAPSHOT_KEY] = [...standIns];
  /** Administrators of a step left to the approvers it names: they hand it on, and do not decide it. One the step names now decides it. */
  const toHandOn = new Set<string>(handingOn.filter((slot) => !(slot in fresh)));
  if (insteadFrom === 'administrators') for (const slot of Object.keys(fresh)) toHandOn.add(slot);
  if (asked) {
    nodeConfig[APPROVALS_ASKED_SNAPSHOT_KEY] = asked;
    const open = openPlacesOf(nodeConfig);
    if (open) {
      const others = replacedByOthers && !shortOnFallback ? undefined : await slateInstead(shortOnFallback);
      const decides = (slot: string): boolean => cfg.namedApproversOnly === true && next.includes(slot) && !toHandOn.has(slot);
      const instead = others
        ? others.slate.filter((slot) => !slot.includes(':') && !(others.from === 'administrators' && decides(slot))) : Object.keys(fresh);
      if (others?.from === 'administrators') for (const slot of instead) if (!next.includes(slot)) toHandOn.add(slot);
      // Somebody who approved already gives no second approval for the same place.
      const people = instead.filter((slot) => !approved.has(slot));
      fillPlaces(nodeConfig, open, people);
      nodeConfig[STAND_INS_SNAPSHOT_KEY] = [...new Set([...standIns, ...people.filter((slot) => !next.includes(slot))])];
      next = [...new Set([...next, ...people])];
    }
  }
  if (cfg.namedApproversOnly === true) nodeConfig[HANDING_ON_SNAPSHOT_KEY] = next.filter((slot) => toHandOn.has(slot));
  // That is news to them, as being asked is to somebody added.
  const added = next.filter((slot) => !pending.includes(slot) || (handingOn.includes(slot) && !toHandOn.has(slot)));
  const groupsIn = (snapshot: SlotSnapshot) => JSON.stringify(next.map((slot) => openGroupsOf(snapshot, slot).sort()));
  if (!added.length && next.length === pending.length && groupsIn(cfg) === groupsIn(nodeConfig)) return { ...unchanged, unplaced };
  // While somebody is not placed, a later pass reads the origins: they stay as the request stored them (see the header).
  if (origins || !unplaced.length) {
    const kept = Object.fromEntries(Object.entries(origins ?? {}).filter(([slot]) => unplaced.length || !replaced.includes(slot)));
    const slotOrigins = approverOriginsOnSlate({ ...newOrigins, ...kept }, next);
    nodeConfig[APPROVER_ORIGINS_SNAPSHOT_KEY] = slotOrigins;
    nodeConfig[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY] = originLabelsFor({ ...cfg[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY], ...newLabels }, slotOrigins);
  }
  return { next, added, changed: true, nodeConfig, unplaced, unheld };
}

/** Look one request up again and write what changed: whether its slate did, and which of its slots are said at `warn`. */
async function reresolve(
  deps: ReresolutionDeps, listed: any, levels: ApproverCompanyLevels,
): Promise<Pick<NewSlate, 'changed' | 'unplaced' | 'unheld'>> {
  const { engine } = deps.transitions;
  const context = deps.systemContext;
  for (let attempt = 1; ; attempt++) {
    const [raw] = await engine.find('sys_approval_request', { where: { id: listed.id, status: 'pending' }, limit: 1, context }) ?? [];
    if (!raw) return { changed: false, unplaced: [], unheld: [] };
    const { next, added, changed, nodeConfig, unplaced, unheld } = await lookUpAgain(deps, raw, levels);
    if (!changed && unplaced.length) return { changed, unplaced, unheld };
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
    if (!changed) return { changed, unplaced, unheld };
    const org: string | null = raw.organization_id ?? null;
    await deps.syncMovedSlate(raw.id, org, at);
    await engine.insert('sys_approval_action', await deps.display.actionRow(raw, {
      id: uid('aact'), request_id: raw.id, organization_id: org,
      step_name: raw.flow_node_id ?? raw.current_step ?? null, step_index: 0, action: 'comment',
      actor_id: null, comment: COMMENT + (openPlacesOf(nodeConfig) ? PLACE_OPEN : ''), created_at: at,
    }), { context });
    for (const approver of added.filter((slot) => !slot.includes(':'))) {
      const handsOn = !!(nodeConfig[HANDING_ON_SNAPSHOT_KEY] as string[] | undefined)?.includes(approver);
      await deps.notifier.notify({
        topic: 'approval.requested', organizationId: org, audience: [approver],
        source: { object: 'sys_approval_request', id: raw.id },
        dedupKey: `approval-${handsOn ? 'hand-on' : 'requested'}-${raw.id}-${approver}`,
        about: { object: String(raw.object_name), recordId: String(raw.record_id) },
        text: (subject) => approvalNotificationText(handsOn
          ? { title: 'approvalHandOnTitle', body: 'approvalHandOnBody', params: subject }
          : { title: 'approvalRequestedTitle', body: 'approvalRequestedBody', params: subject }),
      });
    }
    await deps.notifier.clearActNoticesOfLeavers(raw.id, pendingSlateOf(raw), next);
    return { changed, unplaced, unheld };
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
  /** The company levels of each organization, read once for the pass. */
  const levelsOf = new Map<string, ApproverCompanyLevels | undefined>();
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
    try {
      if (!levelsOf.has(org)) levelsOf.set(org, await deps.holders.companyLevels(org));
      const levels = levelsOf.get(org);
      if (!levels) continue;
      const { changed, unplaced, unheld } = await reresolve(deps, request, levels);
      if (changed) report.changed++;
      if (unheld.length) {
        logger?.warn?.(
          '[approvals] a slot of a pending step was handed by hand to a position that nobody holds for the company of its '
          + 'record, so it waits on nobody. Give the position to someone there, or have an administrator reassign the slot or decide it.',
          { request: String(request.id), organizationId: org, approvers: unheld },
        );
      }
      if (!unplaced.length) {
        report.resolved++;
        continue;
      }
      report.failed++;
      logger?.warn?.(
        '[approvals] a pending step keeps approvers who could not be looked up again by the company of its record: the '
        + 'request does not say which approver entry asked them, and no entry names them today. They can still read and '
        + `decide it. ${TRIED_AGAIN}; an administrator can reassign their slots now.`,
        { request: String(request.id), organizationId: org, approvers: unplaced },
      );
    } catch (err: any) {
      report.failed++;
      logger?.error?.(
        '[approvals] the approvers of a pending step could not be looked up again by the company of its record. It keeps '
        + 'the approvers found before the organization had several companies, who can still read and decide it. '
        + `${TRIED_AGAIN}; an administrator can reassign it now.`,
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
 * [ADR-0117 D6, the note of 2026-12-27] A company was added, a unit became one
 * or was one, or a unit moved: where several companies count in its organization
 * now, the pending position steps opened before are looked up again, inside the
 * write. A unit that changed its organization asks for both, the one it left and
 * the one it entered. Any other unit that is added or changes its kind looks
 * nothing up, and neither does a unit that is deleted.
 *
 * A failure here is not thrown to the write of the unit: a request that could
 * not be looked up is reported there, and one that stops the whole pass here.
 * Inside a transaction of the caller it can still cost them the write: on
 * PostgreSQL a statement that fails aborts the transaction it ran in.
 */
export function bindCompanyStructureHook(engine: HookEngine, lookUpAgain: PositionStepSource, logger?: TransitionHost['logger']): void {
  const moved = async (ctx: any) => {
    const { previous } = ctx ?? {};
    const unit = ctx?.result && typeof ctx.result === 'object' ? ctx.result : ctx?.input?.data;
    const changed = (column: string) => (previous?.[column] ?? null) !== (unit?.[column] ?? null);
    const company = [previous, unit].some((row) => row?.kind === 'company');
    // A unit that moves can have companies below it. A new one that is no company has none there, unless they were
    // written before it: then the next start, or the next change named here, looks them up.
    if (!(company && changed('kind')) && !(previous && ['parent_business_unit_id', 'organization_id'].some(changed))) return;
    const organizations = new Set<string>([unit?.organization_id, previous?.organization_id].filter(Boolean).map(String));
    for (const organization of organizations.size ? organizations : [undefined]) {
      try {
        await lookUpAgain(organization);
      } catch (err: any) {
        logger?.error?.(
          '[approvals] the pending approval steps could not be looked up by company after a business unit changed. Each '
          + `keeps the approvers it has. ${TRIED_AGAIN}.`,
          err instanceof Error ? err : undefined,
          { businessUnit: unit?.id ?? previous?.id, organizationId: organization ?? null, error: err?.message ?? String(err) },
        );
      }
    }
  };
  for (const event of ['afterInsert', 'afterUpdate']) {
    engine.registerHook(event, moved, { object: 'sys_business_unit', packageId: APPROVALS_HOOK_PACKAGE, priority: 200 });
  }
}
