// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the pair install states beside each item, in its check and in its
 * write: the objects (#46730) and the datasets (#48246) its file brings. What
 * the save door does with them is pinned in `@objectstack/runtime`
 * (`object-field-target.test.ts`, `dataset-binding-closure.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import { plannedObjectsOf } from './marketplace-install-local-pair-check.js';

const item = (type: string, name: string) => ({ type, name, path: `${type}s[0]`, item: { name } }) as unknown as Parameters<typeof plannedObjectsOf>[0][number];

describe('plannedObjectsOf', () => {
    it('names the objects and the datasets of the file, each under its own key', () => {
        expect(plannedObjectsOf([item('dashboard', 'crm_custom_board'), item('dataset', 'crm_custom_ds'), item('object', 'crm_custom_visit')]))
            .toEqual({ plannedObjectNames: ['crm_custom_visit'], plannedDatasets: [{ name: 'crm_custom_ds' }] });
    });

    it('states neither key for a file that brings neither', () => {
        expect(plannedObjectsOf([item('dashboard', 'crm_custom_board')])).toEqual({});
    });
});
