// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#12160] ADR-0126 §5 — WRITE AUTHORITY for the packaged-ACTION activation
// switch, `POST /actions/_activation/:object/:action`, plus the door's own
// contract (shape, body, existence, ambiguity, durability).
//
// ## The rule, and why it is posture-conditional
//
// The row this route writes is INSTALL-LEVEL (`organization_id NULL`): one row,
// one environment, every tenant. So the authority it demands scales with how
// far that reach goes:
//
//   - `single`   — one logical tenant, so install-level and org-level are the
//                  SAME scope. The org admin who already passed the
//                  `manage_metadata` gate is the right authority.
//   - `group` /
//     `isolated` — a real multi-organization deployment, where the switch
//                  crosses tenants. The platform OPERATOR is required.
//
// This is the flow leg's matrix (#12157), run against the action door, because
// ADR-0126 §8 item 2 puts actions under the SAME §5 authority — and since
// 2026-08-25 both doors run ONE gate implementation (`./activation-gate.ts`).
// Testing it per door is what proves each door actually calls it: a shared
// helper nobody invokes is the same hole as no helper at all.
//
// ## What the refusal cases assert
//
// `status` AND `code` (the ADR-0112 envelope), AND that the engine's
// `setActionActive` was never entered — a gate that refused after the ledger
// was written would still be the leak commit 02b41232d measured, with persistence.

import { describe, it, expect, vi } from 'vitest';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';

import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

const OBJECT = 'crm_lead';
const ACTION = 'convert_lead';
const DECLARATION = { name: ACTION, label: 'Convert Lead', objectName: OBJECT, type: 'script', _packageId: 'crm' };

interface Harness {
    dispatcher: HttpDispatcher;
    setActionActive: ReturnType<typeof vi.fn>;
    executeAction: ReturnType<typeof vi.fn>;
}

/**
 * A dispatcher whose `tenancy` service reports the given posture.
 *
 * `posture: null` is a deployment with NO tenancy service — the shape
 * `resolve-execution-context.ts` resolves to "no posture-conditional refusal",
 * and (ADR-0093 D4/D5) the same deployment shape as `single`.
 */
function boot(
    posture: 'single' | 'group' | 'isolated' | null,
    opts: {
        extraObjects?: any[];
        setActionActive?: ReturnType<typeof vi.fn>;
        omitLedger?: boolean;
        /** A metadata plane that cannot answer (ADR-0110 D3): the loader error `loadDiagnosed` reports. */
        metadataDegraded?: string;
    } = {},
): Harness {
    const setActionActive = opts.setActionActive ?? vi.fn(async () => undefined);
    const executeAction = vi.fn(async () => ({ ran: 'script' }));
    const objectDef = { name: OBJECT, actions: [DECLARATION], _packageId: 'crm' };
    const objects = [objectDef, ...(opts.extraObjects ?? [])];

    const ql: any = {
        executeAction,
        getSchema: (name: string) => objects.find((o) => o.name === name),
        registry: { getObject: (name: string) => objects.find((o) => o.name === name), getItem: () => undefined },
        isActionEnabled: () => true,
        describeDisabledAction: (n: string) => `Action '${n}' is disabled`,
        find: vi.fn(async () => []), insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    if (!opts.omitLedger) ql.setActionActive = setActionActive;

    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({
            data: null,
            degraded: Boolean(opts.metadataDegraded),
            errors: opts.metadataDegraded ? [opts.metadataDegraded] : [],
        })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => objects),
        getObject: vi.fn(async () => objectDef),
    };

    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata };
    if (posture) services.tenancy = { posture };
    const resolve = (name: string): unknown => services[name] ?? null;
    const kernel = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };

    return { dispatcher: new HttpDispatcher(kernel as never), setActionActive, executeAction };
}

/**
 * A tenant org admin who DOES hold `manage_metadata` — so the capability tier
 * passes and the §5 gate is the only thing left. That is the whole point: the
 * two gates ask different questions, and this must not pass merely because the
 * other one refused.
 */
const TENANT_ADMIN = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_northwind_owner',
        positions: ['org_owner', 'org_admin'],
        permissions: ['organization_admin'],
        systemPermissions: ['manage_metadata'],
        organizationId: 'org_northwind',
    },
} as unknown as HttpProtocolContext);

/** The same admin WITHOUT the authoring capability — the first tier's subject. */
const PLAIN_MEMBER = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'u_member', positions: ['org_member'], systemPermissions: [] },
} as unknown as HttpProtocolContext);

/** The platform operator (ADR-0068 D2: `platform_admin`, NOT a tenant role). */
const PLATFORM_OPERATOR = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_saas_operator',
        positions: ['platform_admin'],
        permissions: ['admin_full_access'],
        systemPermissions: ['manage_metadata'],
        // [#15981] The ADR-0095 rung, which is what the gate now reads. A real
        // operator's resolved context carries it AND the projected position name;
        // this fixture used to carry only the NAME, and a name stopped being
        // platform evidence when `positions[]` became the security axis (it also
        // carries ADR-0057 D4 `sys_user_position` names, mintable by a tenant).
        posture: 'PLATFORM_ADMIN',
        organizationId: null,
    },
} as unknown as HttpProtocolContext);

/**
 * [#15981] The ESCALATION shape: a tenant org admin who ALSO holds a
 * `sys_user_position` row spelling the built-in name. `sys_user_position` is
 * `apiEnabled` with unconstrained `position` values, so a tenant can mint this
 * for themselves; the rung stays `TENANT_ADMIN`, because it is derived from the
 * unscoped `admin_full_access` grant they do not hold. Must be REFUSED.
 */
const MINTED_NAME_ONLY = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: {
        userId: 'u_impostor',
        positions: ['platform_admin', 'org_owner'],
        permissions: ['organization_admin'],
        systemPermissions: ['manage_metadata'],
        posture: 'TENANT_ADMIN',
        organizationId: 'org_northwind',
    },
} as unknown as HttpProtocolContext);

/** Engine self-invocation — never settable from the wire. */
const SYSTEM = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'usr_system', isSystem: true },
} as unknown as HttpProtocolContext);

const statusOf = (r: any): unknown => r?.response?.status;
const codeOf = (r: any): unknown => r?.response?.body?.error?.code ?? r?.response?.body?.error?.details?.code;
const messageOf = (r: any): string => String(r?.response?.body?.error?.message ?? '');

const flip = (h: Harness, ctx: HttpProtocolContext, enabled = false, path = `/_activation/${OBJECT}/${ACTION}`) =>
    h.dispatcher.handleActions(path, 'POST', { enabled }, ctx);

describe('ADR-0126 §5 — the action activation write is operator-gated in walled postures', () => {
    describe('`single` posture — the org admin suffices', () => {
        it('a tenant admin with `manage_metadata` may flip the switch', async () => {
            const h = boot('single');

            const res = await flip(h, TENANT_ADMIN());

            expect(statusOf(res)).toBe(200);
            expect(h.setActionActive).toHaveBeenCalledWith({ name: ACTION, packageId: 'crm', active: false }, expect.anything());
        });

        it('so may the platform operator', async () => {
            const h = boot('single');

            expect(statusOf(await flip(h, PLATFORM_OPERATOR()))).toBe(200);
            expect(h.setActionActive).toHaveBeenCalled();
        });

        it('no tenancy service at all behaves like `single` (ADR-0093 D4/D5)', async () => {
            const h = boot(null);

            // Refusing here would lock every single-tenant operator out of
            // their own switch, and an unenforceable wall resolves to `single`.
            expect(statusOf(await flip(h, TENANT_ADMIN()))).toBe(200);
            expect(h.setActionActive).toHaveBeenCalled();
        });

        it('REFUSES a caller without `manage_metadata`, in every posture', async () => {
            const h = boot('single');

            const res = await flip(h, PLAIN_MEMBER());

            expect(statusOf(res)).toBe(403);
            expect(codeOf(res)).toBe('PERMISSION_DENIED');
            expect(messageOf(res)).toContain('manage_metadata');
            expect(h.setActionActive).not.toHaveBeenCalled();
        });
    });

    for (const posture of ['group', 'isolated'] as const) {
        describe(`\`${posture}\` posture — the install-wide switch needs the operator`, () => {
            it('REFUSES a tenant org admin, loudly, and never writes the row', async () => {
                const h = boot(posture);

                const res = await flip(h, TENANT_ADMIN());

                expect(statusOf(res)).toBe(403);
                expect(codeOf(res)).toBe('PERMISSION_DENIED');
                // The load-bearing assertion: refused BEFORE the write.
                expect(h.setActionActive).not.toHaveBeenCalled();
            });

            it('the refusal names the posture, the reason, and what the caller CAN do', async () => {
                const h = boot(posture);

                const message = messageOf(await flip(h, TENANT_ADMIN()));

                expect(message).toContain(posture);
                expect(message).toContain('INSTALL-WIDE');
                expect(message).toContain('ADR-0126 §5');
                // ⛔ NOT the flow leg's remedy. Action-clone is unchartered
                // (§8 item 2), so this refusal points at the operator and at
                // authoring a sibling action — never at a clone door that does
                // not exist.
                expect(message).not.toMatch(/clone/i);
                expect(message).toMatch(/platform operator/i);
                // #7450 — a denial says nothing about the caller's own
                // positions or permission-set names.
                expect(message).not.toContain('org_owner');
                expect(message).not.toContain('organization_admin');
            });

            it('ALLOWS the platform operator', async () => {
                const h = boot(posture);

                expect(statusOf(await flip(h, PLATFORM_OPERATOR()))).toBe(200);
                expect(h.setActionActive).toHaveBeenCalled();
            });

            it('[#15981] REFUSES a tenant admin holding only a MINTED `platform_admin` name', async () => {
                const h = boot(posture);

                const r = await flip(h, MINTED_NAME_ONLY());

                expect(statusOf(r)).toBe(403);
                expect(codeOf(r)).toBe('PERMISSION_DENIED');
                // Refused BEFORE the install-wide write — the half a status
                // assertion alone would not establish.
                expect(h.setActionActive).not.toHaveBeenCalled();
            });

            it('ALLOWS engine self-invocation', async () => {
                const h = boot(posture);

                expect(statusOf(await flip(h, SYSTEM()))).toBe(200);
                expect(h.setActionActive).toHaveBeenCalled();
            });

            it('gates ENABLE as well as disable — the switch is install-wide in both directions', async () => {
                const h = boot(posture);

                const res = await flip(h, TENANT_ADMIN(), true);

                expect(statusOf(res)).toBe(403);
                expect(h.setActionActive).not.toHaveBeenCalled();
            });

            it('does NOT gate ordinary invocation — this is an activation gate, not an execution one', async () => {
                const h = boot(posture);

                const res = await h.dispatcher.handleActions(`/${OBJECT}/${ACTION}`, 'POST', {}, TENANT_ADMIN());

                // Sweeping a run surface into a metadata gate would lock every
                // ordinary user out of the actions built for them — the one
                // thing the ruling commit 266436a7f landed did not do.
                expect(statusOf(res)).toBe(200);
                expect(h.executeAction).toHaveBeenCalled();
            });
        });
    }
});

describe('the activation door\'s own contract', () => {
    it('`_activation` cannot be read as an invocation — it is not a legal machine name', async () => {
        const h = boot('single');

        // Two segments would be `/:object/:action` on any other path. Machine
        // names are `^[a-z][a-z0-9_]*$`, so `_activation` can never BE an
        // object; the door owns the whole prefix and says what shape it wants.
        const res = await h.dispatcher.handleActions('/_activation/convert_lead', 'POST', {}, TENANT_ADMIN());

        expect(statusOf(res)).toBe(400);
        expect(messageOf(res)).toContain('/actions/_activation/:object/:action');
        expect(h.executeAction).not.toHaveBeenCalled();
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('a deeper path under `_activation` is still GATED, not silently invoked', async () => {
        const h = boot('isolated');

        const res = await h.dispatcher.handleActions(
            `/_activation/${OBJECT}/${ACTION}/extra`, 'POST', { enabled: false }, TENANT_ADMIN(),
        );

        // A gate narrower than its route is a bypass: the predicate has no
        // depth bound, so this is refused by the §5 gate rather than reaching
        // the shape check as an ungated call.
        expect(statusOf(res)).toBe(403);
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('refuses an unknown key rather than silently inverting the caller\'s intent (#3899)', async () => {
        const h = boot('single');

        const res = await h.dispatcher.handleActions(
            `/_activation/${OBJECT}/${ACTION}`, 'POST', { enable: false }, TENANT_ADMIN(),
        );

        // `{"enable": false}` — one letter off — must not read as "enable it".
        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('refuses a non-boolean `enabled`', async () => {
        const h = boot('single');

        const res = await h.dispatcher.handleActions(
            `/_activation/${OBJECT}/${ACTION}`, 'POST', { enabled: 'false' }, TENANT_ADMIN(),
        );

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    // A body that names no direction used to read as "enable", so a script whose
    // direction serialised away switched an action an admin had turned off
    // back on. `enabled` is required (`ActivationRequestSchema`, spec).
    it.each([
        ['an empty object', {}],
        ['no body at all', undefined],
        ['a null body', null],
        ['`enabled` explicitly undefined', { enabled: undefined }],
    ])('%s is refused 400 VALIDATION_FAILED on `enabled` (`required`), and nothing is switched', async (_label, body) => {
        const h = boot('single');

        const res = await h.dispatcher.handleActions(`/_activation/${OBJECT}/${ACTION}`, 'POST', body, TENANT_ADMIN());

        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect((res as any)?.response?.body?.error?.details?.fields).toMatchObject([{ field: 'enabled', code: 'required' }]);
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('CONTROL — an explicit `enabled` still switches the action, both ways', async () => {
        const h = boot('single');

        const on = await h.dispatcher.handleActions(`/_activation/${OBJECT}/${ACTION}`, 'POST', { enabled: true }, TENANT_ADMIN());
        expect(statusOf(on)).toBe(200);
        expect(h.setActionActive).toHaveBeenLastCalledWith({ name: ACTION, packageId: 'crm', active: true }, expect.anything());

        const off = await h.dispatcher.handleActions(`/_activation/${OBJECT}/${ACTION}`, 'POST', { enabled: false }, TENANT_ADMIN());
        expect(statusOf(off)).toBe(200);
        expect(h.setActionActive).toHaveBeenLastCalledWith({ name: ACTION, packageId: 'crm', active: false }, expect.anything());
    });

    it('an UNDECLARED action is 404, and writes no row', async () => {
        const h = boot('single');

        const res = await h.dispatcher.handleActions(
            `/_activation/${OBJECT}/no_such_action`, 'POST', { enabled: false }, TENANT_ADMIN(),
        );

        // A typo must not read as a server fault (the #7535 shape), and it must
        // certainly not mint a ledger row for an artifact that does not exist.
        expect(statusOf(res)).toBe(404);
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('a metadata plane that cannot answer is 503, not the 404 a miss gets, and writes no row', async () => {
        // The declaration is not on the object, so the lookup reaches the
        // metadata service, which reports an outage rather than a miss.
        const h = boot('single', { metadataDegraded: 'database-loader: ECONNREFUSED' });

        const res = await h.dispatcher.handleActions(
            `/_activation/${OBJECT}/standalone_action`, 'POST', { enabled: false }, TENANT_ADMIN(),
        );

        // An outage is not a verdict: reading it as "no declaration" would tell
        // the administrator the action does not exist.
        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
        expect(messageOf(res)).toContain('ECONNREFUSED');
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('REFUSES an ambiguous name instead of switching off artifacts the caller did not name', async () => {
        const twin = {
            name: 'crm_account',
            actions: [{ name: ACTION, label: 'Convert Lead', objectName: 'crm_account', type: 'script' }],
        };
        const h = boot('single', { extraObjects: [twin] });

        const res = await h.dispatcher.handleActions(
            `/_activation/${OBJECT}/${ACTION}`, 'POST', { enabled: false }, TENANT_ADMIN(),
        );

        expect(statusOf(res)).toBe(409);
        // The standard-catalog member for a state conflict — ⛔ no new code is
        // minted for a case the catalog already names.
        expect(codeOf(res)).toBe('RESOURCE_CONFLICT');
        expect(messageOf(res)).toContain('crm_account');
        expect(h.setActionActive).not.toHaveBeenCalled();
    });

    it('reports a write that could not be made durable, instead of a 200', async () => {
        const failing = vi.fn(async () => {
            throw Object.assign(new Error('no activation ledger is attached to this engine'), {
                code: 'SERVICE_UNAVAILABLE', status: 503,
            });
        });
        const h = boot('single', { setActionActive: failing });

        const res = await flip(h, TENANT_ADMIN());

        // Reporting a durable install-wide switch that never persisted is the
        // exact failure ADR-0126 §6 wall 3 exists to close.
        expect(statusOf(res)).toBe(503);
        expect(codeOf(res)).toBe('SERVICE_UNAVAILABLE');
    });

    it('says so plainly when the engine has no activation ledger at all', async () => {
        const h = boot('single', { omitLedger: true });

        const res = await flip(h, TENANT_ADMIN());

        expect(statusOf(res)).toBe(501);
        expect(messageOf(res)).toContain('ADR-0126 §8');
    });
});

// [#26474] The row is written ON BEHALF of the administrator who asked, so the
// door hands the engine that caller's own envelope, elevated: the elevation
// keeps the engine-owned ledger writable, and the caller's `userId` is what the
// engine stamps on `created_by` / `updated_by` and the audit plugin records as
// `user_id` / `actor`. A bare system context — what the store used before —
// names nobody, which left all four fields null.
describe('the activation write names the caller who asked for it', () => {
    it.each([
        ['a tenant admin under `single`', 'single', TENANT_ADMIN],
        ['the platform operator under `isolated`', 'isolated', PLATFORM_OPERATOR],
    ] as const)('%s: the engine is handed the caller\'s envelope, elevated', async (_label, posture, caller) => {
        const h = boot(posture);
        const ctx = caller();

        expect(statusOf(await flip(h, ctx))).toBe(200);

        expect(h.setActionActive).toHaveBeenCalledTimes(1);
        const [, options] = h.setActionActive.mock.calls[0];
        expect(options?.context).toEqual({ ...(ctx.executionContext as object), isSystem: true });
        expect(options?.context?.userId).toBe((ctx.executionContext as { userId: string }).userId);
    });
});

// [#37811] This door's 501 sentence is the operation-message catalog's, in the
// request's top `Accept-Language` tag: byte-identical English with no header,
// the catalog's Japanese under `ja-JP`, and `Vary: Accept-Language` either way.
const JA_37811 = { request: { headers: { 'accept-language': 'ja-JP,ja;q=0.9' } } };
const LANGS_37811 = [['en', {}], ['ja-JP', JA_37811]] as const;
const sentence37811 = (locale: 'en' | 'ja-JP', key: string, params: Record<string, string> = {}): string =>
    BUILTIN_OPERATION_MESSAGES[locale][key].replace(/\{\{(\w+)\}\}/g, (_m, name: string) => params[name] ?? '');
const vary37811 = (response: unknown): unknown => (response as any)?.headers?.Vary;

describe('[#37811] the no-ledger 501 follows the request\'s language', () => {
    it('action_activation_ledger_unsupported', async () => {
        for (const [locale, extra] of LANGS_37811) {
            const h = boot('single', { omitLedger: true });
            const res = await flip(h, { ...TENANT_ADMIN(), ...extra } as HttpProtocolContext);
            expect(statusOf(res)).toBe(501);
            expect(messageOf(res)).toBe(sentence37811(locale, 'action_activation_ledger_unsupported'));
            expect(vary37811(res.response)).toBe('Accept-Language');
        }
    });
});
