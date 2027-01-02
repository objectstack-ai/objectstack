// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47671] A param's `visibleWhen` / `requiredWhen` at the door every caller of
 * an action passes: what is asked for and what is required is judged over the
 * values the call carries, by the rule the console's dialogs use.
 */

// Paid at collection: the source under test reaches it from inside a function.
import '@objectstack/metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enforceActionParams, summarizeActionParams, type ActionExecutionDeps } from './action-execution.js';

/** `enforceActionParams` reaches nothing on `deps`: it only forwards it. */
const NO_DEPS = undefined as unknown as ActionExecutionDeps;
const WHERE = { objectName: 'ticket', actionName: 'close_ticket' };
const DUPLICATE = "record.reason == 'duplicate'";

const reason = { name: 'reason', type: 'select', required: true, options: [{ value: 'duplicate' }, { value: 'done' }] };
const close = (...params: unknown[]) => ({ name: 'close_ticket', params: [reason, ...params] });
const judge = (action: unknown, bag: Record<string, unknown>, more: Record<string, unknown> = {}, obj?: unknown) =>
    enforceActionParams(NO_DEPS, action, obj, bag, { ...WHERE, ...more });

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('enforceActionParams judges a param\'s conditions (#47671)', () => {
    const action = close({ name: 'duplicate_of', type: 'text', visibleWhen: { dialect: 'cel', source: DUPLICATE }, required: true });

    it('asks for the param, and requires it, only when the other value calls for it', () => {
        expect(judge(action, { reason: 'done' })).toBeNull();
        expect(judge(action, { reason: 'duplicate' })).toContain('Action param "duplicate_of" is required');
        expect(judge(action, { reason: 'duplicate', duplicate_of: 'T-1' })).toBeNull();
    });

    it('refuses a value for a param that is not asked for, and names the condition', () => {
        const refusal = judge(action, { reason: 'done', duplicate_of: 'T-1' });
        expect(refusal).toContain('Action param "duplicate_of" is asked for only when');
        expect(refusal).toContain(DUPLICATE);
    });

    it('requires by `requiredWhen` alone, in the bare-string spelling too, and says when', () => {
        const noted = close({ name: 'note', type: 'text', requiredWhen: DUPLICATE });
        expect(judge(noted, { reason: 'done' })).toBeNull();
        expect(judge(noted, { reason: 'done', note: 'x' })).toBeNull();
        expect(judge(noted, { reason: 'duplicate' })).toContain(`Action param "note" is required when \`${DUPLICATE}\``);
    });

    it('reads the caller: id, positions and organization, from the execution context', () => {
        const byPosition = close({ name: 'note', type: 'text', requiredWhen: "'auditor' in current_user.positions" });
        expect(judge(byPosition, { reason: 'done' }, { ec: { userId: 'u1', positions: ['auditor'] } })).toContain('"note" is required');
        expect(judge(byPosition, { reason: 'done' }, { ec: { userId: 'u1', positions: ['sales'] } })).toBeNull();
        const byOrg = close({ name: 'note', type: 'text', requiredWhen: "current_user.organizationId == 'org_1'" });
        expect(judge(byOrg, { reason: 'done' }, { ec: { userId: 'u1', positions: [], tenantId: 'org_1' } })).toContain('"note" is required');
    });

    it('with no person behind the call, a requirement that reads one refuses and a visibility that reads one asks', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const byPosition = "'auditor' in current_user.positions";
        expect(judge(close({ name: 'note', type: 'text', requiredWhen: byPosition }), { reason: 'done' }, { ec: {} }))
            .toContain('Whether action param "note" is required could not be checked');
        expect(judge(close({ name: 'note', type: 'text', visibleWhen: byPosition }), { reason: 'done', note: 'x' })).toBeNull();
    });

    it('names a day in the caller\'s zone', () => {
        vi.useFakeTimers({ now: new Date('2027-01-02T20:00:00Z') });
        try {
            const late = close({ name: 'note', type: 'text', requiredWhen: "today() == date('2027-01-03')" });
            expect(judge(late, { reason: 'done' }, { ec: { userId: 'u1', positions: [], timezone: 'Asia/Shanghai' } })).toContain('"note" is required');
            expect(judge(late, { reason: 'done' }, { ec: { userId: 'u1', positions: [] } })).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not take over the conditions of the field a param is backed by', () => {
        const object = { fields: { note: { type: 'text', visibleWhen: "record.stage == 'won'", requiredWhen: 'true' } } };
        expect(judge(close({ field: 'note' }), { reason: 'done' }, {}, object)).toBeNull();
        expect(judge(close({ field: 'note' }), { reason: 'done', note: 'x' }, {}, object)).toBeNull();
        // Its own conditions are judged like an inline param's.
        expect(judge(close({ field: 'note', visibleWhen: DUPLICATE }), { reason: 'done', note: 'x' }, {}, object)).toContain('asked for only when');
    });
});

describe('the listing an agent reads states a param\'s conditions (#47671)', () => {
    const listed = (param: Record<string, unknown>) => summarizeActionParams(close(param), undefined)[1];

    it('lists it as not required, and says when to send it', () => {
        expect(listed({ name: 'duplicate_of', type: 'text', helpText: 'The other ticket', visibleWhen: { dialect: 'cel', source: DUPLICATE }, required: true }))
            .toMatchObject({
                name: 'duplicate_of', required: false,
                description: `The other ticket — Send only when \`${DUPLICATE}\`, else leave it out; required then. \`record\` is the params of this call.`,
            });
        expect(listed({ name: 'note', type: 'text', requiredWhen: DUPLICATE }))
            .toMatchObject({ required: false, description: `Required when \`${DUPLICATE}\`. \`record\` is the params of this call.` });
    });

    it('leaves a param with no condition as it was', () => {
        expect(listed({ name: 'note', type: 'text', required: true })).toMatchObject({ name: 'note', required: true });
        expect(listed({ name: 'note', type: 'text', required: true })).not.toHaveProperty('description');
    });
});
