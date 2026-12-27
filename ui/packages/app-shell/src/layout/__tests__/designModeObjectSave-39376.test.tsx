// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39376 — one object's change under the design mode is written
 * once: its header buttons, its record page's tabs, its field groups and its
 * highlight fields composed into one document and published once, where
 * Studio would write them (the object's own package, or the installed base's
 * `.custom` extension). Read through `saveObjectChange` against a fake store
 * whose layered read answers what was last published.
 */

import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../assistant/assistantBus', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh: () => {},
}));

/** objectstack#39372 — the package list and ensure door the console's doors read. */
const packageDoors = vi.hoisted(() => ({
  listed: new Map<string, { id: string; writable: boolean; manifest: { id: string; version: string } }>(),
}));
vi.mock('../../views/studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: async (base: string) => ({
    basePackageId: base,
    packageId: `${base}.custom`,
    namespace: 'crm_custom',
    created: false,
    writable: true,
  }),
}));
vi.mock('../../views/studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: async () => packageDoors.listed,
}));

const translations = vi.hoisted(() => ({ written: [] as unknown[] }));
vi.mock('../../views/metadata-admin/inspectors/fieldDisplayTranslation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  writeFieldTranslations: async (what: unknown, packageId: string) => { translations.written.push([what, packageId]); },
}));

import {
  composeFieldGroups,
  saveObjectChange,
  useDesignModeObjectChange,
  withoutGroupMarks,
  type ObjectChangeSaveDoors,
} from '../designModeObjectSave';
import { showTranslatedNames, withFieldEdit, withFieldPatches, type TranslatedNames } from '../designModeFieldEdits';
import { DesignModeProvider, useDesignModeController } from '../designMode';
import { draftPublishDoor } from '../../views/__tests__/draftPublishDoor-37440';
import { objectChangeKey, objectChangeLabel, objectChangeName, objectChangeNotes, withObjectChangePart, type ObjectChange, type ObjectFieldEdit } from '../designModeObjectChange';
import { editRecordTabsDraft, initialRecordTabsDraft, recordTabsCatalog } from '../../views/recordTabsConfigModel';

const PKG = 'app.crm';
const lookup = { type: 'lookup', reference: 'account' };
const ACCOUNT = {
  name: 'account',
  label: 'Account',
  _packageId: PKG,
  fields: { name: { type: 'text', label: 'Name', group: 'main' }, phone: { type: 'text', label: 'Phone', group: 'main' }, site: { type: 'text', label: 'Site' } },
  fieldGroups: [{ key: 'main', label: 'Main', collapse: 'expanded' }],
  relatedLists: [{ list: 'contact', label: 'People' }, 'task'],
  actions: [{ name: 'convert', locations: ['record_page'] }, { name: 'call', locations: ['record_page'] }],
};
const OBJECTS = [
  ACCOUNT,
  { name: 'contact', label: 'Contact', _packageId: PKG, fields: { account: lookup } },
  { name: 'task', label: 'Task', _packageId: PKG, fields: { account: lookup } },
];
const TEXTS = {
  notListed: 'not listed',
  pendingDraft: 'pending draft',
  pairNotWritable: 'pair not writable',
  highlightsInstalled: 'highlights installed',
  unknown: (n: string) => `unknown ${n}`,
  notPlaced: (n: string) => `not placed ${n}`,
};

/** A store of the object's published document; the layered read answers it, a publish promotes the draft. */
function store(opts: { writable?: boolean; pending?: boolean; effective?: Record<string, unknown> } = {}) {
  const { _packageId: _p, actions: _a, ...doc } = ACCOUNT;
  let published: Record<string, unknown> = structuredClone(doc);
  let extension: Record<string, unknown> | null = null;
  let draft: { type: string; body: Record<string, unknown> } | null = null;
  const calls: string[] = [];
  const doors: ObjectChangeSaveDoors = {
    listPackages: async () => new Map([[PKG, { writable: opts.writable ?? true }]]),
    ensureCustomization: async (base) => ({ packageId: `${base}.custom`, writable: true }),
    client: {
      get: async (type) => {
        calls.push(`get ${type}`);
        return extension;
      },
      layered: async () => {
        calls.push('layered');
        return { code: structuredClone(published), effective: opts.effective, ...(opts.pending ? { draft: { name: 'account' } } : {}) };
      },
      save: async (type, _name, body) => {
        calls.push(`save ${type}`);
        draft = { type, body: structuredClone(body as Record<string, unknown>) };
        return {};
      },
      publish: async (type) => {
        calls.push(`publish ${type}`);
        if (draft?.type === 'object') published = draft.body;
        else if (draft) extension = draft.body;
        draft = null;
        return {};
      },
      reset: async () => ({}),
    },
    refreshed: () => {},
  };
  return { doors, calls, published: () => published, extension: () => extension };
}

/** Pins, a tab and a field group changed on one object, as the three surfaces stage them. */
function threeParts(): ObjectChange {
  const catalog = recordTabsCatalog(ACCOUNT as never, OBJECTS as never);
  const initial = initialRecordTabsDraft(ACCOUNT as never, OBJECTS as never, catalog);
  const draft = editRecordTabsDraft(initial, { kind: 'hide', id: 'task.account' });
  let change: ObjectChange | null = null;
  change = withObjectChangePart(change, { objectName: 'account', packageId: PKG }, 'pins', {
    pins: { record: { pinned: ['call'], more: ['convert'] } },
    served: ACCOUNT,
  });
  change = withObjectChangePart(change, { objectName: 'account', packageId: PKG }, 'tabs', {
    objectName: 'account',
    packageId: PKG,
    mode: 'own',
    catalog,
    initial,
    draft,
  });
  change = withObjectChangePart(change, { objectName: 'account', packageId: PKG }, 'fieldGroups', {
    opened: [{ key: 'main', label: 'Main', fields: ['name', 'phone'] }],
    fieldGroups: [
      { key: 'main', label: 'Main', fields: ['name'] },
      { key: 'contact_info', label: 'Contact info', fields: ['phone'] },
    ],
  });
  return change!;
}

describe('one object, one change (objectstack#39376)', () => {
  it('is keyed as the whole item, and each part is set or taken off alone', () => {
    expect(objectChangeKey('account')).toBe('object/account');
    expect(objectChangeName('object/account')).toBe('account');
    expect(objectChangeName('dashboard/account')).toBeNull();
    const change = threeParts();
    expect(Object.keys(change).sort()).toEqual(['fieldGroups', 'objectName', 'packageId', 'pins', 'tabs']);
    const withoutPins = withObjectChangePart(change, change, 'pins', undefined)!;
    expect(withoutPins.tabs).toBe(change.tabs);
    expect(withoutPins.pins).toBeUndefined();
    const t = ((_k: string, o: Record<string, unknown>) => String(o.defaultValue).replace('{{name}}', String(o.name))) as never;
    expect(objectChangeLabel(change, t)).toBe('Layout: account');
    expect(objectChangeLabel(withObjectChangePart(null, change, 'tabs', change.tabs)!, t)).toBe('Tabs: account');
    // The last part taken off leaves nothing to stage.
    expect(withObjectChangePart(withObjectChangePart(null, change, 'tabs', change.tabs), change, 'tabs', undefined)).toBeNull();
  });
});

describe('the one write (objectstack#39376)', () => {
  it('ACCEPTANCE — pins, a tab and a field group on one object: one read, one draft, one publish, all three in it', async () => {
    const s = store();
    await saveObjectChange(threeParts(), TEXTS, s.doors);
    expect(s.calls).toEqual(['layered', 'save object', 'publish object']);
    const doc = s.published();
    expect(doc.actionLayout).toEqual({ record: { pinned: ['call'], more: ['convert'] } });
    expect(doc.relatedLists).toEqual([{ list: 'contact', label: 'People' }]);
    expect(doc.fieldGroups).toEqual([
      // The stored group keeps what it stores (its `collapse`) with its new list.
      { key: 'main', label: 'Main', collapse: 'expanded', fields: ['name'] },
      { key: 'contact_info', label: 'Contact info', fields: ['phone'] },
    ]);
    // The groups list the membership now: no field keeps an older `group` naming one.
    expect(doc.fields).toEqual({ name: { type: 'text', label: 'Name' }, phone: { type: 'text', label: 'Phone' }, site: { type: 'text', label: 'Site' } });
    expect(doc).not.toHaveProperty('_packageId');
  });

  it('highlight fields are written as ordered, and taken off with an empty list', async () => {
    const s = store();
    await saveObjectChange({ objectName: 'account', packageId: PKG, highlights: { highlightFields: ['phone', 'name'] } }, TEXTS, s.doors);
    expect(s.published().highlightFields).toEqual(['phone', 'name']);
    await saveObjectChange({ objectName: 'account', packageId: PKG, highlights: { highlightFields: null } }, TEXTS, s.doors);
    expect(s.published()).not.toHaveProperty('highlightFields');
  });

  it('an installed object: one extension draft and one publish in the pair, its arrangement keys only; highlights refused', async () => {
    const s = store({ writable: false });
    await saveObjectChange(threeParts(), TEXTS, s.doors);
    expect(s.calls.filter((c) => c.startsWith('save') || c.startsWith('publish'))).toEqual([
      'save object_extension',
      'publish object_extension',
    ]);
    const ext = s.extension()!;
    expect(Object.keys(ext).sort()).toEqual(['actionLayout', 'extend', 'fieldGroups', 'relatedLists']);
    expect(ext.fieldGroups).toEqual([
      { key: 'main', label: 'Main', collapse: 'expanded', fields: ['name'] },
      { key: 'contact_info', label: 'Contact info', fields: ['phone'] },
    ]);
    const before = s.calls.length;
    await expect(
      saveObjectChange({ objectName: 'account', packageId: PKG, highlights: { highlightFields: ['name'] } }, TEXTS, s.doors),
    ).rejects.toThrow('highlights installed');
    expect(s.calls.slice(before).filter((c) => c.startsWith('save'))).toEqual([]);
  });

  it('a draft pending on the object refuses the whole change before anything is written', async () => {
    const s = store({ pending: true });
    await expect(saveObjectChange(threeParts(), TEXTS, s.doors)).rejects.toThrow('pending draft');
    expect(s.calls).toEqual(['layered']);
  });

  it('a pin the object no longer offers refuses the whole change before anything is read', async () => {
    const s = store();
    const change = withObjectChangePart(threeParts(), { objectName: 'account', packageId: PKG }, 'pins', {
      pins: { record: { pinned: ['gone'] } },
      served: ACCOUNT,
    })!;
    await expect(saveObjectChange(change, TEXTS, s.doors)).rejects.toThrow('unknown gone');
    expect(s.calls).toEqual([]);
  });
});

describe('the field groups as written (objectstack#39376)', () => {
  it('keep the stored label unless renamed, and every stored property', () => {
    const stored = [{ key: 'main', label: 'Main', icon: 'star' }];
    const opened = [{ key: 'main', label: 'Principal (translated)', fields: ['a'] }];
    expect(composeFieldGroups(stored, { opened, fieldGroups: [{ key: 'main', label: 'Principal (translated)', fields: ['b', 'a'] }] })).toEqual([
      { key: 'main', label: 'Main', icon: 'star', fields: ['b', 'a'] },
    ]);
    expect(composeFieldGroups(stored, { opened, fieldGroups: [{ key: 'main', label: 'Renamed', fields: ['a'] }] })).toEqual([
      { key: 'main', label: 'Renamed', icon: 'star', fields: ['a'] },
    ]);
    // A group removed in the editor is gone; one added is written as added.
    expect(composeFieldGroups(stored, { opened, fieldGroups: [{ key: 'extra', label: 'Extra', fields: [] }] })).toEqual([
      { key: 'extra', label: 'Extra', fields: [] },
    ]);
  });

  it("take a field's older `group` off only where it names a written group, in either fields shape", () => {
    const keys = new Set(['main']);
    expect(withoutGroupMarks({ a: { group: 'main', type: 'text' }, b: { group: 'gone' } }, keys)).toEqual({ a: { type: 'text' }, b: { group: 'gone' } });
    expect(withoutGroupMarks([{ name: 'a', group: 'main' }], keys)).toEqual([{ name: 'a' }]);
    const untouched = { a: { type: 'text' } };
    expect(withoutGroupMarks(untouched, keys)).toBe(untouched);
  });
});

/**
 * objectstack#39372 — two admins changing the same object's layout: the
 * object's write publishes pinned to the published row read when its change
 * was first staged (the object's own row, or its extension in the pair), so
 * another admin's publish since refuses it. Nothing is written over theirs,
 * the draft this save wrote is taken back, and the change stays staged with
 * the reason in the result list. Through the real design mode and the
 * object's staging hook, over a stateful `/meta` double.
 */
describe('an object changed by someone else since its change was first staged is refused at Save, and stays staged (objectstack#39372)', () => {
  afterEach(() => cleanup());

  type Mode = ReturnType<typeof useDesignModeController>;
  type Staging = ReturnType<typeof useDesignModeObjectChange>;

  function mountMode() {
    const held: { mode: Mode | null; object: Staging | null } = { mode: null, object: null };
    function Probe() {
      held.object = useDesignModeObjectChange('account');
      return null;
    }
    function Host() {
      const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
      held.mode = mode;
      const { enter } = mode;
      React.useEffect(() => {
        enter();
      }, [enter]);
      return (
        <DesignModeProvider value={mode}>
          <Probe />
        </DesignModeProvider>
      );
    }
    render(<Host />);
    return held;
  }

  const { _packageId: _p, actions: _a, ...STORED } = ACCOUNT;
  const PINS = { pins: { record: { pinned: ['call'], more: ['convert'] } }, served: ACCOUNT };

  it.each([
    ['its own package', true, 'object', PKG],
    ['an installed object, its extension in the pair', false, 'object_extension', `${PKG}.custom`],
  ] as const)('%s: change the published document after staging, then save: refused, nothing overwritten, still staged', async (_label, writable, type, at) => {
    packageDoors.listed = new Map([
      [PKG, { id: PKG, writable, manifest: { id: PKG, version: '1.0.0' } }],
      ...(writable ? [] : [[`${PKG}.custom`, { id: `${PKG}.custom`, writable: true, manifest: { id: `${PKG}.custom`, version: '0.0.1' } }] as const]),
    ]);
    const door = draftPublishDoor();
    door.seedLive('object', 'account', PKG, structuredClone(STORED));
    if (!writable) door.seedLive('object_extension', 'account', at, { extend: 'account' });
    const client = door.client as unknown as ObjectChangeSaveDoors['client'];

    const held = mountMode();
    await act(async () => {});
    expect(held.mode!.active).toBe(true);
    await act(async () => {
      held.object!.stagePart(PKG, 'pins', PINS, client);
    });
    // The first stage reads the published row the write will be pinned to.
    const pin = await held.object!.value!.publishedRead;
    expect(pin).toEqual({ ifMatch: expect.any(String) });

    // Another admin publishes the same document after this change was staged.
    const theirs = type === 'object' ? { ...STORED, label: 'Theirs' } : { extend: 'account', relatedLists: ['theirs'] };
    door.seedLive(type, 'account', at, theirs);

    let saved: boolean | undefined;
    await act(async () => {
      saved = await held.mode!.save();
    });
    expect(saved).toBe(false);
    const [result] = held.mode!.results ?? [];
    expect(result).toMatchObject({ key: 'object/account', outcome: 'failed' });
    expect(result.reason).toMatch(/changedElsewhere|Changed by someone else since you opened it/);
    // The publish was pinned to the row read at the first stage, and refused.
    const publishes = door.calls.filter(([door_]) => door_ === 'publish');
    expect(publishes).toHaveLength(1);
    expect(publishes[0][3]).toMatchObject({ packageId: at, ...pin });
    // Nothing written over theirs, and the draft this save wrote is taken back.
    expect(door.liveOf(type, 'account', at)).toEqual(theirs);
    expect(door.draftOf(type, 'account', at)).toBeUndefined();
    // The change stays staged, its pin kept for the next Save.
    expect(held.object!.value?.pins).toEqual(PINS);
    expect(await held.object!.value!.publishedRead).toEqual(pin);
  });
});

describe('objectstack#45521 — the fields created on the object\'s list', () => {
  const added = { grade: { type: 'text', label: 'Grade' } };
  const texts = { ...TEXTS, fieldTaken: (name: string) => `taken ${name}` };
  const change = (names: Record<string, Record<string, unknown>> = added) =>
    withObjectChangePart(null, { objectName: 'account', packageId: PKG }, 'newFields', { added: names })!;

  it('go after the fields the object has, in one write with what else is staged for it', async () => {
    const s = store();
    await saveObjectChange({ ...threeParts(), newFields: { added } }, texts, s.doors);
    const fields = s.published().fields as Record<string, unknown>;
    expect(Object.keys(fields)).toEqual(['name', 'phone', 'site', 'grade']);
    expect(fields.grade).toEqual(added.grade);
    expect(s.calls.filter((call) => call.startsWith('publish'))).toEqual(['publish object']);
  });

  it('of an installed object go into its customization, the package left as it is', async () => {
    const s = store({ writable: false });
    await saveObjectChange(change({ grade__c: added.grade }), texts, s.doors);
    expect(s.extension()).toMatchObject({ extend: 'account', fields: { grade__c: added.grade } });
    expect(Object.keys(s.published().fields as object)).toEqual(['name', 'phone', 'site']);
    await saveObjectChange(change({ level__c: added.grade }), texts, s.doors);
    expect(Object.keys(s.extension()!.fields as object)).toEqual(['grade__c', 'level__c']);
  });

  it.each([true, false])('a name taken since is refused, nothing written over it (own package: %s)', async (writable) => {
    const s = store({ writable });
    await expect(saveObjectChange(change({ phone: added.grade }), texts, s.doors)).rejects.toThrow('taken phone');
    expect(s.calls.some((call) => call.startsWith('save'))).toBe(false);
  });

  it('a name another package\'s field took since is refused as well: the served object has it, the stored one does not', async () => {
    const s = store({ effective: { name: 'account', fields: { grade: { type: 'number' } } } });
    await expect(saveObjectChange(change(), texts, s.doors)).rejects.toThrow('taken grade');
    expect(s.calls.some((call) => call.startsWith('save'))).toBe(false);
  });

  it('say on the bar what is not saved, and once saved who has them and where they are not shown', () => {
    const t = ((_key: string, options: Record<string, string>) =>
      options.defaultValue.replace('{{fields}}', options.fields ?? '')) as never;
    const both = change({ ...added, level: { type: 'text' } });
    expect(objectChangeNotes(both, t)).toEqual({
      note: 'Not saved: new field Grade, level. Everyone sees it once you save.',
      savedNote: 'Saved. Everyone now has the field Grade, level.',
    });
    const off = withObjectChangePart(null, { objectName: 'account', packageId: PKG }, 'newFields', { added, offRecordPage: true })!;
    expect(objectChangeNotes(off, t).savedNote).toContain('The record page has its own design');
    expect(objectChangeNotes(threeParts(), t)).toEqual({});
  });
});

describe('objectstack#45521 — the fields changed on the object\'s list', () => {
  const texts = { ...TEXTS, fieldGone: (name: string) => `gone ${name}` };
  const GONE = { dialect: 'cel', source: 'false' };
  const change = (edited: Record<string, Omit<ObjectFieldEdit, 'shown'>>) =>
    withObjectChangePart(null, { objectName: 'account', packageId: PKG }, 'fieldEdits', {
      edited: Object.fromEntries(Object.entries(edited).map(([name, edit]) => [name, { shown: edit.label ?? name, ...edit }])),
    })!;
  const fieldsOf = (doc: Record<string, unknown> | null) => doc!.fields as Record<string, unknown>;

  it('are written over the field as stored: every key the form does not edit stays', async () => {
    const s = store();
    await saveObjectChange(change({ name: { own: true, label: 'Title', description: 'Work' } }), texts, s.doors);
    expect(fieldsOf(s.published()).name).toEqual({ type: 'text', label: 'Title', group: 'main', description: 'Work' });
    expect(s.calls.filter((call) => call.startsWith('publish'))).toEqual(['publish object']);
    await saveObjectChange(change({ name: { own: true, description: null } }), texts, s.doors);
    expect(fieldsOf(s.published()).name).not.toHaveProperty('description');
  });

  it('an option renamed keeps its other keys, one records hold is withdrawn, and one put back is offered again', () => {
    const stored = { type: 'select', options: [{ value: 'a', label: 'A', icon: 'star', default: true }, { value: 'b', label: 'B' }, { value: 'c', label: 'C', visibleWhen: GONE }] };
    expect(withFieldEdit(stored, {
      shown: 'Stage', own: true, defaultValue: 'd',
      options: [{ value: 'd', label: 'D', color: '#111111' }, { value: 'a', label: 'First' }, { value: 'c' }, { value: 'b', withdrawn: true }],
    })).toEqual({
      type: 'select',
      defaultValue: 'd',
      options: [{ value: 'd', label: 'D', color: '#111111' }, { value: 'a', label: 'First', icon: 'star' }, { value: 'c', label: 'C' }, { value: 'b', label: 'B', visibleWhen: GONE }],
    });
    // Withdrawn with a condition of its own, it has it again once put back.
    const own = { dialect: 'cel', source: "record.country == 'cn'" };
    const edited = (def: Record<string, unknown>, withdrawn: boolean) => withFieldEdit(def, { shown: 'Stage', own: true, options: [{ value: 'a', withdrawn }] });
    const gone = { options: [{ value: 'a', visibleWhen: { dialect: 'cel', source: "false && (record.country == 'cn')" } }] };
    expect(edited({ options: [{ value: 'a', visibleWhen: own }] }, true)).toEqual(gone);
    expect(edited(gone, false)).toEqual({ options: [{ value: 'a', visibleWhen: own }] });
    expect(edited({ options: [{ value: 'a' }], defaultValue: [] }, true)).toHaveProperty('defaultValue', []);
    expect(withFieldEdit({ type: 'text', defaultValue: 'x' }, { shown: 'Note', own: true, defaultValue: null })).toEqual({ type: 'text' });
  });

  it.each<[string, Record<string, unknown>, unknown]>([
    ['a list that names it', { defaultValue: ['a', 'b'] }, ['b']],
    ['a list of it alone', { defaultValue: ['a'] }, undefined],
    ['it as one value', { defaultValue: 'a' }, undefined],
    ['its own mark', { options: [{ value: 'a', default: true }, { value: 'b' }] }, undefined],
  ])('an option withdrawn from a multiple choice is no default any more: %s', (_what, def, left) => {
    const next = withFieldEdit({ options: [{ value: 'a' }, { value: 'b' }], ...def }, { shown: 'Tags', own: true, options: [{ value: 'b' }, { value: 'a', withdrawn: true }] });
    expect(next.defaultValue).toEqual(left);
    expect(next.options).toEqual([{ value: 'b' }, { value: 'a', visibleWhen: GONE }]);
  });

  it('of an installed app patch its texts in the customization, and an emptied patch goes', async () => {
    const s = store({ writable: false });
    await saveObjectChange(change({ phone: { own: false, label: 'Mobile', options: [{ value: 'a', label: 'First' }] } }), texts, s.doors);
    expect(s.extension()).toMatchObject({ extend: 'account', fieldPatches: { phone: { label: 'Mobile', options: { a: { label: 'First' } } } } });
    expect(fieldsOf(s.published()).phone).toMatchObject({ label: 'Phone' });
    expect(withFieldPatches({ phone: { description: 'Work' } }, { phone: { shown: 'Phone', own: false, description: null } }, ACCOUNT.fields, (name) => new Error(name))).toBeUndefined();
  });

  it('a field created and one of the customization\'s own changed go in one write', async () => {
    const s = store({ writable: false });
    const added = (name: string) => withObjectChangePart(null, { objectName: 'account', packageId: PKG }, 'newFields', { added: { [name]: { type: 'text', label: name } } })!;
    await saveObjectChange(added('grade__c'), texts, s.doors);
    await saveObjectChange({ ...added('level__c'), fieldEdits: change({ grade__c: { own: true, label: 'Rank' } }).fieldEdits }, texts, s.doors);
    expect(s.extension()!.fields).toEqual({ grade__c: { type: 'text', label: 'Rank' }, level__c: { type: 'text', label: 'level__c' } });
  });

  it.each([true, false])('a field gone since is refused, nothing written (own package: %s)', async (writable) => {
    const s = store({ writable });
    await expect(saveObjectChange(change({ rank: { own: writable, label: 'Rank' } }), texts, s.doors)).rejects.toThrow('gone rank');
    expect(s.calls.some((call) => call.startsWith('save'))).toBe(false);
  });

  it('a name typed over a translation goes to that language in the package written to, and leaves the object alone', async () => {
    translations.written = [];
    const s = store({ writable: false });
    const i18n = { language: 'zh-CN', addResourceBundle: vi.fn() };
    const doors = { ...s.doors, translated: (name: string, fields: TranslatedNames) => showTranslatedNames(i18n as never, name, fields) };
    await saveObjectChange(change({ phone: { own: false, translation: { locale: 'zh-CN', label: '手机' } } }), texts, doors);
    expect(translations.written).toEqual([[{ objectName: 'account', locale: 'zh-CN', fields: { phone: { label: '手机' } } }, `${PKG}.custom`]]);
    // The page shows it without reading its translations again.
    expect(i18n.addResourceBundle).toHaveBeenCalledWith('zh-CN', 'translation', { app: expect.objectContaining({ fields: { account: { phone: '手机' } } }) }, true, true);
    expect(s.calls).toEqual([]);
  });

  it.each([true, false])('a name typed over a translation is not written when the rest is refused (own package: %s)', async (writable) => {
    translations.written = [];
    const s = store({ writable });
    const { layered } = s.doors.client;
    s.doors.client.layered = async (...asked) => ({ ...(await layered(...asked)) as object, overlayVersion: 'newer' });
    const edits = change({ [writable ? 'name' : 'phone']: { own: writable, description: 'Work', translation: { locale: 'zh-CN', label: '名' } } });
    await expect(saveObjectChange({ ...edits, publishedRead: Promise.resolve({ ifMatch: 'older' }) }, { ...texts, changedElsewhere: 'changed since' }, s.doors)).rejects.toThrow('changed since');
    expect(translations.written).toEqual([]);
    expect(s.calls.some((call) => call.startsWith('publish'))).toBe(false);
    await saveObjectChange(edits, texts, s.doors);
    expect(translations.written).toHaveLength(1);
  });

  it('are said on the bar after what is created, and are all it says otherwise', () => {
    const t = ((_key: string, options: Record<string, string>) => options.defaultValue.replace('{{fields}}', options.fields ?? '')) as never;
    const edits = change({ phone: { own: true, label: 'Mobile' } });
    expect(objectChangeNotes(edits, t)).toEqual({
      note: 'Not saved: changes to the field Mobile. Everyone sees them once you save.',
      savedNote: 'Saved. The changes to the field Mobile now apply to everyone.',
    });
    const names = change({ phone: { own: true, translation: { locale: 'zh-CN', label: '手机' } } });
    expect(objectChangeNotes(names, t).savedNote).toBe('Saved. Readers in your language see the changes to the field phone.');
    expect(objectChangeNotes({ ...names, fieldEdits: { edited: { ...names.fieldEdits!.edited, ...edits.fieldEdits!.edited } } }, t).savedNote).toMatch(/apply to everyone/);
    const both = { ...edits, newFields: { added: { grade: { label: 'Grade' } } } };
    expect(objectChangeNotes(both, t).note).toMatch(/^Not saved: new field Grade\..*changes to the field Mobile\./);
    expect(objectChangeLabel(edits, t)).toBe('Field: Mobile');
  });
});
