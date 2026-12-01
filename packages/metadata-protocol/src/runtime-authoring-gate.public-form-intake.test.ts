// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #21476 — the gate-local advisory for an open public form this deployment's
 * posture cannot take anonymous intake for.
 *
 * Both anonymous form doors withhold such a form, and the administrator's read
 * of the form states why (`@objectstack/rest`). This is the publish half: the
 * author who saves or publishes the form is told on the 2xx, as ONE `warning`
 * advisory located at the form's `sharing` and carrying the admin read's
 * reason — the same `@objectstack/metadata-core` export, so the same bytes.
 *
 * [ADR-0159 D7] From protocol 19 a form is a `form` item and a `view` holds
 * lists only, so the advisory judges `form` writes alone: a `view` body that
 * holds a form is refused at the spec parse the save door runs first.
 *
 * Harness: none. `evaluateRuntimeAuthoringGate` is pure — the posture in force
 * and the object universe arrive as arguments. The end-to-end rows through
 * `saveMetaItem` / `publishMetaItem` and a real `tenancy` service are in
 * `protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
    anonymousFormIntakeUnavailableMessage,
    anonymousFormIntakeUnavailableRemedy,
} from '@objectstack/metadata-core';

import {
    evaluateRuntimeAuthoringGate,
    PUBLIC_FORM_INTAKE_UNAVAILABLE,
} from './runtime-authoring-gate.js';

const SLUG = 'contact-us';
const SHARING = { enabled: true, allowAnonymous: true, publicLink: `/forms/${SLUG}` };

/** The object as the gate's live universe carries it: the registry injected `organization_id`. */
const inquiry = (extra: Record<string, unknown> = {}) => ({
    name: 'showcase_inquiry',
    label: 'Inquiry',
    fields: {
        organization_id: { type: 'lookup', reference: 'sys_organization' },
        name: { type: 'text', label: 'Name' },
        email: { type: 'email', label: 'Email' },
    },
    ...extra,
});

const FORM = 'showcase_inquiry.contact';

/** The showcase's contact form, as protocol 19 ships it: a `form` item named `OBJECT.KEY`. */
const contactForm = (sharing: Record<string, unknown> = SHARING) => ({
    name: FORM,
    object: 'showcase_inquiry',
    type: 'simple',
    sections: [{ name: 'about', fields: [{ field: 'name' }, { field: 'email' }] }],
    sharing,
});

const judge = (over: Partial<Parameters<typeof evaluateRuntimeAuthoringGate>[0]> = {}) =>
    evaluateRuntimeAuthoringGate({
        type: 'form',
        name: FORM,
        state: 'active',
        body: contactForm(),
        objects: [inquiry()],
        tenancyPostureInForce: 'isolated',
        ...over,
    });

const intakeAdvisories = (verdict: ReturnType<typeof evaluateRuntimeAuthoringGate>) =>
    verdict.advisories.filter((a) => a.rule === PUBLIC_FORM_INTAKE_UNAVAILABLE);

describe('#21476 — public-form intake advisory (pure gate)', () => {
    for (const posture of ['isolated', 'group'] as const) {
        it(`'${posture}', walled object: exactly one warning, at the form's sharing, with the admin read's reason`, () => {
            const verdict = judge({ tenancyPostureInForce: posture });
            expect(verdict.error).toBeNull();
            expect(verdict.advisories).toHaveLength(1);
            const facts = { object: 'showcase_inquiry', posture, tenantField: 'organization_id' };
            expect(verdict.advisories[0]).toEqual({
                severity: 'warning',
                rule: PUBLIC_FORM_INTAKE_UNAVAILABLE,
                where: `form "${FORM}" · public form "/forms/${SLUG}"`,
                path: 'forms[0].sharing',
                message: anonymousFormIntakeUnavailableMessage(SLUG, facts),
                hint: anonymousFormIntakeUnavailableRemedy(facts),
            });
        });
    }

    it('[ADR-0159 D7] judges form writes only: the old view shapes of the same open form raise nothing', () => {
        // The shapes a `view` held a form in before protocol 19: the save door
        // refuses each at its spec parse, so none reaches this gate on a save.
        const shapes = [
            { formViews: { contact: { data: { object: 'showcase_inquiry' }, sharing: SHARING } } },
            { form: { data: { object: 'showcase_inquiry' }, sharing: SHARING } },
            { name: FORM, viewKind: 'form', object: 'showcase_inquiry', config: { sharing: SHARING } },
        ];
        for (const body of shapes) expect(intakeAdvisories(judge({ type: 'view', body })), JSON.stringify(body)).toEqual([]);
        // Control: the same form as a `form` item is judged.
        expect(intakeAdvisories(judge()).map((a) => a.path)).toEqual(['forms[0].sharing']);
    });

    it('a pending object in the same batch is judged by its EFFECTIVE schema (no declared organization_id)', () => {
        const pendingRaw = { name: 'showcase_inquiry', fields: { name: { type: 'text' } } };
        const verdict = judge({ objects: [], pending: { objects: [pendingRaw], permissions: [], books: [], datasets: [] } });
        expect(intakeAdvisories(verdict)).toHaveLength(1);
    });

    it.each<[string, Partial<Parameters<typeof evaluateRuntimeAuthoringGate>[0]>]>([
        ['an object declared tenancy: { enabled: false }', { objects: [inquiry({ tenancy: { enabled: false } })] }],
        ["the 'single' posture (a degraded walled request reads single in force)", { tenancyPostureInForce: 'single' }],
        ['no tenancy service (no posture in force)', { tenancyPostureInForce: undefined }],
        ['a form withdrawn from anonymous intake', { body: contactForm({ ...SHARING, allowAnonymous: false }) }],
        ['a draft save (drafts are never gated, #4463 D1)', { state: 'draft' }],
        ['a non-form write', { type: 'page', body: { name: 'landing', kind: 'html', source: '<div />' } }],
    ])('CONTROL — %s: no advisory', (_label, over) => {
        const verdict = judge(over);
        expect(verdict.error).toBeNull();
        expect(intakeAdvisories(verdict)).toEqual([]);
    });

    it('the requested posture does not move it: orgWallEnforced true with single in force raises nothing', () => {
        expect(intakeAdvisories(judge({ orgWallEnforced: true, tenancyPostureInForce: 'single' }))).toEqual([]);
    });

    it('[ADR-0159 D7] a refused view write does not list the rule among the rules that ran: it judges form writes only', () => {
        // A flattened list overlay sorting by a field the object does not have:
        // refused by the shared sort rule, so the verdict carries `rulesRun`.
        const verdict = judge({
            type: 'view',
            name: 'showcase_inquiry.custom',
            body: {
                name: 'showcase_inquiry.custom', object: 'showcase_inquiry', viewKind: 'list', type: 'grid',
                columns: ['name'], sort: [{ field: 'amout', order: 'desc' }],
            },
        });
        const err = verdict.error as { code?: string; status?: number; rulesRun?: string[] } | null;
        expect([err?.code, err?.status]).toEqual(['INVALID_METADATA', 422]);
        expect(err?.rulesRun?.length).toBeGreaterThan(0);
        expect(err?.rulesRun).not.toContain(PUBLIC_FORM_INTAKE_UNAVAILABLE);
    });
});
