// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { BulkActionDefSchema, BulkActionParamSchema, BulkActionResultSchema } from './bulk-action.zod';
import { FieldSchema } from '../data/field.zod';
import { formatZodError } from '../shared/error-map.zod';

/** Parse and return the flattened issue messages (empty = clean). */
const reject = (input: unknown): string[] => {
  const r = BulkActionDefSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

const ok = (input: unknown) => {
  const r = BulkActionDefSchema.safeParse(input);
  if (!r.success) throw new Error(`expected parse to succeed:\n${r.error.issues.map((i) => i.message).join('\n')}`);
  return r.data;
};

describe('BulkActionDefSchema — the def shape is typed, not `z.any()`', () => {
  describe('— the shapes real views author today keep parsing', () => {
    // Lifted verbatim from `examples/app-showcase/src/ui/views/project.view.ts`
    // and `task.view.ts`. Typing a key that was `z.record(z.any())` is only
    // safe if the surface it governed still fits, so the specimens are the
    // regression guard, not a hand-written approximation.
    it('accepts the showcase aggregate def', () => {
      expect(ok({ name: 'showcase_recalc_selection', operation: 'custom', execution: 'aggregate' }))
        .toMatchObject({ name: 'showcase_recalc_selection', execution: 'aggregate' });
    });

    it('accepts a mass update with a select param', () => {
      const def = ok({
        name: 'set_labels',
        label: 'Set Labels',
        operation: 'update',
        confirmText: 'Set these labels on every selected project?',
        params: [{
          name: 'labels',
          label: 'Labels',
          type: 'select',
          multiple: true,
          required: true,
          options: [{ label: 'Frontend', value: 'frontend' }, { label: 'QA', value: 'qa' }],
        }],
      });
      expect(def.params?.[0]).toMatchObject({ name: 'labels', type: 'select', multiple: true });
    });

    it('accepts a lookup param with `object` / `labelField`', () => {
      // The bulk-dialog spelling of what an ActionParam calls `reference`.
      // Documented divergence — see the module header; the point of typing it
      // is that the divergence is now written down instead of implied.
      const def = ok({
        name: 'assign_team',
        operation: 'update',
        params: [{ name: 'team_members', type: 'lookup', object: 'sys_user', labelField: 'name', multiple: true }],
      });
      expect(def.params?.[0]).toMatchObject({ object: 'sys_user', labelField: 'name' });
    });

    // ── RE-JUDGED, NOT RE-SPELLED (commit adabccf5f) ───────────────────────
    // This case used to be `forwards unknown WIDGET config on a param — the
    // renderer declares a catch-all`, and it asserted that `min`/`max`/`step`
    // rode through. That is the exact behaviour letter A removed, so the
    // fixture could not be repaired by changing a spelling: what it pinned is
    // gone, and the honest replacement pins the REFUSAL plus the prescription
    // that now has to carry an author across. The keys really are read by a
    // widget once they reach the field bag — which is why the message says so
    // instead of implying the renderer ignores them.
    it('REFUSES unknown widget config on a param, and the rejection names where the vocabulary IS real', () => {
      const issues = reject({
        name: 'reschedule',
        operation: 'update',
        params: [{ name: 'shift_days', type: 'number', min: 1, max: 90, step: 1 }],
      }).join('\n');
      expect(issues).toContain('min');
      expect(issues).toContain('FieldSchema');
      // ⛔ The prescription must NOT send this author to the field: a key
      // declared there reaches the bulk dialog only through a PROMOTED action
      // (placed at `selection`), and of this family only `accept` / `maxSize` and the
      // five lookup picker settings (`allowCreate` among them since #36919) make that trip. They are named by subject,
      // so the rejection says which route and which keys rather than implying
      // `min` would follow.
      expect(issues).toContain('placed at `selection`');
      expect(issues).toContain('`accept` / `maxSize`');
    });

    // ── DELIBERATE OPENNESS — DO NOT "FIX" THIS INTO A STRICT SITE ──────────
    // This assertion exists to be found by the next strictness sweep (#4001)
    // and to stop it. `params[].options[]` is `.passthrough()` ON PURPOSE, on
    // measured evidence rather than symmetry with its parent:
    //
    //   - `bulkParamToField` SPREADS every option entry into the field
    //     metadata — `options?.map(o => ({ ...o, value: String(o.value) }))`,
    //     objectui `packages/plugin-grid/src/components/bulkParamToField.ts:131`
    //   - the vocabulary it lands in is `SelectOptionMetadata` (objectui
    //     `packages/types/src/field-types.ts:288`), which declares `color` /
    //     `icon` / `disabled` / `visibleWhen` beyond `{ label, value }` and
    //     reads them (`option?.color`, `packages/fields/src/index.tsx:1089`)
    //
    // So a strip here does not protect an author from a typo; it deletes
    // widget config the renderer would have honoured, silently — exactly the
    // failure mode the def LEVEL's strictness exists to catch. Until the
    // 2026-08-03 re-measure this level was bare strip while the ledger prose
    // already called it open (maintainer verdict A: make the code match).
    it('forwards unknown WIDGET config on an OPTION — deliberately open, not an oversight', () => {
      const def = ok({
        name: 'set_stage',
        operation: 'update',
        params: [{
          name: 'stage',
          type: 'select',
          options: [
            { label: 'In Review', value: 'in_review', color: '#8B5CF6', icon: 'eye' },
            { label: 'Done', value: 'done', disabled: true, visibleWhen: "current_user.is_admin" },
          ],
        }],
      });
      const options = def.params?.[0]?.options;
      expect(options?.[0]).toMatchObject({ label: 'In Review', value: 'in_review', color: '#8B5CF6', icon: 'eye' });
      expect(options?.[1]).toMatchObject({ disabled: true, visibleWhen: 'current_user.is_admin' });
    });

    it('an option still requires the declared pair to be well-typed', () => {
      // Open ≠ shapeless: passthrough forwards UNDECLARED keys, it does not
      // relax the two keys the executor and the widget both read.
      expect(reject({
        name: 'set_stage',
        operation: 'update',
        params: [{ name: 'stage', type: 'select', options: [{ value: 'done' }] }],
      }).join('\n')).toMatch(/params\.0\.options\.0\.label/);
    });
  });

  describe('— a mis-spelled key is an error, not a silent default', () => {
    it('names the offending key and the canonical one', () => {
      const issues = reject({ name: 'set_labels', opeartion: 'update' });
      expect(issues.join('\n')).toContain('`opeartion` → `operation`');
    });

    it('catches the aggregate typo that silently costs N requests', () => {
      // `excution: 'aggregate'` parsed before #4457, leaving the def in
      // per-record mode: the endpoint written for ONE `_selectedIds` call gets
      // N calls instead — the exact defect objectui#3139 existed to fix.
      const issues = reject({ name: 'recalc_selection', operation: 'custom', excution: 'aggregate' });
      expect(issues.join('\n')).toContain('`excution` → `execution`');
    });

    it('renames `mode` onto `execution` — the alias an ACTION deliberately lacks', () => {
      // The def aliases `mode`; `ActionSchema` must NOT, because there `mode`
      // is a declared key (create/edit/delete/custom) and renaming it would eat
      // a real declaration — pinned in `action-dispatch-contract.test.ts`. The
      // two surfaces' alias tables differ by exactly this entry, so without
      // this assertion deleting the def-side `mode` alias reds nothing while
      // silently falsifying that comparison.
      const issues = reject({ name: 'recalc_selection', operation: 'custom', mode: 'aggregate' });
      expect(issues.join('\n')).toContain('`mode` → `execution`');
    });

    it('refuses a hand-written `actionDef` with the reason, not a spelling hint', () => {
      const issues = reject({
        name: 'recalc_selection',
        operation: 'custom',
        execution: 'aggregate',
        actionDef: { type: 'api', endpoint: '/whatever' },
      });
      expect(issues.join('\n')).toContain('attached by the renderer, not authored');
      expect(issues.join('\n')).toContain('past the action registry');
    });

    it('prescribes the view-side replacement for the retired `bulkEnabled`', () => {
      const issues = reject({ name: 'mark_done', operation: 'update', bulkEnabled: true });
      expect(issues.join('\n')).toContain('retired in spec 17');
    });
  });

  describe("— `operation: 'custom'` must say which dispatch it means", () => {
    it('rejects a custom def with no execution mode', () => {
      // Without `execution: 'aggregate'` the renderer attaches no `actionDef`,
      // and the executor's custom branch resolves to `Promise.resolve()` per
      // row: N green ticks, zero work (ADR-0078 — reports success, does
      // nothing).
      const issues = reject({ name: 'generate_qr_zip', operation: 'custom' });
      expect(issues.join('\n')).toContain('treats as a no-op');
      // Both legal forms are named, so the fix does not need the source.
      expect(issues.join('\n')).toContain("add `'selection'` to the `locations` of the action \"generate_qr_zip\"");
      expect(issues.join('\n')).toContain("`execution: 'aggregate'`");
    });

    it("rejects an explicit `execution: 'perRecord'` for the same reason", () => {
      // The default spelled out loud is still the inert shape — the per-record
      // form is `bulkActions`, not a def.
      expect(reject({ name: 'generate_qr_zip', operation: 'custom', execution: 'perRecord' }).join('\n'))
        .toContain('treats as a no-op');
    });
  });

  describe('— keys the executor would never read are refused, not dropped', () => {
    it('rejects `execution` on a data-plane operation', () => {
      expect(reject({ name: 'set_labels', operation: 'update', execution: 'aggregate' }).join('\n'))
        .toContain("only applies to `operation: 'custom'`");
    });

    it('rejects `patch` outside an update', () => {
      expect(reject({ name: 'purge', operation: 'delete', patch: { archived: true } }).join('\n'))
        .toContain("only applies to `operation: 'update'`");
    });

    it('rejects `params` on a delete — a bulk delete takes ids only', () => {
      expect(reject({ name: 'purge', operation: 'delete', params: [{ name: 'why', type: 'text' }] }).join('\n'))
        .toContain('the executor never reads');
    });

    it('rejects `batchSize` on an aggregate def and points at `maxRecords`', () => {
      const issues = reject({ name: 'gen_zip', operation: 'custom', execution: 'aggregate', batchSize: 25 });
      expect(issues.join('\n')).toContain('ONE call by definition');
      expect(issues.join('\n')).toContain('`maxRecords`');
    });

    it('keeps `batchSize` legal on the data-plane operations it governs', () => {
      expect(ok({ name: 'set_labels', operation: 'update', batchSize: 25 }).batchSize).toBe(25);
      expect(ok({ name: 'purge', operation: 'delete', batchSize: 25 }).batchSize).toBe(25);
    });
  });

  describe('— floor', () => {
    it('requires `name` and `operation`', () => {
      expect(reject({}).length).toBeGreaterThan(0);
      expect(reject({ name: 'set_labels' }).join('\n')).toContain('operation');
      expect(reject({ operation: 'update' }).join('\n')).toContain('name');
    });

    it('holds `name` to the same identifier rule as an action', () => {
      // An aggregate def's `name` IS an action name — a different spelling
      // rule here would let a def name something no action could be called.
      expect(reject({ name: 'Set Labels', operation: 'update' }).length).toBeGreaterThan(0);
    });

    it('accepts a bare `visible` CEL string and the `{ dialect, source }` envelope', () => {
      expect(ok({ name: 'purge', operation: 'delete', visible: "'admin' in current_user.positions" }).visible)
        .toBeDefined();
      expect(ok({ name: 'purge', operation: 'delete', visible: { dialect: 'cel', source: 'true' } }).visible)
        .toBeDefined();
    });
  });

  describe('— `requiredPermissions` is declarable on every def form (ADR-0066 D4)', () => {
    // The renderer filtered on this key from objectui#3492 on, while the schema
    // rejected every attempt to write it — `enforced ≠ declarable`. The forms
    // below are the ones that USED to have no legal spelling: a data-plane def
    // dispatches no action, so there is nothing to inherit a gate from.
    it('accepts the gate on an inline `delete` def — the form with nowhere to inherit from', () => {
      const def = ok({ name: 'purge_projects', operation: 'delete', requiredPermissions: ['showcase.restricted_ops'] });
      expect(def.requiredPermissions).toEqual(['showcase.restricted_ops']);
    });

    it('accepts the gate on a declarative `update` + `patch` def', () => {
      const def = ok({
        name: 'archive_projects',
        operation: 'update',
        patch: { status: 'archived' },
        requiredPermissions: ['plan.push_down'],
      });
      expect(def.requiredPermissions).toEqual(['plan.push_down']);
    });

    it('accepts the gate on an aggregate custom def alongside the inherited route', () => {
      // Legal but usually redundant — an aggregate def already inherits the
      // named action's declaration. Authored here, the authored key wins the
      // renderer's merge, so it must parse rather than force the inherit path.
      const def = ok({
        name: 'recalc_selection',
        operation: 'custom',
        execution: 'aggregate',
        requiredPermissions: ['showcase.export_data'],
      });
      expect(def.requiredPermissions).toEqual(['showcase.export_data']);
    });

    it('accepts several capabilities — the renderer ANDs them', () => {
      const def = ok({
        name: 'purge_projects',
        operation: 'delete',
        requiredPermissions: ['showcase.export_data', 'showcase.restricted_ops'],
      });
      expect(def.requiredPermissions).toHaveLength(2);
    });

    it('accepts `requiredPermissions: []` — the explicit always-pass declaration', () => {
      expect(ok({ name: 'purge_projects', operation: 'delete', requiredPermissions: [] }).requiredPermissions)
        .toEqual([]);
    });

    it('stays optional — a def without it parses exactly as before', () => {
      expect(ok({ name: 'purge_projects', operation: 'delete' }).requiredPermissions).toBeUndefined();
    });

    it('rejects a bare-string declaration — the gate is a list, never a scalar', () => {
      expect(reject({ name: 'purge_projects', operation: 'delete', requiredPermissions: 'showcase.restricted_ops' })
        .join('\n')).toContain('requiredPermissions');
    });

    it('renames the `ActionSchema` near-misses onto the canonical key', () => {
      expect(reject({ name: 'purge_projects', operation: 'delete', permissions: ['x'] }).join('\n'))
        .toContain('`permissions` → `requiredPermissions`');
      expect(reject({ name: 'purge_projects', operation: 'delete', requiredCapabilities: ['x'] }).join('\n'))
        .toContain('`requiredCapabilities` → `requiredPermissions`');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Commit adabccf5f — maintainer ruling batch #146 item 4, letter A.
  //
  // The card that produced this ruling turned on ONE measurement: the open
  // shape accepted `zzz_nonsense_key_that_no_producer_emits_8755` in the same
  // run that it accepted `dependsOn`, so its accept licensed neither. Both legs
  // are pinned here in their POST-close form — the nonsense key is refused, and
  // `dependsOn` parses because it is declared, not because nothing is checked.
  // Keep the pair together: a `dependsOn` assertion alone would go green again
  // the day someone re-opens the shape.
  // ─────────────────────────────────────────────────────────────────────────
  describe('— the shape is closed, so its accept means something', () => {
    const NONSENSE = 'zzz_nonsense_key_that_no_producer_emits_8755';

    it('CONTROL (negative): the nonsense key the card measured is now refused by name', () => {
      const r = BulkActionParamSchema.safeParse({ name: 'p', type: 'text', [NONSENSE]: 1 });
      expect(r.success).toBe(false);
      if (r.success) return;
      expect(r.error.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
      expect(JSON.stringify(r.error.issues)).toContain(NONSENSE);
    });

    it('CONTROL (positive): a minimal valid param still parses — the door refuses, it does not jam', () => {
      expect(BulkActionParamSchema.safeParse({ name: 'p', type: 'text' }).success).toBe(true);
    });

    it('the twin refuses the same nonsense key — one strictness across both param surfaces', () => {
      // `ActionParamSchema` has been strict since #3746; this is the asymmetry
      // the card was filed about, now closed from the other side.
      const r = BulkActionParamSchema.safeParse({ name: 'p', type: 'text', [NONSENSE]: 1 });
      expect(r.success).toBe(false);
    });

    it('`dependsOn` is DECLARED — both authored forms parse', () => {
      const def = ok({
        name: 'reassign',
        operation: 'update',
        params: [
          { name: 'account', type: 'lookup', object: 'showcase_account' },
          { name: 'contact', type: 'lookup', object: 'showcase_contact', dependsOn: ['account'] },
          { name: 'owner', type: 'lookup', object: 'sys_user', dependsOn: [{ field: 'account', param: 'account_id' }] },
        ],
      });
      expect(def.params?.[1]).toMatchObject({ dependsOn: ['account'] });
      expect(def.params?.[2]).toMatchObject({ dependsOn: [{ field: 'account', param: 'account_id' }] });
    });

    // ⚠️ Read through `formatZodError`, the door an author really meets — NOT
    // `issue.message`. A `dependsOn` entry sits behind a string-or-object
    // union, whose top-level message is the bare `Invalid input`; the curated
    // refusal lives one level down and is surfaced by `formatZodIssue`'s union
    // descent. A raw-issue pin here would assert the union wrapper and report
    // the rename as missing when it is rendered perfectly well (the exact
    // misreading `shared/union-author-message-pins.test.ts` exists to stop).
    it('the entry inside `dependsOn` is strict too — strictness does not recurse by itself', () => {
      const r = BulkActionDefSchema.safeParse({
        name: 'reassign',
        operation: 'update',
        params: [{ name: 'owner', type: 'lookup', object: 'sys_user', dependsOn: [{ local: 'account' }] }],
      });
      expect(r.success).toBe(false);
      if (r.success) return;
      const message = formatZodError(r.error as Parameters<typeof formatZodError>[0]);
      expect(message).toContain('`local` → `field`');
      expect(message).toContain('this dependsOn entry');
      // The STRING arm's kind mismatch is not a prescription — it must not be
      // what the author is shown.
      expect(message).not.toContain('expected string, received object');
    });

    // ⭐ The parity pin. The ruling said "the same shape and `describe` as the
    // single-record twin", and the twin for THIS key is `FieldSchema.dependsOn`
    // — `ActionParamSchema` declares no `dependsOn` at all, because the
    // single-record dialog reaches it through the field-backed route. Pinning
    // acceptance parity is what stops the two doors drifting into dialects.
    it('accepts exactly what the FieldSchema twin accepts, and refuses exactly what it refuses', () => {
      const asField = (dependsOn: unknown) =>
        FieldSchema.safeParse({ name: 'owner', type: 'lookup', reference: 'account', dependsOn }).success;
      const asBulkParam = (dependsOn: unknown) =>
        BulkActionParamSchema.safeParse({ name: 'owner', type: 'lookup', object: 'account', dependsOn }).success;

      const cases: unknown[] = [
        ['account'],
        [{ field: 'account' }],
        [{ field: 'account', param: 'account_id' }],
        ['account', { field: 'region', param: 'region_id' }],
        [{ local: 'account' }],
        [{ param: 'account_id' }],
        'account',
        [42],
      ];
      const twin = cases.map(asField);
      const bulk = cases.map(asBulkParam);
      expect(bulk).toEqual(twin);
      // The comparison is only worth anything if both verdicts really occur.
      expect(new Set(twin)).toEqual(new Set([true, false]));
    });
  });

  describe('— the close carries the author across, it does not just say no', () => {
    const paramIssues = (param: Record<string, unknown>): string =>
      reject({ name: 'd', operation: 'update', params: [{ name: 'p', type: 'text', ...param }] }).join('\n');

    it('renames the ACTION-param spellings of the known divergence onto this surface words', () => {
      expect(paramIssues({ helpText: 'x' })).toContain('`helpText` → `help`');
      expect(paramIssues({ defaultValue: 'x' })).toContain('`defaultValue` → `default`');
      expect(paramIssues({ reference: 'sys_user' })).toContain('`reference` → `object`');
      expect(paramIssues({ displayField: 'name' })).toContain('`displayField` → `labelField`');
    });

    it('answers `field` with the two routes that do exist rather than a spelling hint', () => {
      const issues = paramIssues({ field: 'owner' });
      // Not a rename: `field` has no spelling on an authored bulk param.
      expect(issues).not.toContain('`field` →');
      // Both remedies, each named by its subject: the inline param's picker
      // target, and the `selection` placement that promotes a declared action
      // whose field-backed param IS resolved against the object's fields.
      expect(issues).toContain('`object`');
      expect(issues).toContain("add `'selection'` to its `locations`");
    });

    it('sends a param-level `visible` to the DEF, where the predicate is really read', () => {
      expect(paramIssues({ visible: 'true' })).toContain('bulkActionDefs[].visible');
    });

    it('answers the whole widget-config family with ONE prescription, not one per key', () => {
      const issues = paramIssues({ min: 1, max: 9, step: 1 });
      const occurrences = issues.split('widget-config keys like').length - 1;
      expect(occurrences).toBe(1);
    });
  });
});

describe('BulkActionResultSchema — the per-row outcome an aggregate handler may resolve with', () => {
  const parse = (value: unknown) => BulkActionResultSchema.safeParse(value);
  const paths = (value: unknown): string[] => {
    const r = parse(value);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}:${i.code}`);
  };

  describe('— accepts', () => {
    it('the full shape: rows written and rows refused, each refusal with its own reason', () => {
      const r = parse({ succeeded: ['opp_1', 'opp_3'], failed: [{ id: 'opp_2', message: 'Plan B is Closed Won and was not moved.' }] });
      expect(r.success).toBe(true);
      expect(r.data).toEqual({ succeeded: ['opp_1', 'opp_3'], failed: [{ id: 'opp_2', message: 'Plan B is Closed Won and was not moved.' }] });
    });

    it('empty lists: a run that wrote every row, and one that wrote none', () => {
      expect(parse({ succeeded: ['opp_1', 'opp_2'], failed: [] }).success).toBe(true);
      expect(parse({ succeeded: [], failed: [{ id: 'opp_1', message: 'locked' }] }).success).toBe(true);
      expect(parse({ succeeded: [], failed: [] }).success).toBe(true);
    });

    it('members beyond the two lists, kept as written and given no meaning (a handler may return a summary too)', () => {
      const value = { succeeded: ['opp_1'], failed: [], summary: '1 opportunity moved', failed_total: 0 };
      const r = parse(value);
      expect(r.success).toBe(true);
      expect(r.data).toEqual(value);
    });
  });

  describe('— refuses', () => {
    it('a non-string id, in either list', () => {
      expect(paths({ succeeded: [42], failed: [] })).toEqual(['succeeded.0:invalid_type']);
      expect(paths({ succeeded: [], failed: [{ id: 7, message: 'locked' }] })).toEqual(['failed.0.id:invalid_type']);
    });

    it('a `failed` entry without its `message`', () => {
      expect(paths({ succeeded: [], failed: [{ id: 'opp_2' }] })).toEqual(['failed.0.message:invalid_type']);
    });

    it('a value missing either list (the planned reader reports it as unreadable, never as full success)', () => {
      expect(paths({ succeeded: ['opp_1'] })).toEqual(['failed:invalid_type']);
      expect(paths({ failed: [] })).toEqual(['succeeded:invalid_type']);
    });

    it('the neighbouring shapes: the data plane\'s batch counts and the console\'s BulkWriteResult', () => {
      // `BatchUpdateResponseSchema` spells `succeeded` / `failed` as COUNTS with
      // the rows under `results`; `BulkWriteResult` names failures
      // `errors[].error`. Neither is this shape, and neither may parse as it.
      expect(paths({ success: false, total: 2, succeeded: 1, failed: 1, results: [{ id: 'opp_1', success: true, index: 0 }] }))
        .toEqual(['succeeded:invalid_type', 'failed:invalid_type']);
      expect(paths({ succeeded: 1, errors: [{ id: 'opp_2', error: 'locked' }] }))
        .toEqual(['succeeded:invalid_type', 'failed:invalid_type']);
      expect(paths({ succeeded: ['opp_1'], failed: [{ id: 'opp_2', error: 'locked' }] }))
        .toEqual(['failed.0.message:invalid_type']);
    });
  });

  describe('— the counting rules are the reader\'s, so the shape admits what they resolve', () => {
    it('a duplicate id and an id in both lists parse; the planned reader counts the duplicate once and the overlap as failed', () => {
      expect(parse({ succeeded: ['opp_1', 'opp_1', 'opp_2'], failed: [{ id: 'opp_2', message: 'locked' }] }).success).toBe(true);
    });
  });

  describe('— CONTROL: no per-row result keeps the one-outcome report', () => {
    // The shape is optional. A handler that resolves with nothing, or with a
    // value of its own, is not a per-row result, so the reader falls back to
    // the one-outcome report it gives today. Nothing about the action or the
    // def changes for it: the aggregate def still parses as it always did.
    it('nothing, null, or a value of the handler\'s own is not a per-row result', () => {
      for (const value of [undefined, null, true, 3, 'done', [], { ok: true }, { summary: 'all moved' }]) {
        expect(parse(value).success).toBe(false);
      }
    });

    it('an aggregate def declares no result and parses as before', () => {
      expect(BulkActionDefSchema.safeParse({ name: 'showcase_recalc_selection', operation: 'custom', execution: 'aggregate' }).success).toBe(true);
    });
  });

  describe('— a rejection stays the one-outcome report (documents the ruling; not coverage: no reader exists yet)', () => {
    // The result travels as the RESOLVE value only. A rejection reaches the
    // console as the ADR-0112 refusal envelope, and the `/actions` door
    // carries no structured body on a script or flow arm's throw, so a
    // rejection is one outcome for the selection: the envelope is not a
    // per-row result, even when a handler tried to attach one inside it.
    it('the refusal envelope is not a per-row result', () => {
      expect(parse({ success: false, error: { code: 'HOOK_ABORTED', message: 'Plan B is Closed Won' } }).success).toBe(false);
    });

    it('nor is an envelope that carries the shape inside its error', () => {
      const attached = {
        success: false,
        error: { code: 'HOOK_ABORTED', message: 'Plan B is Closed Won', details: { succeeded: ['opp_1'], failed: [{ id: 'opp_2', message: 'locked' }] } },
      };
      expect(parse(attached).success).toBe(false);
    });
  });
});
