// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #3899 ③ — the automation domain's silent-semantics bodies.
 *
 * Neither route carries a catalog `requestSchema` (the flow name rides the
 * path; the definitions have no wire schema), so they sit outside the
 * request-schema gate — but they were two of the issue's four worked examples
 * of the failure mode the gate exists for: a malformed body that does not 400
 * but EXECUTES DIFFERENT SEMANTICS.
 *
 *   - `POST /automation` ran `registerFlow(body?.name, body)`, so a definition
 *     with a missing/mistyped `name` registered under the key `undefined` —
 *     200, body echoed, flow unreachable forever.
 *   - `POST /automation/:name/toggle` read `body?.enabled ?? true`, so
 *     `{"enable": false}` — one letter off from "switch it OFF" — switched the
 *     flow ON and answered 200 `{enabled: true}`.
 *
 * The thrown shape here is the same duck-typed validation failure both HTTP
 * error exits map to `400 VALIDATION_FAILED` (`dispatcher-validation-error
 * .test.ts`, #3918).
 */

import { describe, it, expect, vi } from 'vitest';

import { HttpDispatcher } from '../http-dispatcher.js';
import { VALIDATION_FAILED_STATUS, validationFailureDetails } from '../validation-failure.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/metadata';

function makeDispatcher() {
    const spies = {
        registerFlow: vi.fn(),
        toggleFlow: vi.fn(async () => undefined),
        execute: vi.fn(async () => ({ success: true })),
    };
    const services: Record<string, unknown> = { automation: spies };
    const resolve = (name: string) => services[name];
    const kernel: any = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel), spies };
}

/**
 * [#10145] The caller carries `manage_metadata` — the ADR-0066 D1 authoring
 * capability the `/automation` definition writes (`POST /`, `PUT /:name`,
 * `DELETE /:name`) now demand, the same gate the sibling `/meta` and
 * `/packages` writes already carry.
 *
 * The cases below are about BODY VALIDATION — which malformed shapes are
 * refused, with which field codes. They were written when any
 * authenticated session could register a flow, i.e. their `{ userId: 'user_1' }`
 * stub encoded exactly the premise the gate destroys, so without a capability
 * they would now stop at the 403 before reaching the behaviour each one is named
 * after. Only the CALLER changes here; every mechanism, assertion and expected
 * value is untouched. The gate itself is pinned in
 * `automation-write-capability-gate.test.ts`.
 */
const CTX = { request: {}, executionContext: { userId: 'user_1', systemPermissions: ['manage_metadata'] } } as any;

async function expectValidationFailure(run: Promise<unknown>, label: string) {
    let thrown: unknown;
    try {
        await run;
    } catch (e) {
        thrown = e;
    }
    expect(thrown, `${label} was accepted instead of rejected`).toBeDefined();
    const details = validationFailureDetails(thrown);
    expect(details?.code).toBe('VALIDATION_FAILED');
    expect(details?.fields.length).toBeGreaterThan(0);
    return thrown as Error;
}

// [#38174] The create door `POST /automation` is RETIRED (a new flow is
// created by `PUT /meta/flow/:name?package=`, ADR-0070 D1): no branch answers
// it, so no body — malformed or named — ever reaches `registerFlow` there.
describe('#3899 ③ — POST /automation (retired by #38174) registers nothing', () => {
    it.each([
        ['missing name', { trigger: { type: 'manual' } }],
        ['empty name', { name: '   ' }],
        ['non-string name', { name: 42 }],
        ['array body', [{ name: 'f1' }]],
        ['string body', 'garbage'],
        ['null body', null],
        ['a named definition', { name: 'welcome_flow', trigger: { type: 'manual' } }],
    ])('is not served for %s — a flow must never register through it', async (_label, body) => {
        const { dispatcher, spies } = makeDispatcher();
        const result = await dispatcher.handleAutomation('', 'POST', body, CTX);
        expect(result.handled).toBe(false);
        expect(result.response).toBeUndefined();
        expect(spies.registerFlow).not.toHaveBeenCalled();
    });
});

describe('#3899 ③ — POST /automation/:name/toggle is { enabled: boolean }, strictly', () => {
    it('rejects the one-letter-off key that used to ENABLE a flow being switched off', async () => {
        const { dispatcher, spies } = makeDispatcher();
        const thrown = await expectValidationFailure(
            dispatcher.handleAutomation('/welcome_flow/toggle', 'POST', { enable: false }, CTX),
            '{"enable": false}',
        );
        // The rejection names the offending key — the caller sent `enable`.
        expect(validationFailureDetails(thrown)?.fields).toMatchObject([{ field: 'enable' }]);
        expect(spies.toggleFlow).not.toHaveBeenCalled();
    });

    it.each([
        ['string enabled', { enabled: 'false' }],
        ['numeric enabled', { enabled: 0 }],
        ['array body', [true]],
    ])('rejects %s — a truthy non-boolean must not silently enable', async (_label, body) => {
        const { dispatcher, spies } = makeDispatcher();
        await expectValidationFailure(
            dispatcher.handleAutomation('/welcome_flow/toggle', 'POST', body, CTX),
            JSON.stringify(body),
        );
        expect(spies.toggleFlow).not.toHaveBeenCalled();
    });

    it('honours an explicit disable', async () => {
        const { dispatcher, spies } = makeDispatcher();
        const result = await dispatcher.handleAutomation('/welcome_flow/toggle', 'POST', { enabled: false }, CTX);
        expect(result.response?.status).toBe(200);
        expect(result.response?.body?.data ?? result.response?.body).toMatchObject({ enabled: false });
        expect(spies.toggleFlow).toHaveBeenCalledWith('welcome_flow', false, expect.anything());
    });

});

/**
 * The toggle body's one key is required (`ToggleFlowRequestSchema.enabled`,
 * spec `api/automation-api.zod.ts`, declares no `.optional()`). An empty or
 * absent body used to read as "enable": a malformed call switched a flow an
 * admin had turned off back ON and wrote its activation-ledger row.
 *
 * The door throws the shared validation failure; both HTTP error exits map it
 * to `VALIDATION_FAILED_STATUS` (`dispatcher-validation-error.test.ts`), the
 * same reading `field-error-code-catalog.test.ts` takes.
 */
describe('POST /automation/:name/toggle refuses a body without `enabled`', () => {
    async function refusalOf(body: unknown) {
        const { dispatcher, spies } = makeDispatcher();
        const thrown = await expectValidationFailure(
            dispatcher.handleAutomation('/welcome_flow/toggle', 'POST', body, CTX),
            JSON.stringify(body ?? null),
        );
        return { details: validationFailureDetails(thrown), spies, thrown };
    }

    it.each([
        ['an empty object', {}],
        ['no body at all', undefined],
        ['a null body', null],
        ['`enabled` explicitly undefined', { enabled: undefined }],
    ])('%s: 400 VALIDATION_FAILED naming `enabled` as `required`, and nothing is switched', async (_label, body) => {
        const { details, spies } = await refusalOf(body);
        expect(VALIDATION_FAILED_STATUS).toBe(400);
        expect(details?.code).toBe('VALIDATION_FAILED');
        expect(details?.fields).toMatchObject([{ field: 'enabled', code: 'required' }]);
        expect(spies.toggleFlow).not.toHaveBeenCalled();
    });

    // [#40504] The sentence names the expected type for EVERY non-boolean, not
    // "not a string" for a number.
    it.each([
        ['a number', { enabled: 0 }, 'a number'],
        ['a string', { enabled: 'no' }, 'a string'],
        ['null', { enabled: null }, 'null'],
        ['an array', { enabled: [true] }, 'an array'],
        ['an object', { enabled: {} }, 'an object'],
    ])('a non-boolean `enabled` (%s) is refused 400 VALIDATION_FAILED naming boolean and the received type', async (_label, body, received) => {
        const { details, spies, thrown } = await refusalOf(body);
        expect(details?.code).toBe('VALIDATION_FAILED');
        expect(VALIDATION_FAILED_STATUS).toBe(400);
        expect(details?.fields).toMatchObject([{ field: 'enabled', code: 'invalid_type' }]);
        expect(thrown.message).toBe(`\`enabled\` must be a boolean (JSON true or false), not ${received}`);
        expect(spies.toggleFlow).not.toHaveBeenCalled();
    });

    it('answers the refusal the wrong-type body does, on the same field', async () => {
        const { details, spies } = await refusalOf({ enabled: 'no' });
        expect(details?.code).toBe('VALIDATION_FAILED');
        expect(details?.fields).toMatchObject([{ field: 'enabled', code: 'invalid_type' }]);
        expect(spies.toggleFlow).not.toHaveBeenCalled();
    });

    it('CONTROL — an explicit `enabled` still switches the flow, both ways', async () => {
        const { dispatcher, spies } = makeDispatcher();
        expect((await dispatcher.handleAutomation('/welcome_flow/toggle', 'POST', { enabled: true }, CTX)).response?.status).toBe(200);
        expect(spies.toggleFlow).toHaveBeenLastCalledWith('welcome_flow', true, expect.anything());
        expect((await dispatcher.handleAutomation('/welcome_flow/toggle', 'POST', { enabled: false }, CTX)).response?.status).toBe(200);
        expect(spies.toggleFlow).toHaveBeenLastCalledWith('welcome_flow', false, expect.anything());
    });
});

describe('#3899 ③ — PUT /automation/:name requires a definition object', () => {
    it.each([
        ['string body', 'garbage'],
        ['array body', [{}]],
        ['null body', null],
        ['array definition', { definition: ['not-a-flow'] }],
    ])('rejects %s', async (_label, body) => {
        const { dispatcher, spies } = makeDispatcher();
        await expectValidationFailure(
            dispatcher.handleAutomation('/welcome_flow', 'PUT', body, CTX),
            JSON.stringify(body),
        );
        expect(spies.registerFlow).not.toHaveBeenCalled();
    });

    it('accepts a bare definition and the pre-existing { definition } envelope alike', async () => {
        const { dispatcher, spies } = makeDispatcher();
        const definition = { trigger: { type: 'manual' } };

        const bare = await dispatcher.handleAutomation('/welcome_flow', 'PUT', definition, CTX);
        expect(bare.response?.status).toBe(200);
        expect(spies.registerFlow).toHaveBeenLastCalledWith('welcome_flow', definition);

        const wrapped = await dispatcher.handleAutomation('/welcome_flow', 'PUT', { definition }, CTX);
        expect(wrapped.response?.status).toBe(200);
        expect(spies.registerFlow).toHaveBeenLastCalledWith('welcome_flow', definition);
    });
});
