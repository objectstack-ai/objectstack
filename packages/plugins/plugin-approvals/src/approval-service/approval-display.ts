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
// with (`recipientContext`). `ApprovalService` builds exactly one
// `ApprovalDisplay` and asks it at every one of those reads. A module of the
// service: it imports nothing from `../approval-service.ts`, declares no
// execution context and writes no record. Every system read here is made with
// the one system context the host hands it (`systemContext`), so the
// service's declaration stays the only one. The field-visibility source and
// the tenancy posture are the service's late-bound slots, asked on every read
// through the getters the host hands in, never kept from construction.

import { resolveUserAuthzGrants, vetOrganizationClaim } from '@objectstack/core';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { TenancyPosture } from '@objectstack/spec/security';
import { isPlatformAdminAddress } from '../approver-address.js';
import { requestDisplayLabels, slateLabelOf } from '../display-labels.js';
import { redactSnapshot, resolveReadableSnapshotFields, type FieldVisibilitySource } from '../payload-redaction.js';
import { readerLabelsFor, type ReaderLabelI18n, type ReaderLabels } from '../reader-locale-labels.js';
import { enMessages } from '../translations/messages.js';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';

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
  /** The host's tenancy-posture slot, asked on every call (`attachTenancyPosture`). */
  readonly tenancyPosture: () => string | undefined;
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
  private readonly tenancyPosture: () => string | undefined;
  private readonly i18nServiceSource?: () => ReaderLabelI18n | undefined;
  private readonly positionLabelSource?: (positionName: string) => Promise<string | undefined>;

  constructor(deps: ApprovalDisplayDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.fieldVisibilitySlot = deps.fieldVisibility;
    this.tenancyPosture = deps.tenancyPosture;
    this.i18nServiceSource = deps.i18nServiceSource;
    this.positionLabelSource = deps.positionLabelSource;
  }

  /** The field-visibility source the host's slot holds now; `undefined` while none is attached. */
  private get fieldVisibility(): FieldVisibilitySource | undefined {
    return this.fieldVisibilitySlot();
  }

  /**
   * [#10749 / #23594] The subject fields the READING caller may be served, per
   * subject object of `rows` — {@link servedFields} for the
   * rows' subject objects.
   *
   * It is the ONE answer both serve-time narrowings of a row read: the payload
   * snapshot ({@link redactPayloads}) and the subject's title
   * (`ApprovalService.resolveSubjectDisplays`). One ask per object covers
   * a whole page of same-object requests, and the two can never disagree about
   * what a reader may see. `undefined` for an object is that seam's deliberate
   * pass-through, and it passes the title through exactly as it passes the
   * snapshot.
   */
  servedSubjectFields(
    rows: readonly ApprovalRequestRow[],
    context: ExecutionContext,
  ): Promise<Map<string, string[] | undefined>> {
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
   * (`ApprovalService.enrichRows`), and a target that is also a subject
   * object is narrowed by the same answer as the subject.
   */
  async servedFields(
    objects: Iterable<string>,
    context: ExecutionContext,
    served: Map<string, string[] | undefined> = new Map(),
  ): Promise<Map<string, string[] | undefined>> {
    for (const object of objects) {
      if (served.has(object)) continue;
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
   * Runs BEFORE `ApprovalService.enrichRows`, and that ordering is
   * load-bearing rather than incidental: `enrichRows` derives `payload_display`
   * (lookup foreign keys inside the snapshot resolved to referenced record
   * titles) and `payload_labels` (a label per snapshot key) by WALKING THE
   * SNAPSHOT'S OWN KEYS. Redact first and both derived maps are clean for free;
   * redact after and a restricted field's name, its authored label and the
   * title of the record it points at all still ship — the value would be gone
   * and the disclosure would not. The snapshot is also where the title falls
   * back to for a deleted subject, so that fallback is narrowed here too.
   */
  redactPayloads(rows: ApprovalRequestRow[], served: ReadonlyMap<string, string[] | undefined>): void {
    for (const r of rows as any[]) {
      if (r?.payload == null) continue;
      const readable = served.get(String(r.object_name ?? ''));
      if (readable === undefined) continue;
      r.payload = redactSnapshot(r.payload, readable).payload;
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
    for (const f of ApprovalDisplay.titleCandidates(displayField)) {
      const v = rec?.[f];
      if (v != null && String(v).trim() && f !== 'id') return String(v);
    }
    return undefined;
  }

  /**
   * Batch-resolve `sys_user` display names for identifiers that may be user
   * ids or emails. Best-effort — failures leave entries unresolved.
   *
   * [#23889] ⚠️ STORED COPIES: this answer is also written into rows, not only
   * served per read — `sys_approval_request.pending_approver_labels` and
   * `sys_approval_action.acted_as_label` (via {@link slotLabels}). A later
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
  ): Promise<{ names: Map<string, string>; failed: boolean }> {
    const names = new Map<string, string>();
    let failed = false;
    const targets = Array.from(new Set(identifiers.filter(Boolean))) as string[];
    if (!targets.length) return { names, failed };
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
          where: { email: { $in: unresolvedEmails } }, fields: ['email', 'name'],
          limit: unresolvedEmails.length, context: this.systemContext,
        });
        for (const u of (users ?? []) as any[]) {
          if (u?.email && u.name) names.set(String(u.email), String(u.name));
        }
      } catch { failed = true; }
    }
    return { names, failed };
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
    const persons = slots.filter((slot) => !!slot && !slot.includes(':'));
    const { names, failed } = await this.readUserNames(persons);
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
    return slots.map((slot) => {
      const name = names.get(slot);
      if (name) return name;
      // The platform administrators' slot names no person, so it reads by what it is.
      if (isPlatformAdminAddress(slot)) return enMessages.approvalPlatformAdminSlotLabel;
      const isPerson = !!slot && !slot.includes(':');
      return failed && isPerson ? null : slot;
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
   *    chain the approvals door serves;
   *  - `object_name` + `record_id` — the request's pointer pair;
   *  - `acted_as_label` — `acted_as` labelled by {@link slotLabels}; null when
   *    `acted_as` is, or when the slot's name could not be read.
   *
   * Every value is a column of the request the row's readers already read
   * (the decision log is served only where its request is,
   * `bindRequestChildReadGates`), or a name the approvals door already serves
   * them for it.
   */
  async actionRow(request: any, action: Record<string, unknown>): Promise<Record<string, unknown>> {
    const actedAs = typeof action.acted_as === 'string' && action.acted_as ? action.acted_as : null;
    const stepLabel = request ? requestDisplayLabels(request).current_step_label ?? null : null;
    return {
      ...action,
      step_label: stepLabel,
      object_name: request?.object_name ?? null,
      record_id: request?.record_id ?? null,
      // Null when the slot's name could not be read: the boot backfill retries.
      acted_as_label: actedAs ? (await this.slotLabels([actedAs]))[0] : null,
    };
  }

  /**
   * Field key → display label for an object's schema. Lets the inbox summary
   * show a human field name ("考核状态") instead of a title-cased machine key
   * ("Assessment Status"). For a single-locale project the schema label already
   * IS the localized string; symmetric with `resolveDisplayField`/lookup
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
   * The title of `rec` as served to a reader whose served fields are
   * `readable` (`undefined`: the seam's pass-through): picked from the record
   * after `redactSnapshot` keeps only those fields. Shared by
   * `ApprovalService.titlesAsServed` and a notification's per-recipient name
   * (`ApprovalService.subjectNamesFor`).
   */
  static titleAsServed(rec: any, displayField: string | undefined, readable: string[] | undefined): string | undefined {
    const asServed = readable === undefined ? rec : redactSnapshot(rec, readable).payload;
    return ApprovalDisplay.pickTitle(asServed, displayField);
  }

  /**
   * An object's schema label, or `undefined` — the one spelling of "the
   * object's label" the inbox row (`ApprovalService.resolveSubjectDisplays`)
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
   * address names the account that carries it; one that no account carries
   * has no envelope (`undefined`).
   */
  async recipientContext(
    recipient: string,
    organizationId: string | undefined,
  ): Promise<ExecutionContext | undefined> {
    let userId = recipient;
    if (recipient.includes('@')) {
      const rows = await this.engine.find('sys_user', {
        where: { email: recipient }, fields: ['id'], limit: 1, context: this.systemContext,
      });
      const id = Array.isArray(rows) ? (rows[0] as any)?.id : undefined;
      if (id == null || String(id) === '') return undefined;
      userId = String(id);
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
}
