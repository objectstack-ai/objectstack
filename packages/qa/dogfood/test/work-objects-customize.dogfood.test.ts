// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40894] An organization adds its own fields to tasks and notes.
//
// `sys_task` and `sys_note` promise that "an organization adds fields and
// views" to them. Until this card their package, Tasks and Notes
// (`com.objectstack.platform-objects.work`), was registered as a kernel package
// (`scope: 'system'`), and a kernel object is not customizable in this version:
// the ensure door refused the package `409`, so the pair every refusal pointed
// an administrator at could never be created. By ruling record 7652307414 the
// package is a business package the platform delivers, as Workbench is
// (ADR-0146 D3, the note dated 2026-12-12): `scope: 'project'`, namespace
// `work`, its own pair `com.objectstack.platform-objects.work.custom` in
// `work_custom`.
//
// Proven here on the served showcase stack, with the real security plugin, by
// the calls Studio's object page makes (the same run was driven in a browser
// for the card; this file is what keeps it true):
//
//   ⭐ the ensure door answers the package's own pair (`201`, then `200`), and
//      the kernel package beside it is still refused;
//   ⭐ an administrator adds a `__c` field and a field group to a task, saved
//      and published into the pair as Studio's Save does, and the served object
//      carries both — for the administrator and for a plain member;
//   ⭐ the member writes and reads the new field on their own task;
//   ⭐ a note takes a field and a group the same way.
//
// And every other reader of the manifest scope, read with the package at
// `project` — each answer is the one Workbench already lives with:
//
//   ⭐ the package list serves it (Studio lists a package from this row) as a
//      read-only package that cannot be disabled;
//   ⭐ it is still the platform's: disable, delete and authoring into it are
//      refused, and each refusal now names a pair that exists;
//   ⭐ a member cannot customize it;
//   ⭐ another app's pair still adds a field to a task (ADR-0146 D10), and only
//      the Tasks and Notes pair arranges the task's field groups.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { WORK_OBJECTS_MANIFEST } from '@objectstack/platform-objects/plugin';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair, inPair, pairOf } from './customization-pair.js';

const WORK = WORK_OBJECTS_MANIFEST.id;
const WORK_PAIR = pairOf(WORK);
/** The kernel package the work package's id sits under: the control that stays refused. */
const KERNEL = 'com.objectstack.platform-objects';
const SHOWCASE = 'com.example.showcase';
const TASK = 'sys_task';
const NOTE = 'sys_note';
const SYS = { isSystem: true } as const;

/** What an administrator adds to a task: the business case on the card, a call's outcome. */
const TASK_FIELD = 'call_outcome__c';
const TASK_GROUP = { key: 'call_details', label: 'Call details', fields: [TASK_FIELD] };
/** The body Studio's object page saves: the new field, and the object's field groups. */
const TASK_EXTENSION = {
  extend: TASK,
  fields: { [TASK_FIELD]: { type: 'text', label: 'Call outcome' } },
  fieldGroups: [TASK_GROUP],
};
const NOTE_FIELD = 'topic__c';
const NOTE_GROUP = { key: 'filing', label: 'Filing', fields: [NOTE_FIELD] };
const NOTE_EXTENSION = {
  extend: NOTE,
  fields: { [NOTE_FIELD]: { type: 'text', label: 'Topic' } },
  fieldGroups: [NOTE_GROUP],
};

type Answer = { status: number; body: any };

const servedObject = (answer: Answer) => answer.body?.item ?? answer.body?.data?.item ?? answer.body?.data ?? answer.body;
const errorOf = (answer: Answer) => answer.body?.error?.message ?? answer.body?.error ?? answer.body?.message;
const codeOf = (answer: Answer) => answer.body?.error?.code ?? answer.body?.code;

describe('[#40894] dogfood: an organization adds its own fields to tasks and notes', () => {
  let stack: VerifyStack;
  let ql: any;
  let adminTok: string;
  let memberTok: string;
  const answers: Record<string, Answer> = {};

  async function call(token: string, method: string, path: string, body?: unknown): Promise<Answer> {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  /**
   * Studio's Save on an object page of a read-only package: the draft into the
   * pair, then the publish of that draft version.
   */
  async function saveAsStudio(object: string, extension: unknown): Promise<{ saved: Answer; published: Answer }> {
    const saved = await call(adminTok, 'PUT', inPair(`/meta/object_extension/${object}?mode=draft&surface=studio`, WORK), extension);
    const published = await call(adminTok, 'POST', inPair(`/meta/object_extension/${object}/publish`, WORK), {
      draftVersion: saved.body?.version,
    });
    return { saved, published };
  }

  beforeAll(async () => {
    stack = await bootShowcase({ security: new SecurityPlugin() });
    adminTok = await stack.signIn();
    memberTok = await stack.signUp('work-customize-member@verify.test');
    ql = await stack.kernel.getServiceAsync('objectql');

    // Before anything is customized.
    answers.listed = await call(adminTok, 'GET', '/packages');
    answers.taskBefore = await call(adminTok, 'GET', `/meta/object/${TASK}`);
    answers.memberEnsure = await call(memberTok, 'POST', `/packages/${WORK}/ensure-customization`);

    // The ensure door, twice, and the kernel control.
    answers.ensureFirst = await call(adminTok, 'POST', `/packages/${WORK}/ensure-customization`);
    answers.ensureAgain = await call(adminTok, 'POST', `/packages/${WORK}/ensure-customization`);
    answers.ensureKernel = await call(adminTok, 'POST', `/packages/${KERNEL}/ensure-customization`);
    answers.pairRow = await call(adminTok, 'GET', `/packages/${WORK_PAIR}`);

    // A member cannot write the customization.
    answers.memberExtension = await call(memberTok, 'PUT', inPair(`/meta/object_extension/${TASK}?mode=draft`, WORK), TASK_EXTENSION);

    // The administrator's field and field group on a task, then on a note.
    const task = await saveAsStudio(TASK, TASK_EXTENSION);
    answers.taskSaved = task.saved;
    answers.taskPublished = task.published;
    const note = await saveAsStudio(NOTE, NOTE_EXTENSION);
    answers.noteSaved = note.saved;
    answers.notePublished = note.published;

    answers.taskAdmin = await call(adminTok, 'GET', `/meta/object/${TASK}`);
    answers.taskMember = await call(memberTok, 'GET', `/meta/object/${TASK}`);
    answers.noteMember = await call(memberTok, 'GET', `/meta/object/${NOTE}`);

    // The member's own task, with the new field.
    answers.memberCreated = await call(memberTok, 'POST', `/data/${TASK}`, {
      title: 'Call ACME about the renewal',
      status: 'todo',
      [TASK_FIELD]: 'Left a voicemail',
    });
    answers.memberRead = await call(memberTok, 'GET', `/data/${TASK}?fields=title,${TASK_FIELD}`);

    // The package itself stays the platform's.
    answers.disableBase = await call(adminTok, 'PATCH', `/packages/${WORK}/disable`);
    answers.deleteBase = await call(adminTok, 'DELETE', `/packages/${WORK}`);
    answers.authorIntoBase = await call(adminTok, 'PUT', `/meta/object/work_probe?package=${WORK}`, {
      name: 'work_probe',
      label: 'Probe',
      sharingModel: 'private',
      fields: { title: { type: 'text', label: 'Title' } },
    });
    answers.packagelessWrite = await call(adminTok, 'PUT', `/meta/object/${TASK}`, { name: TASK, label: 'Renamed', fields: {} });
    answers.listedAfter = await call(adminTok, 'GET', '/packages');

    // Another app's pair: a field is admitted, the object's arrangement is not.
    await ensurePair(stack, adminTok, SHOWCASE);
    answers.otherPairField = await call(adminTok, 'PUT', inPair(`/meta/object_extension/${TASK}?mode=draft`, SHOWCASE), {
      extend: TASK,
      fields: { deal_stage__c: { type: 'text', label: 'Deal stage' } },
    });
    answers.otherPairGroups = await call(adminTok, 'PUT', inPair(`/meta/object_extension/${TASK}?mode=draft`, SHOWCASE), {
      extend: TASK,
      fields: { deal_stage__c: { type: 'text', label: 'Deal stage' } },
      fieldGroups: [{ key: 'deal', label: 'Deal', fields: ['deal_stage__c'] }],
    });
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  const rowOf = (answer: Answer, id: string) => {
    const root = answer.body?.data ?? answer.body;
    const rows: any[] = Array.isArray(root) ? root : (root?.packages ?? []);
    return rows.find((row) => row?.manifest?.id === id);
  };

  it('the package list serves it as a project package: read-only, enabled, and not one an administrator can disable', () => {
    expect(answers.listed.status, JSON.stringify(answers.listed.body).slice(0, 300)).toBe(200);
    const row = rowOf(answers.listed, WORK);
    // Studio lists a package from this row, and leaves out a manifest scope of `system` or `cloud`.
    expect(row?.manifest).toMatchObject({ id: WORK, name: 'Tasks and Notes', scope: 'project', namespace: 'work', type: 'plugin' });
    expect({ source: row?.source, enabled: row?.enabled, writable: row?.writable, disableable: row?.disableable }).toEqual({
      source: 'code',
      enabled: true,
      writable: false,
      disableable: false,
    });
    // The control: the kernel package its id sits under is still a kernel package.
    expect(rowOf(answers.listed, KERNEL)?.manifest?.scope).toBe('system');
    // And a task carries neither the field nor a group before the customization.
    const before = servedObject(answers.taskBefore);
    expect(Object.keys(before?.fields ?? {})).not.toContain(TASK_FIELD);
    expect(before?.fieldGroups ?? []).toEqual([]);
  });

  it('the ensure door answers its own pair, created once, and the kernel package beside it stays refused', () => {
    expect(answers.ensureFirst.status, JSON.stringify(answers.ensureFirst.body)).toBe(201);
    expect(answers.ensureFirst.body?.data).toEqual({
      basePackageId: WORK,
      packageId: WORK_PAIR,
      namespace: 'work_custom',
      dependencyRange: '^1',
      created: true,
      writable: true,
    });
    expect(answers.ensureAgain.status).toBe(200);
    expect(answers.ensureAgain.body?.data).toEqual({ ...answers.ensureFirst.body?.data, created: false });
    expect(answers.pairRow.body?.data?.manifest).toMatchObject({
      id: WORK_PAIR,
      name: 'Tasks and Notes (custom)',
      type: 'module',
      namespace: 'work_custom',
      dependencies: { [WORK]: '^1' },
    });

    expect(answers.ensureKernel.status, JSON.stringify(answers.ensureKernel.body)).toBe(409);
    expect(String(errorOf(answers.ensureKernel))).toContain(`Package '${KERNEL}' is a kernel package (scope 'system')`);
  });

  it('an administrator adds a field and a field group to a task, as Studio saves them, and everyone is served both', () => {
    expect(answers.taskSaved.status, JSON.stringify(answers.taskSaved.body)).toBe(200);
    expect(answers.taskSaved.body?.state).toBe('draft');
    expect(answers.taskPublished.status, JSON.stringify(answers.taskPublished.body)).toBe(200);

    for (const [who, answer] of [['the administrator', answers.taskAdmin], ['a member', answers.taskMember]] as const) {
      expect(answer.status, `${who}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
      const served = servedObject(answer);
      expect(served?.fields?.[TASK_FIELD], `${who} is served the field`).toMatchObject({ type: 'text', label: 'Call outcome' });
      expect(served?.fieldGroups, `${who} is served the group`).toEqual([expect.objectContaining(TASK_GROUP)]);
      // The fields the package ships are all still there.
      for (const shipped of ['title', 'status', 'due_at', 'assignee_id']) {
        expect(Object.keys(served?.fields ?? {}), `${who}: ${shipped}`).toContain(shipped);
      }
    }
  });

  it('a member writes the new field on their own task and reads it back, and the row stores it', async () => {
    expect(answers.memberCreated.status, JSON.stringify(answers.memberCreated.body)).toBe(201);
    const id = answers.memberCreated.body?.id ?? answers.memberCreated.body?.record?.id;
    expect(id, 'the created task\'s id').toBeTruthy();

    expect(answers.memberRead.status).toBe(200);
    const mine = (answers.memberRead.body?.records ?? []).find((row: any) => row?.title === 'Call ACME about the renewal');
    expect(mine?.[TASK_FIELD]).toBe('Left a voicemail');

    const stored = await ql.findOne(TASK, { where: { id }, context: SYS });
    expect(stored?.[TASK_FIELD]).toBe('Left a voicemail');
  });

  it('a note takes a field and a field group the same way', () => {
    expect(answers.noteSaved.status, JSON.stringify(answers.noteSaved.body)).toBe(200);
    expect(answers.notePublished.status, JSON.stringify(answers.notePublished.body)).toBe(200);
    const served = servedObject(answers.noteMember);
    expect(served?.fields?.[NOTE_FIELD]).toMatchObject({ type: 'text', label: 'Topic' });
    expect(served?.fieldGroups).toEqual([expect.objectContaining(NOTE_GROUP)]);
  });

  it('a member cannot customize: the ensure door and the extension save both answer 403', () => {
    expect(answers.memberEnsure.status, JSON.stringify(answers.memberEnsure.body)).toBe(403);
    expect(answers.memberExtension.status, JSON.stringify(answers.memberExtension.body)).toBe(403);
  });

  it('the package itself stays as the platform ships it, and each refusal names the pair that now exists', () => {
    for (const key of ['disableBase', 'deleteBase'] as const) {
      expect(answers[key].status, `${key}: ${JSON.stringify(answers[key].body)}`).toBe(422);
      expect(codeOf(answers[key])).toBe('WRITABLE_PACKAGE_REQUIRED');
      // The remedy the sentence names can be taken: the pair is the one the door created above.
      expect(String(errorOf(answers[key]))).toContain(`its paired package '${WORK_PAIR}'`);
    }
    expect(answers.authorIntoBase.status, JSON.stringify(answers.authorIntoBase.body)).toBe(422);
    expect(codeOf(answers.authorIntoBase)).toBe('WRITABLE_PACKAGE_REQUIRED');
    // A write that names no package is still closed on the shipped object.
    expect(answers.packagelessWrite.status, JSON.stringify(answers.packagelessWrite.body)).toBe(403);
    expect(codeOf(answers.packagelessWrite)).toBe('NOT_OVERRIDABLE');

    const row = rowOf(answers.listedAfter, WORK);
    expect({ status: row?.status, enabled: row?.enabled }).toEqual({ status: 'installed', enabled: true });
    expect(rowOf(answers.listedAfter, WORK_PAIR)).toMatchObject({ source: 'authored', writable: true, disableable: true });
  });

  it('another app\'s pair still adds a field to a task, and only the Tasks and Notes pair arranges its field groups', () => {
    expect(answers.otherPairField.status, JSON.stringify(answers.otherPairField.body)).toBe(200);
    expect(answers.otherPairGroups.status, JSON.stringify(answers.otherPairGroups.body)).toBe(400);
    expect(String(errorOf(answers.otherPairGroups))).toContain(
      `the paired \`.custom\` package of object '${TASK}' is '${WORK_PAIR}'`,
    );
  });
});
