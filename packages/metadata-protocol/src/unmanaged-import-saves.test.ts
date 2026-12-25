// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45379] What an unmanaged import does once for all its saves
 * (`unmanaged-import-saves.ts`): when an object's table counts as brought to
 * its definition by its own save, and how the audit batch is found.
 *
 * The whole import against a real engine, and its requests, are
 * `unmanaged-import-store-rounds-45379.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
// Reached by a dynamic import of the source: its first load is paid here, not inside a clocked case.
import '@objectstack/lint';
import {
    OBJECT_COLUMN_CHANGES_NOT_APPLIED,
    OBJECT_REGISTRY_REFUSED,
    OBJECT_STORAGE_SYNC_REFUSED,
} from './protocol-registry-hydration.js';
import { asOneAuditBatch, AUDIT_BATCH_SLOT, ImportedObjectStorage } from './unmanaged-import-saves.js';

/** An engine that serves the storage definition and the driver a case sets. */
function engineOf(definition: unknown = { name: 'crm_lead', fields: { title: { type: 'text' } } }) {
    const at = { definition, driver: { name: 'default' } as unknown };
    return {
        at,
        engine: {
            registry: { getStorageObject: (name: string) => (name === 'crm_lead' ? at.definition : undefined) },
            getDriverForObject: () => at.driver,
        },
    };
}

describe('ImportedObjectStorage', () => {
    it('a table its own save synced is current, also when the registry folds an equal body anew', () => {
        const { at, engine } = engineOf();
        const storage = new ImportedObjectStorage(engine);
        storage.recordSave('crm_lead', undefined);
        expect(storage.isCurrent('crm_lead')).toBe(true);
        at.definition = structuredClone(at.definition);
        expect(storage.isCurrent('crm_lead')).toBe(true);
    });

    it('an advisory about something else leaves the table current', () => {
        const storage = new ImportedObjectStorage(engineOf().engine);
        storage.recordSave('crm_lead', [{ rule: 'some-authoring-advice' }]);
        expect(storage.isCurrent('crm_lead')).toBe(true);
    });

    it.each([OBJECT_REGISTRY_REFUSED, OBJECT_STORAGE_SYNC_REFUSED, OBJECT_COLUMN_CHANGES_NOT_APPLIED])(
        'a save that reported %s leaves the table to be synced, also after an earlier clean save',
        (rule) => {
            const storage = new ImportedObjectStorage(engineOf().engine);
            storage.recordSave('crm_lead');
            storage.recordSave('crm_lead', [{ rule }]);
            expect(storage.isCurrent('crm_lead')).toBe(false);
        },
    );

    it('a definition that gained a field since, another driver, and a forgotten object are synced', () => {
        const { at, engine } = engineOf();
        const storage = new ImportedObjectStorage(engine);
        storage.recordSave('crm_lead');
        const synced = at.definition;
        at.definition = { name: 'crm_lead', fields: { title: { type: 'text' }, added: { type: 'text' } } };
        expect(storage.isCurrent('crm_lead')).toBe(false);
        at.definition = synced;
        at.driver = { name: 'default' };
        expect(storage.isCurrent('crm_lead')).toBe(false);
        storage.recordSave('crm_lead');
        storage.forget('crm_lead');
        expect(storage.isCurrent('crm_lead')).toBe(false);
    });

    it('nothing is current that the engine cannot answer for: unregistered, no storage read, a datasource that throws', () => {
        const unregistered = new ImportedObjectStorage(engineOf().engine);
        unregistered.recordSave('crm_other');
        expect(unregistered.isCurrent('crm_other')).toBe(false);
        for (const engine of [
            undefined,
            { registry: {} },
            { registry: engineOf().engine.registry, getDriverForObject: () => { throw new Error('no such datasource'); } },
        ]) {
            const storage = new ImportedObjectStorage(engine);
            storage.recordSave('crm_lead');
            expect(storage.isCurrent('crm_lead')).toBe(false);
        }
    });
});

describe('asOneAuditBatch', () => {
    it('hands the writes to the engine\'s slot, spelled as plugin-audit spells it', async () => {
        const hold = vi.fn((writes: () => Promise<void>) => writes());
        const writes = vi.fn(async () => {});
        await asOneAuditBatch({ [Symbol.for('objectstack.audit.batchScope')]: hold }, writes);
        expect(AUDIT_BATCH_SLOT).toBe(Symbol.for('objectstack.audit.batchScope'));
        expect(hold).toHaveBeenCalledExactlyOnceWith(writes);
        expect(writes).toHaveBeenCalledOnce();
    });

    it('runs the writes as they are where no audit plugin set the slot, and passes their refusal on', async () => {
        const writes = vi.fn(async () => { throw new Error('refused'); });
        await expect(asOneAuditBatch({}, writes)).rejects.toThrow('refused');
        await expect(asOneAuditBatch(undefined, writes)).rejects.toThrow('refused');
        expect(writes).toHaveBeenCalledTimes(2);
    });
});
