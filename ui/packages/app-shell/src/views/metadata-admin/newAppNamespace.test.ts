// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46286 (and #46228) — the namespace the create dialogs propose
 * for a new package. The id each name is judged with is the one the dialogs
 * derive (`deriveCreatePackageId`), over the real pinyin dictionary.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ManifestSchema, customizationNamespace, deriveNamespaceFromPackageId } from '@objectstack/spec/kernel';
// The dynamic imports the dialog's source reaches, paid at collection, never
// inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { deriveCreatePackageId } from './PackageFormDialog';
import { freeNamespace, proposeNamespace, proposeNamespaceFromId, readTakenNamespaces } from './newAppNamespace';
import { loadHanRomanizer } from './romanizeHan';

beforeAll(() => loadHanRomanizer());
afterEach(() => vi.unstubAllGlobals());

const propose = (name: string) => proposeNamespace(name, deriveCreatePackageId(name, 'acme') ?? '');

describe('proposeNamespace: the initials of the name (objectstack#46286)', () => {
  it.each([
    // Chinese: the pinyin initial of each character, a polyphone by its word.
    ['维保复测', 'wbfc'],
    ['维修中心', 'wxzx'],
    ['银行对账', 'yhdz'],
    // One word: the word.
    ['CRM', 'crm'],
    ['Projects', 'projects'],
    ['Événements', 'evenements'],
    // Several words: the initial of each.
    ['Equipment Maintenance Management', 'emm'],
    ['Repairs Center', 'rc'],
    ["Children's Fund", 'cf'],
    // Both: each character and each word gives one.
    ['维保复测 B', 'wbfcb'],
    ['CRM 客户', 'ckh'],
    // A number stays as written; a namespace never starts with one.
    ['CRM 2', 'crm2'],
    ['维保 2', 'wb2'],
    ['2026 Budget Plan', 'bp'],
    ['3D Viewer', 'dv'],
  ])('%s → %s', (name, namespace) => {
    expect(propose(name)).toBe(namespace);
  });
});

describe('proposeNamespace: always a legal namespace that can be customized (objectstack#46286, #46228)', () => {
  it.each([
    // One character: its reading, else the letter with a suffix.
    ['库', 'ku'],
    ['鹅', 'e_app'],
    ['A', 'a_app'],
    // Initials the platform keeps: the id's words stand in.
    ['Sales Yearly Summary', 'sales_yearly'],
    // A word the platform keeps, or one the router reads as its own.
    ['System', 'system_app'],
    ['Connectors', 'connector_app'],
    // One long word.
    ['Telecommunications', 'telecommunica'],
  ])('%s → %s', (name, namespace) => {
    expect(propose(name)).toBe(namespace);
  });

  it.each([
    '库', '鹅', 'A', 'System', 'Base', 'Sales Yearly Summary', 'Connectors', 'Hooks', 'Telecommunications',
    'qingjia_guanli', '一二三四五六七八九十甲乙丙丁戊己庚辛', 'a b c d e f g h i j k l m n o p q r s t',
  ])('%s: the manifest accepts it, and it has a customization pair', (name) => {
    const namespace = propose(name);
    expect(ManifestSchema.shape.namespace.safeParse(namespace).success).toBe(true);
    expect(customizationNamespace(namespace)).toEqual({ ok: true, value: `${namespace}_custom` });
    expect(['base', 'system', 'sys', 'connectors', 'hooks']).not.toContain(namespace);
  });

  it('a name that spells nothing proposes nothing', () => {
    expect(propose('Продажи')).toBeNull();
    expect(propose('2026')).toBeNull();
  });
});

describe('proposeNamespaceFromId: an id typed by hand (objectstack#46228)', () => {
  it('its last segment, cut at the end of a word to 13 characters', () => {
    expect(proposeNamespaceFromId('com.example.leave')).toBe('leave');
    expect(proposeNamespaceFromId('com.example.leave-management')).toBe('leave');
    expect(proposeNamespaceFromId('com.example.qingjia-guanli')).toBe('qingjia');
    expect(proposeNamespaceFromId('com.example.telecommunications')).toBe('telecommunica');
    expect(proposeNamespaceFromId('com.example.a')).toBeNull();
    // The shared derivation other doors read keeps its longer answer.
    expect(deriveNamespaceFromPackageId('com.example.qingjia-guanli')).toBe('qingjia_guanli');
  });
});

describe('freeNamespace: a taken one gets a number', () => {
  it('the first number that is free, and none when the namespace is', () => {
    expect(freeNamespace('emm', new Set(['crm']))).toBe('emm');
    expect(freeNamespace('emm', new Set(['emm']))).toBe('emm2');
    expect(freeNamespace('emm', new Set(['emm', 'emm2']))).toBe('emm3');
  });

  it('the number fits inside the 13 characters', () => {
    expect(freeNamespace('telecommunica', new Set(['telecommunica']))).toBe('telecommunic2');
  });
});

describe('readTakenNamespaces', () => {
  const answer = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('every listed package’s namespace, a kernel package’s included', async () => {
    answer(200, {
      success: true,
      data: {
        packages: [
          { manifest: { id: 'com.acme.equipment', namespace: 'emm' }, writable: true },
          { manifest: { id: 'com.objectstack.setup', scope: 'system', namespace: 'setup' }, writable: false },
          { manifest: { id: 'com.acme.none' }, writable: true },
        ],
      },
    });
    expect([...(await readTakenNamespaces())].sort()).toEqual(['emm', 'setup']);
  });

  it('none when the list is refused: the server still judges the create', async () => {
    answer(403, { success: false, error: { code: 'FORBIDDEN', message: 'no' } });
    expect(await readTakenNamespaces()).toEqual(new Set());
  });
});
