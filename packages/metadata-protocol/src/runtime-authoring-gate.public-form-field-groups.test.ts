// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48067: publishing a form open to anonymous intake whose section names a
 * field group is refused, with the group's fields to write instead.
 *
 * The rule and its every shape are pinned in `@objectstack/lint`
 * (`validate-public-form-field-groups.test.ts`). This is the gate the metadata
 * door asks: an active write is refused, a draft and a form that is not public
 * are not.
 *
 * Harness: none, `evaluateRuntimeAuthoringGate` is pure. This package reads
 * `@objectstack/lint` through its built `dist/`.
 */
import { describe, expect, it } from 'vitest';

import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

const RULE = 'public-form-section-group';
const FORM = 'site_inquiry.public';

const inquiry = {
    name: 'site_inquiry',
    label: 'Inquiry',
    fieldGroups: [{ key: 'request', label: 'Request' }],
    fields: {
        name: { type: 'text', label: 'Name' },
        company: { type: 'text', label: 'Company', group: 'request' },
        message: { type: 'textarea', label: 'Message', required: true, group: 'request' },
    },
};

const judge = (section: Record<string, unknown>, over: { state?: 'active' | 'draft'; allowAnonymous?: boolean } = {}) =>
    evaluateRuntimeAuthoringGate({
        type: 'form',
        name: FORM,
        state: over.state ?? 'active',
        body: {
            name: FORM,
            object: 'site_inquiry',
            type: 'simple',
            sections: [{ name: 'about', fields: ['name'] }, section],
            sharing: { enabled: true, allowAnonymous: over.allowAnonymous ?? true, publicLink: '/forms/inquiry' },
        },
        objects: [inquiry],
        tenancyPostureInForce: 'single',
    });

const issuesOf = (verdict: ReturnType<typeof judge>) =>
    ((verdict.error as { issues?: Array<Record<string, unknown>> } | null)?.issues ?? []).filter((i) => i.rule === RULE);

describe('#48067: publishing a public form that names a field group', () => {
    it('is refused with 422 at the section, and the answer lists the fields to write', () => {
        const verdict = judge({ group: 'request' });
        expect(verdict.error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        const issues = issuesOf(verdict);
        expect(issues).toHaveLength(1);
        expect(issues[0].path).toContain('sections[1].group');
        expect(issues[0].hint).toContain("`fields: ['company', 'message']`");
    });

    it('goes through once the fields are listed', () => {
        expect(judge({ label: 'Request', fields: ['company', 'message'] }).error).toBeNull();
    });

    it('does not stop a draft, nor a form that only signed-in people open', () => {
        expect(judge({ group: 'request' }, { state: 'draft' }).error).toBeNull();
        expect(judge({ group: 'request' }, { allowAnonymous: false }).error).toBeNull();
    });
});
