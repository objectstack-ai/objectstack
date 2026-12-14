// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39738, L2 M1] The `_validationRuleProvenance` read decoration follows the
 * object schema field mask (ADR-0106 D1): a field-restricted caller is told
 * of no rule the mask drops from `validations`, of no held `.custom` copy the
 * mask cannot judge, and never loses the whole decoration because a denied
 * field shares a word with an entry (`name`, `state`, `active`). Every drop
 * moves the D3 fingerprint.
 */

import { describe, it, expect } from 'vitest';
import {
    applyObjectSchemaMask,
    objectFieldVisibilityFingerprint,
    type ObjectSchemaMaskPosture,
} from './object-schema-fls.js';

const project = (readable: string[]): ObjectSchemaMaskPosture => ({ kind: 'project', readable: new Set(readable) });

/** A served read of an object a package extends: one rule reads `ssn`, one a `.custom` copy is held under. */
const SERVED = {
    name: 'person',
    label: 'Person',
    fields: {
        id: { type: 'text' },
        email: { type: 'text' },
        ssn: { type: 'text' },
        name: { type: 'text' },
        state: { type: 'text' },
        active: { type: 'boolean' },
    },
    validations: [
        { name: 'ssn_format_check', type: 'script', condition: 'ssn != "" && size(ssn) != 11', message: 'Bad SSN' },
        { name: 'email_required', type: 'script', condition: 'email == ""', message: 'Email is required' },
    ],
    _validationRuleProvenance: [
        { name: 'ssn_format_check', packageId: 'com.acme.hr', state: 'active' },
        { name: 'email_required', packageId: 'com.acme.crm', state: 'active' },
        { name: 'email_required', packageId: 'com.acme.crm.custom', state: 'held', heldBy: 'com.acme.crm' },
    ],
};

const provenanceOf = (document: unknown) => (document as { _validationRuleProvenance?: unknown })._validationRuleProvenance;

describe('[#39738] the validation-rule provenance decoration under the object schema mask', () => {
    it('names no rule the mask dropped, and no held copy once a field is denied', () => {
        const masked = applyObjectSchemaMask(SERVED, project(['id', 'email', 'name', 'state', 'active']));
        expect((masked.document as any).validations.map((r: { name: string }) => r.name)).toEqual(['email_required']);
        expect(provenanceOf(masked.document)).toEqual([
            { name: 'email_required', packageId: 'com.acme.crm', state: 'active' },
        ]);
        expect(SERVED._validationRuleProvenance, 'the cached document is never mutated').toHaveLength(3);
    });

    it('is not removed whole when a denied field is called name, state or active', () => {
        for (const deniedField of ['name', 'state', 'active']) {
            const readable = ['id', 'email', 'ssn', 'name', 'state', 'active'].filter((f) => f !== deniedField);
            const masked = applyObjectSchemaMask(SERVED, project(readable));
            expect(masked.denied, deniedField).toEqual([deniedField]);
            // Both rules survive (neither reads the denied field), so both active entries stay;
            // the held copy goes because a field is denied.
            expect(provenanceOf(masked.document), deniedField).toEqual([
                { name: 'ssn_format_check', packageId: 'com.acme.hr', state: 'active' },
                { name: 'email_required', packageId: 'com.acme.crm', state: 'active' },
            ]);
        }
    });

    it('keeps its place among the document keys', () => {
        const masked = applyObjectSchemaMask(SERVED, project(['id', 'email', 'name', 'state', 'active']));
        expect(Object.keys(masked.document as object)).toEqual(Object.keys(SERVED));
    });

    it('is removed when no entry is left, which is what absence states', () => {
        const onlySsn = {
            ...SERVED,
            validations: [SERVED.validations[0]],
            _validationRuleProvenance: [SERVED._validationRuleProvenance[0]],
        };
        const masked = applyObjectSchemaMask(onlySsn, project(['id', 'email', 'name', 'state', 'active']));
        expect((masked.document as any).validations ?? []).toEqual([]);
        expect('_validationRuleProvenance' in (masked.document as object)).toBe(false);
    });

    it('a caller denied nothing, and every passthrough posture, is served it unchanged by reference', () => {
        const all = applyObjectSchemaMask(SERVED, project(Object.keys(SERVED.fields)));
        expect(all.document).toBe(SERVED);
        expect(all.fingerprint).toBe('');
        expect(applyObjectSchemaMask(SERVED, { kind: 'passthrough', reason: 'exempt' }).document).toBe(SERVED);
    });

    it('[D3] each dropped entry enters the fingerprint, qualified apart from the denied field set', () => {
        const masked = applyObjectSchemaMask(SERVED, project(['id', 'email', 'name', 'state', 'active']));
        expect(masked.fingerprint).toBe(objectFieldVisibilityFingerprint([
            'ssn',
            'provenance-held:email_required',
            'provenance:ssn_format_check',
        ]));
        // The same denied set over a body with no decoration hashes differently.
        const { _validationRuleProvenance: _p, ...bare } = SERVED;
        expect(applyObjectSchemaMask(bare, project(['id', 'email', 'name', 'state', 'active'])).fingerprint)
            .not.toBe(masked.fingerprint);
    });
});
