// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30771 · ruling A on #30126 row 16] A platform-admin action declares its
 * gate once, and both action doors read that one declaration.
 *
 * Before: `ban_user`, `set_user_manager` and the rest of the platform-admin
 * family carried their gate only in `visible` (display only), so MCP
 * `list_actions` listed them to a plain member and the platform action door
 * forwarded the call for the target to refuse. Now each declares
 * `requiredPermissions` (ADR-0066 D4), and the runtime's one reader,
 * `actionPermissionError`, answers both doors from it.
 *
 * Driven over the REAL `sys_user` declaration (`@objectstack/platform-objects`)
 * through the one production `McpActionBridge` and the REST
 * `POST /actions/:object/:action` door, with the forward target faked so the
 * test can see whether the call ever left the door.
 *
 * What it pins:
 *   - a plain member is not listed `ban_user` / `set_user_manager`; a platform
 *     admin (the capabilities the rung carries) is;
 *   - a plain member's call is refused 403 at both doors and never forwarded;
 *     an admin's is forwarded, so the target still judges the rung as before;
 *   - the listing and both run doors agree, action by action.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a clocked case: the dispatcher's reach dynamic-imports it (check:test-source-alias).
import '@objectstack/metadata';

import {
    SysInvitation, SysMember, SysOauthApplication, SysOrganization, SysSsoProvider, SysTeam, SysTeamMember, SysUser,
} from '@objectstack/platform-objects/identity';
import { ADMIN_FULL_ACCESS_CAPABILITIES } from '@objectstack/spec/identity';

import { HttpDispatcher } from './http-dispatcher.js';
import type { HttpProtocolContext } from './http-dispatcher.js';
import { actionPermissionError } from './action-execution.js';

const OBJECT = 'sys_user';
const ADMIN_CAPS: string[] = [...(ADMIN_FULL_ACCESS_CAPABILITIES.systemPermissions ?? [])];

function boot() {
    const request = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200, headers: [['content-type', 'application/json']],
    }));
    const server = { getRawApp: () => ({ request }) };
    const served: Record<string, any> = { [OBJECT]: SysUser };
    const ql: any = {
        executeAction: vi.fn(async () => ({ ran: 'script' })),
        listRegisteredActions: () => [],
        getSchema: (name: string) => served[name],
        registry: { getObject: (name: string) => served[name], getItem: () => undefined },
        // [#40212] `u_admin` is served too: `set_user_manager`'s `managerId`
        // param names it, and the door reads a reference param's id as the caller.
        find: vi.fn(async (_object: string, q: any) =>
            q?.where?.id === 'u_target' ? [{ id: 'u_target', email: 'target@example.test', banned: false, source: 'local' }]
            : q?.where?.id === 'u_admin' ? [{ id: 'u_admin' }] : []),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
        isActionEnabled: () => true,
    };
    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => Object.values(served)),
        getObject: vi.fn(async (name?: string) => (name ? served[name] : undefined)),
    };
    const resolve = (n: string) =>
        n === 'objectql' || n === 'data' ? ql
        : n === 'metadata' ? metadata
        : n === 'http.server' || n === 'http-server' ? server
        : null;
    const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
    return { dispatcher: new HttpDispatcher(kernel) as any, request };
}

/** A signed-in human holding `caps`, over a session cookie. */
const CTX = (userId: string, caps: string[]): HttpProtocolContext => ({
    request: {
        headers: {
            host: 'app.example.test',
            'x-forwarded-proto': 'https',
            cookie: 'better-auth.session_token=abc',
            'content-type': 'application/json',
        },
    },
    environmentId: 'platform',
    executionContext: { userId, tenantId: 'org_1', permissions: [], systemPermissions: caps, principalKind: 'human' },
} as unknown as HttpProtocolContext);

const MEMBER = () => CTX('u_member', []);
const ADMIN = () => CTX('u_admin', ADMIN_CAPS);

async function listedNames(ctx: HttpProtocolContext): Promise<string[]> {
    const { dispatcher } = boot();
    const listed: any[] = await dispatcher.buildMcpBridge(ctx).listActions();
    return listed.filter((a) => a.objectName === OBJECT).map((a) => a.name);
}

async function refusalOf(p: Promise<unknown>): Promise<any> {
    try {
        await p;
    } catch (e) {
        return e;
    }
    throw new Error('expected a refusal, the call ran');
}

const PINNED = ['ban_user', 'set_user_manager'] as const;

/** The params each pinned action declares, so a refusal is the gate's and not the param contract's. */
const PARAMS: Record<(typeof PINNED)[number], Record<string, unknown>> = {
    ban_user: { banReason: 'spam' },
    set_user_manager: { managerId: 'u_admin' },
};

describe('[#30771] the declaration: the platform-admin actions on sys_user declare their gate', () => {
    it('ban_user and set_user_manager declare a capability the rung carries (positive control for every block below)', () => {
        for (const name of PINNED) {
            const action = (SysUser as any).actions.find((a: any) => a.name === name);
            expect(action, name).toBeDefined();
            expect(action.requiredPermissions, name).toEqual(['manage_users']);
            expect(ADMIN_CAPS).toContain('manage_users');
        }
    });
});

describe('[#30771] MCP list_actions lists only what the caller can run', () => {
    it('a plain member is not listed ban_user or set_user_manager', async () => {
        const names = await listedNames(MEMBER());
        // Control: the listing is live for this caller (an ungated identity action is still there).
        expect(names.length).toBeGreaterThan(0);
        for (const name of PINNED) expect(names, name).not.toContain(name);
    });

    it('a platform admin (the capabilities the rung carries) is listed both', async () => {
        const names = await listedNames(ADMIN());
        for (const name of PINNED) expect(names, name).toContain(name);
    });
});

describe('[#30771] a hidden action is still refused when called', () => {
    for (const name of PINNED) {
        it(`REST POST /actions/sys_user/${name}: the member is refused 403 at the door, nothing forwarded; the admin is forwarded`, async () => {
            const member = boot();
            const refused = await member.dispatcher.handleActions(`/${OBJECT}/${name}`, 'POST', { recordId: 'u_target', params: PARAMS[name] }, MEMBER());
            expect(refused?.response?.status).toBe(403);
            expect(String(refused?.response?.body?.error?.message)).toContain('requires capability [manage_users]');
            expect(member.request).not.toHaveBeenCalled();

            const admin = boot();
            await admin.dispatcher.handleActions(`/${OBJECT}/${name}`, 'POST', { recordId: 'u_target', params: PARAMS[name] }, ADMIN());
            // The door no longer answers for the admin: the target judges the rung, as before.
            expect(admin.request).toHaveBeenCalledTimes(1);
        });

        it(`MCP run_action ${name}: the member is refused with the same gate, nothing forwarded`, async () => {
            const { dispatcher, request } = boot();
            const err = await refusalOf(dispatcher.buildMcpBridge(MEMBER()).runAction(name, {
                objectName: OBJECT, recordId: 'u_target', params: PARAMS[name],
            }));
            expect(String(err?.message)).toContain('requires capability [manage_users]');
            // The REST door's status and its standard code (ADR-0112).
            expect(err).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
            expect(request).not.toHaveBeenCalled();
        });
    }
});

describe('sys_user.remove_user_manager: the clear reaches the endpoint as `managerId: null`', () => {
    // The endpoint clears the link on `managerId: null` and refuses an ABSENT
    // key, so the null has to survive the door's body assembly: the declared
    // `bodyExtra` is merged last, after the row id. Driven over the real
    // declaration; the target is faked so the forwarded body can be read.
    const forwardOf = (request: ReturnType<typeof boot>['request']) =>
        (request.mock.calls as unknown as Array<[string, RequestInit]>)[0]!;

    it('the admin\'s click is forwarded to set-user-manager with the row id and the key present and null', async () => {
        const { dispatcher, request } = boot();
        const res = await dispatcher.handleActions(`/${OBJECT}/remove_user_manager`, 'POST', { recordId: 'u_target', params: {} }, ADMIN());
        expect(res?.response?.status).toBe(200);
        expect(request).toHaveBeenCalledTimes(1);
        const [url, init] = forwardOf(request);
        expect(new URL(url).pathname).toBe('/api/v1/auth/admin/set-user-manager');
        expect(String(init.method).toUpperCase()).toBe('POST');
        const body = JSON.parse(String(init.body));
        expect(body.userId).toBe('u_target');
        expect(Object.prototype.hasOwnProperty.call(body, 'managerId')).toBe(true);
        expect(body.managerId).toBeNull();
    });

    it('a plain member is refused 403 at the door with the set action\'s gate, nothing forwarded', async () => {
        const { dispatcher, request } = boot();
        const refused = await dispatcher.handleActions(`/${OBJECT}/remove_user_manager`, 'POST', { recordId: 'u_target', params: {} }, MEMBER());
        expect(refused?.response?.status).toBe(403);
        // The ADR-0112 envelope code, the one the MCP twin above pins for this gate.
        expect(refused?.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(String(refused?.response?.body?.error?.message)).toContain('requires capability [manage_users]');
        expect(request).not.toHaveBeenCalled();
    });
});

describe('[#30771] capabilityRefusal: why the scoped MCP pre-screen finds an action missing', () => {
    it('answers the gate\'s refusal for an exposed action the member cannot run — the one run_action throws by name', async () => {
        const { dispatcher, request } = boot();
        const bridge = dispatcher.buildMcpBridge(MEMBER());
        for (const name of PINNED) {
            const refusal = await bridge.capabilityRefusal(name, OBJECT);
            expect(refusal, name).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
            const thrown = await refusalOf(bridge.runAction(name, { recordId: 'u_target', params: PARAMS[name] }));
            expect(refusal.message, name).toBe(thrown.message);
        }
        expect(request).not.toHaveBeenCalled();
    });

    it('answers nothing for the admin, for an action not exposed to AI, and for one not declared there', async () => {
        const { dispatcher } = boot();
        expect(await dispatcher.buildMcpBridge(ADMIN()).capabilityRefusal('ban_user', OBJECT)).toBeUndefined();
        const member = dispatcher.buildMcpBridge(MEMBER());
        // CONTROL: `impersonate_user` declares a gate but no `ai` block, so its
        // absence from the listing is exposure, and the tool keeps the
        // system-object sentence for it.
        const impersonate = (SysUser as any).actions.find((a: any) => a.name === 'impersonate_user');
        expect(impersonate.requiredPermissions).toEqual(['manage_users']);
        expect(impersonate.ai?.exposed).not.toBe(true);
        expect(await member.capabilityRefusal('impersonate_user', OBJECT)).toBeUndefined();
        expect(await member.capabilityRefusal('no_such_action', OBJECT)).toBeUndefined();
    });
});

describe('[#30771] the listing and the run doors read one declaration', () => {
    it('for every sys_user action and both callers, list_actions omits it exactly when the shared gate refuses it', async () => {
        const deps: any = {};
        for (const [who, ctx] of [['member', MEMBER()], ['admin', ADMIN()]] as const) {
            const names = new Set(await listedNames(ctx));
            for (const action of (SysUser as any).actions as any[]) {
                const gated = actionPermissionError(deps, action, (ctx as any).executionContext, OBJECT) !== null;
                if (gated) expect(names.has(action.name), `${who}: ${action.name} is gated but listed`).toBe(false);
            }
            // Every listed action passes the gate that the REST door runs first.
            for (const name of names) {
                const action = (SysUser as any).actions.find((a: any) => a.name === name);
                expect(actionPermissionError(deps, action, (ctx as any).executionContext, OBJECT), `${who}: ${name}`).toBeNull();
            }
        }
    });
});

// [ruling record 6812625052, letter E: list and mark, do not hide] An identity
// action whose target is an organization endpoint the caller's membership role
// does not reach stays listed, marked `unavailable` with the code `run_action`
// answers for it; nothing is hidden and neither run door reads the mark.
//
// Driven over the REAL identity declarations through the production
// `McpActionBridge`, with the forward target faked as the organization
// endpoints answer a refused role (measured on a booted showcase: 403
// `PERMISSION_DENIED` and the endpoint's own sentence).
describe('[ruling E] list_actions marks an organization action the caller\'s membership role does not reach', () => {
    const IDENTITY: Record<string, any> = {
        sys_user: SysUser, sys_member: SysMember, sys_invitation: SysInvitation, sys_organization: SysOrganization,
        sys_team: SysTeam, sys_team_member: SysTeamMember, sys_sso_provider: SysSsoProvider,
        sys_oauth_application: SysOauthApplication,
    };
    /** Set A: owner and admin reach these endpoints. */
    const SET_A = [
        'sys_member.remove_member', 'sys_invitation.cancel_invitation', 'sys_organization.rename_organization',
        'sys_organization.update_organization', 'sys_team.create_team', 'sys_team.update_team', 'sys_team.remove_team',
        'sys_team.add_team_member', 'sys_team_member.add_team_member', 'sys_team_member.remove_team_member',
    ];
    /** Set B: `/organization/invite-member`, which delegated_admin reaches too. */
    const SET_B = [
        'sys_user.invite_user', 'sys_member.invite_user', 'sys_invitation.invite_user', 'sys_organization.invite_user',
        'sys_invitation.resend_invitation',
    ];
    /** Sets C and D: judged on record ownership and on the tenancy posture, which no reach row names. */
    const SET_CD = [
        'sys_sso_provider.delete_sso_provider', 'sys_oauth_application.delete_oauth_application',
        'sys_organization.create_organization',
    ];
    const REFUSED_SENTENCE = 'You are not allowed to do this in this organization';

    function bootIdentity(refuseForward: boolean) {
        const request = vi.fn(async () => (refuseForward
            ? new Response(JSON.stringify({ success: false, error: { code: 'PERMISSION_DENIED', message: REFUSED_SENTENCE } }), {
                status: 403, headers: [['content-type', 'application/json']],
            })
            : new Response(JSON.stringify({ success: true, data: { ok: true } }), {
                status: 200, headers: [['content-type', 'application/json']],
            })));
        const server = { getRawApp: () => ({ request }) };
        const row = { id: 'rec_1', organization_id: 'org_1', organizationId: 'org_1', team_id: 'team_1', user_id: 'u_target', email: 'invitee@example.test', role: 'member' };
        const ql: any = {
            executeAction: vi.fn(async () => ({ ran: 'script' })),
            listRegisteredActions: () => [],
            getSchema: (name: string) => IDENTITY[name],
            registry: { getObject: (name: string) => IDENTITY[name], getItem: () => undefined },
            // [#40212] Answers the id asked for: a reference param's id (`teamId: 'x'`)
            // is read as the caller at the door, like the subject row.
            find: vi.fn(async (_object: string, q: any) => [{ ...row, ...(typeof q?.where?.id === 'string' ? { id: q.where.id } : {}) }]),
            insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
            isActionEnabled: () => true,
        };
        const metadata: any = {
            load: vi.fn(async () => null),
            loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
            loadMany: vi.fn(async () => []),
            listObjects: vi.fn(async () => Object.values(IDENTITY)),
            getObject: vi.fn(async (name?: string) => (name ? IDENTITY[name] : undefined)),
        };
        const resolve = (n: string) =>
            n === 'objectql' || n === 'data' ? ql
            : n === 'metadata' ? metadata
            : n === 'http.server' || n === 'http-server' ? server
            : null;
        const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
        return { dispatcher: new HttpDispatcher(kernel) as any, request };
    }

    /** A signed-in human holding `positions` in org_1, over a session cookie. */
    const PERSON = (userId: string, positions: string[], extra: Record<string, unknown> = {}): HttpProtocolContext => ({
        request: {
            headers: {
                host: 'app.example.test', 'x-forwarded-proto': 'https',
                cookie: 'better-auth.session_token=abc', 'content-type': 'application/json',
            },
        },
        environmentId: 'platform',
        executionContext: {
            userId, tenantId: 'org_1', positions, permissions: [], systemPermissions: [], principalKind: 'human', ...extra,
        },
    } as unknown as HttpProtocolContext);
    const MEMBER_P = () => PERSON('u_member', ['org_member', 'everyone']);
    const OWNER_P = () => PERSON('u_owner', ['org_owner', 'everyone']);
    const ADMIN_P = () => PERSON('u_admin', ['org_admin', 'everyone']);
    const DELEGATED_ADMIN_P = () => PERSON('u_delegate', ['delegated_admin', 'org_member', 'everyone']);

    const keyOf = (a: any) => `${a.objectName}.${a.name}`;
    async function listed(ctx: HttpProtocolContext): Promise<Record<string, any>> {
        const { dispatcher } = bootIdentity(false);
        const rows: any[] = await dispatcher.buildMcpBridge(ctx).listActions();
        return Object.fromEntries(rows.map((a) => [keyOf(a), a]));
    }
    const declarationOf = (key: string): any => {
        const [object, name] = key.split('.');
        const found = (IDENTITY[object!]?.actions ?? []).find((a: any) => a?.name === name);
        if (!found) throw new Error(`${object} no longer declares '${name}' — the fixture moved`);
        return found;
    };
    /** The declared params a call needs, so a refusal is the endpoint's and not the param contract's. */
    const paramsFor = (key: string): Record<string, unknown> => {
        const out: Record<string, unknown> = {};
        for (const p of (declarationOf(key).params ?? []) as any[]) {
            if (!p?.required) continue;
            const name = String(p.name ?? p.field);
            out[name] = name === 'email' ? 'invitee@example.test' : name === 'role' ? 'member' : 'x';
        }
        return out;
    };

    it('premise: every pinned action is exposed to AI, `api`-typed, and declares no capability gate', () => {
        for (const key of [...SET_A, ...SET_B, ...SET_CD]) {
            const action = declarationOf(key);
            expect(action.ai?.exposed, key).toBe(true);
            expect(action.type, key).toBe('api');
            expect(action.requiredPermissions ?? [], key).toEqual([]);
        }
    });

    it('a plain member is listed every set-A and set-B action, each marked with the code run_action answers', async () => {
        const rows = await listed(MEMBER_P());
        for (const key of [...SET_A, ...SET_B]) {
            expect(rows[key], `${key} is listed`).toBeDefined();
            expect(rows[key].unavailable, key).toMatchObject({ code: 'PERMISSION_DENIED' });
            expect(rows[key].unavailable.reason, key).toContain(`Action '${rows[key].name}' on '${rows[key].objectName}' needs an organization `);
        }
        for (const key of SET_A) expect(rows[key].unavailable.reason, key).toContain('needs an organization owner or admin:');
        for (const key of SET_B) {
            expect(rows[key].unavailable.reason, key).toContain('needs an organization owner, admin or delegated admin:');
            expect(rows[key].unavailable.reason, key).toContain('(/organization/invite-member)');
        }
    });

    it('owner and admin get no mark; delegated_admin gets none on the invite actions and keeps it on set A', async () => {
        for (const [who, ctx] of [['owner', OWNER_P()], ['admin', ADMIN_P()]] as const) {
            const rows = await listed(ctx);
            for (const key of [...SET_A, ...SET_B]) {
                expect(rows[key], `${who}: ${key}`).toBeDefined();
                expect(rows[key].unavailable, `${who}: ${key}`).toBeUndefined();
            }
        }
        const delegated = await listed(DELEGATED_ADMIN_P());
        for (const key of SET_B) expect(delegated[key]?.unavailable, `delegated_admin: ${key}`).toBeUndefined();
        for (const key of SET_A) expect(delegated[key]?.unavailable, `delegated_admin: ${key}`).toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it('CONTROL: the set-C and set-D actions are listed unmarked, for the member too', async () => {
        for (const ctx of [MEMBER_P(), ADMIN_P()]) {
            const rows = await listed(ctx);
            for (const key of SET_CD) {
                expect(rows[key], key).toBeDefined();
                expect(rows[key].unavailable, key).toBeUndefined();
            }
        }
    });

    it('CONTROL: a delegated agent and the system context are left unmarked: their envelope carries no grade of their own', async () => {
        const agent = PERSON('u_member', [], { principalKind: 'agent', onBehalfOf: { userId: 'u_member', principalKind: 'human' } });
        const system = PERSON('u_member', [], { isSystem: true });
        for (const ctx of [agent, system]) {
            const rows = await listed(ctx);
            for (const key of [...SET_A, ...SET_B]) expect(rows[key]?.unavailable, key).toBeUndefined();
        }
    });

    // Green before the mark existed too: the mark changes no run. [#33690] An
    // action declaring `ai.requiresConfirmation: true` never runs on the MCP
    // caller's own `confirm: true`: with no pending-confirmation service it is
    // refused before anything is forwarded, for the admin as for the member.
    it('CONTROL: run_action is unchanged: the member\'s call is forwarded and refused by the endpoint (the marked code); the admin\'s is forwarded and served', async () => {
        const gated = [...SET_A, ...SET_B].filter((key) => declarationOf(key).ai?.requiresConfirmation === true);
        for (const key of gated) {
            const [objectName, name] = key.split('.');
            for (const [who, ctx] of [['member', MEMBER_P()], ['admin', ADMIN_P()]] as const) {
                const boot = bootIdentity(who === 'member');
                const thrown = await refusalOf(boot.dispatcher.buildMcpBridge(ctx).runAction(name!, {
                    objectName, recordId: 'rec_1', params: paramsFor(key), confirm: true,
                }));
                expect(thrown, `${who}: ${key}`).toMatchObject({
                    code: 'ACTION_CONFIRMATION_REQUIRED', status: 428, details: { reason: 'no_confirmation_service' },
                });
                expect(boot.request, `${who}: ${key}`).not.toHaveBeenCalled();
            }
        }
        for (const key of [...SET_A, ...SET_B].filter((k) => !gated.includes(k))) {
            const [objectName, name] = key.split('.');
            const member = bootIdentity(true);
            const thrown = await refusalOf(member.dispatcher.buildMcpBridge(MEMBER_P()).runAction(name!, {
                objectName, recordId: 'rec_1', params: paramsFor(key), confirm: true,
            }));
            // The endpoint answered, so the door forwarded: no gate of its own refused the member.
            expect(member.request, `${key}: ${String(thrown?.message)}`).toHaveBeenCalledTimes(1);
            expect(thrown, key).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
            expect(String(thrown?.message), key).toBe(REFUSED_SENTENCE);

            const admin = bootIdentity(false);
            await expect(admin.dispatcher.buildMcpBridge(ADMIN_P()).runAction(name!, {
                objectName, recordId: 'rec_1', params: paramsFor(key), confirm: true,
            }), key).resolves.toMatchObject({ ok: true });
            expect(admin.request, key).toHaveBeenCalledTimes(1);
        }
    });
});
