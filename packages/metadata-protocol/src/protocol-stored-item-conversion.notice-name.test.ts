// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29596] The stored-row conversion notice names the item by the identity
 * its type uses, and the warn-once key separates rows by it.
 *
 * An `object_extension` body carries `extend` and no `name`
 * (`ObjectExtensionSchema` refuses one; its row is stored under the target's
 * name). Since #29589 a stored extension row replays the `objectExtensions[]`
 * conversions, so `convertStoredItem` warns for it. Reading `data.name`, it
 * warned every stale extension as `object_extension/<unnamed>`, and the key
 * `conversionId|object_extension|` collapsed every row to ONE notice per
 * conversion. Measured on a real store (SQLite + ObjectQL + the protocol's
 * save door, two published extensions made stale): six reads, `data.name`
 * absent on every one, and a single `<unnamed>` line for the two rows.
 *
 * Driven through the module's own `convertStoredItem` over the real
 * conversion chain (`convertStoredItemDetailed`), with the warn-once set the
 * class hands it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The module's reach loads `@objectstack/lint` with a dynamic `import()`
// (`metadata-diagnostics.ts`); paid here, at collection, never inside a case's
// `testTimeout` window (`scripts/check-test-source-alias.mjs`).
import '@objectstack/lint';
import { convertStoredItem, convertStoredItemDetailed } from './protocol-stored-item-conversion.js';

/** A host shaped like the one the class builds: the real chain, a fresh warn-once set. */
const host = () => ({ convertStoredItemDetailed, storedConversionWarned: new Set<string>() });

/** A stale extension: the `Z`-suffixed `time` default `time-default-utc-suffix-dropped` converts. */
const staleExtension = (target: string) => ({
    extend: target,
    fields: { opens_at__c: { type: 'time', label: 'Opens', defaultValue: '12:00Z' } },
});

let warn: { mock: { calls: unknown[][] }; mockRestore(): void };
beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

/** The `stored TYPE/NAME` subject of each conversion notice, in order. */
const subjects = () => warn.mock.calls
    .map((c) => String(c[0]))
    .filter((line) => line.includes('carries a pre-protocol shape'))
    .map((line) => /stored (\S+) carries/.exec(line)?.[1]);

describe('[#29596] a stored conversion notice names the item by its identity', () => {
    it('two stale extension rows give two notices, each naming its target', () => {
        const h = host();
        const account = convertStoredItem.call(h, 'object_extension', staleExtension('crm_account'));
        const contact = convertStoredItem.call(h, 'object_extension', staleExtension('crm_contact'));

        expect(subjects()).toEqual(['object_extension/crm_account', 'object_extension/crm_contact']);
        // The rows still convert, and the body is not given a `name`.
        expect(account).toEqual({ extend: 'crm_account', fields: { opens_at__c: { type: 'time', label: 'Opens', defaultValue: '12:00' } } });
        expect(contact).not.toHaveProperty('name');
    });

    it('the same extension row read again warns once — the dedupe still holds per row', () => {
        const h = host();
        convertStoredItem.call(h, 'object_extension', staleExtension('crm_account'));
        convertStoredItem.call(h, 'object_extension', staleExtension('crm_account'));
        convertStoredItem.call(h, 'object_extension', staleExtension('crm_contact'));

        expect(subjects()).toEqual(['object_extension/crm_account', 'object_extension/crm_contact']);
    });

    it('CONTROL — a non-extension type is still named by its `name`, and a nameless body is still `<unnamed>`', () => {
        const h = host();
        const object = (name?: string) => ({
            ...(name === undefined ? {} : { name }),
            fields: { opens_at: { type: 'time', defaultValue: '12:00Z' } },
        });
        convertStoredItem.call(h, 'object', object('shift'));
        convertStoredItem.call(h, 'object', object('rota'));
        convertStoredItem.call(h, 'object', object());

        expect(subjects()).toEqual(['object/shift', 'object/rota', 'object/<unnamed>']);
    });

    it('CONTROL — an `extend` key on another type does not name it', () => {
        const h = host();
        convertStoredItem.call(h, 'object', { extend: 'crm_account', fields: { opens_at: { type: 'time', defaultValue: '12:00Z' } } });

        expect(subjects()).toEqual(['object/<unnamed>']);
    });
});

describe('[#42392] a one-row read of a stored child names the whole stored pass as its remedy', () => {
    /** The warn line of each conversion notice, in order. */
    const lines = () => warn.mock.calls.map((c) => String(c[0])).filter((line) => line.includes('carries a pre-protocol shape'));
    const RESAVE = 're-save it (Studio edit → save';

    it('a key the save door refuses over: the notice names it, the pass over every type, and the refusal', () => {
        convertStoredItem.call(host(), 'object', {
            name: 'crm_invoice_line',
            fields: { invoice: { type: 'master_detail', reference: 'crm_invoice', inlineAmountField: 'amount' } },
        });
        const [line] = lines();
        expect(line).toContain("conversion 'field-inline-grid-keys-to-placing-group'");
        expect(line).toContain('it carries fields.invoice.inlineAmountField, which only the stored pass can place');
        expect(line).toContain('"os migrate meta --stored --apply" over every type (no --type) before any edit of this row');
        expect(line).toContain('the save door refuses an object save over this row');
        expect(line).not.toContain(RESAVE);
    });

    it('a row the door refuses names the pass on every notice, even where the first one warned is a key it keeps', () => {
        convertStoredItem.call(host(), 'object', {
            name: 'crm_invoice_line',
            fields: {
                // Iterated first: a key on a text field never acted, and the pass deletes it too.
                note: { type: 'text', inlineEdit: 'grid' },
                invoice: { type: 'master_detail', reference: 'crm_invoice', inlineEdit: 'grid' },
                opens_at: { type: 'time', defaultValue: '12:00Z' },
            },
        });
        const all = lines();
        expect(all.length).toBeGreaterThanOrEqual(2);
        for (const line of all) {
            expect(line).toContain('it carries fields.invoice.inlineEdit, which only the stored pass can place');
            expect(line).not.toContain(RESAVE);
        }
    });

    describe('CONTROL — where the save door does not refuse, the remedy does not say it does', () => {
        it('a text field\'s inlineEdit keeps the one-row remedy', () => {
            convertStoredItem.call(host(), 'object', { name: 'crm_invoice', fields: { note: { type: 'text', inlineEdit: 'grid' } } });
            const [line] = lines();
            expect(line).toContain("conversion 'field-inline-grid-keys-to-placing-group'");
            expect(line).toContain(RESAVE);
            expect(line).not.toContain('refuses');
        });

        it('a self-relationship keeps the one-row remedy', () => {
            convertStoredItem.call(host(), 'object', {
                name: 'crm_task',
                fields: { parent_task: { type: 'lookup', reference: 'crm_task', inlineAmountField: 'hours' } },
                fieldGroups: [{ key: 'subtasks', label: 'Subtasks', relatedList: 'crm_task.parent_task' }],
            });
            const [line] = lines();
            expect(line).toContain(RESAVE);
            expect(line).not.toContain('refuses');
        });

        it('an object_extension row\'s relationship key keeps the one-row remedy: the pass deletes it as the read does', () => {
            convertStoredItem.call(host(), 'object_extension', {
                extend: 'crm_invoice_line',
                fields: { invoice: { type: 'master_detail', reference: 'crm_invoice', inlineAmountField: 'amount' } },
            });
            const [line] = lines();
            expect(line).toContain("conversion 'field-inline-grid-keys-to-placing-group'");
            expect(line).toContain(RESAVE);
            expect(line).not.toContain('refuses');
        });

        it('a translation row\'s title string names the pass first, and claims no refusal', () => {
            convertStoredItem.call(host(), 'translation', {
                name: 'zh',
                locale: 'zh-CN',
                objects: { crm_invoice_line: { fields: { invoice: { label: '发票', inlineTitle: '明细' } } } },
            });
            const [line] = lines();
            expect(line).toContain("conversion 'field-title-keys-to-parent'");
            expect(line).toContain('"os migrate meta --stored --apply" over every type (no --type) before any edit of this row');
            expect(line).not.toContain(RESAVE);
            expect(line).not.toContain('refuses');
        });

        it('any other notice keeps the one-row remedy', () => {
            convertStoredItem.call(host(), 'object', { name: 'shift', fields: { opens_at: { type: 'time', defaultValue: '12:00Z' } } });
            const [line] = lines();
            expect(line).toContain(RESAVE);
            expect(line).not.toContain('over every type');
        });
    });
});
