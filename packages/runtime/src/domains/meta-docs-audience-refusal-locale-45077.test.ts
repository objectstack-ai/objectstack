// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45077] The runtime dispatcher's half of the pin in
 * `packages/rest/src/meta-docs-audience-refusal-locale-45077.test.ts`: the
 * same refusals, on the other transport, in the language of the request.
 *
 * Both transports ask one gate and one catalog, so the wording cannot differ;
 * what each owns is how the request's language reaches the gate. The guest
 * context this transport hands an anonymous reader carries no locale, so the
 * sign-in rows are the ones that would read English were it read from there.
 */

import { describe, it, expect } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { HttpDispatcher } from '../http-dispatcher.js';

const spine = (include: string) => [{ key: 'all', label: 'Documentation', include }];
const STORE: Record<string, any[]> = {
    book: [
        { name: 'finance_manual', label: 'Finance', audience: { permissionSet: 'finance_team' }, _packageId: 'crm', groups: spine('finance_*') },
        { name: 'setup_manual', label: 'Setup', audience: { systemPermission: 'setup.access' }, _packageId: 'crm', groups: spine('setup_*') },
        { name: 'odd_manual', label: 'Odd', audience: { team: 'ops' }, _packageId: 'crm', groups: spine('odd_*') },
        { name: 'shared_by_set', label: 'Shared', audience: { permissionSet: 'finance_team' }, _packageId: 'crm', groups: spine('shared_*') },
        { name: 'shared_by_capability', label: 'Shared', audience: { systemPermission: 'setup.access' }, _packageId: 'crm', groups: spine('shared_*') },
    ],
    doc: ['finance_close', 'setup_overview', 'shared_guide']
        .map((name) => ({ name, label: name, content: `BODY OF ${name}`, _packageId: 'crm' })),
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');
const find = (type: unknown, name: unknown): any => (STORE[singular(type)] ?? []).find((i) => i.name === name);

const GUEST = { isSystem: false, systemPermissions: [] };
const MEMBER = { userId: 'u1', isSystem: false, systemPermissions: ['api.read'] };

/** `notHeldBy`: the by-name read refuses as the protocol does for a package that holds no such doc. */
async function read(
    context: Record<string, unknown>,
    path: string,
    headers: Record<string, string>,
    opts: { query?: Record<string, string>; notHeldBy?: string } = {},
) {
    const services: Record<string, unknown> = {
        protocol: {
            getMetaTypes: async () => ({ types: Object.keys(STORE) }),
            getMetaItems: async ({ type }: any) => clone(STORE[singular(type)] ?? []),
            getMetaItem: async ({ type, name, packageId }: any) => {
                if (opts.notHeldBy !== undefined && packageId === opts.notHeldBy) {
                    throw Object.assign(new Error(`"${name}" is held by crm`), {
                        status: 409, code: 'RESOURCE_CONFLICT',
                        refusal: { status: 'refused', reason: 'not-held-by-qualifier', candidates: [{ kind: 'package', packageId: 'crm' }] },
                    });
                }
                const found = find(type, name);
                return { type: singular(type), name, item: found ? clone(found) : undefined };
            },
        },
        security: { resolvePermissionSetNames: async () => ['member_default'] },
    };
    const getService = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService }, getService, getServiceAsync: async (n: string) => getService(n) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => clone(context);
    const res = await dispatcher.dispatch('GET', path, undefined, opts.query ?? {}, { request: { headers } } as any);
    const { status, body } = res.response!;
    return { status, code: body?.error?.code, message: body?.error?.message };
}

const KINDS = [
    { kind: 'sign-in', context: GUEST, status: 401, code: 'UNAUTHENTICATED', key: 'docs_sign_in_required', book: 'finance_manual', doc: 'finance_close' },
    { kind: 'permission set', context: MEMBER, status: 403, code: 'PERMISSION_DENIED', key: 'docs_permission_set_required', book: 'finance_manual', doc: 'finance_close' },
    { kind: 'capability', context: MEMBER, status: 403, code: 'PERMISSION_DENIED', key: 'docs_capability_required', book: 'setup_manual', doc: 'setup_overview' },
    { kind: 'either', context: MEMBER, status: 403, code: 'PERMISSION_DENIED', key: 'docs_permission_set_or_capability_required', book: 'odd_manual', doc: 'shared_guide' },
] as const;

describe('[#45077] the dispatcher words a refused manual in the language of the request', () => {
    for (const { kind, context, status, code, key, book, doc } of KINDS) {
        for (const path of [`/meta/book/${book}`, `/meta/book/${book}/tree`, `/meta/doc/${doc}`]) {
            it(`${kind}, GET ${path}: Chinese for zh-CN, English without a language`, async () => {
                expect(await read(context, path, { 'accept-language': 'zh-CN,zh;q=0.9' }))
                    .toEqual({ status, code, message: BUILTIN_OPERATION_MESSAGES['zh-CN'][key] });
                expect(await read(context, path, {}))
                    .toEqual({ status, code, message: BUILTIN_OPERATION_MESSAGES.en[key] });
            });
        }
    }

    it('an anonymous read naming a package that holds no such doc: the same sentence, before any holder is named', async () => {
        const answer = await read(GUEST, '/meta/doc/finance_close', { 'accept-language': 'zh-CN' }, { query: { package: 'hr' }, notHeldBy: 'hr' });
        expect(answer).toEqual({ status: 401, code: 'UNAUTHENTICATED', message: BUILTIN_OPERATION_MESSAGES['zh-CN'].docs_sign_in_required });
    });
});
