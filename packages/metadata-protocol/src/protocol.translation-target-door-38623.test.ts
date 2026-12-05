// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38623 — the metadata save door reports a translation key nothing declares.
 *
 * Before: `saveMetaItem` of a `translation` item naming a removed field
 * answered `success` with no word at all — no rule ran on a `translation`
 * write — while `os validate` refused the same key
 * (`translation-target-unknown`). Studio, REST `/meta` and an MCP/AI author
 * were told nothing.
 *
 * After: the same save answers with the finding on its `advisories`, at
 * `warning`. It is never a 422: a published item naming a key an upgrade
 * removed must still load and save. Only the families the gate's snapshot
 * carries are judged (objects, their fields, validation rules and milestones,
 * permission sets); the lint-side pins in
 * `@objectstack/lint`'s `runtime-gate.translation-writes-38623.test.ts` name
 * the rest.
 *
 * Harness: the real repository write path over a stub engine — the shape of
 * `protocol.runtime-authoring-gate.test.ts`, because a gate INSIDE
 * `saveMetaItem` cannot be tested against a harness that mocks it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
// The protocol module reaches a dynamic `import('@objectstack/lint')` (metadata diagnostics): pay its load at collection.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

/** The live universe the door resolves translation keys against. */
const LIVE_OBJECTS = [
    {
        name: 'crm_lead',
        fields: {
            name: { type: 'text' },
            stage: { type: 'select', options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }] },
        },
        validations: [{ name: 'name_required', type: 'script', condition: 'true', message: 'Name is required' }],
    },
];
const LIVE_PERMISSION_SETS = [{ name: 'sales_rep', label: 'Sales Rep', objects: {} }];

const TEST_PKG = 'test_pkg';

function makeProtocol() {
    // Keyed BY TABLE: one flat map would answer a `sys_metadata` read with the
    // history and commit journals' rows (see `protocol.runtime-authoring-gate.test.ts`).
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        let t = tables.get(table);
        if (!t) tables.set(table, (t = new Map()));
        return t;
    };
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        for (const [k, r] of tableOf(table)) {
            if (w.id !== undefined) {
                if (r.id === w.id) return { key: k, row: r };
                continue;
            }
            if (w.type !== undefined && !whereValueMatches(r.type, w.type)) continue;
            if (w.name !== undefined && r.name !== w.name) continue;
            if (w.organization_id !== undefined && r.organization_id !== w.organization_id) continue;
            if (w.state !== undefined && r.state !== w.state) continue;
            return { key: k, row: r };
        }
        return null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(table, opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown>; limit?: number }) {
            // Every `where` key is honoured (equality, or the by-name read's `$in`).
            const rows = Array.from(tableOf(table).values()).filter((r) =>
                Object.entries(opts.where ?? {}).every(([key, want]) =>
                    want === undefined || whereValueMatches((r as unknown as Record<string, unknown>)[key], want)));
            // The caller's bound, applied after the filter, by presence.
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(table, opts.where);
            if (!found) return { id: null };
            tableOf(table).set(found.key, { ...found.row, ...(data as any) });
            return { id: found.row.id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(table, opts.where);
            if (!found) return { deleted: 0 };
            tableOf(table).delete(found.key);
            return { deleted: 1 };
        },
        async syncObjectSchema() {
            return true;
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            listItems: (type: string) =>
                type === 'object' ? LIVE_OBJECTS : type === 'permission' ? LIVE_PERMISSION_SETS : [],
            getItem: () => undefined,
            // [#38174] a new item is saved into an installed writable package (ADR-0070 D1).
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    const activeTranslations = () =>
        Array.from(tableOf('sys_metadata').values()).filter((r) => r.type === 'translation' && r.state === 'active');
    return { protocol: protocol as any, activeTranslations };
}

const translation = (name: string, groups: Record<string, unknown>) => ({ name, locale: 'zh-CN', ...groups });

const saveTranslation = (protocol: any, name: string, groups: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    protocol.saveMetaItem({ type: 'translation', name, packageId: TEST_PKG, item: translation(name, groups), ...extra });

const REMOVED_FIELD = { objects: { crm_lead: { fields: { zzz_removed: { label: '旧字段' } } } } };
const LIVE_KEYS = {
    objects: {
        crm_lead: {
            label: '线索',
            fields: { name: { label: '名称' }, stage: { options: { new: '新建', won: '赢单' } } },
            _validations: { name_required: { message: '名称必填' } },
        },
    },
    permissions: { sales_rep: { label: '销售' } },
};

const advisoryPaths = (result: any) =>
    (result.advisories ?? [])
        .filter((a: any) => a.rule === 'translation-target-unknown')
        .map((a: any) => a.path);

describe('the metadata save door advises on a translation key nothing declares (#38623)', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        warn.mockRestore();
    });

    it('⭐ LIT — an active save naming a removed field succeeds and answers with the advisory', async () => {
        const { protocol, activeTranslations } = makeProtocol();
        const result = await saveTranslation(protocol, 'zh_cn', REMOVED_FIELD);

        expect(result.success).toBe(true);
        expect(advisoryPaths(result)).toEqual(['translations[0].objects.crm_lead.fields.zzz_removed']);
        const advisory = result.advisories.find((a: any) => a.rule === 'translation-target-unknown');
        expect(advisory.where).toContain('zzz_removed');
        // Never a refusal: the item landed.
        expect(activeTranslations().map((r) => r.name)).toEqual(['zh_cn']);
    });

    it('⭐ LIT — publishing a draft naming a removed field answers with the advisory', async () => {
        const { protocol, activeTranslations } = makeProtocol();
        const draft = await saveTranslation(protocol, 'zh_cn', REMOVED_FIELD, { mode: 'draft' });
        // D1: a draft is never gated, so its save says nothing about the key.
        expect(advisoryPaths(draft)).toEqual([]);

        const published = await protocol.publishMetaItem({ type: 'translation', name: 'zh_cn', packageId: TEST_PKG });
        expect(published.success).toBe(true);
        expect(advisoryPaths(published)).toEqual(['translations[0].objects.crm_lead.fields.zzz_removed']);
        expect(activeTranslations().map((r) => r.name)).toEqual(['zh_cn']);
    });

    it('⭐ LIT — a permission-set orphan answers with the advisory', async () => {
        const { protocol } = makeProtocol();
        const result = await saveTranslation(protocol, 'zh_cn', { permissions: { zzz_gone_set: { label: '旧权限集' } } });
        expect(result.success).toBe(true);
        expect(advisoryPaths(result)).toEqual(['translations[0].permissions.zzz_gone_set']);
    });

    it('DARK — a save of live keys answers with none', async () => {
        const { protocol } = makeProtocol();
        const result = await saveTranslation(protocol, 'zh_cn', LIVE_KEYS);
        expect(result.success).toBe(true);
        expect(result.advisories ?? []).toEqual([]);
    });

    it('DARK — an already-published orphan does not block, or ride on, an unrelated write', async () => {
        const { protocol, activeTranslations } = makeProtocol();
        const first = await saveTranslation(protocol, 'zh_cn', REMOVED_FIELD);
        expect(advisoryPaths(first)).toHaveLength(1);

        // Another translation item, all live: the stored orphan is not in its
        // snapshot (only the written item is), so it is neither refused nor told.
        const second = await saveTranslation(protocol, 'zh_cn_extra', LIVE_KEYS);
        expect(second.success).toBe(true);
        expect(second.advisories ?? []).toEqual([]);
        expect(activeTranslations().map((r) => r.name).sort()).toEqual(['zh_cn', 'zh_cn_extra']);
    });
});
