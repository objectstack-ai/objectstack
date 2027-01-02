// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';
import {
  customizationDependencyRange,
  customizationNamespace,
  validateObjectNamespacePrefix,
} from '@objectstack/spec/kernel';
import { SharingRuleSchema } from '@objectstack/spec/security';
import { appOf, pairOf } from '@objectstack/metadata-core';
import { PlatformObjectsPlugin, WORK_OBJECTS_MANIFEST } from '../plugin.js';
import * as PlatformObjects from '../index.js';
import { SetupAppTranslations } from '../apps/translations/index.js';
import {
  SysTask,
  SysNote,
  SYS_TASK_ASSIGNEE_SHARING_RULE,
  WORK_OBJECT_SHARING_RULES,
  installWorkObjectHooks,
  stampTaskCompletion,
  stampNoteHeading,
  firstLineOf,
  TASK_ASSIGNED_NOTIFICATION_TOPIC,
  TASK_ASSIGNED_NOTIFICATION_TEXT,
  TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR,
} from './index.js';
import { taskAssigneeToNotify } from './hooks.js';
import { userAssignedWorkFields } from '@objectstack/core';

const NOW = '2026-11-24T12:00:00.000Z';
const now = () => NOW;

describe('sys_task / sys_note — declarations', () => {
  it('both parse as objects and are exported from the package root', () => {
    expect(ObjectSchema.safeParse(SysTask).success).toBe(true);
    expect(ObjectSchema.safeParse(SysNote).success).toBe(true);
    expect(PlatformObjects.SysTask).toBe(SysTask);
    expect(PlatformObjects.SysNote).toBe(SysNote);
  });

  it('each draws its icon in its own color, not the gray an omitted color falls back to (#39913)', () => {
    expect(SysTask).toMatchObject({ icon: 'square-check', color: 'blue' });
    expect(SysNote).toMatchObject({ icon: 'notebook-pen', color: 'amber' });
  });

  it('sys_task carries exactly the card fields, plus the declared owner anchor', () => {
    expect(SysTask.name).toBe('sys_task');
    expect(Object.keys(SysTask.fields).sort()).toEqual(
      ['assignee_id', 'completed_at', 'description', 'due_at', 'object_name', 'owner_id', 'record_id', 'status', 'title'],
    );
    expect(SysTask.fields.title).toMatchObject({ type: 'text', required: true });
    expect(SysTask.fields.description).toMatchObject({ type: 'richtext' });
    expect(SysTask.fields.status).toMatchObject({ type: 'select', defaultValue: 'todo' });
    expect((SysTask.fields.status as { options: Array<{ value: string }> }).options.map((o) => o.value)).toEqual(
      ['todo', 'in_progress', 'done'],
    );
    expect(SysTask.fields.due_at).toMatchObject({ type: 'datetime' });
    expect(SysTask.fields.assignee_id).toMatchObject({ type: 'user', reference: 'sys_user', defaultValue: 'current_user' });
    expect(SysTask.fields.completed_at).toMatchObject({ type: 'datetime', readonly: true });
    expect(SysTask.fields.owner_id).toMatchObject({ type: 'lookup', reference: 'sys_user' });
  });

  it('sys_note carries an optional title, a rich-text body and the read-only heading a list shows', () => {
    expect(SysNote.name).toBe('sys_note');
    expect(Object.keys(SysNote.fields).sort()).toEqual(['body', 'heading', 'object_name', 'owner_id', 'record_id', 'title']);
    expect(SysNote.fields.title.required).not.toBe(true);
    expect(SysNote.fields.body).toMatchObject({ type: 'richtext' });
    expect(SysNote.fields.heading).toMatchObject({ type: 'text', readonly: true });
    expect(SysNote.nameField).toBe('heading');
  });

  it('each names at most one primary record: an optional, writable object_name + record_id pointer pair, indexed', () => {
    for (const obj of [SysTask, SysNote]) {
      const fields = obj.fields as Record<string, { type: string; required?: boolean; readonly?: boolean; referenceVia?: string; maxLength?: number }>;
      expect(fields.object_name, obj.name).toMatchObject({ type: 'text', maxLength: 255 });
      expect(fields.record_id, obj.name).toMatchObject({ type: 'text', maxLength: 255, referenceVia: 'object_name' });
      for (const half of ['object_name', 'record_id']) {
        expect(fields[half].required, `${obj.name}.${half}`).not.toBe(true);
        expect(fields[half].readonly, `${obj.name}.${half}`).not.toBe(true);
      }
      expect(obj.indexes).toContainEqual(expect.objectContaining({ fields: ['object_name', 'record_id'] }));
    }
  });

  it('carries no other link to a record: no lookup but the user anchors, no related list', () => {
    for (const obj of [SysTask, SysNote]) {
      for (const [name, field] of Object.entries(obj.fields as Record<string, { type: string; reference?: string }>)) {
        if (field.type === 'lookup' || field.type === 'master_detail' || field.type === 'user') {
          expect(field.reference, `${obj.name}.${name}`).toBe('sys_user');
        }
      }
      expect((obj as { relatedLists?: unknown }).relatedLists).toBeUndefined();
    }
  });

  it('keeps its own sharing: private over a declared owner_id, attachments on, comments not turned off', () => {
    for (const obj of [SysTask, SysNote]) {
      expect(obj.sharingModel).toBe('private');
      expect(obj.fields.owner_id).toBeDefined();
      expect(obj.enable?.files).toBe(true);
      expect(obj.enable?.feeds).not.toBe(false);
      expect(obj.isSystem).not.toBe(true);
    }
  });

  it('ships the default views the card names, in order', () => {
    expect(Object.keys(SysTask.listViews ?? {})).toEqual(['by_due_date', 'assigned_to_me', 'created_by_me', 'all']);
    // objectstack#40888 (ruling 7662341675) — the FIRST declared view is the
    // default list: no filter, the soonest due first, so a record page's
    // Tasks tab lists every task it may read, done ones included, by due date.
    const byDue = SysTask.listViews!.by_due_date as any;
    expect(byDue).toMatchObject({ type: 'grid', name: 'by_due_date', data: { provider: 'object', object: 'sys_task' } });
    expect(byDue.filter).toBeUndefined();
    expect(byDue.sort).toEqual([{ field: 'due_at', order: 'asc' }]);
    const assigned = SysTask.listViews!.assigned_to_me as any;
    expect(assigned.filter).toEqual([
      { field: 'assignee_id', operator: 'equals', value: '{current_user_id}' },
      { field: 'status', operator: 'not_equals', value: 'done' },
    ]);
    expect(assigned.sort).toEqual([{ field: 'due_at', order: 'asc' }]);
    expect((SysTask.listViews!.created_by_me as any).filter).toEqual([
      { field: 'created_by', operator: 'equals', value: '{current_user_id}' },
    ]);
    expect(SysTask.listViews!.all).toMatchObject({ type: 'kanban', kanban: { groupByField: 'status' } });

    expect(Object.keys(SysNote.listViews ?? {})).toEqual(['mine', 'all']);
    expect((SysNote.listViews!.mine as any).filter).toEqual([
      { field: 'owner_id', operator: 'equals', value: '{current_user_id}' },
    ]);
  });
});

describe('sys_task assignee sharing rule', () => {
  it('parses, names the assignee field as its recipient and grants edit', () => {
    expect(SharingRuleSchema.safeParse(SYS_TASK_ASSIGNEE_SHARING_RULE).success).toBe(true);
    expect(SYS_TASK_ASSIGNEE_SHARING_RULE).toMatchObject({
      name: 'sys_task_assignee',
      object: 'sys_task',
      sharedWith: { type: 'field', value: 'assignee_id' },
      accessLevel: 'edit',
      active: true,
    });
    expect(WORK_OBJECT_SHARING_RULES).toEqual([SYS_TASK_ASSIGNEE_SHARING_RULE]);
  });

  it('has its name and description in every language the platform ships (#47968)', () => {
    const source = SetupAppTranslations.en?.sharingRules;
    expect(source).toEqual({
      sys_task_assignee: {
        label: SYS_TASK_ASSIGNEE_SHARING_RULE.label,
        description: SYS_TASK_ASSIGNEE_SHARING_RULE.description,
      },
    });
    for (const [locale, data] of Object.entries(SetupAppTranslations)) {
      if (locale === 'en') continue;
      const own = data?.sharingRules?.sys_task_assignee;
      for (const key of ['label', 'description'] as const) {
        expect(own?.[key], `${locale} ${key}`).toBeTruthy();
        expect(own?.[key], `${locale} ${key}`).not.toBe(source?.sys_task_assignee?.[key]);
      }
    }
  });

  it('names a user field the object declares, and only sys_task (a note keeps to its owner)', () => {
    const field = (SysTask.fields as Record<string, { type: string }>)[SYS_TASK_ASSIGNEE_SHARING_RULE.sharedWith.value];
    expect(field?.type).toBe('user');
    expect(WORK_OBJECT_SHARING_RULES.every((r) => r.object === 'sys_task')).toBe(true);
  });
});

describe('the task completion stamp', () => {
  it('a task created done is stamped; one created open is not, whatever the client sent', () => {
    const done: Record<string, unknown> = { title: 'x', status: 'done' };
    stampTaskCompletion('beforeInsert', done, undefined, now);
    expect(done.completed_at).toBe(NOW);

    const open: Record<string, unknown> = { title: 'x', status: 'todo', completed_at: '2020-01-01T00:00:00.000Z' };
    stampTaskCompletion('beforeInsert', open, undefined, now);
    expect(open.completed_at).toBeNull();

    const defaulted: Record<string, unknown> = { title: 'x', completed_at: '2020-01-01T00:00:00.000Z' };
    stampTaskCompletion('beforeInsert', defaulted, undefined, now);
    expect(defaulted.completed_at).toBeNull();
  });

  it('status becoming done writes completed_at; leaving done clears it', () => {
    const toDone: Record<string, unknown> = { status: 'done' };
    stampTaskCompletion('beforeUpdate', toDone, { status: 'in_progress', completed_at: null }, now);
    expect(toDone.completed_at).toBe(NOW);

    const reopen: Record<string, unknown> = { status: 'todo' };
    stampTaskCompletion('beforeUpdate', reopen, { status: 'done', completed_at: NOW }, now);
    expect(reopen).toHaveProperty('completed_at', null);
  });

  it('an update that does not write status leaves the stamp alone', () => {
    const edit: Record<string, unknown> = { title: 'renamed' };
    stampTaskCompletion('beforeUpdate', edit, { status: 'done', completed_at: NOW }, now);
    expect(edit).not.toHaveProperty('completed_at');
  });

  it('done → done keeps the first completion time; a predicate update (no snapshot) stamps now', () => {
    const again: Record<string, unknown> = { status: 'done' };
    stampTaskCompletion('beforeUpdate', again, { status: 'done', completed_at: '2026-01-01T00:00:00.000Z' }, now);
    expect(again).not.toHaveProperty('completed_at');

    const bulk: Record<string, unknown> = { status: 'done' };
    stampTaskCompletion('beforeUpdate', bulk, undefined, now);
    expect(bulk.completed_at).toBe(NOW);
  });
});

describe('the note heading', () => {
  it('is the title when there is one', () => {
    const row: Record<string, unknown> = { title: '  Weekly sync ', body: '<p>Agenda</p>' };
    stampNoteHeading('beforeInsert', row, undefined);
    expect(row.heading).toBe('Weekly sync');
  });

  it('is the body\'s first line when the title is empty', () => {
    const row: Record<string, unknown> = { title: '', body: '<h2>Call notes</h2><p>Second line</p>' };
    stampNoteHeading('beforeInsert', row, undefined);
    expect(row.heading).toBe('Call notes');

    const md: Record<string, unknown> = { body: '\n\n# Ideas &amp; plans\n- one' };
    stampNoteHeading('beforeInsert', md, undefined);
    expect(md.heading).toBe('Ideas & plans');
  });

  it('is empty when neither has text, and a client value is replaced', () => {
    const row: Record<string, unknown> = { body: '<p> </p>', heading: 'forged' };
    stampNoteHeading('beforeInsert', row, undefined);
    expect(row.heading).toBeNull();
  });

  it('on an update reads the side the write leaves out from the snapshot', () => {
    const clearTitle: Record<string, unknown> = { title: '' };
    stampNoteHeading('beforeUpdate', clearTitle, { title: 'Old', body: 'First line\nsecond' });
    expect(clearTitle.heading).toBe('First line');

    const untouched: Record<string, unknown> = { owner_id: 'u2' };
    stampNoteHeading('beforeUpdate', untouched, { title: 'Old', body: 'x' });
    expect(untouched).not.toHaveProperty('heading');
  });

  it('firstLineOf caps the heading at the column length', () => {
    expect(firstLineOf('a'.repeat(400))).toHaveLength(255);
    expect(firstLineOf(null)).toBeNull();
    expect(firstLineOf(42)).toBeNull();
  });
});

describe('installWorkObjectHooks', () => {
  function fakeEngine() {
    const hooks: Array<{ event: string; handler: (ctx: any) => void; options?: { object?: string; packageId?: string } }> = [];
    return {
      hooks,
      registerHook(event: string, handler: (ctx: any) => void, options?: { object?: string; packageId?: string }) {
        hooks.push({ event, handler, options });
      },
      fire(event: string, object: string, ctx: any) {
        for (const h of hooks) if (h.event === event && h.options?.object === object) h.handler({ event, ...ctx });
      },
    };
  }

  it('registers the stamp and the primary-record check, before insert and before update, on each object, under the package id', () => {
    const engine = fakeEngine();
    installWorkObjectHooks(engine, 'pkg.work');
    expect(engine.hooks.map((h) => `${h.event}:${h.options?.object}:${h.options?.packageId}`).sort()).toEqual([
      'beforeInsert:sys_note:pkg.work',
      'beforeInsert:sys_note:pkg.work',
      'beforeInsert:sys_task:pkg.work',
      'beforeInsert:sys_task:pkg.work',
      'beforeUpdate:sys_note:pkg.work',
      'beforeUpdate:sys_note:pkg.work',
      'beforeUpdate:sys_task:pkg.work',
      'beforeUpdate:sys_task:pkg.work',
    ]);
  });

  it('reads the record out of the ctx.input envelope and the snapshot out of ctx.previous', () => {
    const engine = fakeEngine();
    installWorkObjectHooks(engine, 'pkg.work');

    const data: Record<string, unknown> = { status: 'done' };
    engine.fire('beforeUpdate', 'sys_task', { input: { id: 't1', data }, previous: { status: 'todo' } });
    expect(typeof data.completed_at).toBe('string');

    const note: Record<string, unknown> = { body: 'Hello\nworld' };
    engine.fire('beforeInsert', 'sys_note', { input: { data: note } });
    expect(note.heading).toBe('Hello');
  });
});

describe('PlatformObjectsPlugin registers the work objects', () => {
  function makeCtx(services: Record<string, unknown> = {}) {
    const warns: string[] = [];
    const ctx: any = {
      logger: { info: () => {}, warn: (m: string) => warns.push(String(m)) },
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service '${name}' not registered`);
        return services[name];
      },
      hook: () => {},
    };
    return { ctx, warns };
  }

  it('init registers sys_task and sys_note on their own manifest, with the assignee sharing rule', async () => {
    const manifests: any[] = [];
    const { ctx } = makeCtx({ manifest: { register: (m: unknown) => manifests.push(m) } });
    await new PlatformObjectsPlugin().init(ctx);

    const work = manifests.find((m) => m.id === WORK_OBJECTS_MANIFEST.id);
    // [#40894, ADR-0146 D3's note of 2026-12-12] A platform-delivered business
    // package: `project`, never the kernel's `system`, and its own namespace.
    expect(work).toMatchObject({ scope: 'project', type: 'plugin', namespace: 'work' });
    expect(work.defaultDatasource).toBeUndefined();
    expect(work.objects).toEqual([SysTask, SysNote]);
    expect(work.sharingRules).toEqual(WORK_OBJECT_SHARING_RULES);
    // Neither infrastructure manifest carries them.
    for (const other of manifests.filter((m) => m !== work)) {
      expect(other.objects.map((o: { name: string }) => o.name)).not.toContain('sys_task');
      expect(other.objects.map((o: { name: string }) => o.name)).not.toContain('sys_note');
    }
  });

  /**
   * [#40894, ADR-0146 D3's note of 2026-12-12; ruling record 7652307414] What an
   * organization was promised — its own fields, field groups and views on a
   * task and a note — rests on four readings of this one declaration. Each is
   * asked of the predicate production asks, so a change of the declaration
   * that would take the promise away fails here by name.
   */
  describe('the declaration is a customizable business package', () => {
    const PLATFORM = { id: 'com.objectstack.platform-objects', type: 'plugin', scope: 'system' } as const;
    const WORKBENCH = { id: 'com.objectstack.workbench', type: 'plugin', scope: 'project', namespace: 'workbench' } as const;
    const CRM = { id: 'com.acme.crm', type: 'app', namespace: 'crm', version: '3.4.1' } as const;
    const installed = (id: string) =>
      [WORK_OBJECTS_MANIFEST, PLATFORM, WORKBENCH, CRM].find((m) => m.id === id) as Record<string, unknown> | undefined;

    it('it is not a kernel package: neither `system` nor `cloud`, the two scopes that get no pair', () => {
      // `READ_ONLY_PACKAGE_SCOPES` (metadata-protocol) and `KERNEL_PACKAGE_SCOPES`
      // (metadata-core) are those two; this package cannot import the former.
      expect(['system', 'cloud']).not.toContain(WORK_OBJECTS_MANIFEST.scope);
    });

    it('it is its own customization unit, and its pair is `<id>.custom`', () => {
      // No declared App and no dependency: a `dependencies` entry naming an
      // App would move every organization's customization into that App's pair.
      expect('dependencies' in WORK_OBJECTS_MANIFEST).toBe(false);
      expect(appOf(WORK_OBJECTS_MANIFEST.id, installed)).toBe(WORK_OBJECTS_MANIFEST.id);
      expect(pairOf(WORK_OBJECTS_MANIFEST.id, installed)).toEqual({
        ok: true,
        value: 'com.objectstack.platform-objects.work.custom',
      });
    });

    it('the pair\'s namespace is `work_custom` and its range `^1`: both are read off this manifest', () => {
      // Changing either word orphans the pair every organization already holds.
      expect(customizationNamespace(WORK_OBJECTS_MANIFEST.namespace)).toEqual({ ok: true, value: 'work_custom' });
      expect(customizationDependencyRange(WORK_OBJECTS_MANIFEST.version)).toEqual({ ok: true, value: '^1' });
    });

    it('it ships exactly the two `sys_` names, the closed list the ADR note admits outside the `sys` namespace', async () => {
      const manifests: any[] = [];
      const { ctx } = makeCtx({ manifest: { register: (m: unknown) => manifests.push(m) } });
      await new PlatformObjectsPlugin().init(ctx);
      const shipped = manifests.find((m) => m.id === WORK_OBJECTS_MANIFEST.id).objects.map((o: { name: string }) => o.name);
      // ⛔ A third name here is a new entry in the ADR's note first: the
      // namespace rule lets every `sys_` name through whatever the namespace
      // (asserted below), so this list is the only thing that keeps the
      // exception from becoming a pattern.
      expect(shipped).toEqual(['sys_task', 'sys_note']);
      for (const name of shipped) {
        expect(validateObjectNamespacePrefix(name, WORK_OBJECTS_MANIFEST.namespace)).toBeNull();
      }
      // An object the package would author under its own namespace is `work_<short>`.
      expect(validateObjectNamespacePrefix('task', WORK_OBJECTS_MANIFEST.namespace)).toContain("'work_task'");
    });
  });

  it('a refused registration is said, not swallowed', async () => {
    const { ctx, warns } = makeCtx({
      manifest: {
        register: (m: { id: string }) => {
          if (m.id === WORK_OBJECTS_MANIFEST.id) throw new Error('Object "sys_task" is already owned by package "host"');
        },
      },
    });
    await new PlatformObjectsPlugin().init(ctx);
    expect(warns.some((w) => w.includes('sys_task') && w.includes('already owned'))).toBe(true);
  });

  it('start installs the hooks when an engine is present, under the work package id', async () => {
    const registered: Array<{ event: string; options?: { object?: string; packageId?: string } }> = [];
    const engine = { registerHook: (event: string, _h: unknown, options?: any) => registered.push({ event, options }) };
    const { ctx } = makeCtx({ objectql: engine });
    await new PlatformObjectsPlugin().start(ctx);
    // The four before-write stamps, the four primary-record checks, and the
    // assignee's notice on sys_task: start always hands the hooks a messaging
    // getter, resolved per write.
    expect(registered.filter((r) => r.options?.packageId === WORK_OBJECTS_MANIFEST.id).map((r) => `${r.event}:${r.options?.object}`).sort()).toEqual([
      'afterInsert:sys_task',
      'afterUpdate:sys_task',
      'beforeInsert:sys_note',
      'beforeInsert:sys_note',
      'beforeInsert:sys_task',
      'beforeInsert:sys_task',
      'beforeUpdate:sys_note',
      'beforeUpdate:sys_note',
      'beforeUpdate:sys_task',
      'beforeUpdate:sys_task',
    ]);
  });

  it('start resolves messaging when a task is written, not at start: a service registered later is the one used', async () => {
    const hooks: Array<{ event: string; handler: (ctx: any) => Promise<void> | void; options?: any }> = [];
    const engine = { registerHook: (event: string, handler: any, options?: any) => hooks.push({ event, handler, options }) };
    const services: Record<string, unknown> = { objectql: engine };
    const { ctx } = makeCtx(services);
    // No messaging at start: boot does not fail.
    await expect(new PlatformObjectsPlugin().start(ctx)).resolves.toBeUndefined();
    const emitted: any[] = [];
    services.messaging = { emit: async (input: unknown) => { emitted.push(input); return { delivered: 1, enqueued: 0 }; } };
    const afterInsert = hooks.find((h) => h.event === 'afterInsert' && h.options?.object === 'sys_task')!;
    await afterInsert.handler({
      event: 'afterInsert',
      input: { data: { title: 'Call Acme', assignee_id: 'u_a' } },
      result: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      session: { userId: 'u_owner' },
    });
    expect(emitted.map((e) => [e.topic, e.audience])).toEqual([[TASK_ASSIGNED_NOTIFICATION_TOPIC, ['u_a']]]);
  });

  it('start is a no-op for the hooks on a kernel without an engine', async () => {
    const { ctx } = makeCtx();
    await expect(new PlatformObjectsPlugin().start(ctx)).resolves.toBeUndefined();
  });
});

describe('the task assignee notice (task.assigned)', () => {
  function fakeEngine() {
    const hooks: Array<{ event: string; handler: (ctx: any) => void | Promise<void>; options?: { object?: string; packageId?: string } }> = [];
    return {
      hooks,
      registerHook(event: string, handler: (ctx: any) => void | Promise<void>, options?: { object?: string; packageId?: string }) {
        hooks.push({ event, handler, options });
      },
      async fire(event: string, object: string, ctx: any) {
        for (const h of hooks) if (h.event === event && h.options?.object === object) await h.handler({ event, ...ctx });
      },
    };
  }
  function spyMessaging() {
    const emitted: any[] = [];
    return { emitted, messaging: { emit: async (input: any) => { emitted.push(input); return { delivered: 1, enqueued: 0 }; } } };
  }
  function installed(getMessaging?: () => any, logger?: { warn: (m: string, meta?: any) => void }) {
    const engine = fakeEngine();
    installWorkObjectHooks(engine, 'pkg.work', { ...(getMessaging ? { getMessaging } : {}), ...(logger ? { logger } : {}) });
    return engine;
  }
  const OWNER = { userId: 'u_owner', organizationId: 'org_1' };

  it('is installed only with a messaging getter: an after-insert and an after-update hook on sys_task, under the package id', () => {
    const { messaging } = spyMessaging();
    const engine = installed(() => messaging);
    expect(engine.hooks.map((h) => `${h.event}:${h.options?.object}:${h.options?.packageId}`).sort()).toEqual([
      'afterInsert:sys_task:pkg.work',
      'afterUpdate:sys_task:pkg.work',
      'beforeInsert:sys_note:pkg.work',
      'beforeInsert:sys_note:pkg.work',
      'beforeInsert:sys_task:pkg.work',
      'beforeInsert:sys_task:pkg.work',
      'beforeUpdate:sys_note:pkg.work',
      'beforeUpdate:sys_note:pkg.work',
      'beforeUpdate:sys_task:pkg.work',
      'beforeUpdate:sys_task:pkg.work',
    ]);
  });

  it('a task created for someone else tells that person, with a notice that opens the task', async () => {
    const { emitted, messaging } = spyMessaging();
    const engine = installed(() => messaging);
    await engine.fire('afterInsert', 'sys_task', {
      input: { data: { title: 'Call Acme', assignee_id: 'u_a' } },
      result: { id: 't1', title: 'Call Acme', assignee_id: 'u_a', organization_id: 'org_1' },
      session: OWNER,
    });
    expect(emitted).toEqual([{
      topic: TASK_ASSIGNED_NOTIFICATION_TOPIC,
      audience: ['u_a'],
      severity: 'info',
      // The record the messaging service turns into the notice's link (`/sys_task/t1`).
      source: { object: 'sys_task', id: 't1' },
      actorId: 'u_owner',
      organizationId: 'org_1',
      payload: { title: 'You have been assigned a task: Call Acme', taskTitle: 'Call Acme', recordId: 't1' },
      keyedText: { titleKey: 'messages.taskAssignedTitle', params: { task: 'Call Acme' } },
    }]);
    // Every payload member is a variable the topic declares, and every variable is sent.
    expect(Object.keys(emitted[0].payload).sort()).toEqual(TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR.variables.map((v) => v.name).sort());
    // The literal is the English entry, its hole filled.
    expect(emitted[0].payload.title).toBe(TASK_ASSIGNED_NOTIFICATION_TEXT.taskAssignedTitle.replace('{{task}}', 'Call Acme'));
  });

  it('a reassignment tells the new assignee', async () => {
    const { emitted, messaging } = spyMessaging();
    const engine = installed(() => messaging);
    await engine.fire('afterUpdate', 'sys_task', {
      input: { id: 't1', data: { assignee_id: 'u_b' } },
      previous: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      result: { id: 't1', title: 'Call Acme', assignee_id: 'u_b' },
      session: OWNER,
    });
    expect(emitted.map((e) => [e.audience, e.source])).toEqual([[['u_b'], { object: 'sys_task', id: 't1' }]]);
  });

  it('tells nobody when the writer assigns the task to themselves, on create (the current_user default) or on update', async () => {
    const { emitted, messaging } = spyMessaging();
    const engine = installed(() => messaging);
    await engine.fire('afterInsert', 'sys_task', {
      input: { data: { title: 'Mine' } },
      result: { id: 't1', title: 'Mine', assignee_id: 'u_owner' },
      session: OWNER,
    });
    await engine.fire('afterUpdate', 'sys_task', {
      input: { id: 't2', data: { assignee_id: 'u_owner' } },
      previous: { id: 't2', title: 'Taken back', assignee_id: 'u_a' },
      result: { id: 't2', title: 'Taken back', assignee_id: 'u_owner' },
      session: OWNER,
    });
    expect(emitted).toEqual([]);
  });

  it('tells nobody when an update leaves the assignee as it was, or does not write it', async () => {
    const { emitted, messaging } = spyMessaging();
    const engine = installed(() => messaging);
    await engine.fire('afterUpdate', 'sys_task', {
      input: { id: 't1', data: { assignee_id: 'u_a', status: 'in_progress' } },
      previous: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      result: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      session: OWNER,
    });
    await engine.fire('afterUpdate', 'sys_task', {
      input: { id: 't1', data: { title: 'Call Acme today' } },
      previous: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      result: { id: 't1', title: 'Call Acme today', assignee_id: 'u_a' },
      session: OWNER,
    });
    expect(emitted).toEqual([]);
  });

  it('tells nobody on an unassignment, or on a seed replay that suppresses record-change automation', async () => {
    const { emitted, messaging } = spyMessaging();
    const engine = installed(() => messaging);
    await engine.fire('afterUpdate', 'sys_task', {
      input: { id: 't1', data: { assignee_id: null } },
      previous: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      result: { id: 't1', title: 'Call Acme', assignee_id: null },
      session: OWNER,
    });
    await engine.fire('afterInsert', 'sys_task', {
      input: { data: { title: 'Seeded', assignee_id: 'u_a' } },
      result: { id: 't9', title: 'Seeded', assignee_id: 'u_a' },
      session: { isSystem: true, skipTriggers: true },
    });
    expect(emitted).toEqual([]);
  });

  it('a kernel with no messaging service, or a refused send, never fails the write; the refusal is said', async () => {
    const warns: string[] = [];
    const absent = installed(() => { throw new Error("service 'messaging' not registered"); });
    await expect(absent.fire('afterInsert', 'sys_task', {
      input: { data: { title: 'Call Acme', assignee_id: 'u_a' } },
      result: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      session: OWNER,
    })).resolves.toBeUndefined();
    const refusing = installed(() => ({ emit: async () => { throw new Error('outbox down'); } }), { warn: (m) => warns.push(m) });
    await expect(refusing.fire('afterInsert', 'sys_task', {
      input: { data: { title: 'Call Acme', assignee_id: 'u_a' } },
      result: { id: 't1', title: 'Call Acme', assignee_id: 'u_a' },
      session: OWNER,
    })).resolves.toBeUndefined();
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('not notified');
  });

  it('taskAssigneeToNotify: with no pre-image, a write that names another assignee is a reassignment', () => {
    expect(taskAssigneeToNotify('afterUpdate', { assignee_id: 'u_b' }, undefined, undefined, 'u_owner')).toBe('u_b');
    expect(taskAssigneeToNotify('afterUpdate', { assignee_id: 'u_owner' }, undefined, undefined, 'u_owner')).toBeNull();
  });
});

// [#40895] The offboarding hand-over (`@objectstack/core`'s
// `userAssignedWorkFields`) reads each object's own declaration, not its name:
// tasks and notes are work, every other platform table here declares
// `managedBy` and is infrastructure.
describe('the work hand-over counts tasks and notes, and no other platform table', () => {
  /** Every `sys_` object this package exports, once each. */
  const declared = [...new Map(
    Object.values(PlatformObjects)
      .filter((v: any) => v && typeof v === 'object' && typeof v.name === 'string' && v.name.startsWith('sys_') && v.fields && typeof v.fields === 'object')
      .map((o: any) => [o.name, o]),
  ).values()] as Array<{ name: string; managedBy?: unknown }>;
  const roster = (objects: unknown[]) =>
    userAssignedWorkFields(objects, Number.MAX_SAFE_INTEGER).fields.map((f) => `${f.object}.${f.field}${f.transferable ? '' : `:${f.reason}`}`).sort();

  it('a task\'s owner and assignee and a note\'s owner are counted and handed over', () => {
    expect(roster([SysTask, SysNote])).toEqual(['sys_note.owner_id', 'sys_task.assignee_id', 'sys_task.owner_id']);
  });

  it('CONTROL: across every platform object this package declares, nothing else is', () => {
    expect(declared.map((o) => o.name)).toEqual(expect.arrayContaining(['sys_task', 'sys_note', 'sys_member', 'sys_session', 'sys_user_preference']));
    expect(roster(declared)).toEqual(['sys_note.owner_id', 'sys_task.assignee_id', 'sys_task.owner_id']);
  });

  it('CONTROL: what keeps the rest out is each table\'s own managedBy — without it a membership, a session and a preference would count', () => {
    const undeclared = declared.filter((o) => o.managedBy != null).map(({ managedBy: _m, ...rest }) => rest);
    expect(roster(undeclared)).toEqual(expect.arrayContaining(['sys_member.user_id', 'sys_session.user_id', 'sys_user_preference.user_id']));
    expect([SysTask.managedBy, SysNote.managedBy]).toEqual([undefined, undefined]);
  });
});
