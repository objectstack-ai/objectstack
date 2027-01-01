// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The enumeration pin for the slot-address equivalence (`approver-address.ts`).
 *
 * The defect family behind it (#21350, #21379) was never one wrong comparison.
 * It was the same comparison — "does this slot address belong to the caller?"
 * — written at several readers, each keying on the bare user id or on one
 * literal spelling, each drifting on its own. So this pin holds two things.
 *
 * 1. THE READERS, by name. Every reader of the equivalence is listed in
 *    `READERS` with the `approver-address.ts` export it must read, and the pin
 *    asserts each named method in `approval-service.ts` reads it. A reader
 *    rewritten to compare a slot on its own (say, `can_act` back to
 *    `pending.includes(uid)`) loses that read and goes red here, besides
 *    turning its own behavioural pin red in `approval-service.test.ts`.
 *
 * 2. NO COMPARISON ELSEWHERE. It parses every non-test `.ts` file under this
 *    package's `src/` except `approver-address.ts` with the TypeScript compiler
 *    and collects every site of a shape that compares a slot address with
 *    something:
 *      - a membership call (`includes`, `indexOf`, `has`, `some`, `find`,
 *        `filter`, …) on a receiver whose text names a pending slate
 *        (`/pending/i` — `pending`, `pendingApprovers`, `pending_approvers`);
 *      - a slot column (`approver`, `acted_as`, `pending_approvers`) set in a
 *        query predicate — an object literal under a `where` / `filter`
 *        property or variable, or an assignment to `where.<column>`;
 *      - a declarative filter row naming a slot column (`field:
 *        'pending_approvers'` under a `filter` in object metadata).
 *    Every collected site must be classified in `SLOT_SITES`, by its enclosing
 *    function and its exact source text. A NEW site — a fresh
 *    `pending.includes(actorId)`, a `where: { acted_as: uid }` — is
 *    unclassified and fails with its location; a classified site that changed
 *    text or disappeared fails too, so the ledger cannot rot. Classifying a
 *    site is a review act: a reader that compares a slot with a CALLER takes
 *    its addresses from `approver-address.ts` and is listed as a `reader`; a
 *    site that compares a slot with another SLOT (a hand-off target, a token's
 *    bound slot) is `slot-vs-slot` with its reason.
 *
 * 3. THE PERSON COLUMN (#21411). `sys_approval_action.actor_id` is a
 *    `sys_user` lookup and holds the PERSON who acted; the slot an action took
 *    is `acted_as`. The two used to be one column, and every slot reader
 *    compared slots against `actor_id`. So every read of `actor_id` in this
 *    package — a property access, or the column in a query predicate — is
 *    classified in `PERSON_SITES` with its count, and the only predicate that
 *    compares it with anything compares it with the caller's USER ID. A slot
 *    reader rewritten back onto `actor_id` (the tally's `a.actor_id`, a probe's
 *    `actor_id: acting`) is unclassified and fails with its location. The rule,
 *    in one line: slots are compared only with `acted_as`, and `actor_id` only
 *    with a caller's user id.
 *
 * 4. NO `role:` SLOT (ADR-0090 D3). `position:<p>` is the one spelling of a
 *    position address: no writer in this package produces a `role:` slot, and
 *    no reader compares one. Two scans over EVERY non-test `.ts` under `src/`,
 *    `approver-address.ts` included:
 *      - THE LITERALS. Every string-like literal — a quoted string, a
 *        no-substitution template, each literal piece of a template — is read
 *        from the syntax tree, so a comment is masked by construction. None
 *        may carry a `role:` prefix: that is a reader's prefix (`'role:'` back
 *        in the equivalence), a compared `` `role:${p}` ``, and a writer's
 *        literal alike. Positive control: the same scan finds the `position:`
 *        prefix in `approver-address.ts`, so it reads the module it guards.
 *      - THE `<type>:<value>` TEMPLATES. The writer the literal scan cannot
 *        see is an interpolated TYPE: `resolveApproverSpec`'s fallback once
 *        wrote `${a.type}:${a.value}`, the AUTHORED spelling, so a flow still
 *        authoring the deprecated `role` approver type opened `role:` slots.
 *        Every template of that shape is classified in `TYPE_VALUE_TEMPLATES`
 *        (new or changed ones fail with their location, as in 2), and none
 *        may interpolate a `<x>.type` property: the fallback's `type` is the
 *        `canonicalApproverType(...)` result, pinned by name.
 *
 * What it does not see: a comparison spelled with none of those shapes (a
 * hand-written loop over a slate with `===`). The shapes are the ones every
 * reader in this file's history has used; a new spelling is caught in review,
 * and the fix is to add its shape here.
 */

import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const EQUIVALENCE_MODULE = 'approver-address.ts';
const SERVICE = 'approval-service.ts';
/** The module `ApprovalService` asks who the caller is (the acting path and the slot test live there). */
const ACTORS = 'approval-service/approval-actors.ts';
/** The module `ApprovalService` asks who an approver slot resolves to (the empty-lookup fallback writer lives there). */
const RESOLVER = 'approval-service/approver-resolver.ts';
/** The module `ApprovalService` asks how a request and its rows read to a reader (the action-row render lives there). */
const DISPLAY = 'approval-service/approval-display.ts';

/**
 * Every reader of the equivalence, and what it reads (an `approver-address.ts`
 * export, or `takenSlot` over one). `file` is the source the method lives in,
 * `approval-service.ts` when absent.
 */
const READERS: ReadonlyArray<{ reader: string; method: string; reads: string; file?: string }> = [
  { reader: 'acting path — may the caller act under a named address', method: 'resolveActor', reads: 'positionAddresses', file: ACTORS },
  { reader: '"My Pending" list filter and the current-approver probe', method: 'approverIndexWhere', reads: 'equivalentApproverAddresses' },
  { reader: 'participant gate — current approver and already acted', method: 'participantProbes', reads: 'actingAddresses' },
  { reader: 'can_act', method: 'attachViewers', reads: 'heldSlot' },
  { reader: 'decision slot test', method: 'takenSlot', reads: 'heldSlot', file: ACTORS },
  { reader: 'decision slot test — approve / reject', method: 'decideNode', reads: 'slotTakenOn' },
  { reader: 'decision slot test — send back', method: 'sendBack', reads: 'slotTakenOn' },
  { reader: 'the slot the four doors above and below take, of those open to the caller', method: 'slotTakenOn', reads: 'takenSlot' },
  { reader: 'the slots open to the caller by the company of the record', method: 'slatesOpenTo', reads: 'heldPositionAt' },
  { reader: 'the requests reached by such a slot', method: 'requestsAt', reads: 'heldPositionAt' },
  { reader: 'decision slot test — reassign', method: 'reassign', reads: 'takenSlot' },
  { reader: 'own-slot test — reassign moves only a slot the named actor holds', method: 'reassign', reads: 'actorAddresses' },
  { reader: 'decision slot test — request info', method: 'requestInfo', reads: 'slotTakenOn' },
  { reader: 'decision slot test — comment', method: 'comment', reads: 'slotTakenOn' },
];

type SiteRole = 'reader' | 'slot-vs-slot' | 'declarative';

/**
 * Every slot-comparison site outside `approver-address.ts`, keyed
 * `<file> · <enclosing function> · <source text>`.
 */
const SLOT_SITES: Readonly<Record<string, { role: SiteRole; why: string }>> = {
  'approval-service.ts · approverIndexWhere · approver: addresses[0]': {
    role: 'reader',
    why: '"My Pending": `addresses` is the caller\'s ask expanded through equivalentApproverAddresses',
  },
  'approval-service.ts · approverIndexWhere · approver: { $in: addresses }': {
    role: 'reader',
    why: 'the same filter, several addresses',
  },
  'approval-service.ts · participantProbes · acted_as: acting.length === 1 ? acting[0] : { $in: acting }': {
    role: 'reader',
    why: 'already-acted probe, slot half: `acting` is actingAddresses(caller), the current-approver probe\'s set',
  },
  'approval-service.ts · reassign · pending.includes(from)': {
    role: 'slot-vs-slot',
    why: '`from` names the slot being moved (the taken slot by default); outside the override it must also be one of actorAddresses(the named actor), the own-slot reader in READERS',
  },
  'approval-service.ts · reassign · pending.filter((a) => !next.includes(a))': {
    role: 'slot-vs-slot',
    why: 'the slots the hand-off takes off the slate, old slate against new, whose snapshot entries move to the new approver — no caller identity involved',
  },
  "approval-service.ts · remind · pending.filter(a => a && !a.includes(':'))": {
    role: 'slot-vs-slot',
    why: 'partitions the slate by shape for the reminder fan-out',
  },
  "approval-service.ts · remind · pending.filter(a => a && a.includes(':'))": {
    role: 'slot-vs-slot',
    why: 'the other half of that partition',
  },
  "approval-service/rows.ts · reassignRefusedUserIdsOf · pending.filter((entry) => !entry.includes(':') && !entry.includes('@'))": {
    role: 'slot-vs-slot',
    why: '[#42083] partitions the slate by shape: the slots written as a user id, the only ones the reassign door\'s '
      + '`waiting.includes(to)` matches a picked person against; no caller identity is compared',
  },
  'admin-rescue-note.ts · waitsOnAdministratorsOnly · pending.every((slot) => on.has(slot))': {
    role: 'slot-vs-slot',
    why: '[#39801] is every pending slot one the admin_rescue slate opened on: the stored slate against the live '
      + 'slate, both in their stored spelling; no caller identity is compared, so every reader is served the same flag',
  },
  'approval-service/named-approvers.ts · handingOnOf · pendingSlateOf(raw).filter((slot) => kept.includes(slot))': {
    role: 'slot-vs-slot',
    why: '[#47665] the stored slots that hand the request on, against the live slate; no caller identity is compared',
  },
  'approval-service/named-approvers.ts · decidingSlateOf · pendingSlateOf(raw).filter((slot) => !handingOn.includes(slot))': {
    role: 'slot-vs-slot',
    why: '[#47665] the slate without those slots: what a caller is then compared with through the address readers',
  },
  'approval-service.ts · reassign · pending.every((slot) => handedOn.includes(slot))': {
    role: 'slot-vs-slot',
    why: '[#47665] does the hand-over take the whole slate: the slots handed on against the slate they come from',
  },
  'approval-service.ts · reassign · pending.filter((a) => a !== to && !handedOn.includes(a))': {
    role: 'slot-vs-slot',
    why: '[#47665] the slate that is left once those slots are handed on',
  },
  'approval-service.ts · reassign · pending.filter((a) => a !== to || a === from)': {
    role: 'slot-vs-slot',
    why: '[#47665] the receiver\'s slot, on the slate only to hand on, gives way to the one they are handed',
  },
  'approval-service.ts · slotsHandedOn · pending.includes(from)': {
    role: 'slot-vs-slot',
    why: '[#47665] is the slot the call names on the slate; who may move it is asked before',
  },
  'approval-service.ts · issueActionTokens · decidingSlateOf(raw).includes(approverId)': {
    role: 'slot-vs-slot',
    why: 'is the slot the server names for a link on the slate that decides; no caller identity is involved',
  },
  'approval-service.ts · linkStanding · decidingSlateOf(raw).includes(token.approver_id)': {
    role: 'slot-vs-slot',
    why: 'is the token\'s bound slot still on the slate that decides (ADR-0043 invalidation)',
  },
  "approval-service/approver-reresolution.ts · lookUpAgain · pending.filter((slot) => !slot.includes(':') && !byHand.has(slot) && !standIns.has(slot))": {
    role: 'slot-vs-slot',
    why: '[ADR-0117 D6] partitions the slate by shape and by who was handed a slot; no caller identity is involved',
  },
  'approval-service/approver-reresolution.ts · lookUpAgain · pending.filter((slot) => byHand.has(slot) && addressedPosition(slot) !== undefined)': {
    role: 'slot-vs-slot',
    why: '[ADR-0117 D6] the positions somebody handed a slot to by hand; no caller identity is involved',
  },
  'approval-service/approver-reresolution.ts · lookUpAgain · pending.includes(refOf(entry))': {
    role: 'slot-vs-slot',
    why: 'is an entry\'s own address on the slate, which stands for its holders already; no caller identity is involved',
  },
  'approval-service/approver-reresolution.ts · lookUpAgain · pending.filter((slot) => !open.slots.has(slot) || slot in fresh)': {
    role: 'slot-vs-slot',
    why: 'the slots the second look-up keeps, old slate against new',
  },
  'approval-service/approver-reresolution.ts · lookUpAgain · pending.includes(slot)': {
    role: 'slot-vs-slot',
    why: 'the slots it adds, new slate against old',
  },
  'approval-service/approver-reresolution.ts · lookUpAgain · pending.filter((slot) => left.includes(slot) || byHand.has(slot))': {
    role: 'slot-vs-slot',
    why: '[ADR-0105 D9] the slots an entry naming another organization left, and those handed on by hand; no caller identity is involved',
  },
  'approval-service/approver-reresolution.ts · lookUpAgain · pending.filter((slot) => !stay.includes(slot))': {
    role: 'slot-vs-slot',
    why: 'the slate less those',
  },
  'approval-service/platform-slot-reach.ts · platformSlotReach · approver: PLATFORM_ADMIN_ADDRESS': {
    role: 'slot-vs-slot',
    why: 'the pending index read for the ONE fixed platform slot (ruling 7626577500): no caller identity is '
      + 'compared; the caller is admitted to the reach only by `ActingCaller.platformAdmin`, the standing actingAddresses reads',
  },
  'approval-service/platform-slot-reach.ts · platformSlotReach · acted_as: PLATFORM_ADMIN_ADDRESS': {
    role: 'slot-vs-slot',
    why: 'the acts (decisions, comments) taken under that fixed slot, for the same reach; no caller identity is compared',
  },
  'approval-service/platform-slot-reach.ts · platformSlotReachesRequest · acted_as: PLATFORM_ADMIN_ADDRESS': {
    role: 'slot-vs-slot',
    why: 'the by-id form of the same reach: was an act on this request taken under the fixed slot',
  },
  'display-label-backfill.ts · backfillApprovalDisplayLabels · acted_as: { $null: false }': {
    role: 'slot-vs-slot',
    why: 'a presence test, not a comparison: selects the action rows that hold a slot to label (#23889 boot '
      + 'backfill); the slot is compared with nothing, and no caller identity is involved',
  },
  'pending-approver-read-grant.ts · slateRequestIds · approver: persons.length === 1 ? persons[0] : { $in: persons }': {
    role: 'reader',
    why: 'the pending approver\'s record read (#26180): `persons` is actingAddresses(caller) with no positions — the '
      + 'user id and account email slateNamesAPerson calls a person; a position literal names no person, so grants no read',
  },
  "sys-approval-request.object.ts · (module) · field: 'pending_approvers'": {
    role: 'declarative',
    why: 'the `my_pending` list view\'s substring filter on {current_user_id}; served only by the generic data '
      + 'door, which a member without read on sys_approval_request is refused (measured 403 on #21379). The '
      + 'inbox route is "My Pending"\'s owner and reads the equivalence; metadata cannot',
  },
};

const MEMBERSHIP = new Set(['includes', 'indexOf', 'lastIndexOf', 'has', 'some', 'every', 'find', 'findIndex', 'filter']);
const SLATE = /pending|decidingSlate/i;
const SLOT_COLUMNS = new Set(['approver', 'acted_as', 'pending_approvers']);

/** The person column of `sys_approval_action` (#21411). */
const PERSON_COLUMN = 'actor_id';

type PersonRole = 'caller-user-id' | 'display' | 'migration' | 'attribution';

/**
 * Every read of `actor_id` in this package, keyed `<file> · <enclosing
 * function> · <source text>`, with how many times that exact text occurs
 * there. `caller-user-id` is the one comparison allowed: the column against
 * the caller's user id. Nothing compares it with a slot.
 */
const PERSON_SITES: Readonly<Record<string, { count: number; role: PersonRole; why: string }>> = {
  'approval-service.ts · participantProbes · actor_id: uid': {
    count: 1,
    role: 'caller-user-id',
    why: 'already-acted probe, person half: did the CALLER act on it (`uid` is the resolved caller\'s user id)',
  },
  'approval-service.ts · visibleRequestIds · r.actor_id': {
    count: 1,
    role: 'caller-user-id',
    why: 'the already-acted probe\'s row, person half: the CALLER acted, so the slot half is not asked about',
  },
  'approval-service.ts · servesAnyRequest · row.actor_id': {
    count: 1,
    role: 'caller-user-id',
    why: 'the same, of the one row that probe answers',
  },
  'approval-service/rows.ts · rowFromAction · row.actor_id': {
    count: 1,
    role: 'display',
    why: 'the action-log DTO carries the person as stored',
  },
  'approval-service.ts · listActions · a.actor_id': {
    count: 3,
    role: 'display',
    why: 'resolves the person\'s display name for the action log',
  },
  'approval-activity-feed.ts · approvalActivityRow · action.actor_id': {
    count: 1,
    role: 'display',
    why: 'the activity entry names the person who took the step as stored (its actor), no comparison',
  },
  'approval-activity-feed.ts · bindApprovalActivityFeed · action.actor_id': {
    count: 1,
    role: 'display',
    why: 'resolves the step-taker\'s display name and avatar for the activity entry, no comparison',
  },
  'approval-service.ts · decidersOf · r.actor_id': {
    count: 1,
    role: 'attribution',
    why: 'the people who decided an approval, for the notice that its outcome was not written on the record',
  },
  'approval-service.ts · deciderOf · rows[0]?.actor_id': {
    count: 1,
    role: 'attribution',
    why: 'the person a held-back outcome is written in the name of, read off the decision row as stored '
      + '(ADR-0162 item 8): who decided, never compared with anything',
  },
  [`${DISPLAY} · localizeActionRows · row.actor_id`]: {
    count: 2,
    role: 'display',
    why: 'a presence test, no identity: only a row no person wrote can be the administrators\' routing note '
      + '(#25576), the submitter exclusion note (#25573), the no-approver note or the record-deleted '
      + 'cancellation (#37531) this renders in the reader\'s language',
  },
  [`${DISPLAY} · actionRow · action.actor_id`]: {
    count: 1,
    role: 'display',
    why: 'the person who acted, handed to `actedAsLabels` with the slot they took: the display label is empty where the '
      + 'slot names that very person. A label only: no slot is granted, counted or found by it',
  },
  'display-label-backfill.ts · backfillApprovalDisplayLabels · row.actor_id': {
    count: 1,
    role: 'display',
    why: 'the same question for a stored row with no label yet, asked of the same `actedAsLabels`',
  },
  'approval-service/superseded.ts · closedByNobody · recall.actor_id': {
    count: 1,
    role: 'attribution',
    why: 'a presence test, no identity: a `recall` row that records no person is the platform\'s close of a request, '
      + 'which was never a round (#42873)',
  },
  'action-slot-backfill.ts · backfillActionSlots · actor_id: { $contains: \':\' }': {
    count: 1,
    role: 'migration',
    why: 'the boot-time repair finds rows whose actor_id still holds a non-id — a type:value slot literal or a stored '
      + 'machine sentinel — a shape scan, no identity',
  },
  "action-slot-backfill.ts · backfillActionSlots · actor_id: { $contains: '@' }": {
    count: 1,
    role: 'migration',
    why: 'the same scan, for an email slot left in actor_id',
  },
  'action-slot-backfill.ts · backfillActionSlots · row.actor_id': {
    count: 4,
    role: 'migration',
    why: 'the value the repair moves to acted_as or clears (pass 1), or copies to acted_as (pass 2); and, once per '
      + 'pass, the same values collected for the page\'s one display-label read (#23889) — a slot to label, no identity',
  },
};
const PREDICATE_NAMES = new Set(['where', 'filter']);

/**
 * The retired position-address prefix (ADR-0090 D3), and the live one for the
 * positive control. A `.` or word character before it is a different word
 * (`sys_member.role: …` in a message names a column, not a slot).
 */
const RETIRED_PREFIX = /(?<![\w.])role:/;
const LIVE_PREFIX = /(?<![\w.])position:/;

type TemplateRole = 'slot-writer' | 'not-a-slot';

/**
 * Every `${X}:${Y}`-shaped template in this package — a `<type>:<value>`
 * literal in the making — keyed `<file> · <enclosing function> · <source
 * text>`. A slot writer's type must be one no flow can spell `role`.
 */
const TYPE_VALUE_TEMPLATES: Readonly<Record<string, { role: TemplateRole; why: string }>> = {
  'approval-service/approver-resolver.ts · resolveApproverSpec · `${type}:${a.value}`': {
    role: 'slot-writer',
    why: 'the empty-lookup fallback; `type` is canonicalApproverType(a.type), so the deprecated `role` type writes '
      + '`org_membership_level:<v>` (ADR-0090 D3)',
  },
  'approval-service/approver-resolver.ts · resolveExpressionApprovers · `${resolveAs}:${key}`': {
    role: 'slot-writer',
    why: 'an expression approver\'s empty expansion; `resolveAs` is one of department / position / team here — any '
      + 'other value threw VALIDATION_FAILED above',
  },
  'approval-service/approver-resolver.ts · expandApprovers · `${groupKey}:${entry.subGroup}`': {
    role: 'not-a-slot',
    why: 'a per_group group key (#3266), never written to a slate',
  },
  'approval-service/cross-organization-slots.ts · approversOf · `${group}:${value}`': {
    role: 'not-a-slot',
    why: 'the per_group group key `expandApprovers` gives an expression\'s value, never written to a slate',
  },
  'approver-origins.ts · approverOriginRef · `${type}:${String(value)}`': {
    role: 'not-a-slot',
    why: 'the reference a slot was expanded from, for display (`pending_approver_origins`), never written to a '
      + 'slate; `type` is the caller\'s canonicalApproverType(a.type) (only `queue` / `position` reach it)',
  },
};

/** Every string-like literal piece in `sf`: its cooked text and its node. */
function literalPieces(sf: ts.SourceFile): Array<{ text: string; node: ts.Node }> {
  const out: Array<{ text: string; node: ts.Node }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push({ text: node.text, node });
    if (ts.isTemplateExpression(node)) {
      out.push({ text: node.head.text, node });
      for (const span of node.templateSpans) out.push({ text: span.literal.text, node });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * Every template in `sf` that opens with `${X}:` and no space after the colon —
 * the `<type>:<value>` shape (`${path}: ${message}` is prose, not an address).
 */
function typeValueTemplates(sf: ts.SourceFile): ts.TemplateExpression[] {
  const out: ts.TemplateExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node) && node.head.text === '' && /^:(?!\s)/.test(node.templateSpans[0]?.literal.text ?? '')) {
      out.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Is the template's type interpolation an AUTHORED spelling — a `<x>.type` property read? */
function interpolatesAuthoredType(template: ts.TemplateExpression): boolean {
  const first = template.templateSpans[0].expression;
  return ts.isPropertyAccessExpression(first) && first.name.text === 'type';
}

/** Every non-test `.ts` under `src/`, the equivalence module included. */
function allSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...allSourceFiles(path));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== EQUIVALENCE_MODULE) out.push(path);
  }
  return out;
}

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
}

function enclosingFunction(node: ts.Node, sf: ts.SourceFile): string {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if ((ts.isMethodDeclaration(p) || ts.isFunctionDeclaration(p)) && p.name) return p.name.getText(sf);
  }
  return '(module)';
}

/** Is `node` inside a query predicate — an object under a `where`/`filter` property or variable? */
function inPredicate(node: ts.Node, sf: ts.SourceFile): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if ((ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p)) && PREDICATE_NAMES.has(p.name.getText(sf))) return true;
    if (ts.isFunctionLike(p)) return false;
  }
  return false;
}

type Shape = 'membership' | 'predicate' | 'assignment' | 'declarative';

/** Walk `sf` and report every slot-comparison site, by the shape that matched. */
function detect(sf: ts.SourceFile, hit: (shape: Shape, node: ts.Node) => void): void {
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && MEMBERSHIP.has(node.expression.name.text) && SLATE.test(node.expression.expression.getText(sf))) {
      hit('membership', node);
    }
    if (ts.isPropertyAssignment(node) && SLOT_COLUMNS.has(node.name.getText(sf)) && inPredicate(node, sf)) {
      hit('predicate', node);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left) && SLOT_COLUMNS.has(node.left.name.text)
      && PREDICATE_NAMES.has(node.left.expression.getText(sf))) {
      hit('assignment', node);
    }
    if (ts.isPropertyAssignment(node) && node.name.getText(sf) === 'field'
      && ts.isStringLiteralLike(node.initializer) && SLOT_COLUMNS.has(node.initializer.text)
      && inPredicate(node, sf)) {
      hit('declarative', node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function slotSites(): { sites: string[]; files: number } {
  const files = sourceFiles(HERE);
  const sites: string[] = [];
  for (const path of files) {
    const sf = parse(path);
    const file = relative(HERE, path);
    detect(sf, (_shape, node) => {
      sites.push(`${file} · ${enclosingFunction(node, sf)} · ${node.getText(sf).replace(/\s+/g, ' ')}`);
    });
  }
  return { sites, files: files.length };
}

function method(sf: ts.SourceFile, name: string, file: string = SERVICE): ts.MethodDeclaration {
  const found: ts.MethodDeclaration[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node) && node.name.getText(sf) === name) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  expect(found.length, `exactly one method '${name}' in ${file}`).toBe(1);
  return found[0];
}

/** Does `node` read `name` — call it, or hand it on (`flatMap(name)`)? */
function reads(node: ts.Node, name: string): boolean {
  let hit = false;
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === name) hit = true;
    if (!hit) ts.forEachChild(n, visit);
  };
  visit(node);
  return hit;
}

describe('approver-address — the readers of the equivalence, and no comparison outside them', () => {
  it('every listed reader takes its addresses from approver-address.ts', () => {
    const sf = parse(join(HERE, SERVICE));
    const files = new Map<string, ts.SourceFile>([[SERVICE, sf]]);
    for (const { reader, method: name, reads: helper, file = SERVICE } of READERS) {
      if (!files.has(file)) files.set(file, parse(join(HERE, file)));
      expect(reads(method(files.get(file)!, name, file), helper), `${reader}: ${name}() reads ${helper}`).toBe(true);
    }
    // Both participant-gate probes read the ONE set the method builds.
    const gate = method(sf, 'participantProbes').getText(sf);
    expect(gate).toMatch(/const acting = actingAddresses\(/);
    expect(gate).toMatch(/this\.approverIndexWhere\(acting,/);
    // And both read shapes of the gate — the door's id set and the schema-read
    // delegate's existence question — ask that one method (#33046).
    for (const shape of ['visibleRequestIds', 'servesAnyRequest']) {
      expect(method(sf, shape).getText(sf), shape).toMatch(/this\.participantProbes\(who, scope\)/);
    }
  });

  it('every slot-comparison site outside approver-address.ts is classified — a new one fails with its location', () => {
    const { sites, files } = slotSites();
    // The scan ran over the package, not over nothing.
    expect(files).toBeGreaterThan(20);
    const unclassified = sites.filter((s) => !(s in SLOT_SITES));
    expect(
      unclassified,
      'a slot address is compared outside approver-address.ts: take the addresses from there (and list the reader '
      + 'in READERS), or — for a slot compared with another SLOT — classify the site in SLOT_SITES with its reason',
    ).toEqual([]);
    const stale = Object.keys(SLOT_SITES).filter((s) => !sites.includes(s));
    expect(stale, 'a classified site changed or disappeared: re-classify it').toEqual([]);
    // No site is classified twice by being written twice.
    expect(new Set(sites).size).toBe(sites.length);
  });

  it('actor_id is compared only with a caller\'s user id, and every read of it is classified — a slot reader moved back onto it fails with its location (#21411)', () => {
    const counts = new Map<string, number>();
    let predicates = 0;
    for (const path of sourceFiles(HERE)) {
      const sf = parse(path);
      const file = relative(HERE, path);
      const visit = (node: ts.Node): void => {
        const isPredicate = ts.isPropertyAssignment(node) && node.name.getText(sf) === PERSON_COLUMN && inPredicate(node, sf);
        const isRead = ts.isPropertyAccessExpression(node) && node.name.text === PERSON_COLUMN;
        if (isPredicate || isRead) {
          const key = `${file} · ${enclosingFunction(node, sf)} · ${node.getText(sf).replace(/\s+/g, ' ')}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
          if (isPredicate) predicates++;
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    // The scan saw the column at all — not a pass over nothing.
    expect(predicates).toBeGreaterThan(0);
    const unclassified = [...counts.keys()].filter((k) => !(k in PERSON_SITES));
    expect(
      unclassified,
      'actor_id is the PERSON: compare a slot with acted_as (and list the site in SLOT_SITES), or — for a read of '
      + 'the person — classify it in PERSON_SITES with its reason',
    ).toEqual([]);
    const drifted = Object.entries(PERSON_SITES)
      .filter(([k, v]) => counts.get(k) !== v.count)
      .map(([k, v]) => `${k}: expected ${v.count}, found ${counts.get(k) ?? 0}`);
    expect(drifted, 'a classified actor_id site changed, moved or disappeared: re-classify it').toEqual([]);
    // The one comparison is with the caller's user id, and with nothing else.
    const comparisons = Object.entries(PERSON_SITES).filter(([, v]) => v.role === 'caller-user-id').map(([k]) => k);
    expect(comparisons).toEqual([
      'approval-service.ts · participantProbes · actor_id: uid',
      'approval-service.ts · visibleRequestIds · r.actor_id',
      'approval-service.ts · servesAnyRequest · row.actor_id',
    ]);
    const service = parse(join(HERE, SERVICE));
    expect(method(service, 'participantProbes').getText(service)).toMatch(/const uid = who\.userId;/);
  });

  it('no role: slot (ADR-0090 D3): no string literal in this package carries the retired prefix — comments masked, position: found as the positive control', () => {
    const files = allSourceFiles(HERE);
    expect(files.map((f) => relative(HERE, f))).toContain(EQUIVALENCE_MODULE);
    const retired: string[] = [];
    const live: string[] = [];
    for (const path of files) {
      const sf = parse(path);
      for (const { text, node } of literalPieces(sf)) {
        const where = `${relative(HERE, path)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} · ${JSON.stringify(text)}`;
        if (RETIRED_PREFIX.test(text)) retired.push(where);
        if (LIVE_PREFIX.test(text)) live.push(where);
      }
    }
    expect(
      retired,
      'a `role:` slot literal: position:<p> is the one position address (ADR-0090 D3) — write position:, and never '
      + 'put role: back into approver-address.ts',
    ).toEqual([]);
    // The positive control: the scan reads the equivalence module's own prefix.
    expect(live.filter((w) => w.startsWith(`${EQUIVALENCE_MODULE}:`)).length).toBeGreaterThan(0);
  });

  it('no role: slot (ADR-0090 D3): every <type>:<value> template is classified, and no slot writer interpolates an authored type', () => {
    const sites: string[] = [];
    const authored: string[] = [];
    for (const path of allSourceFiles(HERE)) {
      const sf = parse(path);
      for (const template of typeValueTemplates(sf)) {
        const key = `${relative(HERE, path)} · ${enclosingFunction(template, sf)} · ${template.getText(sf).replace(/\s+/g, ' ')}`;
        sites.push(key);
        if (interpolatesAuthoredType(template)) authored.push(key);
      }
    }
    const unclassified = sites.filter((s) => !(s in TYPE_VALUE_TEMPLATES));
    expect(
      unclassified,
      'a <type>:<value> literal is built outside the classified set: if it writes a slot, its type must be canonical '
      + '(canonicalApproverType) — classify it in TYPE_VALUE_TEMPLATES with its reason',
    ).toEqual([]);
    const stale = Object.keys(TYPE_VALUE_TEMPLATES).filter((s) => !sites.includes(s));
    expect(stale, 'a classified template changed or disappeared: re-classify it').toEqual([]);
    expect(
      authored,
      'a template interpolates `<x>.type` — the AUTHORED approver type, which a flow can still spell `role`: '
      + 'interpolate the canonicalApproverType(...) result instead',
    ).toEqual([]);
    // The fallback writer's `type` IS the canonical type, by name.
    const resolver = parse(join(HERE, RESOLVER));
    expect(method(resolver, 'resolveApproverSpec', RESOLVER).getText(resolver))
      .toMatch(/const type = canonicalApproverType\(String\(a\.type\)\);[\s\S]*return \[`\$\{type\}:\$\{a\.value\}`\];/);
  });

  it('the role: scans catch what they name (planted literals, comments and templates)', () => {
    const planted = ts.createSourceFile('planted.ts', [
      '// role:sales_manager in a comment is masked',
      '/* role:x */ const prefixes = [\'position:\', \'role:\'];',
      'const asked = (p: string) => `role:${p}`;',
      'const csv = \'u1,role:finance\';',
      'const column = \'sys_member.role: owner\';',
      'const key = { role: \'admin\' };',
      'function f(a: any, type: string) { return [`${a.type}:${a.value}`, `${type}:${a.value}`, `${a.path}: ${a.message}`]; }',
    ].join('\n'), ts.ScriptTarget.Latest, true);
    const flagged = literalPieces(planted).filter(({ text }) => RETIRED_PREFIX.test(text)).map(({ text }) => text);
    expect(flagged).toEqual(['role:', 'role:', 'u1,role:finance']);
    const templates = typeValueTemplates(planted);
    expect(templates.map((t) => t.getText(planted))).toEqual(['`${a.type}:${a.value}`', '`${type}:${a.value}`']);
    expect(templates.map(interpolatesAuthoredType)).toEqual([true, false]);
  });

  it('the detector catches the shapes it names (a planted user-id comparison in each shape)', () => {
    const planted = ts.createSourceFile('planted.ts', [
      'class S {',
      '  a(pending: string[], uid: string) { return pending.includes(uid); }',
      '  b(engine: any, uid: string) { return engine.find("x", { where: { acted_as: uid } }); }',
      '  c(uid: string) { const where: any = {}; where.approver = uid; return where; }',
      '}',
      'export const V = { filter: [{ field: "pending_approvers", operator: "contains", value: "{current_user_id}" }] };',
    ].join('\n'), ts.ScriptTarget.Latest, true);
    const hits: Shape[] = [];
    detect(planted, (shape) => hits.push(shape));
    expect(hits).toEqual(['membership', 'predicate', 'assignment', 'declarative']);
  });
});
