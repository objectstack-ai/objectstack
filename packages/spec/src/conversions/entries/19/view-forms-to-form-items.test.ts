// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `view-forms-to-form-items` (protocol 19, ADR-0159 D7, #37112) — the move of
 * every form a stack authors in `views[]` to `forms[]`.
 *
 * The fixture pair (conversions.test.ts) pins the common rewrite. This file
 * pins the four security edges the card's claim rules as build rules, each
 * with its ablation (the same input with the one fact that holds the form
 * removed, which the move then deletes — so the pin is not vacuous):
 *
 *  - a switched-off public form in a record-form slot is MOVED, never deleted
 *    (D7-a: deleting the withdrawal re-opens its address);
 *  - a link-less `overrides` holder in a record-form slot is MOVED (D7-b: the
 *    override is what keeps the base's address closed);
 *  - the stored seam never runs the move (`STORED_ROWS_NOT_REWRITTEN`), while
 *    `form-view-modal-size-removed` keeps its reach over a stored view form;
 *  - every case the move cannot decide is left in place and reported.
 *
 * Plus its jurisdiction (the step-19 chain replays it, the load path does not),
 * idempotence, and the chain replay from the support floor.
 */

import { describe, expect, it } from 'vitest';

import { applyConversions } from '../../apply.js';
import { ALL_CONVERSIONS } from '../../registry.js';
import { applyConversionsToStoredItem } from '../../stored.js';
import type { ConversionNotice, ConversionTodoDetail } from '../../types.js';
import { applyMetaMigrations } from '../../../migrations/chain.js';
import { MIGRATIONS_BY_MAJOR, MIGRATION_SUPPORT_FLOOR } from '../../../migrations/registry.js';
import { normalizeStackInput } from '../../../shared/metadata-collection.zod.js';

const ID = 'view-forms-to-form-items';
const MODAL_ID = 'form-view-modal-size-removed';
const entry = () => ALL_CONVERSIONS.find((c) => c.id === ID)!;
const SECTIONS = [{ fields: [{ field: 'subject' }] }];

type Stack = Record<string, unknown>;

/** Run the move alone, collecting its edits and TODOs. */
function move(stack: Stack): { stack: Stack; edits: string[]; todos: ConversionTodoDetail[] } {
  const edits: string[] = [];
  const todos: ConversionTodoDetail[] = [];
  const out = entry().apply(structuredClone(stack), (d) => edits.push(`${d.from} → ${d.to}`), {
    reportTodo: (t) => todos.push(t),
  });
  return { stack: out, edits, todos };
}

const formsOf = (s: Stack) => (s.forms as Array<Record<string, unknown>> | undefined) ?? [];
const viewsOf = (s: Stack) => (s.views as Array<Record<string, unknown>> | undefined) ?? [];

describe(ID, () => {
  it('is registered at protocol 19, retired from the load path, and wired into the step-19 chain before modal-size', () => {
    expect(entry().toMajor).toBe(19);
    expect(entry().retiredFromLoadPath).toBe(true);
    const ids = MIGRATIONS_BY_MAJOR[19]!.conversionIds;
    expect(ids).toContain(ID);
    expect(ids.indexOf(ID)).toBeLessThan(ids.indexOf(MODAL_ID));
  });

  it('the load path never moves a form: the authoring funnel leaves `views[]` as written', () => {
    const stack = { views: [{ object: 'fmv_case', formViews: { intake: { type: 'simple', sections: SECTIONS } } }] };
    expect(applyConversions(structuredClone(stack))).toEqual(stack);
    const normalized = normalizeStackInput(structuredClone(stack)) as Stack;
    expect(viewsOf(normalized)[0]).toHaveProperty('formViews');
    expect(normalized.forms).toBeUndefined();
  });

  describe('⛔ D7-a: a form that declares a public link is never deleted', () => {
    const switchedOff = (sharing: Record<string, unknown>) => ({
      views: [{ object: 'fmv_case', list: { type: 'grid', columns: ['subject'] }, form: { type: 'simple', sharing, sections: SECTIONS } }],
    });

    it('a switched-off public form in the default `form` slot moves with its switch and link', () => {
      const sharing = { enabled: false, allowAnonymous: true, publicLink: '/forms/fmv-closed' };
      const { stack, edits } = move(switchedOff(sharing));
      expect(formsOf(stack)).toEqual([{ name: 'fmv_case.form', object: 'fmv_case', type: 'simple', sharing, sections: SECTIONS }]);
      expect(edits).toEqual(['views[0].form → forms[name=fmv_case.form]']);
      expect(viewsOf(stack)[0]).not.toHaveProperty('form');
    });

    it('ablation: the same form with no link is internal, and is deleted', () => {
      const { stack, edits } = move(switchedOff({ enabled: false }));
      expect(stack.forms).toEqual([]);
      expect(edits).toEqual(['views[0].form → (removed)']);
    });

    it('a switched-off public `isDefault` item moves too', () => {
      const sharing = { enabled: false, publicLink: '/forms/fmv-item' };
      const { stack } = move({
        views: [{ name: 'fmv_case.main', object: 'fmv_case', viewKind: 'form', isDefault: true, config: { type: 'simple', sharing, sections: SECTIONS } }],
      });
      expect(formsOf(stack).map((f) => [f.name, f.sharing])).toEqual([['fmv_case.main', sharing]]);
      expect(stack.views).toBeUndefined();
    });
  });

  describe('⛔ D7-b: a holder that declares `overrides` moves whatever its body', () => {
    const holder = (withOverride: boolean) => ({
      views: [{
        name: 'fmv_case.create',
        object: 'fmv_case',
        viewKind: 'form',
        ...(withOverride ? { overrides: { package: 'com.example.base', basedOn: '1.0.0' } } : {}),
        config: { type: 'simple', sections: SECTIONS },
      }],
    });

    it('a link-less override in a record-form slot moves with the declaration, and is listed for `os validate`', () => {
      const { stack, todos } = move(holder(true));
      expect(formsOf(stack)).toEqual([{
        name: 'fmv_case.create', object: 'fmv_case', type: 'simple', sections: SECTIONS,
        overrides: { package: 'com.example.base', basedOn: '1.0.0' },
      }]);
      expect(todos).toHaveLength(1);
      expect(todos[0]!.reason).toContain('os validate');
    });

    it('ablation: without `overrides` the same item is internal, and is deleted', () => {
      const { stack, todos } = move(holder(false));
      expect(stack.forms).toEqual([]);
      expect(todos).toEqual([]);
    });

    it('a container that declares `overrides` hands it to each form it moves', () => {
      const { stack } = move({
        views: [{ object: 'fmv_case', overrides: { package: 'com.example.base', basedOn: '1.0.0' }, form: { type: 'simple', sections: SECTIONS } }],
      });
      expect(formsOf(stack).map((f) => f.overrides)).toEqual([{ package: 'com.example.base', basedOn: '1.0.0' }]);
    });
  });

  it('a form a `type: \'form\'` action opens by name moves, even in a record-form slot', () => {
    const { stack } = move({
      actions: [{ name: 'fmv_new', type: 'form', target: 'fmv_case.create' }],
      views: [{ object: 'fmv_case', formViews: { create: { type: 'simple', sections: SECTIONS } } }],
    });
    expect(formsOf(stack).map((f) => f.name)).toEqual(['fmv_case.create']);
  });

  it('reads action targets through a stack that refers back to itself, each object once: the target is found and the graph comes back as it was', () => {
    // A boot definition's live plugin instances: an object graph that refers
    // back to itself on several keys, one of which holds the opening action.
    const plugin: Record<string, unknown> = { name: 'live-driver' };
    const opener = { name: 'fmv_new', type: 'form', target: 'fmv_case.create' };
    plugin.self = plugin;
    plugin.logger = { target: plugin, config: plugin, owner: plugin };
    plugin.actions = [opener, plugin];
    const stack: Stack = {
      plugins: [plugin, plugin],
      views: [{ object: 'fmv_case', formViews: { create: { type: 'simple', sections: SECTIONS } } }],
    };
    const out = entry().apply(stack, () => {});
    expect(formsOf(out).map((f) => f.name)).toEqual(['fmv_case.create']);
    expect(out.plugins).toBe(stack.plugins);
  });

  it('names a container\'s forms as they are served today: `formViews.default` beside the default list is `OBJECT.default_2`', () => {
    const { stack, edits } = move({
      views: [{
        object: 'fmv_case',
        list: { type: 'grid', columns: ['subject'] },
        form: { type: 'simple', sections: SECTIONS },
        formViews: { default: { type: 'simple', sharing: { enabled: true, publicLink: '/forms/fmv-x' }, sections: SECTIONS } },
      }],
    });
    expect(edits.sort()).toEqual(['views[0].form → (removed)', 'views[0].formViews.default → forms[name=fmv_case.default_2]']);
    expect(stack.views).toEqual([{ object: 'fmv_case', list: { type: 'grid', columns: ['subject'] } }]);
  });

  describe('left in place, with a TODO, where the move is not lossless', () => {
    const one = (form: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      views: [{ object: 'fmv_case', formViews: { web: { type: 'simple', sections: SECTIONS, ...form } }, ...extra }],
    });

    it.each([
      ['a `data.object` that disagrees with the container', one({ data: { provider: 'object', object: 'fmv_other' } }), 'ADR-0159 D3'],
      ['a `data` binding that is not a plain object binding', one({ data: { provider: 'schema', schema: {} } }), 'not a plain object binding'],
      ['a key a `form` item does not carry (an audience gate)', one({}, { requiredPermissions: ['fmv.read'] }), '`requiredPermissions`'],
    ])('%s', (_, stack, says) => {
      const out = move(stack);
      expect(out.stack).toEqual(stack);
      expect(out.edits).toEqual([]);
      expect(out.todos).toHaveLength(1);
      expect(out.todos[0]!.reason).toContain(says);
    });

    it('a name `forms[]` already holds', () => {
      const stack = { ...one({ sharing: { enabled: true, publicLink: '/forms/fmv-web' } }), forms: [{ name: 'fmv_case.web', object: 'fmv_case' }] };
      const out = move(stack);
      expect(out.stack).toEqual(stack);
      expect(out.todos[0]!.reason).toContain('already holds a form named');
    });

    it('a body the projection cannot read', () => {
      const stack = { views: [{ object: 'fmv_case', formViews: { web: 'not-a-form' } }] };
      const out = move(stack);
      expect(out.stack).toEqual(stack);
      expect(out.todos[0]!.reason).toContain('cannot be read');
    });

    it('two forms on one public address are both moved as written, and listed', () => {
      const { stack, todos } = move({
        views: [{
          object: 'fmv_case',
          formViews: {
            old: { type: 'simple', sharing: { enabled: false, publicLink: '/forms/fmv-same' }, sections: SECTIONS },
            web: { type: 'simple', sharing: { enabled: true, publicLink: '/forms/fmv-same' }, sections: SECTIONS },
          },
        }],
      });
      expect(formsOf(stack).map((f) => f.name)).toEqual(['fmv_case.old', 'fmv_case.web']);
      expect(todos).toHaveLength(2);
      expect(todos[0]!.reason).toContain('fmv-same');
    });
  });

  it('is idempotent: a second run moves nothing', () => {
    const first = move(entry().fixture.before);
    const second = move(first.stack);
    expect(second.stack).toEqual(first.stack);
    expect(second.edits).toEqual([]);
  });

  describe('⛔ the stored seam never moves a form (STORED_ROWS_NOT_REWRITTEN)', () => {
    const containerRow = () => ({
      object: 'fmv_case',
      list: { type: 'grid', columns: ['subject'] },
      form: { type: 'simple', sections: SECTIONS, modalSize: 'lg' },
      formViews: {
        closed: { type: 'simple', sharing: { enabled: false, publicLink: '/forms/fmv-closed' }, sections: SECTIONS },
      },
    });

    it('a stored view container keeps every form, the withdrawn one included', () => {
      const notices: ConversionNotice[] = [];
      const out = applyConversionsToStoredItem('view', containerRow(), { onNotice: (n) => notices.push(n) }) as Record<string, any>;
      expect(out.formViews.closed).toEqual(containerRow().formViews.closed);
      expect(out.form.sections).toEqual(SECTIONS);
      expect(notices.filter((n) => n.conversionId === ID)).toEqual([]);
    });

    it('a stored form view item keeps its form, even in a record-form slot', () => {
      const row = { name: 'fmv_case.create', object: 'fmv_case', viewKind: 'form', config: { type: 'simple', sections: SECTIONS } };
      expect(applyConversionsToStoredItem('view', structuredClone(row))).toEqual(row);
    });

    it('a caller cannot opt back in: the refusal is merged into its own exclusions', () => {
      const out = applyConversionsToStoredItem('view', containerRow(), { excludeConversionIds: [] }) as Record<string, any>;
      expect(out.formViews).toHaveProperty('closed');
    });

    it('ablation: the same row through the whole table, move included, loses its forms', () => {
      const moved = applyConversions({ views: [containerRow()] }, { includeRetired: true });
      expect((moved.views as any[])[0]).not.toHaveProperty('formViews');
    });

    it('modal-size keeps its reach over a stored view form: the key still goes where the row holds it', () => {
      const notices: ConversionNotice[] = [];
      const out = applyConversionsToStoredItem('view', containerRow(), { onNotice: (n) => notices.push(n) }) as Record<string, any>;
      expect(out.form).not.toHaveProperty('modalSize');
      expect(notices.filter((n) => n.conversionId === MODAL_ID).map((n) => n.path)).toEqual(['views[0].form.modalSize']);
    });

    it('a stored translation row keeps the `_views` tail its stored form is read through', () => {
      const row = { locale: 'zh-CN', objects: { fmv_case: { _views: { closed: { title: '已关闭', submitBehavior: { mode: 'message' } } } } } };
      expect(applyConversionsToStoredItem('translation', structuredClone(row))).toEqual(row);
      // Ablation: the same bundle through the whole table, beside the `form`
      // item of that name, moves the tail to `forms`.
      const moved = applyConversions(
        { forms: [{ name: 'fmv_case.closed', object: 'fmv_case', type: 'simple', sections: SECTIONS }], translations: [{ 'zh-CN': structuredClone(row) }] },
        { includeRetired: true },
      ) as Record<string, any>;
      expect(JSON.stringify(moved.translations)).toContain('"fmv_case.closed"');
    });
  });

  describe('modal-size behaves as before over sources: same result, notice at the address the form moved to', () => {
    it('a view form with `modalSize` ends in `forms[]` without it', () => {
      const result = applyMetaMigrations(
        {
          actions: [{ name: 'fmv_quick', type: 'form', target: 'fmv_case.quick' }],
          views: [{ object: 'fmv_case', formViews: { quick: { type: 'simple', title: 'Quick', modalSize: 'lg', sections: SECTIONS } } }],
        },
        18,
        19,
      );
      expect(result.stack.forms).toEqual([{ name: 'fmv_case.quick', object: 'fmv_case', type: 'simple', title: 'Quick', sections: SECTIONS }]);
      expect(result.applied.filter((a) => a.conversionId === MODAL_ID).map((a) => a.path)).toEqual(['forms[0].modalSize']);
    });
  });

  describe('the chain replay from the support floor', () => {
    const v18 = {
      actions: [{ name: 'fmv_intake', label: 'Intake', type: 'form', target: 'fmv_case.intake' }],
      views: [
        {
          object: 'fmv_case',
          list: { type: 'grid', columns: ['subject'] },
          form: { type: 'simple', sections: SECTIONS },
          formViews: {
            intake: { type: 'simple', title: 'Intake', sections: SECTIONS },
            web: { type: 'simple', sharing: { enabled: false, allowAnonymous: true, publicLink: '/forms/fmv-web' }, sections: SECTIONS },
          },
        },
      ],
      translations: [
        { 'zh-CN': { objects: { fmv_case: { _views: { intake: { label: '受理', title: '受理单' } } } } } },
      ],
    };

    it.each([MIGRATION_SUPPORT_FLOOR, 17, 18])('from %i to 19: forms moved, tails moved, both semantic entries listed', (from) => {
      const result = applyMetaMigrations(structuredClone(v18), from, 19);
      expect(formsOf(result.stack).map((f) => f.name)).toEqual(['fmv_case.intake', 'fmv_case.web']);
      expect(viewsOf(result.stack)).toEqual([{ object: 'fmv_case', list: { type: 'grid', columns: ['subject'] } }]);
      const bundle = (result.stack.translations as any[])[0]['zh-CN'];
      expect(bundle.forms).toEqual({ 'fmv_case.intake': { title: '受理单' } });
      expect(bundle.objects.fmv_case._views).toEqual({ intake: { label: '受理' } });
      const hop19 = result.hops.find((h) => h.toMajor === 19)!;
      expect(new Set(hop19.applied.map((a) => a.conversionId))).toEqual(new Set([ID, 'translation-view-form-tails-to-forms']));
      expect(hop19.todos.map((t) => t.id)).toEqual(expect.arrayContaining(['view-forms-move-to-form-type', 'translation-form-tails-move-to-forms']));
    });

    it('the tails of a form the move left in a view, and of a record form it deleted, stay under `_views` with a TODO each', () => {
      const TAILS_ID = 'translation-view-form-tails-to-forms';
      const tails = () => ALL_CONVERSIONS.find((c) => c.id === TAILS_ID)!;
      const stack = {
        views: [{
          object: 'fmv_case',
          // Deleted: an internal record form.
          form: { type: 'simple', sections: SECTIONS },
          // Left in place: a `data.object` that disagrees with the container's object.
          formViews: { odd: { type: 'simple', data: { provider: 'object', object: 'fmv_other' }, sections: SECTIONS } },
        }],
        translations: [{ 'zh-CN': { objects: { fmv_case: { _views: { odd: { title: '异常' }, form: { title: '新建' } } } } } }],
      };
      const moved = move(stack);
      expect(formsOf(moved.stack)).toEqual([]);
      const todos: ConversionTodoDetail[] = [];
      const edits: string[] = [];
      const out = tails().apply(moved.stack, (d) => edits.push(d.path), { reportTodo: (t) => todos.push(t) }) as Record<string, any>;
      expect(edits).toEqual([]);
      expect(out.translations[0]['zh-CN']).toEqual(stack.translations[0]['zh-CN']);
      expect(todos.map((t) => t.path)).toEqual([
        'translations[0].zh-CN.objects.fmv_case._views.odd',
        'translations[0].zh-CN.objects.fmv_case._views.form',
      ]);
      expect(todos[0]!.reason).toContain("'fmv_case.odd' still stands in `views[]`");
      expect(todos[1]!.reason).toContain("No `forms[]` item of this stack is named 'fmv_case.form'");
      // Ablation: read the stack as if both were `form` items, and both move.
      const asItems = { ...moved.stack, forms: [{ name: 'fmv_case.odd' }, { name: 'fmv_case.form' }], views: [] };
      const both = tails().apply(asItems, () => undefined, {}) as Record<string, any>;
      expect(Object.keys(both.translations[0]['zh-CN'].forms)).toEqual(['fmv_case.odd', 'fmv_case.form']);
    });

    it('the `_sections` tails of a record form it deleted are listed beside its `_views` tails, unless something else still names the section', () => {
      const TAILS_ID = 'translation-view-form-tails-to-forms';
      const tails = () => ALL_CONVERSIONS.find((c) => c.id === TAILS_ID)!;
      const objectTails = {
        _views: { form: { title: '项目' } },
        _sections: {
          // Named only by the deleted form: listed.
          project: { label: '项目', fields: { name: { label: '名称' } } },
          // Also a field group key of the object: still read, not listed.
          budget_schedule: { label: '预算与排期' },
          // Also a section of a form that moved: still read, not listed.
          intake_main: { label: '受理' },
          // Named by nothing the move deleted: not this migration's to list.
          stray: { label: '杂项' },
        },
      };
      const stack = {
        objects: [{ name: 'fmv_proj', fieldGroups: [{ key: 'budget_schedule', fields: ['budget'] }] }],
        actions: [{ name: 'fmv_open', type: 'form', target: 'fmv_proj.intake' }],
        views: [{
          object: 'fmv_proj',
          list: { type: 'grid', columns: ['name'] },
          // The internal record form the move deletes.
          form: {
            type: 'simple',
            sections: [
              { name: 'project', fields: [{ field: 'name' }] },
              { name: 'budget_schedule', fields: [{ field: 'budget' }] },
              { name: 'intake_main', fields: [{ field: 'name' }] },
              // A nameless section has no `_sections` key.
              { fields: [{ field: 'owner' }] },
            ],
          },
          formViews: { intake: { type: 'simple', sections: [{ name: 'intake_main', fields: [{ field: 'name' }] }] } },
        }],
        translations: [
          { 'zh-CN': { objects: { fmv_proj: structuredClone(objectTails) } } },
          { name: 'fmv_ja', locale: 'ja-JP', objects: { fmv_proj: { _sections: { project: { label: 'プロジェクト' } } } } },
        ],
      };
      const moved = move(stack);
      expect(formsOf(moved.stack).map((f) => f.name)).toEqual(['fmv_proj.intake']);
      const todos: ConversionTodoDetail[] = [...moved.todos];
      tails().apply(moved.stack, () => undefined, { reportTodo: (t) => todos.push(t) });
      expect(todos.map((t) => t.path)).toEqual([
        'translations[0].zh-CN.objects.fmv_proj._sections.project',
        'translations[1].objects.fmv_proj._sections.project',
        'translations[0].zh-CN.objects.fmv_proj._views.form',
      ]);
      // Left in place: the move never edits a translation.
      expect((moved.stack.translations as any[])[0]['zh-CN'].objects.fmv_proj).toEqual(objectTails);
      expect(todos[0]!.reason).toContain("'fmv_proj.form'");
      expect(todos[0]!.reason).toContain('delete these tails');
      expect(JSON.parse(todos[0]!.from)).toEqual(objectTails._sections.project);
      // Ablation: the same stack whose deleted form names no section lists no `_sections` tail.
      const nameless = structuredClone(stack);
      (nameless.views[0]!.form.sections as Array<Record<string, unknown>>).forEach((s) => delete s.name);
      expect(move(nameless).todos).toEqual([]);
    });

    describe('which `_sections` tails of a deleted record form are listed', () => {
      /** The deleted form is the container's default form on `fmv_sec`; `extra` adds the rest of the stack. */
      const listedSections = (deletedForm: Record<string, unknown>, extra: Record<string, unknown> = {}, names = ['main']) => {
        const { views: extraViews, ...rest } = extra as { views?: unknown[] };
        const stack = {
          objects: [{ name: 'fmv_sec' }],
          ...rest,
          views: [{ object: 'fmv_sec', list: { type: 'grid', columns: ['name'] }, form: { type: 'simple', ...deletedForm } }, ...(extraViews ?? [])],
          translations: [{ 'zh-CN': { objects: { fmv_sec: { _sections: Object.fromEntries(names.map((n) => [n, { label: n }])) } } } }],
        };
        const moved = move(stack);
        return {
          moved,
          listed: moved.todos.map((t) => t.path).filter((p) => p.includes('._sections.')),
        };
      };
      const MAIN = [{ name: 'main', fields: [{ field: 'name' }] }];

      it('lists a section the deleted form names', () => {
        expect(listedSections({ sections: MAIN }).listed).toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });

      it('lists a section the deleted form names through the legacy `groups` alias', () => {
        expect(listedSections({ groups: MAIN }).listed).toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });

      it('reads the deleted form\'s `sections` over its `groups`, as the parse fold does', () => {
        const { listed } = listedSections(
          { sections: MAIN, groups: [{ name: 'shadowed', fields: [{ field: 'name' }] }] }, {}, ['main', 'shadowed'],
        );
        expect(listed).toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });

      it('does not list a section a moved form names through `groups`', () => {
        const { moved, listed } = listedSections({ sections: MAIN }, {
          actions: [{ name: 'fmv_sec_open', type: 'form', target: 'fmv_sec.intake' }],
          views: [{ object: 'fmv_sec', formViews: { intake: { type: 'simple', groups: MAIN } } }],
        });
        expect(formsOf(moved.stack).map((f) => f.name)).toEqual(['fmv_sec.intake']);
        expect(formsOf(moved.stack)[0]!.groups).toEqual(MAIN);
        expect(listed).toEqual([]);
      });

      it('does not list a section a `forms[]` item present before the move names, through `sections` or `groups`', () => {
        expect(listedSections({ sections: MAIN }, { forms: [{ name: 'fmv_sec.edit', object: 'fmv_sec', sections: MAIN }] }).listed).toEqual([]);
        expect(listedSections({ sections: MAIN }, { forms: [{ name: 'fmv_sec.edit', object: 'fmv_sec', groups: MAIN }] }).listed).toEqual([]);
      });

      it('does not list a section a view form left standing in `views[]` names, through `sections` or `groups`', () => {
        for (const bucket of ['sections', 'groups']) {
          // Left in place: it carries a key a `form` item does not carry.
          const standing = { object: 'fmv_sec', formViews: { odd: { type: 'simple', fmv_unknown: true, [bucket]: MAIN } } };
          const { moved, listed } = listedSections({ sections: MAIN }, { views: [standing] });
          expect(moved.todos.some((t) => t.reason.includes("The form 'fmv_sec.odd' carries `fmv_unknown`"))).toBe(true);
          expect(listed).toEqual([]);
        }
      });

      it('does not list a section a page names', () => {
        const page = { name: 'fmv_sec_record', type: 'record', object: 'fmv_sec', regions: [{ components: [{ type: 'record:details', properties: { sections: [{ name: 'main' }] } }] }] };
        expect(listedSections({ sections: MAIN }, { pages: [page] }).listed).toEqual([]);
      });

      it('does not list a section that is a field group key of an `objectExtensions` entry extending the object', () => {
        const extension = (extend: string) => ({ objectExtensions: [{ extend, fieldGroups: [{ key: 'main', fields: ['name'] }] }] });
        expect(listedSections({ sections: MAIN }, extension('fmv_sec')).listed).toEqual([]);
        // Control: an extension of another object holds no tail of this one.
        expect(listedSections({ sections: MAIN }, extension('fmv_other')).listed)
          .toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });

      it('does not list a section that is the key of a group an `objectExtensions` entry places on the object', () => {
        const placing = (extend: string) => ({ objectExtensions: [{ extend, place: [{ group: { key: 'main', fields: ['name'] } }] }] });
        expect(listedSections({ sections: MAIN }, placing('fmv_sec')).listed).toEqual([]);
        // Control: a group placed on another object holds no tail of this one.
        expect(listedSections({ sections: MAIN }, placing('fmv_other')).listed)
          .toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });

      it('lists no tail for a section named like an `Object.prototype` member the bundle does not carry', () => {
        expect(listedSections({ sections: [{ name: 'constructor', fields: [{ field: 'name' }] }] }).listed).toEqual([]);
      });

      it('reads a section an object reached twice declares, from the shallower reach, past the depth bound of the deeper one', () => {
        // One object, referenced twice: first 40 levels down, where the bound
        // cuts the section beneath it, then two levels down.
        const shared = { region: { sections: [{ name: 'main' }] } };
        let deep: Record<string, unknown> = shared;
        for (let i = 0; i < 39; i++) deep = { wrap: deep };
        const pages = [deep, { name: 'fmv_sec_record', type: 'record', object: 'fmv_sec', layout: shared }];
        expect(listedSections({ sections: MAIN }, { pages }).listed).toEqual([]);
        // Control: the deep reference alone leaves the section past the bound, and the tail is listed.
        expect(listedSections({ sections: MAIN }, { pages: [deep] }).listed)
          .toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });

      it('lists the tails of a `viewKind: \'form\'` record item it deleted', () => {
        const stack = {
          objects: [{ name: 'fmv_sec' }],
          views: [{ name: 'fmv_sec.main', object: 'fmv_sec', viewKind: 'form', isDefault: true, config: { type: 'simple', groups: MAIN } }],
          translations: [{ 'zh-CN': { objects: { fmv_sec: { _sections: { main: { label: '主要' } } } } } }],
        };
        const moved = move(stack);
        expect(moved.edits).toEqual(['views[0] → (removed)']);
        expect(moved.todos.map((t) => t.path)).toEqual(['translations[0].zh-CN.objects.fmv_sec._sections.main']);
      });
    });

    describe('which `forms[\'OBJECT.KEY\']` entries of a deleted record form are listed (ADR-0159 D8)', () => {
      /** The container's default form on `fmv_frm` is the internal record form the move deletes: `fmv_frm.form`. */
      const run = (extra: Record<string, unknown>, translations: unknown[]) => {
        const { views: extraViews, ...rest } = extra as { views?: unknown[] };
        const stack = {
          objects: [{ name: 'fmv_frm' }],
          ...rest,
          views: [
            { object: 'fmv_frm', list: { type: 'grid', columns: ['name'] }, form: { type: 'simple', sections: SECTIONS } },
            ...(extraViews ?? []),
          ],
          translations,
        };
        const moved = move(stack);
        return { moved, listed: moved.todos.filter((t) => t.path.includes('.forms[')) };
      };
      const ENTRY = { title: '新建', sections: { main: { label: '主要' } } };

      it('lists the entry keyed by the deleted name, in a locale bundle and in a bare item, and edits neither', () => {
        const translations = [
          { 'zh-CN': { forms: { 'fmv_frm.form': ENTRY } } },
          { name: 'fmv_frm_ja', locale: 'ja-JP', forms: { 'fmv_frm.form': { title: '新規' } } },
        ];
        const { moved, listed } = run({}, translations);
        expect(moved.edits).toEqual(['views[0].form → (removed)']);
        expect(listed.map((t) => t.path)).toEqual([
          "translations[0].zh-CN.forms['fmv_frm.form']",
          "translations[1].forms['fmv_frm.form']",
        ]);
        expect(JSON.parse(listed[0]!.from)).toEqual(ENTRY);
        expect(listed[0]!.reason).toContain("'fmv_frm.form'");
        expect(listed[0]!.reason).toContain('delete this entry');
        // Left in place: the move never edits a translation.
        expect(moved.stack.translations).toEqual(translations);
      });

      it('does not list the entry of a form that moved, nor an entry keyed by a name the move never touched', () => {
        const { moved, listed } = run({
          actions: [{ name: 'fmv_frm_open', type: 'form', target: 'fmv_frm.intake' }],
          views: [{ object: 'fmv_frm', formViews: { intake: { type: 'simple', sections: SECTIONS } } }],
        }, [{ 'zh-CN': { forms: { 'fmv_frm.intake': { title: '受理' }, 'fmv_other.form': { title: '其他' } } } }]);
        expect(formsOf(moved.stack).map((f) => f.name)).toEqual(['fmv_frm.intake']);
        expect(listed).toEqual([]);
      });

      it('does not list the entry when a `forms[]` item still holds the deleted name', () => {
        const { moved, listed } = run(
          { forms: [{ name: 'fmv_frm.form', object: 'fmv_frm', type: 'simple', sections: SECTIONS }] },
          [{ 'zh-CN': { forms: { 'fmv_frm.form': ENTRY } } }],
        );
        // The internal record form of a taken name is still deleted.
        expect(moved.edits).toEqual(['views[0].form → (removed)']);
        expect(listed).toEqual([]);
      });
    });

    it('the migrated stack is accepted at the protocol-19 door', () => {
      const result = applyMetaMigrations(structuredClone(v18), 18, 19);
      expect(() => normalizeStackInput(result.stack)).not.toThrow();
    });
  });
});
