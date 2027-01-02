// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * display-label-backfill — the boot-time fill of the approval lists' display
 * columns on rows written before those columns existed (#23889).
 *
 * ## Why rows need filling
 *
 * The approval lists are generic list views: they show stored columns only.
 * Their columns are engine-written display snapshots — on
 * `sys_approval_request` the flow's and step's labels (`process_label`,
 * `current_step_label`) and whom a pending request waits on
 * (`pending_approver_labels`); on `sys_approval_action` the step label, the
 * record pointer (`object_name` + `record_id`) and the label of the slot taken
 * (`acted_as_label`). The live writers set them on every new write, but a row
 * written before them holds null, and most such rows are never written again:
 * a terminal request, and every action row (append-only). Without this pass an
 * upgraded deployment's lists show blank cells where they showed the machine
 * names before, permanently, while the approvals door serves labels for the
 * same rows from the node-config snapshot.
 *
 * ## What it fills, and from what
 *
 * Every value comes from stored data, by the same rule the live writer uses:
 *
 *  - request `process_label` / `current_step_label` — `requestDisplayLabels`
 *    (`display-labels.ts`), the chain the approvals door serves, so the two
 *    doors agree and the pass leaves no request blank;
 *  - request `pending_approver_labels`, on a `pending` row with a slate —
 *    `slateLabels`, the live writers' own labeller;
 *  - action `step_label` / `object_name` / `record_id` — from its request
 *    (filled first), exactly what `actionRow` copies on a new action; an
 *    action whose request no longer exists keeps a null pointer; where no
 *    request gives a step label, it is the action's own humanized `step_name`;
 *  - action `acted_as_label` — `actedAsLabels`, the live writers' own rule: whom
 *    the actor stood in for, and the empty string where the slot was their own.
 *    A row that already holds a label keeps it, also one an earlier release
 *    labelled with the actor's own name: this pass fills, it corrects nothing.
 *
 * ## Each row keeps its `updated_at`
 *
 * Every write passes the row's `updated_at` back under `preserveAudit`
 * ({@link PRESERVING_CONTEXT}) — on a request, the value the row holds when it
 * is re-read just before the write — so a filled request keeps its place in
 * the lists that sort on it. A row with no stored `updated_at` takes the write's
 * instant: no update can keep it null. Where `plugin-audit` is composed, the
 * write still records one system entry in the audit log and one in the record's
 * activity timeline for each row it fills.
 *
 * ## Idempotent, null-only, and run at every boot
 *
 * Each write names only columns that are null on the row as it stands just
 * before the write: a request is re-read by id first, and its waiting-on is
 * written only while it is still pending on the slate the names were read for.
 * So a value a live writer stored before that re-read is never overwritten;
 * what remains is the one engine call between the re-read and the write, the
 * window `plugin-audit`'s comment-parent-pair backfill accepts. No live writer
 * updates an action row, so the action pass writes from its page read. A
 * second run over an unchanged database writes nothing
 * (`display-label-backfill.integration.test.ts` asserts both). A label the labeller could not produce — a failed `sys_user`
 * read, which `slotLabels` reports as null rather than freezing a raw address
 * — stays null and is retried on the next boot. Both walks are seek walks over
 * the predicate "a display column is null", so a row this pass fills leaves the
 * predicate behind it, and a row it cannot fill is passed once per boot.
 * Wired on `kernel:ready` after the action-slot backfill, whose `acted_as`
 * writes this pass then labels if that pass could not.
 */

import { keysetWalk } from '@objectstack/types';
import { prettifyMachineName, requestDisplayLabels, slateLabelOf, type ActedAs } from './display-labels.js';

/**
 * The engine surface the fill needs — a structural subset of
 * `ApprovalEngine`, so the module can be driven by the real ObjectQL engine in
 * its pin without pulling the service in.
 */
export interface DisplayLabelBackfillEngine {
  find(object: string, options?: unknown): Promise<unknown[]>;
  update(object: string, data: unknown, options?: unknown): Promise<unknown>;
}

/**
 * The approval service's own slot labeller, as the live writers call it
 * (`slotLabelSourceOf` in `approval-service.ts`): one label per slot, null for
 * a person slot whose name could not be read. It takes the whole page's slots
 * in one call, so a page costs one `sys_user` read (two when an email slot
 * does not resolve by id), never one per row. `actedAsLabels` is the same for
 * the slots actions took: the empty string where the slot was the actor's own.
 */
export interface SlotLabelSource {
  slotLabels(slots: readonly string[]): Promise<Array<string | null>>;
  actedAsLabels(actions: readonly ActedAs[]): Promise<Array<string | null>>;
}

/** What one run wrote. */
export interface DisplayLabelBackfillResult {
  /** Request rows that got at least one display column. */
  requestsFilled: number;
  /** Action rows that got at least one display column. */
  actionsFilled: number;
}

const SYSTEM_CONTEXT = { isSystem: true, positions: [], permissions: [] };
/**
 * Writes keep each row's own `updated_at`: filling a derived display column is
 * not an edit of the request or the action, and the request lists sort on
 * `updated_at`. `preserveAudit` makes the engine's update stamp and the SQL
 * driver keep the value the write passes back (the read row's), the same way
 * `plugin-audit`'s comment-parent-pair backfill does. A row with no stored
 * `updated_at` passes none, and the write stamps as usual.
 */
const PRESERVING_CONTEXT = { ...SYSTEM_CONTEXT, preserveAudit: true };
const PAGE = 500;

/** What the request pass reads — on the page, and again on the row just before its write. */
const REQUEST_FIELDS = [
  'id', 'status', 'process_name', 'current_step', 'node_config_json', 'pending_approvers',
  'process_label', 'current_step_label', 'pending_approver_labels', 'updated_at',
];

/** The read row's own `updated_at`, to hand back on the write. */
function keptStamp(row: Record<string, unknown>): Record<string, unknown> {
  return row.updated_at !== undefined && row.updated_at !== null ? { updated_at: row.updated_at } : {};
}

/** Label every distinct slot on the page in one labeller call. */
async function pageLabels(labels: SlotLabelSource, slots: Iterable<string>): Promise<Map<string, string | null>> {
  const distinct = [...new Set(slots)];
  const out = new Map<string, string | null>();
  if (!distinct.length) return out;
  const answered = await labels.slotLabels(distinct);
  distinct.forEach((slot, i) => out.set(slot, answered[i] ?? null));
  return out;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function slateOf(raw: unknown): string[] {
  return typeof raw === 'string' ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
}

/**
 * Run both passes. Throws on a failed read or write — the caller logs it, and
 * the next boot retries: every write is keyed by id and fills only columns
 * that were null, so a partial run completes on the next one.
 */
export async function backfillApprovalDisplayLabels(
  engine: DisplayLabelBackfillEngine,
  labels: SlotLabelSource,
  options: { pageSize?: number } = {},
): Promise<DisplayLabelBackfillResult> {
  const pageSize = options.pageSize ?? PAGE;
  let requestsFilled = 0;
  let actionsFilled = 0;

  // Pass 1 — requests with a null display column.
  const requests = keysetWalk<Record<string, unknown>>(
    (q) => engine.find('sys_approval_request', {
      ...q,
      fields: REQUEST_FIELDS,
      context: SYSTEM_CONTEXT,
    }) as Promise<Record<string, unknown>[]>,
    {
      where: {
        $or: [
          { process_label: { $null: true } },
          { current_step_label: { $null: true } },
          { status: 'pending', pending_approver_labels: { $null: true } },
        ],
      },
      pageSize,
    },
  );
  for await (const rows of requests.pages()) {
    const waitingOnSlots = rows
      .filter((row) => row.status === 'pending' && !nonEmpty(row.pending_approver_labels))
      .flatMap((row) => slateOf(row.pending_approvers));
    const named = await pageLabels(labels, waitingOnSlots);
    for (const paged of rows) {
      const id = nonEmpty(paged.id);
      if (!id) continue;
      // The page is a snapshot; live writers keep writing pending requests while
      // this pass runs — the boot SLA / dead-run sweep this plugin starts itself
      // (not awaited), and every other node. So the row is RE-READ by id
      // immediately before its write, and the patch is computed from that row:
      // only columns still null there, the stamp it holds now, and the
      // waiting-on only for the slate the names were read for. That narrows the
      // read-then-write race to the one engine call, as `plugin-audit`'s
      // comment-parent-pair backfill does. ⛔ No conditional `where` on the
      // update: that would put the write on the predicate path.
      const reread = ((await engine.find('sys_approval_request', {
        where: { id }, fields: REQUEST_FIELDS, limit: 1, context: SYSTEM_CONTEXT,
      })) as Record<string, unknown>[])[0];
      if (!reread) continue;
      const patch: Record<string, unknown> = {};
      const chain = requestDisplayLabels(reread);
      if (!nonEmpty(reread.process_label) && chain.process_label) patch.process_label = chain.process_label;
      if (!nonEmpty(reread.current_step_label) && chain.current_step_label) {
        patch.current_step_label = chain.current_step_label;
      }
      // Whom it waits on: only while it is still pending on the very slate the
      // page's names were read for. A slate that moved was moved by a live
      // writer, which wrote that slate's own labels (or cleared them).
      if (
        reread.status === 'pending'
        && !nonEmpty(reread.pending_approver_labels)
        && paged.status === 'pending'
        && reread.pending_approvers === paged.pending_approvers
      ) {
        const slate = slateOf(reread.pending_approvers);
        const waitingOn = slate.length ? slateLabelOf(slate.map((slot) => named.get(slot) ?? null)) : null;
        if (waitingOn) patch.pending_approver_labels = waitingOn;
      }
      if (!Object.keys(patch).length) continue;
      await engine.update('sys_approval_request', { id, ...patch, ...keptStamp(reread) }, { context: PRESERVING_CONTEXT });
      requestsFilled++;
    }
  }

  // Pass 2 — actions with a null display column, copied from their request
  // (which pass 1 has just filled).
  const actions = keysetWalk<Record<string, unknown>>(
    (q) => engine.find('sys_approval_action', {
      ...q,
      fields: ['id', 'request_id', 'step_name', 'actor_id', 'acted_as', 'step_label', 'object_name', 'record_id', 'acted_as_label', 'updated_at'],
      context: SYSTEM_CONTEXT,
    }) as Promise<Record<string, unknown>[]>,
    {
      where: {
        $or: [
          { step_label: { $null: true } },
          { object_name: { $null: true } },
          { record_id: { $null: true } },
          { acted_as: { $null: false }, acted_as_label: { $null: true } },
        ],
      },
      pageSize,
    },
  );
  for await (const rows of actions.pages()) {
    const requestIds = [...new Set(rows.map((r) => nonEmpty(r.request_id)).filter((v): v is string => v !== null))];
    const parents = new Map<string, Record<string, unknown>>();
    if (requestIds.length) {
      const found = (await engine.find('sys_approval_request', {
        where: { id: { $in: requestIds } },
        fields: ['id', 'object_name', 'record_id', 'current_step', 'current_step_label', 'node_config_json', 'process_name'],
        limit: requestIds.length,
        context: SYSTEM_CONTEXT,
      })) as Record<string, unknown>[];
      for (const p of found ?? []) {
        const pid = nonEmpty(p.id);
        if (pid) parents.set(pid, p);
      }
    }
    // Null, not empty: an empty label is an answer (`ACTED_FOR_THEMSELVES`).
    const unlabelled = rows.filter((row) => nonEmpty(row.acted_as) && (row.acted_as_label ?? null) === null);
    const answered = unlabelled.length
      ? await labels.actedAsLabels(unlabelled.map((row) => ({ actedAs: nonEmpty(row.acted_as), actorId: nonEmpty(row.actor_id) })))
      : [];
    const actedAsLabels = new Map(unlabelled.map((row, i) => [row, answered[i] ?? null]));
    for (const row of rows) {
      const id = nonEmpty(row.id);
      if (!id) continue;
      const parent = parents.get(nonEmpty(row.request_id) ?? '');
      const patch: Record<string, unknown> = {};
      if (!nonEmpty(row.step_label)) {
        const stepLabel = (parent ? requestDisplayLabels(parent).current_step_label : undefined)
          ?? prettifyMachineName(row.step_name);
        if (stepLabel) patch.step_label = stepLabel;
      }
      if (parent && !nonEmpty(row.object_name) && nonEmpty(parent.object_name)) patch.object_name = parent.object_name;
      if (parent && !nonEmpty(row.record_id) && nonEmpty(parent.record_id)) patch.record_id = parent.record_id;
      const actedAsLabel = actedAsLabels.get(row) ?? null;
      if (actedAsLabel !== null) patch.acted_as_label = actedAsLabel;
      if (!Object.keys(patch).length) continue;
      await engine.update('sys_approval_action', { id, ...patch, ...keptStamp(row) }, { context: PRESERVING_CONTEXT });
      actionsFilled++;
    }
  }

  return { requestsFilled, actionsFilled };
}
