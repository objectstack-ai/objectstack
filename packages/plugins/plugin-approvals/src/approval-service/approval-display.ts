// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// How the service shows a request to a reader, the leaves: which fields of a
// subject object the reader is served (`servedFields`, `servedSubjectFields`)
// and the snapshot redacted to them (`redactPayloads`), how a record is
// titled (`resolveDisplayField` and the static `titleCandidates`,
// `pickTitle`, `titleAsServed`), the names behind user ids and approver slots
// (`resolveUserNames`, `readUserNames`, `slotLabels`, `slateLabels`), an
// action row as the reader sees it (`actionRow`), an object's and its fields'
// labels (`objectLabelOf`, `resolveFieldLabels`), the reader-locale labels
// (`readerLabels`), a position's declared label for a note
// (`notePositionLabels`) and the context a notification's recipient reads
// with (`recipientContext`); and the composites over them: a subject's title
// and object label on an inbox row (`resolveSubjectDisplays`,
// `titlesAsServed`) and per notification recipient (`subjectNamesFor`), the
// lookup fields a payload names (`resolveLookupFields`), which of their
// targets the reader is admitted to (`admittedTargetObjects`), and whether a
// free-text search may match inside a snapshot (`freeTextMayMatchSnapshot`);
// and the reads built on all of those: an inbox row's display fields
// (`enrichRows`, with the lookup targets' exposure decision
// `servesPayloadDisplayTarget`) and an action row's texts in the reader's
// language (`localizeActionRows`, behind the service's public method).
// `ApprovalService` builds exactly one `ApprovalDisplay` and asks it at every
// one of those reads. A module of the
// service: it imports nothing from `../approval-service.ts`, declares no
// execution context and writes no record. Every system read here is made with
// the one system context the host hands it (`systemContext`), so the
// service's declaration stays the only one. The field-visibility source, the
// object-level read admission and the tenancy posture are the service's
// late-bound slots, asked on every read
// through the getters the host hands in, never kept from construction.

import { accountIdsByAddress, recordTitleAsServed, resolveReadableParentIds, resolveUserAuthzGrants, vetOrganizationClaim, withoutOperationPrivateKeys } from '@objectstack/core';
import type { ApprovalRequestRow, SecurityContext } from '@objectstack/spec/contracts';
import { canServeApiOperation, referenceTargetOf } from '@objectstack/spec/data';
import type { EnableLike } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { TenancyPosture } from '@objectstack/spec/security';
import { adminRescueNoteOf, adminRescueNoteText, adminRescuePositions } from '../admin-rescue-note.js';
import { noteRequestOfActionRow } from '../approval-activity-feed.js';
import { approvalMessageKey } from '../approval-notification-text.js';
import { isPlatformAdminAddress } from '../approver-address.js';
import { ACTED_FOR_THEMSELVES, prettifyMachineName, requestDisplayLabels, slateLabelOf, type ActedAs } from '../display-labels.js';
import { noApproverNotesOf, noApproverNoteText, noApproverPositions } from '../no-approver-note.js';
import {
  HELD_READING_KEYS,
  UNNARROWED,
  WITHHELD,
  redactHeldReadings,
  redactSnapshot,
  resolveReadableSnapshotFields,
  type FieldVisibilitySource,
  type SnapshotFieldAnswer,
} from '../payload-redaction.js';
import { flowNameOfProcess, readerLabelsFor, type ReaderLabelI18n, type ReaderLabels } from '../reader-locale-labels.js';
import { RECORD_DELETED_CANCEL_REASON, recordDeletedCancelNoteText } from '../record-deleted-cancel-note.js';
import { submitterExclusionNoteOf, submitterExclusionNoteText } from '../submitter-exclusion-note.js';
import { enMessages } from '../translations/messages.js';
import type { ApprovalEngine, ApprovalServiceOptions, ObjectReadAdmission, ObjectReadAdmissionSource } from './options.js';
import { nameOtherOrganizations } from './organization-names.js';
import { parseJson } from './parse-json.js';

/** What `ApprovalService` hands its one {@link ApprovalDisplay}. */
export interface ApprovalDisplayDeps {
  readonly engine: ApprovalEngine;
  readonly logger?: ApprovalServiceOptions['logger'];
  /**
   * The host's one system context, which every system read here is made with.
   * Passed in, never declared or built here: the service's declaration is the
   * only one.
   */
  readonly systemContext: ExecutionContext;
  /**
   * The host's field-visibility slot, asked on every read: the host attaches
   * its source after construction (`attachFieldVisibility`), and may have
   * none, so the module never keeps the source it saw when it was built.
   */
  readonly fieldVisibility: () => FieldVisibilitySource | undefined;
  /**
   * Whether the host attached anything to that slot, a resolver that answers
   * `undefined` included. A host that attached nothing composes no seam, and
   * the two askings that do not depend on a source ({@link ApprovalDisplay.subjectNamesFor},
   * {@link ApprovalDisplay.freeTextMayMatchSnapshot}) are not made for it.
   */
  readonly fieldVisibilityAttached?: () => boolean;
  /** The host's tenancy-posture slot, asked on every call (`attachTenancyPosture`). */
  readonly tenancyPosture: () => string | undefined;
  /**
   * [#23637] The host's object-level read-admission slot, asked on every read:
   * the host attaches it after construction (`attachObjectReadAdmission`), so
   * the module never keeps the source it saw when it was built.
   */
  readonly objectReadAdmission: () => ObjectReadAdmissionSource | undefined;
  /** [#24863] The deployment `i18n` service for the reader-locale labels: the constructor option. */
  readonly i18nServiceSource?: () => ReaderLabelI18n | undefined;
  /** [#35418] A position's declared label: the constructor option. */
  readonly positionLabelSource?: (positionName: string) => Promise<string | undefined>;
}

export class ApprovalDisplay {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly systemContext: ExecutionContext;
  private readonly fieldVisibilitySlot: () => FieldVisibilitySource | undefined;
  private readonly fieldVisibilityAttachedSlot: () => boolean;
  private readonly tenancyPosture: () => string | undefined;
  private readonly objectReadAdmissionSlot: () => ObjectReadAdmissionSource | undefined;
  private readonly i18nServiceSource?: () => ReaderLabelI18n | undefined;
  private readonly positionLabelSource?: (positionName: string) => Promise<string | undefined>;

  constructor(deps: ApprovalDisplayDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.fieldVisibilitySlot = deps.fieldVisibility;
    this.fieldVisibilityAttachedSlot = deps.fieldVisibilityAttached ?? (() => deps.fieldVisibility() !== undefined);
    this.tenancyPosture = deps.tenancyPosture;
    this.objectReadAdmissionSlot = deps.objectReadAdmission;
    this.i18nServiceSource = deps.i18nServiceSource;
    this.positionLabelSource = deps.positionLabelSource;
  }

  /** The field-visibility source the host's slot holds now; `undefined` while none is attached. */
  private get fieldVisibility(): FieldVisibilitySource | undefined {
    return this.fieldVisibilitySlot();
  }

  /** The object-level read admission the host's slot holds now; `undefined` while none is attached. */
  private get objectReadAdmission(): ObjectReadAdmissionSource | undefined {
    return this.objectReadAdmissionSlot();
  }

  /**
   * [#10749 / #23594] The subject fields the READING caller may be served, per
   * subject object of `rows` — {@link servedFields} for the
   * rows' subject objects.
   *
   * It is the ONE answer both serve-time narrowings of a row read: the payload
   * snapshot ({@link redactPayloads}) and the subject's title
   * ({@link resolveSubjectDisplays}). One ask per object covers
   * a whole page of same-object requests, and the two can never disagree about
   * what a reader may see. An `unnarrowed` answer (no field-visibility source
   * installed) passes the title through exactly as it passes the snapshot; a
   * `withheld` one serves neither.
   */
  servedSubjectFields(
    rows: readonly ApprovalRequestRow[],
    context: ExecutionContext,
  ): Promise<Map<string, SnapshotFieldAnswer>> {
    return this.servedFields(rows.map((r) => String((r as any).object_name ?? '')), context);
  }

  /**
   * [#10749 / #23594 / #23618] The fields the READING caller may be served on
   * each of `objects`: {@link resolveReadableSnapshotFields}' answer (readable,
   * and not masked for this caller), asked as the caller — the one place a row
   * read asks it.
   *
   * `served` holds the answers this read has already asked; an object in it is
   * not asked again. So one read asks once per object, whether that object is a
   * request's subject or the target of a lookup in a snapshot
   * ({@link enrichRows}), and a target that is also a subject
   * object is narrowed by the same answer as the subject.
   *
   * A system reader is answered `unnarrowed` without asking the source: a
   * system read is served whole, as the generic door serves it, whether or
   * not the source could answer for it.
   */
  async servedFields(
    objects: Iterable<string>,
    context: ExecutionContext,
    served: Map<string, SnapshotFieldAnswer> = new Map(),
  ): Promise<Map<string, SnapshotFieldAnswer>> {
    for (const object of objects) {
      if (served.has(object)) continue;
      if (context?.isSystem) {
        served.set(object, UNNARROWED);
        continue;
      }
      served.set(object, await resolveReadableSnapshotFields(
        this.fieldVisibility, object, context, this.logger,
      ));
    }
    return served;
  }

  /**
   * [#10749] Redact each row's payload snapshot down to the fields the READING
   * caller may see on that row's subject object — `served`, from
   * {@link servedSubjectFields}.
   *
   * Runs BEFORE {@link enrichRows}, and that ordering is
   * load-bearing rather than incidental: `enrichRows` derives `payload_display`
   * (lookup foreign keys inside the snapshot resolved to referenced record
   * titles) and `payload_labels` (a label per snapshot key) by WALKING THE
   * SNAPSHOT'S OWN KEYS. Redact first and both derived maps are clean for free;
   * redact after and a restricted field's name, its authored label and the
   * title of the record it points at all still ship — the value would be gone
   * and the disclosure would not. The snapshot is also where the title falls
   * back to for a deleted subject, so that fallback is narrowed here too.
   *
   * [ADR-0019 R3, #40399] The prior values and the readings the row holds
   * beside the snapshot (`prior_values`, `opening_reading`,
   * `send_back_reading`) are the same record's field values, served "as the
   * snapshot is": narrowed here by the SAME `readable` answer, through the one
   * narrowing the generic door applies to their column
   * ({@link redactHeldReadings}). A row without a snapshot still has them
   * narrowed. Prior values are withheld whenever the reader has no field list
   * (an answer other than `narrowed` in `served`): the three members are not
   * served, unless the reader (`context`) is the system, which is served them
   * whole, as the generic door serves a system read.
   *
   * The snapshot itself follows the record's own door. With no
   * field-visibility source installed (`unnarrowed`) it is served whole, as
   * the record is. Where an installed source has no answer for the reader
   * (`withheld`, and an object `served` holds no answer for), it is not
   * served to a non-system reader, and the row says so: `payload_withheld`.
   * Every member derived from the snapshot is then absent too, because
   * {@link enrichRows} walks the served snapshot.
   */
  redactPayloads(
    rows: ApprovalRequestRow[],
    served: ReadonlyMap<string, SnapshotFieldAnswer>,
    context?: { isSystem?: boolean } | null,
  ): void {
    for (const r of rows as any[]) {
      if (!r || typeof r !== 'object') continue;
      const answer = served.get(String(r.object_name ?? '')) ?? WITHHELD;
      if (answer.kind !== 'narrowed') {
        if (context?.isSystem) continue;
        let removed = false;
        for (const key of HELD_READING_KEYS) {
          if (r[key] !== undefined) removed = true;
          delete r[key];
        }
        if (answer.kind === 'withheld') {
          if (r.payload !== undefined) removed = true;
          delete r.payload;
          if (removed) r.payload_withheld = true;
        }
        continue;
      }
      const readable = answer.fields;
      if (r.payload != null) r.payload = redactSnapshot(r.payload, readable).payload;
      const held = redactHeldReadings(r as Record<string, unknown>, readable);
      if (held.redactedKeys.length === 0) continue;
      for (const key of HELD_READING_KEYS) {
        if (key in held.value) r[key] = held.value[key];
      }
    }
  }

  /**
   * Resolve the schema-declared display field for an object, when the engine
   * exposes schema metadata (`getSchema`). Falls back to common title-ish
   * field names so plain `ApprovalEngine` fakes still enrich sensibly.
   */
  resolveDisplayField(object: string): string | undefined {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      const fields = schema?.fields ?? {};
      // [ADR-0079] `nameField` is the canonical primary-title pointer;
      // `displayNameField` is the deprecated alias (still honored).
      const declared = schema?.nameField ?? schema?.displayNameField;
      if (declared && declared !== 'id' && fields[declared]) return declared;
      for (const cand of ['name', 'title', 'subject', 'label']) {
        if (fields[cand]) return cand;
      }
    } catch { /* schema unavailable — heuristics below still apply */ }
    return undefined;
  }

  /**
   * The fields {@link pickTitle} names a record by, in order: the declared
   * display field, then the common title-ish names. The one list, read also by
   * the free-text search's title arm (`ApprovalService.recordsTitledWith`).
   */
  static titleCandidates(displayField?: string): string[] {
    return displayField
      ? [displayField, 'name', 'title', 'subject', 'label']
      : ['name', 'title', 'subject', 'label'];
  }

  static pickTitle(rec: any, displayField?: string): string | undefined {
    return recordTitleAsServed(rec, displayField, UNNARROWED);
  }

  /**
   * Batch-resolve `sys_user` display names for identifiers that may be user
   * ids or emails. Best-effort — failures leave entries unresolved.
   *
   * [#23889] ⚠️ STORED COPIES: this answer is also written into rows, not only
   * served per read — `sys_approval_request.pending_approver_labels` and
   * `sys_approval_action.acted_as_label` (via {@link actedAsLabels}). A later
   * narrowing of these names by the reader's `sys_user` field-level security,
   * here or in `enrichRows` / `listActions`, does not reach those stored values:
   * they must be narrowed (or rewritten) too.
   */
  async resolveUserNames(identifiers: Array<string | null | undefined>): Promise<Map<string, string>> {
    return (await this.readUserNames(identifiers)).names;
  }

  /**
   * {@link resolveUserNames}, saying whether a `sys_user` read FAILED — which a
   * per-read enrichment can ignore, and a STORED label cannot: an unresolved
   * name after a failed read is not "this address names no account".
   */
  async readUserNames(
    identifiers: Array<string | null | undefined>,
  ): Promise<{ names: Map<string, string>; accounts: Map<string, string>; failed: boolean }> {
    const names = new Map<string, string>();
    /** The account id each email that an account carries belongs to. */
    const accounts = new Map<string, string>();
    let failed = false;
    const targets = Array.from(new Set(identifiers.filter(Boolean))) as string[];
    if (!targets.length) return { names, accounts, failed };
    try {
      const users = await this.engine.find('sys_user', {
        where: { id: { $in: targets } }, fields: ['id', 'name', 'email'],
        limit: targets.length, context: this.systemContext,
      });
      for (const u of (users ?? []) as any[]) {
        if (u?.id && (u.name || u.email)) names.set(String(u.id), String(u.name ?? u.email));
      }
    } catch { failed = true; }
    const unresolvedEmails = targets.filter(t => !names.has(t) && t.includes('@'));
    if (unresolvedEmails.length) {
      try {
        const users = await this.engine.find('sys_user', {
          where: { email: { $in: unresolvedEmails } }, fields: ['id', 'email', 'name'],
          limit: unresolvedEmails.length, context: this.systemContext,
        });
        for (const u of (users ?? []) as any[]) {
          if (u?.email && u.name) names.set(String(u.email), String(u.name));
          if (u?.email && u.id) accounts.set(String(u.email), String(u.id));
        }
      } catch { failed = true; }
    }
    return { names, accounts, failed };
  }

  /**
   * [#23889] The display label of each slot address, in order: the account
   * name {@link resolveUserNames} gives a slot that names a person (a user id,
   * or an email an account carries), else the address as stored — a
   * `position:` / `team:` literal, or an address no account answers to. When
   * the `sys_user` read FAILED, a person slot's label is null (said once at
   * `warn`), never its address: an address is the label of a slot that names
   * no account, and a failed read has not shown that.
   *
   * The same resolver, under the same system read, that the approvals door
   * names `pending_approver_names` and the timeline's hand-off parties with,
   * and the same person/literal split (`type:value` literals are not looked
   * up). So a label written from here tells a reader of the row nothing the
   * approvals door does not already serve that reader for the same request;
   * the generic data door serves the row to the same readers
   * (`request-read-gate.ts`).
   */
  async slotLabels(slots: readonly string[]): Promise<Array<string | null>> {
    return (await this.labelSlots(slots)).labels;
  }

  /** {@link slotLabels}, with the account each email slot belongs to. */
  private async labelSlots(
    slots: readonly string[],
  ): Promise<{ labels: Array<string | null>; accounts: Map<string, string> }> {
    const persons = slots.filter((slot) => !!slot && !slot.includes(':'));
    const { names, accounts, failed } = await this.readUserNames(persons);
    if (failed) {
      // A failed read is not an answer: a person slot gets no label (null) rather
      // than its raw address frozen into a stored row, and the boot backfill
      // (`display-label-backfill.ts`) fills it on the next boot.
      this.logger?.warn?.(
        '[approvals] the sys_user names for an approval display label could not be read — the label is left '
        + 'empty and is filled by the display-label backfill on the next boot',
        { slots: persons.length },
      );
    }
    const labels = slots.map((slot) => {
      const name = names.get(slot);
      if (name) return name;
      // The platform administrators' slot names no person, so it reads by what it is.
      if (isPlatformAdminAddress(slot)) return enMessages.approvalPlatformAdminSlotLabel;
      const isPerson = !!slot && !slot.includes(':');
      return failed && isPerson ? null : slot;
    });
    return { labels, accounts };
  }

  /**
   * `sys_approval_action.acted_as_label` for each action, in order: whom its
   * actor stood in for. That is {@link slotLabels}' label of the slot, except
   * where the slot is the actor's own, by their id or by their email: nobody
   * stood in for anyone, so the label is {@link ACTED_FOR_THEMSELVES}. An
   * action with no slot has no label (null), and one whose name could not be
   * read has none yet.
   */
  async actedAsLabels(actions: readonly ActedAs[]): Promise<Array<string | null>> {
    const others = [...new Set(actions.filter((a) => a.actedAs && a.actedAs !== a.actorId).map((a) => a.actedAs as string))];
    const { labels, accounts } = await this.labelSlots(others);
    const labelOf = new Map(others.map((slot, i) => [slot, labels[i] ?? null]));
    return actions.map(({ actedAs, actorId }) => {
      if (!actedAs) return null;
      if (actorId && (actedAs === actorId || accounts.get(actedAs) === actorId)) return ACTED_FOR_THEMSELVES;
      return labelOf.get(actedAs) ?? null;
    });
  }

  /**
   * [#23889] `sys_approval_request.pending_approver_labels` for a slate: each
   * slot's {@link slotLabels} label in slate order, joined with ", "; null for
   * an empty slate, as the slate itself is cleared, and null when any slot's
   * name could not be read (the boot backfill retries). Written beside
   * `pending_approvers` on every write that sets it, so the two describe the
   * same slate.
   */
  async slateLabels(slate: readonly string[]): Promise<string | null> {
    if (!slate.length) return null;
    return slateLabelOf(await this.slotLabels(slate));
  }

  /**
   * [#23889] One `sys_approval_action` row for `request`: the caller's columns,
   * plus what an action list shows without a join, copied from the request the
   * action belongs to. Every writer of the decision log builds its row here:
   *
   *  - `step_label` — the request's step label by `requestDisplayLabels`: its
   *    `current_step_label`, else (a row opened before that column) the same
   *    chain the approvals door serves, else the action's own `step_name`,
   *    humanized;
   *  - `object_name` + `record_id` — the request's pointer pair;
   *  - `acted_as_label` — {@link actedAsLabels}: whom the actor stood in for,
   *    empty when the slot is their own; null when `acted_as` is, or when the
   *    slot's name could not be read.
   *
   * Every value is a column of the request the row's readers already read
   * (the decision log is served only where its request is,
   * `bindRequestChildReadGates`), or a name the approvals door already serves
   * them for it.
   *
   * The request is told to the activity stream's producer as well
   * ({@link noteRequestOfActionRow}), which writes the row's entry.
   */
  async actionRow(request: any, action: Record<string, unknown>): Promise<Record<string, unknown>> {
    noteRequestOfActionRow(this.engine, request);
    const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
    const stepLabel = (request ? requestDisplayLabels(request).current_step_label : undefined)
      ?? prettifyMachineName(action.step_name) ?? null;
    return {
      ...action,
      step_label: stepLabel,
      object_name: request?.object_name ?? null,
      record_id: request?.record_id ?? null,
      // Null when the slot's name could not be read: the boot backfill retries.
      acted_as_label: (await this.actedAsLabels([{ actedAs: text(action.acted_as), actorId: text(action.actor_id) }]))[0],
    };
  }

  /**
   * Field key → display label for an object's schema. Lets the inbox summary
   * show a human field name ("考核状态") instead of a title-cased machine key
   * ("Assessment Status"). These are the AUTHORED labels; a row read lays the
   * reader's language over them (`ReaderLabels.fieldLabels`). Symmetric with `resolveDisplayField`/lookup
   * resolution that power `payload_display`.
   */
  resolveFieldLabels(object: string): Record<string, string> {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      const fields = schema?.fields ?? {};
      const out: Record<string, string> = {};
      for (const [key, f] of Object.entries<any>(fields)) {
        if (f?.label) out[key] = String(f.label);
      }
      return out;
    } catch { return {}; }
  }

  /**
   * The title of `rec` as served to a reader whose field answer is `answer`:
   * `@objectstack/core`'s `recordTitleAsServed`, the one rule every notice
   * names a record by (narrowed to the answer's fields; whole when no
   * field-visibility source is installed; no title at all when the answer is
   * `withheld`). Shared by
   * {@link titlesAsServed} and a notification's per-recipient name
   * ({@link subjectNamesFor}).
   */
  static titleAsServed(rec: any, displayField: string | undefined, answer: SnapshotFieldAnswer): string | undefined {
    return recordTitleAsServed(rec, displayField, answer);
  }

  /**
   * An object's schema label, or `undefined` — the one spelling of "the
   * object's label" the inbox row ({@link resolveSubjectDisplays})
   * and every notification body (`notify()`) share. A schema that cannot be read has no label (the label is optional).
   */
  objectLabelOf(object: string): string | undefined {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      return schema?.label ? String(schema.label) : undefined;
    } catch { return undefined; }
  }

  /**
   * [#26181] The envelope `recipient` reads with in the request's
   * organization, built as the `@mention` recipient gate (`plugin-audit`)
   * builds a mentioned user's: their own grants by the resolver every request
   * envelope comes from (`resolveUserAuthzGrants`), with the organization kept
   * only while `vetOrganizationClaim` — the session arm of
   * `resolveAuthzContext` — backs it, under every posture since ADR-0093 D8.1
   * was amended (the posture argument is no longer read). An e-mail
   * address names the account the messaging service delivers it to
   * (`accountIdsByAddress`); one that names no account has no envelope
   * (`undefined`).
   */
  async recipientContext(
    recipient: string,
    organizationId: string | undefined,
  ): Promise<ExecutionContext | undefined> {
    let userId = recipient;
    if (recipient.includes('@')) {
      const id = (await accountIdsByAddress([recipient], (email, limit) => this.engine.find('sys_user', {
        where: { email }, fields: ['id', 'email'], limit, context: this.systemContext,
      }))).get(recipient);
      if (id === undefined) return undefined;
      userId = id;
    }
    let grants = await resolveUserAuthzGrants(this.engine, userId, organizationId ? { tenantId: organizationId } : {});
    const tenantId = vetOrganizationClaim(
      organizationId, grants.accessible_org_ids, this.tenancyPosture?.() as TenancyPosture | undefined,
    );
    if (organizationId && !tenantId) grants = await resolveUserAuthzGrants(this.engine, userId, {});
    return { ...grants, userId, ...(tenantId ? { tenantId } : {}) } as unknown as ExecutionContext;
  }

  /**
   * [#24863] The labels this read serves in the READER's locale
   * (`ExecutionContext.locale`), picked through the deployment's `i18n`
   * service from `flows.<flow>.label`, `flows.<flow>.approvals.<node_id>.label`
   * and `objects.<object>.label`, or `undefined` when the read can pick none
   * (no locale, no service). The one spelling of the pick, the fallback and
   * the keys is `reader-locale-labels.ts`.
   *
   * A read, never a write: the stored `process_label` / `current_step_label`
   * stay the authored snapshot, and a label nothing is picked for is served as
   * the row already carries it. Asked on every door that serves a request to
   * a reader: the list (`ApprovalService.listRequests`: the inbox and the record's
   * approval panel), and the get and a decision's echo (`ApprovalService.loadRequest`),
   * whose step progress (`ApprovalService.attachFlowSteps`) names its steps the same way.
   *
   * [#35384] The engine is where an object's label is served from: its served
   * definition and its packaged base, so a renamed object is named by its
   * rename, as `/meta` names it.
   */
  readerLabels(context: ExecutionContext): ReaderLabels | undefined {
    let service: ReaderLabelI18n | undefined;
    try {
      service = this.i18nServiceSource?.();
    } catch {
      // The i18n service is optional and late-bound: the stored labels stand.
      return undefined;
    }
    return readerLabelsFor(service, context?.locale, this.engine);
  }

  /**
   * [#35418] The label a reader reads each of `positions` by: the reader's
   * language pack (`positions.<name>.label`), else the position's declared
   * `label` ({@link ApprovalServiceOptions.positionLabelSource}). A position
   * neither answers is left out, and the note names it by its name. Display
   * only: a failed read leaves the name standing, never fails the read.
   *
   * [#36308] With no `labels` (a caller who asked in no language, or the
   * submitter's notice, whose pack half is rendered per recipient at
   * delivery) only the declared label is read. The one resolver for every
   * door that names a no-approver slot.
   */
  async notePositionLabels(
    positions: readonly string[],
    labels: ReaderLabels | undefined,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const name of positions) {
      let label = labels?.positionLabel(name);
      if (!label && this.positionLabelSource) {
        try {
          const declared = await this.positionLabelSource(name);
          if (typeof declared === 'string' && declared.trim()) label = declared;
        } catch { /* display-only — the name stands */ }
      }
      if (label) out.set(name, label);
    }
    return out;
  }

  /**
   * Reference-typed fields (key + TARGET OBJECT) of an object's schema.
   *
   * The target is read through `referenceTargetOf` — the spec's single arbiter
   * of "what does this field point at" — and NOT through the materialized
   * `reference` carrier. For `user` the two differ, and the contract is
   * explicit about which one answers: `IMPLICIT_REFERENCE_TARGETS`
   * (`@objectstack/spec/data`) declares the target of a `user` field "a
   * CONSTANT OF THE TYPE, so `reference` on a `user` field materializes that
   * constant; it does not supply it. Metadata authored without it
   * (hand-written JSON, an AI author, a Studio form) is fully specified, not
   * under-specified." Gating on the carrier therefore dropped the spelling the
   * contract calls COMPLETE: a `{ type: 'user' }` field with no `reference`
   * was left out of inbox display enrichment with no refusal and no
   * diagnostic, so the reviewer read a raw user id where every other reference
   * field showed a name (Framework#4443 / cloud#983 is the same defect at the
   * expand gate, fixed there by the same arbiter).
   *
   * The type gate stays the three types this enrichment has always carried.
   * `tree` is a reference type too but is deliberately not added here: it takes
   * an author-chosen target, so admitting it would widen what the inbox
   * resolves rather than repair what it silently dropped.
   *
   * `referenceTargetOf` reads the carrier through `referenceCarrierOf`, so the
   * unreadable-carrier behaviour below is unchanged. That carrier is read
   * through the ONE arbiter instead of a truthiness gate: `String()` on an
   * object-valued `reference` produced the literal target name
   * `'[object Object]'`, and the sole consumer below hands the target straight
   * to `engine.find(<object name>)` — so an unreadable carrier became a query
   * for an object that can never exist, swallowed by that consumer's own
   * `catch`. Absence is the contract's answer (`FieldSchema.reference` is an
   * optional STRING) and is what this yields.
   *
   * The throw is caught PER FIELD, which is the deliberate difference between
   * this reader and the cascade seams in `@objectstack/objectql` that let the
   * arbiter propagate: those assert something positive about the schema on a
   * write path, while this is a best-effort display enrichment whose outer
   * `catch` returns `[]` — letting the throw reach it would drop EVERY
   * reference field of the object over one unreadable carrier. The entry is
   * dropped rather than pushed with the target absent because the consumer
   * uses it as the object name argument and has nothing to do with an entry
   * that carries none. The warning names THIS reader, because the message the
   * arbiter throws names itself.
   */
  resolveLookupFields(object: string): Array<{ key: string; reference: string }> {
    try {
      const schema: any = (this.engine as any).getSchema?.(object);
      const fields = schema?.fields ?? {};
      const out: Array<{ key: string; reference: string }> = [];
      for (const [key, f] of Object.entries<any>(fields)) {
        if (f?.type !== 'lookup' && f?.type !== 'master_detail' && f?.type !== 'user') continue;
        let reference: string | undefined;
        try {
          reference = referenceTargetOf(f);
        } catch (err: any) {
          this.logger?.warn?.(
            `[approvals] ApprovalService.resolveLookupFields: reference field "${object}.${key}" `
            + `left out of inbox display enrichment: ${err?.message ?? err}`,
          );
          continue;
        }
        if (reference) out.push({ key, reference });
      }
      return out;
    } catch { return []; }
  }

  /**
   * [#23637] The lookup-target objects of `objects` the reader may read at all,
   * by the security service's object-level read admission, asked once per
   * object before any of them is read as the reader
   * ({@link enrichRows}).
   *
   * A refused object is not read as the reader: its keys get no display value,
   * exactly as its refused caller-scoped read would answer, and it logs no
   * denial for a read the reader never asked for. ⛔ It is asked with the
   * reader's own envelope (minus the operation-private keys, as
   * `resolveReadableParentIds` sends it): no second derivation of authority,
   * and no muting of the middleware's log.
   *
   * It only ever NARROWS what is read: an admitted object is still read as the
   * reader, and that read still decides sharing, row-level rules and every gate
   * after the object-level arms. Fails CLOSED: an admission that throws (said
   * at `warn`, a fault rather than a denial), or answers anything but `true`,
   * refuses that object. With no security service composed, or one without the
   * optional `canReadObject`, every object is left to the caller-scoped read,
   * which still decides, so the absence can never widen the answer.
   */
  async admittedTargetObjects(objects: readonly string[], context: ExecutionContext): Promise<string[]> {
    let admission: ObjectReadAdmission | null | undefined;
    try {
      admission = this.objectReadAdmission?.();
    } catch {
      admission = undefined;
    }
    const canReadObject = admission?.canReadObject;
    if (typeof canReadObject !== 'function') return [...objects];
    const envelope = withoutOperationPrivateKeys((context ?? {}) as Record<string, unknown>);
    const admitted: string[] = [];
    for (const object of objects) {
      try {
        // `=== true`: an answer that is not a plain yes refuses (fail closed).
        if ((await canReadObject.call(admission, object, { ...envelope } as SecurityContext)) === true) {
          admitted.push(object);
        }
      } catch (err: any) {
        this.logger?.warn?.(
          `[approvals] ApprovalService.enrichRows: the object-level read admission for "${object}" failed, `
          + `so its titles are not resolved and the stored ids stand (fail-closed): ${err?.message ?? err}`,
        );
      }
    }
    return admitted;
  }

  /**
   * The subject records' titles and their objects' labels, keyed
   * `"<object> <id>"` and by object name: the LIVE half of how the approvals
   * list names a request's record ({@link enrichRows} sets
   * `record_title` and `object_label` from it, then falls back to the reader's
   * redacted payload snapshot for a title this read did not find).
   *
   * Batched: one read per object. Best-effort — an unregistered object or a
   * failed read leaves its entries unset.
   *
   * [#23594] Narrowed by the READER, with the answer that narrows the payload
   * snapshot (`served`, `ApprovalDisplay.servedSubjectFields`). The record
   * is read under the system context — the approver routinely has no read on
   * the subject object at all (#7497 ruling C: record access stays with object
   * permissions, sharing and row-level rules) — so the read itself narrows
   * nothing. The title is therefore picked from the record AS SERVED to this
   * reader: `redactSnapshot` keeps exactly the fields the snapshot keeps, the
   * snapshot fallback already picks from the redacted snapshot, and a display
   * field the reader may not read, or is served masked, gives no title — the
   * shape the redaction gives that field in the payload. A field the reader
   * may be served still names the record. This narrows only; nothing here
   * grants a reader anything.
   *
   * [#26181] A notification body names the record by the same rule, asked as
   * each recipient ({@link subjectNamesFor}).
   */
  async resolveSubjectDisplays(
    byObject: ReadonlyMap<string, ReadonlySet<string>>,
    served: ReadonlyMap<string, SnapshotFieldAnswer>,
  ): Promise<{ titles: Map<string, string>; objectLabels: Map<string, string> }> {
    const titles = new Map<string, string>();
    const objectLabels = new Map<string, string>();
    for (const [object, idSet] of byObject) {
      const label = this.objectLabelOf(object);
      if (label) objectLabels.set(object, label);
      try {
        await this.titlesAsServed(object, idSet, served.get(object) ?? WITHHELD, titles);
      } catch { /* object may be unregistered — the caller's fallback applies */ }
    }
    return { titles, objectLabels };
  }

  /**
   * [#23594 / #23618] Title the `ids` of `object` into `into` (keyed
   * `"<object> <id>"`), each picked from the record AS SERVED to the reader:
   * `readable` is the reader's served fields for `object`
   * (`ApprovalDisplay.servedFields`), and `redactSnapshot` keeps exactly
   * the fields the payload snapshot keeps, so a display field the reader may
   * not read, or is served masked, gives no title, while a field the reader may
   * be served still names the record. With no field-visibility source
   * installed (`unnarrowed`) the title passes through; a `withheld` answer
   * titles nothing, and nothing is read.
   *
   * The ONE spelling of how an approval read titles a record, shared by the
   * subject's `record_title` ({@link resolveSubjectDisplays})
   * and the lookup targets' `payload_display` ({@link enrichRows}).
   * The records are read under the system context, so the read narrows nothing
   * (#7497 ruling C: record access stays with object permissions, sharing and
   * row-level rules); only what is served from it is narrowed. Which `ids` are
   * read is the caller's: the subject's are every request's record, the
   * targets' only those the reader may read ([#23637], {@link enrichRows}).
   * Throws what the read throws; each caller keeps its own best-effort catch.
   */
  async titlesAsServed(
    object: string,
    ids: Iterable<string>,
    answer: SnapshotFieldAnswer,
    into: Map<string, string>,
  ): Promise<void> {
    if (answer.kind === 'withheld') return;
    const list = Array.from(ids);
    const displayField = this.resolveDisplayField(object);
    const recs = await this.engine.find(object, {
      where: { id: { $in: list } }, limit: list.length, context: this.systemContext,
    });
    for (const rec of (recs ?? []) as any[]) {
      const title = ApprovalDisplay.titleAsServed(rec, displayField, answer);
      if (rec?.id && title) into.set(`${object} ${rec.id}`, title);
    }
  }

  /**
   * The labels of `fields` of `object`, joined for one sentence, for each of
   * `recipients` who may read them there: the fields a notice to them may name.
   * Someone who may read none, or whose answer cannot be had, is absent.
   */
  async fieldLabelsFor(
    object: string, fields: readonly string[], recipients: readonly string[], organizationId: string | undefined,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const labels = this.resolveFieldLabels(object);
    const seam = this.fieldVisibilityAttachedSlot();
    for (const recipient of recipients) {
      try {
        let answer: SnapshotFieldAnswer = UNNARROWED;
        if (seam) {
          const context = await this.recipientContext(recipient, organizationId);
          if (!context) continue;
          answer = (await this.servedFields([object], context)).get(object) ?? WITHHELD;
        }
        if (answer.kind === 'withheld') continue;
        const readable = answer.kind === 'narrowed' ? answer.fields : fields;
        const named = fields.filter((f) => readable.includes(f)).map((f) => labels[f] ?? f);
        if (named.length) out.set(recipient, named.join(', '));
      } catch (err: any) {
        this.logger?.warn?.('[approvals] what a notification recipient may read could not be resolved — the notice names no field', {
          object, recipient, error: err?.message ?? String(err),
        });
      }
    }
    return out;
  }

  /**
   * [#26181 ruling A′] The name each of `recipients` reads for the record
   * `about` names in a notification body, the `{{record}}` beside the object's
   * label: its display title (ADR-0079 `nameField`,
   * `ApprovalDisplay.resolveDisplayField`) as THAT recipient may read it, else the
   * record id. Each notification is delivered to one named recipient — the
   * bell row and the e-mail alike — so, unlike the token-bearing action-link
   * pages (`action-link-pages.ts`), it has a reader to narrow for.
   *
   * The inbox's own rule, asked as the recipient rather than the reading
   * caller ({@link resolveSubjectDisplays}): the record is read under the
   * system context (#7497 ruling C), and the title is picked from it AS SERVED
   * to the recipient (`ApprovalDisplay.titleAsServed` over their `ApprovalDisplay.servedFields`
   * answer), so a title field the recipient may not read, or is served
   * masked, gives the id. So does a record with no title, one that cannot be
   * read, and a recipient whose envelope cannot be resolved (at `warn`): every
   * failure falls back to the id, never to a title.
   *
   * Cost: one record read per notice, and one envelope resolution
   * (`ApprovalDisplay.recipientContext`) plus one field-visibility ask per recipient —
   * only when a field-visibility seam is attached (the plugin always attaches
   * one, a security service installed or not) and the record has a title at
   * all. A notice reaches one recipient at most call sites, and a slate at
   * the others; the envelope is the one the administrators' slate already
   * resolves per member (`ApproverHolders.organizationAdministrators`).
   */
  async subjectNamesFor(
    about: { readonly object: string; readonly recordId: string },
    recipients: readonly string[],
    organizationId: string | undefined,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const displayField = this.resolveDisplayField(about.object);
    let record: any;
    try {
      const rows = await this.engine.find(about.object, {
        where: { id: about.recordId }, limit: 1, context: this.systemContext,
      });
      record = Array.isArray(rows) ? rows[0] : undefined;
    } catch (err: any) {
      this.logger?.warn?.('[approvals] the record a notification names could not be read — it is named by its id', {
        object: about.object, error: err?.message ?? String(err),
      });
      return names;
    }
    if (!record || !ApprovalDisplay.titleAsServed(record, displayField, UNNARROWED)) return names;
    // No seam attached at all (a host that composes none): every recipient
    // reads the title the inbox serves them, and no envelope needs resolving
    // to say so. With one attached, every recipient's envelope is resolved,
    // whether or not a source is installed behind it, and the title follows
    // their answer: whole when none is installed (`unnarrowed`), narrowed to
    // their fields, or none when the source has no answer for them.
    const seam = this.fieldVisibilityAttachedSlot();
    for (const recipient of recipients) {
      try {
        let answer: SnapshotFieldAnswer = UNNARROWED;
        if (seam) {
          const context = await this.recipientContext(recipient, organizationId);
          if (!context) continue;
          answer = (await this.servedFields([about.object], context)).get(about.object) ?? WITHHELD;
        }
        const title = ApprovalDisplay.titleAsServed(record, displayField, answer);
        if (title) names.set(recipient, title);
      } catch (err: any) {
        this.logger?.warn?.('[approvals] what a notification recipient may read could not be resolved — the record is named by its id', {
          object: about.object, recipient, error: err?.message ?? String(err),
        });
      }
    }
    return names;
  }

  /**
   * [#11040] May the free-text pushdown carry an arm on the SNAPSHOT column,
   * for THIS caller over THIS query's scope?
   *
   * `payload_json` is the one searched column whose contents the serve path
   * masks per reader (`redactPayloads`, #10749). A predicate over it is
   * evaluated by the driver against the column AT REST — unmasked, before
   * anything is served — so for a caller whose view of the snapshot is masked,
   * row membership answers questions about contents that caller may not read.
   * The other four arms are columns of `sys_approval_request` itself, which
   * every caller who can see the row reads whole; they are untouched. The
   * served-text arms (`servedTextArms`) are decided per object by the same
   * seam, so a record's title is searched only where it is served.
   *
   * ## The invariant this method exists to hold
   *
   * "This caller's view is masked" is read from **the same authority and the
   * same per-caller call as the serve path** — `resolveReadableSnapshotFields`,
   * asked as the CALLER (never the system context). A second, independently derived
   * notion of "redacted" — comparing the readable set against the object's
   * schema, say — would be a fresh source of drift, and drift between the
   * serve rule and the filter rule IS the defect this closes, reconstituted one
   * layer down. So the only "not masked" answer accepted here is the one serve
   * itself acts on: `unnarrowed`, no field-visibility source installed. When
   * the seam holds a concrete list the mask is IN FORCE, whether or not it
   * happens to remove a key from any particular row — a row-dependent question
   * no predicate can answer before rows exist. When it answers `withheld`,
   * serve hands the reader no snapshot at all, so the arm is dropped too.
   *
   * ## The two predicate-time cases
   *
   * Redaction is decided per ROW (each row names its own subject object, hence
   * its own readable set), but a filter is built before any row exists:
   *
   *  - **no seam attached** — a host that composes none: serve hands over
   *    every snapshot whole, so keeping the arm leaks nothing serve does not
   *    already hand over, and search is byte-for-byte unchanged. Checked
   *    first, and that order is load-bearing — see the next case.
   *  - **a seam attached** — the plugin always attaches one, a security
   *    service installed or not. The arm is admissible only for a scope of
   *    exactly one KNOWN object, and only where serve's own answer for it,
   *    asked as the caller, is `unnarrowed` (no source installed); a
   *    `narrowed` or `withheld` answer drops it. A scope spanning every object
   *    has nothing sound to ask about, so the arm is dropped there whatever
   *    is installed.
   *
   * Dropping an arm is strictly NARROWING: it never refuses a query and never
   * widens what comes back, so the fail-closed direction is cheap here and is
   * taken rather than reaching for a per-object predicate machine to avoid it.
   * Refusing the query outright would be the louder behaviour change, and is
   * deliberately not what this does.
   */
  async freeTextMayMatchSnapshot(
    objectInScope: string | undefined,
    context: ExecutionContext,
  ): Promise<boolean> {
    // No seam attached ⇒ serve narrows NOTHING, for every object.
    if (!this.fieldVisibilityAttachedSlot()) return true;
    // A seam attached: the scope must be one known object, or nothing is sound.
    const object = String(objectInScope ?? '').trim();
    if (!object) return false;
    // ⛔ Asked as the CALLER — the same question, of the same seam, that
    // `redactPayloads` asks for this object on the way out. Only an
    // `unnarrowed` answer serves the snapshot whole.
    const answer = await resolveReadableSnapshotFields(
      this.fieldVisibility, object, context, this.logger,
    );
    return answer.kind === 'unnarrowed';
  }

  /**
   * [#22738] May `payload_display` carry a title read from `target`, the object
   * a snapshot's lookup points at? Asked of the spec's one exposure decision
   * (ADR-0049) for `get`, the read `GET /data/{target}/{id}` performs and the
   * operation the data door's `$expand` and the dataset door's labels ask of
   * the same target. It takes no caller: the read runs under a system context.
   * [#23618] What is SERVED from that read is the reader's: the title is picked
   * from the target as served to the reader (`ApprovalDisplay.titlesAsServed`).
   * [#23637] And only for a target record the reader may read, asked as the
   * reader after this gate ({@link enrichRows}).
   *
   * A refused target is not read, so its key gets no display value and the
   * snapshot's stored id stands, the answer a deleted target already gets. A
   * declaration that cannot be read withholds too (fail-closed, at `warn`).
   */
  private servesPayloadDisplayTarget(target: string): boolean {
    let enable: EnableLike | null | undefined;
    try {
      enable = (this.engine as any).getSchema?.(target)?.enable;
    } catch (err: any) {
      this.logger?.warn?.(
        `[approvals] ApprovalService.enrichRows: the API exposure declaration of "${target}" could not be read, `
        + `so its titles are not resolved and the stored ids stand (fail-closed): ${err?.message ?? err}`,
      );
      return false;
    }
    return canServeApiOperation(enable, 'get');
  }

  /**
   * Attach inbox display fields to rows so clients never render a raw
   * identifier: `record_title`, `submitter_name`, `object_label`,
   * `pending_approver_names` (user-id approvers, and the platform
   * administrators' slot by its label), `payload_display`
   * (lookup foreign keys in the snapshot → referenced record titles), and
   * `payload_labels` (snapshot field keys → the target object's field labels,
   * in the reader's language).
   * Batched: one query per distinct object (target + referenced) plus one
   * `sys_user` lookup. Best-effort — a deleted record falls back to the
   * payload snapshot, and any failure leaves the field unset rather than
   * failing the list. [#22738] A referenced object whose declared exposure
   * does not serve `get` is not read ({@link servesPayloadDisplayTarget}).
   * [#23594] `record_title` is narrowed by the reader's `served` fields, the
   * answer the payload was redacted by (`ApprovalDisplay.resolveSubjectDisplays`).
   * [#23618] So is every `payload_display` title, by the reader's served fields
   * on the TARGET object: the lookup keys come from the already-redacted
   * snapshot, and the record a readable key points at is titled from the target
   * as served to `context`'s caller (`ApprovalDisplay.titlesAsServed`). A target display
   * field the reader may not be served gives that key no display value, so the
   * snapshot's stored id stands — the answer a deleted or exposure-refused
   * target gets. The targets' answers are asked through
   * `ApprovalDisplay.servedFields` into `served`, once per object per read, so a target
   * that is also a subject object reuses the subject's answer.
   * [#23637] And only a target RECORD the reader may read is titled at all:
   * the readable ids come from `resolveReadableParentIds` (`@objectstack/core`),
   * the one caller-scoped "which of these records may this caller read" answer
   * the parent-derived read gates ask, so the target object's object-level
   * read, sharing and row-level rules decide, as they do for the data door's
   * `$expand`. One ask per target object per read, of the objects the
   * security service's object-level read admission admits
   * (`ApprovalDisplay.admittedTargetObjects`), so an object the reader may
   * not read at all is not read as the reader. An unreadable target gets
   * no display value and its stored id stands, as a deleted one does. The
   * SUBJECT is not asked: its title and snapshot are served whatever the
   * reader's access to the subject record (#7497 ruling C, #10749).
   */
  async enrichRows(
    rows: ApprovalRequestRow[],
    served: Map<string, SnapshotFieldAnswer>,
    context: ExecutionContext,
  ): Promise<void> {
    if (!rows.length) return;

    // Record titles + object labels, batched per object.
    const byObject = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!r.object_name || !r.record_id) continue;
      let set = byObject.get(r.object_name);
      if (!set) { set = new Set(); byObject.set(r.object_name, set); }
      set.add(r.record_id);
    }
    const { titles, objectLabels } = await this.resolveSubjectDisplays(byObject, served);

    // Lookup foreign keys inside payload snapshots → referenced record titles.
    const lookupFieldsByObject = new Map<string, Array<{ key: string; reference: string }>>();
    const readerLabels = this.readerLabels(context);
    // Field key → label per object, for the snapshot summary's field names, in
    // the reader's language ([#46600]), else as authored.
    const fieldLabelsByObject = new Map<string, Record<string, string>>();
    for (const object of byObject.keys()) {
      const lookups = this.resolveLookupFields(object);
      if (lookups.length) lookupFieldsByObject.set(object, lookups);
      const labels = { ...this.resolveFieldLabels(object), ...readerLabels?.fieldLabels(object) };
      if (Object.keys(labels).length) fieldLabelsByObject.set(object, labels);
    }
    const refIds = new Map<string, Set<string>>();
    for (const r of rows) {
      const lookups = lookupFieldsByObject.get(r.object_name);
      const payload: any = r.payload;
      if (!lookups || !payload || typeof payload !== 'object') continue;
      for (const { key, reference } of lookups) {
        const v = payload[key];
        if (v == null || typeof v === 'object' || !String(v).trim()) continue;
        let set = refIds.get(reference);
        if (!set) { set = new Set(); refIds.set(reference, set); }
        set.add(String(v));
      }
    }
    const refTitles = new Map<string, string>();
    const exposed = Array.from(refIds.keys()).filter((object) => this.servesPayloadDisplayTarget(object));
    // [#23637] Only the target RECORDS the reader may read are titled: the
    // platform's one caller-scoped row-access answer, one ask per target object
    // per read, of the objects the reader may read at all. An object the reader
    // may not read, a row its sharing or row-level rules hide, and a deleted
    // record all come back absent, so that key gets no display value and the
    // snapshot's stored id stands.
    const admitted = await this.admittedTargetObjects(exposed, context);
    const readableIds = await resolveReadableParentIds(
      this.engine,
      context,
      new Map(admitted.map((object) => [object, refIds.get(object)!])),
    );
    const targets = admitted.filter((object) => (readableIds.get(object)?.size ?? 0) > 0);
    await this.servedFields(targets, context, served);
    for (const object of targets) {
      try {
        await this.titlesAsServed(object, readableIds.get(object)!, served.get(object) ?? WITHHELD, refTitles);
      } catch { /* referenced object unreadable — leave unresolved */ }
    }

    // Display names for submitters AND user-id approvers in one lookup.
    // `position:<p>` (and other `type:value` literals) are already readable.
    const userIdentifiers: Array<string | null | undefined> = [];
    for (const r of rows) {
      userIdentifiers.push(r.submitter_id);
      for (const a of r.pending_approvers ?? []) {
        if (a && !a.includes(':')) userIdentifiers.push(a);
      }
    }
    const names = await this.resolveUserNames(userIdentifiers);
    // [#34409 · ruling 7626577500 A] A row outside the reader's organization names it.
    await nameOtherOrganizations(this.engine, this.systemContext, rows, context);
    // The platform administrators' slot, labelled in the reader's language.
    const platformSlotLabel = readerLabels
      ?.sentence(approvalMessageKey('approvalPlatformAdminSlotLabel'), {}) ?? enMessages.approvalPlatformAdminSlotLabel;

    for (const r of rows as any[]) {
      const title = titles.get(`${r.object_name} ${r.record_id}`)
        ?? ApprovalDisplay.pickTitle(r.payload, undefined);
      if (title) r.record_title = title;
      const name = r.submitter_id ? names.get(String(r.submitter_id)) : undefined;
      if (name) r.submitter_name = name;
      const label = objectLabels.get(r.object_name);
      if (label) r.object_label = label;

      const approverNames: Record<string, string> = {};
      for (const a of r.pending_approvers ?? []) {
        const n = names.get(String(a));
        if (n) approverNames[a] = n;
        else if (isPlatformAdminAddress(String(a))) approverNames[a] = platformSlotLabel;
      }
      if (Object.keys(approverNames).length) r.pending_approver_names = approverNames;

      const lookups = lookupFieldsByObject.get(r.object_name);
      if (lookups && r.payload && typeof r.payload === 'object') {
        const display: Record<string, string> = {};
        for (const { key, reference } of lookups) {
          const v = (r.payload as any)[key];
          if (v == null) continue;
          const t = refTitles.get(`${reference} ${String(v)}`);
          if (t) display[key] = t;
        }
        if (Object.keys(display).length) r.payload_display = display;
      }

      // Field labels for the snapshot keys the summary renders (only keys
      // actually present in the payload — a deleted field's label is noise).
      const fieldLabels = fieldLabelsByObject.get(r.object_name);
      if (fieldLabels && r.payload && typeof r.payload === 'object') {
        const labels: Record<string, string> = {};
        for (const key of Object.keys(r.payload as Record<string, unknown>)) {
          const l = fieldLabels[key];
          if (l) labels[key] = l;
        }
        if (Object.keys(labels).length) r.payload_labels = labels;
      }
    }
  }

  /**
   * The body of `ApprovalService.localizeActionRows`, the service's public
   * face for the action-row render, which documents it: the reader-language
   * `step_label` and the platform's notes, in place, a read and never a write.
   * A row that carries the record title (`display_title`) has the step in it
   * named the same way: the formula ran on the stored label, before this.
   * `request_id` is an id, or the request itself where the read expanded it, as
   * the console's list and record page do.
   * The parent requests are read with the host's system context for their
   * label facts alone.
   */
  async localizeActionRows(rows: Array<Record<string, unknown>>, context: ExecutionContext): Promise<void> {
    const isSystemRow = (row: Record<string, unknown>): boolean => row.actor_id == null || row.actor_id === '';
    const requestIdOf = (row: Record<string, unknown>): string => {
      const ref = row.request_id;
      const id = ref && typeof ref === 'object' ? (ref as { id?: unknown }).id : ref;
      return typeof id === 'string' ? id : '';
    };
    const wantsStep = (row: Record<string, unknown>): boolean =>
      'step_label' in row && typeof row.step_name === 'string' && row.step_name !== '';
    const wantsNote = (row: Record<string, unknown>): boolean =>
      isSystemRow(row) && (row.action === 'comment' || row.action === 'cancel') && typeof row.id === 'string';
    const targets = rows.filter((row) => row && typeof row === 'object'
      && requestIdOf(row) !== '' && (wantsStep(row) || wantsNote(row)));
    if (targets.length === 0) return;
    const labels = this.readerLabels(context);
    if (!labels) return;

    const requestIds = [...new Set(targets.map(requestIdOf))];
    const found = await this.engine.find('sys_approval_request', {
      where: { id: requestIds.length === 1 ? requestIds[0] : { $in: requestIds } },
      fields: ['id', 'process_name', 'node_config_json', 'cancel_reason', 'object_name', 'record_id'],
      limit: requestIds.length,
      context: this.systemContext,
    });
    const requests = new Map<string, any>();
    for (const r of Array.isArray(found) ? found : []) if (r?.id != null) requests.set(String(r.id), r);

    /** Each request's notes, keyed by the action row each one explains. */
    const notes = new Map<string, (positionLabel: (name: string) => string | undefined) => string | undefined>();
    const positions = new Set<string>();
    for (const r of requests.values()) {
      const snapshot = parseJson<unknown>(r.node_config_json, undefined);
      const rescue = adminRescueNoteOf(snapshot);
      if (rescue) {
        for (const name of adminRescuePositions(rescue)) positions.add(name);
        notes.set(rescue.action_id, (label) => adminRescueNoteText(rescue, labels.sentence, label));
      }
      const exclusion = submitterExclusionNoteOf(snapshot);
      if (exclusion) notes.set(exclusion.action_id, () => submitterExclusionNoteText(exclusion, labels.sentence));
      for (const noApprover of noApproverNotesOf(snapshot)) {
        for (const name of noApproverPositions(noApprover)) positions.add(name);
        notes.set(noApprover.action_id, (label) => noApproverNoteText(noApprover, labels.sentence, label));
      }
    }
    const positionLabels = positions.size > 0 ? await this.notePositionLabels([...positions], labels) : new Map<string, string>();
    const positionLabel = (name: string): string | undefined => positionLabels.get(name);

    for (const row of targets) {
      const request = requests.get(requestIdOf(row));
      if (!request) continue;
      if (wantsStep(row)) {
        const flow = flowNameOfProcess(request.process_name);
        const stepLabel = flow ? labels.stepLabel(flow, String(row.step_name)) : undefined;
        if (stepLabel) {
          // The title ends with the step the formula read: the stored label,
          // else the step's machine name.
          const titled = String(row.step_label || row.step_name);
          if (typeof row.display_title === 'string' && row.display_title.endsWith(` · ${titled}`)) {
            row.display_title = row.display_title.slice(0, -titled.length) + stepLabel;
          }
          row.step_label = stepLabel;
        }
      }
      if (!wantsNote(row)) continue;
      let text: string | undefined;
      if (row.action === 'comment') {
        text = notes.get(String(row.id))?.(positionLabel);
      } else if (request.cancel_reason === RECORD_DELETED_CANCEL_REASON
        && typeof request.object_name === 'string' && request.object_name
        && request.record_id != null && request.record_id !== '') {
        const object = String(request.object_name);
        text = recordDeletedCancelNoteText(
          { object: labels.objectLabel(object) ?? object, record: String(request.record_id) },
          labels.sentence,
        );
      }
      if (text) row.comment = text;
    }
  }
}
