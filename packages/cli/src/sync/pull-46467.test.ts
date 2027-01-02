// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6, D7] What a pull makes of a folder: the environment's change
 * and nothing else, in place, with comments kept; both sides' changes merged;
 * the same place changed twice left with conflict marks; and everything it
 * cannot bring over named and still owed.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NoCommonSync, computePull, type PullResult } from './pull.js';
import { checkPackageSource, readPackageSource, type FolderFiles } from './package-source.js';
import type { StoredItems } from './documents.js';
import { syncedManifest, type SyncState } from './state.js';
import { FILES, ID, docsOfFolder, docsOfItems, folderWith, reader, saved, stored, storedFrom, swap } from './sync-46467.fixture.js';

const scratch = mkdtempSync(join(tmpdir(), 'os-pull-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const MANIFEST = { id: ID, namespace: 'leave', version: '1.0.0', type: 'app', name: 'Leave', syncable: true };
const synced = (files: FolderFiles = folderWith()): SyncState => ({ items: storedFrom(files), manifest: syncedManifest(MANIFEST), files });

async function pull(input: { folder?: FolderFiles | null; state?: SyncState | null; items: StoredItems; manifest?: Record<string, unknown>; replace?: boolean }): Promise<PullResult> {
  return computePull({
    reader, id: ID, folder: input.folder === undefined ? folderWith() : input.folder, state: input.state ?? null,
    served: { manifest: { ...MANIFEST, ...input.manifest }, items: input.items }, replace: input.replace ?? false, scratch: join(scratch, 'work'),
  });
}

/** The files that are not as they were, with the lines that went and came. */
function lines(before: FolderFiles, after: FolderFiles): Record<string, { out: string[]; in: string[] }> {
  const changed: Record<string, { out: string[]; in: string[] }> = {};
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const [was, is] = [before.get(file)?.split('\n') ?? [], after.get(file)?.split('\n') ?? []];
    if (was.join('\n') === is.join('\n')) continue;
    changed[file] = { out: was.filter((l) => !is.includes(l)).map((l) => l.trim()), in: is.filter((l) => !was.includes(l)).map((l) => l.trim()) };
  }
  return changed;
}

const clean = async (files: FolderFiles): Promise<unknown> => checkPackageSource(readPackageSource(reader, ID, files));

describe('a pull with no change of its own side', () => {
  it('changes nothing when the environment changed nothing, and records the versions it saw', async () => {
    const state = synced();
    const items = saved(state.items, 'object/leave_type', () => undefined);
    const result = await pull({ state, items });
    expect(result.files).toEqual(folderWith());
    expect(result.changes).toEqual([]);
    expect(result.state.items.get('object/leave_type')!.version).toBe(items.get('object/leave_type')!.version);
  });

  it('writes one change of each type as one line, and keeps every comment', async () => {
    const state = synced();
    let items = saved(state.items, 'object/leave_request', (b) => { b.fields.status.options[1].label = 'Granted'; b.fields.days.required = true; });
    items = saved(items, 'view/leave_request.approved', (b) => { b.label = b.config.label = 'Granted'; });
    items = saved(items, 'app/leave_app', (b) => { b.navigation[0].label = 'My requests'; });
    items = saved(items, 'translation/leave_zh_hans', (b) => { b.apps.leave_app.label = '休假'; });
    const result = await pull({ state, items, manifest: { version: '1.1.0' } });
    expect(result.unpulled).toEqual([]);
    expect(lines(folderWith(), result.files)).toEqual({
      'index.ts': { out: ["version: '1.0.0', // raised by hand"], in: ["version: '1.1.0', // raised by hand"] },
      'objects/leave_request.object.ts': {
        out: ["days: Field.number({ label: 'Days', scale: 1 }),", "{ label: 'Approved', value: 'approved' }, // set by the manager"],
        in: ["days: Field.number({ label: 'Days', scale: 1, required: true }),", "{ label: 'Granted', value: 'approved' }, // set by the manager"],
      },
      'views/leave_request.view.ts': { out: ["label: 'Approved',"], in: ["label: 'Granted',"] },
      'apps/leave_app.app.ts': { out: ["{ id: 'nav_requests', type: 'object', objectName: 'leave_request', label: 'Requests' },"], in: ["{ id: 'nav_requests', type: 'object', objectName: 'leave_request', label: 'My requests' },"] },
      'translations/zh-Hans.translation.ts': { out: ["apps: { leave_app: { label: '请假' } }, // 菜单里的名字"], in: ["apps: { leave_app: { label: '休假' } }, // 菜单里的名字"] },
    });
    expect(result.state).toMatchObject({ files: result.files, manifest: { version: '1.1.0' } });
    expect(await clean(result.files)).toEqual([]);
  });

  it('moves a field with its comment, changes a field\'s type, and puts a new one where the interface has it', async () => {
    const state = synced();
    const items = saved(state.items, 'object/leave_request', (b) => {
      const { name, days, leave_type, status } = b.fields;
      b.fields = { days, name, reason: { type: 'text', label: 'Reason' }, leave_type: { type: 'text', label: 'Type' }, status };
      void leave_type;
    });
    const result = await pull({ state, items });
    expect(result.unpulled).toEqual([]);
    expect(result.files.get('objects/leave_request.object.ts')).toBe(FILES['objects/leave_request.object.ts']!
      .replace(/    name: .*\n(    \/\/ Half.*\n    days: .*\n)/, "$1    name: Field.text({ label: 'Title', required: true }),\n    reason: Field.text({ label: 'Reason' }),\n")
      .replace("Field.lookup('leave_type', { label: 'Type' })", "Field.text({ label: 'Type' })"));
  });

  it('sees a field that only moved', async () => {
    const state = synced();
    const items = saved(state.items, 'object/leave_request', (b) => { const { name, ...rest } = b.fields; b.fields = { ...rest, name }; });
    const { files, changes } = await pull({ state, items });
    expect(changes).toEqual(["changed: object 'leave_request'"]);
    expect(Object.keys((docsOfFolder(files)['object/leave_request'] as { fields: object }).fields)).toEqual(['days', 'leave_type', 'status', 'name']);
  });

  it('adds what is new, with its file, its export line and its folder, and removes what is gone', async () => {
    const files = folderWith({
      'translations/index.ts': null, 'translations/zh-Hans.translation.ts': null,
      'index.ts': (t) => t.replace(/.*translations.*\n/g, ''),
    });
    const state = synced(files);
    const items: StoredItems = new Map(state.items);
    items.delete('object/leave_type');
    items.set('object/leave_holiday', stored({ type: 'object', name: 'leave_holiday', body: { name: 'leave_holiday', label: 'Holiday', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } } }));
    items.set('translation/any_name', stored({ type: 'translation', name: 'any_name', body: { name: 'any_name', locale: 'pt-BR', apps: { leave_app: { label: 'Folgas' } } } }));
    items.set('view/leave_request.mine', stored({ type: 'view', name: 'leave_request.mine', body: { name: 'leave_request.mine', object: 'leave_request', viewKind: 'list', label: 'Mine', isPinned: true, config: { type: 'grid', data: { provider: 'object', object: 'leave_request' }, columns: [{ field: 'name' }] } } }));
    const now = saved(items, 'object/leave_request', (b) => { delete b.fields.leave_type; });
    const result = await pull({ folder: files, state, items: now });
    expect(result.unpulled).toEqual([]);
    expect(result.changes).toEqual([
      "changed: object 'leave_request'", "new: object 'leave_holiday'", "new: the 'pt-BR' translations", "changed: the list views of 'leave_request'", "deleted: object 'leave_type'",
    ]);
    expect(result.files.has('objects/leave_type.object.ts')).toBe(false);
    expect(result.files.get('objects/index.ts')).toBe("export { LeaveRequest } from './leave_request.object.js';\nexport { LeaveHoliday } from './leave_holiday.object.js';\n");
    expect(result.files.get('objects/leave_holiday.object.ts')).toBe(`import { ObjectSchema, Field } from '@objectstack/spec/data';

export const LeaveHoliday = ObjectSchema.create({
  name: 'leave_holiday',
  label: 'Holiday',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Name' }),
  },
});
`);
    expect(result.files.get('index.ts')).toContain("import * as translations from './translations/index.js';\n");
    expect(result.files.get('index.ts')).toContain('  apps: exportsOf(apps),\n  translations: exportsOf(translations),\n});');
    expect(await clean(result.files)).toEqual([]);
    expect(docsOfFolder(result.files)).toEqual(docsOfItems(now, result.files));
  });

  it('puts the view the interface made the default first', async () => {
    const state = synced();
    let items = saved(state.items, 'view/leave_request.all', (b) => { b.isDefault = false; });
    items = saved(items, 'view/leave_request.approved', (b) => { b.isDefault = true; });
    const { files, unpulled } = await pull({ state, items });
    expect(unpulled).toEqual([]);
    const text = files.get('views/leave_request.view.ts')!;
    expect(text.indexOf('approved: {')).toBeLessThan(text.indexOf('all: {'));
    expect(text).toContain('// Days sits beside the title on purpose.');
  });
});

describe('a pull into files that changed too', () => {
  it('keeps both sides where they are in different places, new objects on both sides included', async () => {
    const state = synced();
    const folder = folderWith({
      'objects/leave_request.object.ts': swap("label: 'Leave request'", "label: 'Request'"),
      'objects/leave_team.object.ts': FILES['objects/leave_type.object.ts']!.replaceAll('leave_type', 'leave_team').replaceAll('LeaveType', 'LeaveTeam').replace('Leave type', 'Team'),
      'objects/index.ts': (t) => `${t}export { LeaveTeam } from './leave_team.object.js';\n`,
    });
    const items = saved(state.items, 'object/leave_request', (b) => { b.fields.status.label = 'State'; })
      .set('object/leave_holiday', stored({ type: 'object', name: 'leave_holiday', body: { name: 'leave_holiday', label: 'Holiday', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } } }));
    const result = await pull({ folder, state, items });
    expect(result.conflicts).toEqual([]);
    expect(result.files.get('objects/leave_request.object.ts')).toContain("label: 'Request'");
    expect(result.files.get('objects/leave_request.object.ts')).toContain("label: 'State'");
    expect(Object.keys(docsOfFolder(result.files)).filter((k) => k.startsWith('object/'))).toEqual(['object/leave_holiday', 'object/leave_request', 'object/leave_team', 'object/leave_type']);
    // The state is what the server holds: the files' own change is still to be sent.
    expect(result.state.files.get('objects/leave_request.object.ts')).not.toContain("label: 'Request'");
    expect(result.state.files.has('objects/leave_team.object.ts')).toBe(false);
  });

  it('leaves conflict marks where both changed one place, and stops the next check on them', async () => {
    const state = synced();
    const folder = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'") });
    const items = saved(state.items, 'app/leave_app', (b) => { b.label = 'Absence'; });
    const result = await pull({ folder, state, items });
    expect(result.conflicts).toEqual([{ file: 'apps/leave_app.app.ts', here: ['`label`: "Leave", now "Time off"'], there: ['`label`: "Leave", now "Absence"'] }]);
    expect(result.files.get('apps/leave_app.app.ts')).toContain("<<<<<<< these files\n  label: 'Time off',\n=======\n  label: 'Absence',\n>>>>>>> the server\n");
    expect(await clean(result.files)).toMatchObject([{ file: 'apps/leave_app.app.ts', line: 5, message: expect.stringContaining('conflict') }]);
    // Resolved to the files' side: the server's change is known, so the next pull brings nothing.
    const again = await pull({ folder, state: result.state, items });
    expect(again.files).toEqual(folder);
  });

  it('takes a field changed here and a field added below it there: neighbours are not one place (#47285)', async () => {
    const request = 'objects/leave_request.object.ts';
    const last = '    }),\n  },\n});\n';
    const files = folderWith({ [request]: swap(last, "    }),\n    // Shown to the manager.\n    note: Field.textarea({ label: 'Note' }),\n  },\n});\n") });
    const state = synced(files);
    const folder = new Map(files).set(request, swap("label: 'Note'", "label: 'Reason'")(files.get(request)!));
    const items = saved(state.items, 'object/leave_request', (b) => { b.fields.days.label = 'Days off'; b.fields.stand_in = { type: 'text', label: 'Stand-in' }; });
    const result = await pull({ folder, state, items });
    expect(result.conflicts).toEqual([]);
    expect(lines(folder, result.files)).toEqual({ [request]: { out: ["days: Field.number({ label: 'Days', scale: 1 }),"], in: ["days: Field.number({ label: 'Days off', scale: 1 }),", "stand_in: Field.text({ label: 'Stand-in' }),"] } });
    expect(await clean(result.files)).toEqual([]);
    // The files' own change is still to be sent, and is the only one.
    expect(result.unpushed).toEqual([{ what: "object 'leave_request'", differences: ['`fields.note.label`: "Note", now "Reason"'] }]);
  });

  it('puts two changes of the manifest together, and marks one key changed twice', async () => {
    const state = synced();
    const folder = folderWith({ 'index.ts': swap("name: 'Leave'", "name: 'Time off'") });
    const apart = await pull({ folder, state, items: state.items, manifest: { description: 'Who is away' } });
    expect(apart.conflicts).toEqual([]);
    expect(apart.files.get('index.ts')).toContain("version: '1.0.0', // raised by hand");
    expect(readPackageSource(reader, ID, apart.files).manifest.value).toMatchObject({ name: 'Time off', description: 'Who is away' });
    const twice = await pull({ folder, state, items: state.items, manifest: { name: 'Absence' } });
    expect(twice.conflicts).toEqual([{ file: 'index.ts', here: ['`name`: "Leave", now "Time off"'], there: ['`name`: "Leave", now "Absence"'] }]);
  });

  it('marks each place that both changed, and no neighbour of it', async () => {
    const request = 'objects/leave_request.object.ts';
    const state = synced();
    const folder = folderWith({ [request]: (t) => swap("label: 'Leave request'", "label: 'Time off'")(swap("label: 'Days', scale: 1", "label: 'Length', scale: 2")(swap("label: 'Type'", "label: 'Kind'")(t))) });
    const items = saved(state.items, 'object/leave_request', (b) => { b.label = 'Absence'; b.fields.days.label = 'Duration'; b.fields.status.label = 'State'; });
    const result = await pull({ folder, state, items });
    expect(result.conflicts).toHaveLength(1);
    expect(result.files.get(request)!.match(/<<<<<<<[\s\S]*?>>>>>>> the server/g)).toEqual([
      "<<<<<<< these files\n  label: 'Time off',\n=======\n  label: 'Absence',\n>>>>>>> the server",
      "<<<<<<< these files\n    days: Field.number({ label: 'Length', scale: 2 }),\n=======\n    days: Field.number({ label: 'Duration', scale: 2 }),\n>>>>>>> the server",
    ]);
    for (const text of ["label: 'Kind'", "label: 'State'", '// Half days count as 0.5']) expect(result.files.get(request)).toContain(text);
  });

  it('a field of one name added on both sides, each in another place, is in the file once', async () => {
    const request = 'objects/leave_request.object.ts';
    const state = synced();
    const folder = folderWith({ [request]: swap('    // Half days', "    stand_in: Field.text({ label: 'Stand-in' }),\n    // Half days") });
    const added = (label: string) => saved(state.items, 'object/leave_request', (b) => { b.fields.stand_in = { type: 'text', label }; });
    const times = (files: FolderFiles): number => files.get(request)!.split('stand_in:').length - 1;
    const same = await pull({ folder, state, items: added('Stand-in') });
    expect([same.conflicts, times(same.files)]).toEqual([[], 1]);
    expect(await clean(same.files)).toEqual([]);
    const other = await pull({ folder, state, items: added('Cover') });
    expect(other.files.get(request)!.match(/<<<<<<<[\s\S]*?>>>>>>> the server/g)).toEqual(["<<<<<<< these files\n    stand_in: Field.text({ label: 'Stand-in' }),\n=======\n    stand_in: Field.text({ label: 'Cover' }),\n>>>>>>> the server"]);
    expect(times(other.files)).toBe(2);
  });

  it('marks one object made on both sides', async () => {
    const state = synced();
    const folder = folderWith({
      'objects/leave_holiday.object.ts': FILES['objects/leave_type.object.ts']!.replaceAll('leave_type', 'leave_holiday').replaceAll('LeaveType', 'Holiday').replace('Leave type', 'Day off'),
      'objects/index.ts': (t) => `${t}export { Holiday } from './leave_holiday.object.js';\n`,
    });
    const items = new Map(state.items).set('object/leave_holiday', stored({ type: 'object', name: 'leave_holiday', body: { name: 'leave_holiday', label: 'Holiday', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } } }));
    const result = await pull({ folder, state, items });
    expect(result.conflicts).toMatchObject([{ file: 'objects/leave_holiday.object.ts' }]);
    expect(result.files.get('objects/index.ts')).toBe(folder.get('objects/index.ts'));
  });

  it('keeps an edited file whose definition the server deleted, and brings back a deleted one the server changed', async () => {
    const state = synced();
    const folder = folderWith({ 'objects/leave_type.object.ts': swap('Leave type', 'Kind'), 'translations/zh-Hans.translation.ts': null, 'translations/index.ts': 'export {};\n' });
    const items = saved(state.items, 'translation/leave_zh_hans', (b) => { b.apps.leave_app.label = '休假'; });
    items.delete('object/leave_type');
    const result = await pull({ folder, state, items: saved(items, 'object/leave_request', (b) => { delete b.fields.leave_type; }) });
    expect(result.notes).toHaveLength(2);
    expect(result.files.get('objects/leave_type.object.ts')).toBe(folder.get('objects/leave_type.object.ts'));
    expect(result.files.get('objects/index.ts')).toContain('LeaveType');
    expect(result.files.get('translations/zh-Hans.translation.ts')).toContain('休假');
    expect(await clean(result.files)).toEqual([]);
  });
});

describe('files that were only written another way', () => {
  /** What a formatter with other settings makes of the fixture. */
  const reformatted = (text: string): string => text.replaceAll("'", '"').replace(/^( +)/gm, '$1$1');
  const crlf = (text: string): string => text.replaceAll('\n', '\r\n');
  const all = (change: (text: string) => string, files: FolderFiles = folderWith()): FolderFiles => new Map([...files].map(([file, text]) => [file, change(text)]));
  const request = 'objects/leave_request.object.ts';

  it.each([['by a formatter', reformatted], ['with Windows line ends', crlf]])('%s: the server\'s change alone is written, and the file stays as it was written', async (_what, change) => {
    const state = synced();
    let items = saved(state.items, 'object/leave_request', (b) => { b.fields.days.label = 'Working days'; });
    items = saved(items, 'app/leave_app', (b) => { b.label = 'Absence'; });
    items.delete('translation/leave_zh_hans');
    const result = await pull({ folder: all(change), state, items, manifest: { version: '1.1.0' } });
    expect(result.conflicts).toEqual([]);
    expect(result.notes).toEqual([]);
    expect(result.unpushed).toEqual([]);
    expect(result.files.get(request)).toBe(change(swap("label: 'Days'", "label: 'Working days'")(FILES[request]!)));
    expect(result.files.get('apps/leave_app.app.ts')).toBe(change(swap("label: 'Leave'", "label: 'Absence'")(FILES['apps/leave_app.app.ts']!)));
    expect(result.files.get('index.ts')).toBe(change(swap("'1.0.0'", "'1.1.0'")(FILES['index.ts']!)));
    expect(result.files.has('translations/zh-Hans.translation.ts')).toBe(false);
    // The record is what the files became, so the next pull has nothing to do.
    expect((await pull({ folder: result.files, state: result.state, items, manifest: { version: '1.1.0' } })).files).toEqual(result.files);
  });

  it.each([['by a formatter', reformatted], ['with Windows line ends', crlf]])('%s and edited too: both changes meet, and one place changed twice is marked alone', async (_what, change) => {
    const state = synced();
    const edited = all(change, folderWith({ [request]: swap("label: 'Leave request'", "label: 'Request'") }));
    const elsewhere = await pull({ folder: edited, state, items: saved(state.items, 'object/leave_request', (b) => { b.fields.status.label = 'State'; }) });
    expect(elsewhere.conflicts).toEqual([]);
    expect(docsOfFolder(elsewhere.files)['object/leave_request']).toMatchObject({ label: 'Request', fields: { status: { label: 'State' } } });
    expect(elsewhere.unpushed).toEqual([{ what: "object 'leave_request'", differences: ['`label`: "Leave request", now "Request"'] }]);

    const same = await pull({ folder: edited, state, items: saved(state.items, 'object/leave_request', (b) => { b.label = 'Absence'; }) });
    expect(same.conflicts).toMatchObject([{ file: request }]);
    const marked = same.files.get(request)!.split(/\r?\n/);
    expect(marked.indexOf('>>>>>>> the server') - marked.indexOf('<<<<<<< these files')).toBe(4);
  });

  it('files that hold the server\'s change already are left as they are', async () => {
    const state = synced();
    const folder = all(reformatted, folderWith({ [request]: swap("label: 'Leave request'", "label: 'Request'") }));
    const result = await pull({ folder, state, items: saved(state.items, 'object/leave_request', (b) => { b.label = 'Request'; }) });
    expect(result.files).toEqual(folder);
    expect(result).toMatchObject({ conflicts: [], changes: [], unpushed: [] });
  });

  it('a file whose definition is deleted on the server stays when a comment was written into it here', async () => {
    const state = synced();
    const items = new Map(state.items);
    items.delete('translation/leave_zh_hans');
    const file = 'translations/zh-Hans.translation.ts';
    const result = await pull({ folder: all(reformatted, folderWith({ [file]: swap('// 菜单里的名字', '// 已确认') })), state, items });
    expect(result.notes).toHaveLength(1);
    expect(result.files.get(file)).toContain('已确认');
  });

  it('a comment written here stays, and one taken out does not come back', async () => {
    const state = synced();
    const folder = folderWith({ [request]: (t) => t.replace(/ *\/\/ Half days.*\n/, '').replace('// set by the manager', '// set by HR') });
    const result = await pull({ folder, state, items: saved(state.items, 'object/leave_request', (b) => { b.fields.days.label = 'Working days'; b.fields.status.options[1].label = 'Granted'; }) });
    expect(result.conflicts).toEqual([]);
    expect(result.files.get(request)).toBe(folder.get(request)!.replace("'Days'", "'Working days'").replace("'Approved', value: 'approved' }", "'Granted', value: 'approved' }"));
  });
});

describe('what a pull says is not on the server', () => {
  it('names what the files say otherwise, hold alone, or do not hold', async () => {
    const state = synced();
    const folder = folderWith({
      'index.ts': swap("name: 'Leave'", "name: 'Absence'"),
      'objects/leave_request.object.ts': (t) => t.replace(/    name: .*\n/, '').replace("sharingModel: 'public_read_write',", "description: 'Time off',\n  sharingModel: 'public_read_write',").replace('  },\n});', "    name: Field.text({ label: 'Title', required: true }),\n  },\n});"),
      'objects/leave_team.object.ts': FILES['objects/leave_type.object.ts']!.replaceAll('leave_type', 'leave_team').replaceAll('LeaveType', 'LeaveTeam'),
      'objects/index.ts': (t) => `${t}export { LeaveTeam } from './leave_team.object.js';\n`,
      'translations/zh-Hans.translation.ts': null, 'translations/index.ts': 'export {};\n',
    });
    const { unpushed, files } = await pull({ folder, state, items: state.items });
    expect(files).toEqual(folder);
    expect(unpushed).toEqual([
      { what: "object 'leave_request'", differences: ['`fields`: now in the order days, leave_type, status, name', '`description`: added, "Time off"'] },
      { what: "object 'leave_team': only in the files", differences: [] },
      { what: "the 'zh-Hans' translations: only on the server", differences: [] },
      { what: 'the manifest', differences: ['`name`: "Leave", now "Absence"'] },
    ]);
  });
});

describe('what is not brought over', () => {
  it('is named with its place, keeps its last record, and does not hold the rest back', async () => {
    const files = folderWith({ 'apps/leave_app.app.ts': swap("type: 'object', objectName", "type: 'object', /* the list */ objectName") });
    const state = synced(files);
    let items = saved(state.items, 'app/leave_app', (b) => { b.navigation = [{ id: 'nav_requests', type: 'url', url: 'https://example.com', label: 'Requests' }]; });
    items = saved(items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    const result = await pull({ folder: files, state, items });
    expect(result.unpulled.map((u) => u.what)).toEqual([]);
    expect(result.files.get('apps/leave_app.app.ts')).toContain('/* the list */');
    expect(result.changes).toEqual(["changed: object 'leave_type'", "changed: app 'leave_app'"]);
  });

  it('a value that sits in one-line text with a comment inside is left, and its item stays owed', async () => {
    const files = folderWith({ 'objects/leave_request.object.ts': swap("Field.number({ label: 'Days', scale: 1 })", "Field.number({ label: 'Days', scale: 1 /* half days */ })") });
    const state = synced(files);
    let items = saved(state.items, 'object/leave_request', (b) => { b.fields.days = { type: 'text', label: 'Days' }; });
    items = saved(items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    const result = await pull({ folder: files, state, items });
    expect(result.unpulled).toEqual([{ what: "object 'leave_request'", file: 'objects/leave_request.object.ts', line: 11, reason: expect.stringContaining('comment') }]);
    expect(result.files.get('objects/leave_request.object.ts')).toBe(files.get('objects/leave_request.object.ts'));
    expect(result.changes).toEqual(["changed: object 'leave_type'"]);
    expect(result.state.items.get('object/leave_request')).toEqual(state.items.get('object/leave_request'));
    // Owed again on the next pull.
    expect((await pull({ folder: result.files, state: result.state, items })).unpulled).toHaveLength(1);
  });

  it('names an item the synced form cannot hold, and pulls the rest', async () => {
    const state = synced();
    const items = saved(state.items, 'object/leave_type', (b) => { b.label = 'Kind'; });
    items.set('view/account.leave', stored({ type: 'view', name: 'account.leave', body: { name: 'account.leave', object: 'account', viewKind: 'list', label: 'Leave', config: { type: 'grid', data: { provider: 'object', object: 'account' }, columns: [{ field: 'name' }] } } }));
    items.set('view/leave_type.old', stored({ type: 'view', name: 'leave_type.old', body: { name: 'leave_type.old', type: 'grid', columns: ['name'] } }));
    const result = await pull({ state, items });
    expect(result.unpulled.map(({ what, reason }) => [what, reason.slice(0, 40)])).toEqual([
      ["view 'leave_type.old'", 'It is stored in an older form. Open it i'],
      ["the list views of 'account'", "'account' is not an object of this packa"],
    ]);
    expect(result.changes).toEqual(["changed: object 'leave_type'"]);
    expect([...result.state.items.keys()]).not.toContain('view/account.leave');
  });

  it('refuses a set as a whole: a second app is not pulled, and of two new ones neither is', async () => {
    const state = synced();
    const items = new Map(state.items).set('app/leave_two', stored({ type: 'app', name: 'leave_two', body: { name: 'leave_two', label: 'Two', navigation: [] } }));
    const result = await pull({ state, items });
    expect(result.unpulled).toMatchObject([{ what: "app 'leave_two'", reason: expect.stringContaining('at most one app') }]);
    expect(result.files).toEqual(folderWith());
    const made = await pull({ folder: null, items });
    expect(made.unpulled.map((u) => u.what)).toEqual(["app 'leave_app'", "app 'leave_two'"]);
    expect([...made.files.keys()].filter((file) => file.startsWith('apps/'))).toEqual([]);
  });
});

describe('a pull with no sync recorded', () => {
  it('records the sync when both sides are the same, and stops with the differences when they are not', async () => {
    const items = storedFrom(folderWith());
    const same = await pull({ items });
    expect(same.files).toEqual(folderWith());
    expect(same.state.items).toEqual(items);
    const differing = pull({ items: saved(items, 'app/leave_app', (b) => { b.label = 'Absence'; }), manifest: { name: 'Absence' } });
    await expect(differing).rejects.toBeInstanceOf(NoCommonSync);
    await expect(differing).rejects.toMatchObject({ differences: ["app 'leave_app': not the same on both sides", 'the manifest: not the same on both sides'] });
  });

  it('`--replace` makes the files equal to the environment, whatever they hold', async () => {
    const folder = folderWith({ 'apps/leave_app.app.ts': swap("label: 'Leave'", "label: 'Time off'"), 'objects/leave_type.object.ts': swap('Leave type', 'Kind') });
    const items = storedFrom(folderWith());
    const result = await pull({ folder, items, replace: true });
    expect(result.files).toEqual(folderWith());
  });

  it('gives two items whose names make one export name a name each', async () => {
    const items = storedFrom(folderWith());
    const type = items.get('object/leave_type')!;
    for (const name of ['leave_type1', 'leave_type_1']) items.set(`object/${name}`, stored({ type: 'object', name, body: { ...type.body, name } }));
    const { files, unpulled } = await pull({ folder: null, items });
    expect(unpulled).toEqual([]);
    const names = [...files.get('objects/index.ts')!.matchAll(/export \{ (\w+) \}/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(4);
    expect(await clean(files)).toEqual([]);
  });

  it('writes the folder of a package made in Studio, which reads back as what the environment holds', async () => {
    const items = storedFrom(folderWith());
    const { syncable: _syncable, ...made } = MANIFEST;
    const result = await computePull({ reader, id: ID, folder: null, state: null, served: { manifest: made, items }, replace: false, scratch: join(scratch, 'work') });
    expect(result.unpulled).toEqual([]);
    expect([...result.files.keys()].sort()).toEqual(Object.keys(FILES).sort());
    expect(await clean(result.files)).toEqual([]);
    expect(docsOfFolder(result.files)).toEqual(docsOfFolder(folderWith()));
    expect(result.files.get('index.ts')).toContain('syncable: true');
  });
});
