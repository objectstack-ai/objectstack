// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47021: on a cloud-managed deployment, the reason a connector has no
 * credential names Setup → Connector Credentials and nothing only the server's
 * operator can do. A self-hosted deployment keeps its wording byte for byte.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel, resetCloudManagedForTesting } from '@objectstack/core';

import { missingCredentialReason } from './connector-credentials.js';
import type { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';

const LIST = 'OS_CONNECTOR_ENV_CREDENTIALS';
const REF = 'BILLING_API_TOKEN';
const SETUP = 'Setup → Integrations & Developer → Connector Credentials';
const DOOR = 'PUT /api/v1/automation/connectors/credential-refs';

const kernels: LiteKernel[] = [];
beforeEach(() => {
    vi.stubEnv(LIST, undefined);
    vi.stubEnv('OS_CLOUD_MANAGED', undefined);
    resetCloudManagedForTesting();
});
afterEach(async () => {
    for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
    vi.unstubAllEnvs();
    resetCloudManagedForTesting();
});

/** The managed switch as the cloud sets it; `NODE_ENV=test` needs no bound control plane. */
const cloudManaged = () => {
    vi.stubEnv('OS_CLOUD_MANAGED', '1');
    resetCloudManagedForTesting();
};

/** The degraded reason of a declared connector whose `ref` nothing answers for, off a booted plugin. */
async function bootedReason(ref: string): Promise<string | undefined> {
    const connector = { name: 'billing', label: 'Billing', type: 'api', provider: 'fake', providerConfig: {}, auth: { type: 'bearer', credentialRef: ref } };
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    kernels.push(kernel);
    kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory', credentialResolver: () => undefined }));
    kernel.use({
        name: 'test.harness',
        type: 'standard' as const,
        version: '1.0.0',
        dependencies: ['com.objectstack.service-automation'],
        async init(ctx: any) {
            ctx.registerService('objectql', { registry: { listItems: (t: string) => (t === 'connector' ? [connector] : []) } });
            ctx.getService('automation').registerConnectorProvider('fake', () => { throw new Error('must not materialize'); });
        },
        async start() {},
    } as never);
    await kernel.bootstrap();
    return (kernel.getService('automation') as AutomationEngine).getConnectorDegradedReason('billing');
}

describe('cloud-managed: the reason names Setup and nothing only an operator can do', () => {
    beforeEach(cloudManaged);

    it.each([
        ['a listable name', REF, `${DOOR}/${REF}`],
        ['a name that cannot be listed', '3SCALE_KEY', `${DOOR}/:ref`],
        ['a name of the platform', 'OS_BILLING', `${DOOR}/:ref`],
        ['a reference that is no variable name', 'BILLING=TOKEN', `${DOOR}/:ref`],
    ])('%s, with and without a wired vault', (_kind, ref, door) => {
        for (const vaultWired of [false, true]) {
            const reason = missingCredentialReason(ref, vaultWired);
            expect(reason).toContain(`Set it under ${SETUP}`);
            expect(reason).toContain(door);
            expect(reason).not.toMatch(/environment variable|server variable|resolver/i);
            expect(reason).not.toContain(LIST);
        }
    });

    it('a listed name reads the same as one that is not', () => {
        const unlisted = missingCredentialReason(REF, true);
        vi.stubEnv(LIST, REF);
        expect(missingCredentialReason(REF, true)).toBe(unlisted);
    });

    it('a booted connector is degraded with that reason', async () => {
        expect(await bootedReason(REF)).toBe(missingCredentialReason(REF, true));
        expect(missingCredentialReason(REF, true)).not.toContain(LIST);
    });
});

/** The wording is the contract here: a self-hosted deployment reads exactly what it read before. */
describe('CONTROL: self-hosted keeps its wording', () => {
    const unset = (ref: string, door: string) => `credential '${ref}' is not set. Set it under ${SETUP} (${DOOR}/${door})`;
    const vault = ", or in the host's credential resolver";

    it('a listable name, not listed', () => {
        const start = `${unset(REF, REF)} or as the environment variable '${REF}', which is not listed: a connector reads only the `
            + `server variables the operator lists, so add ${REF} to ${LIST}`;
        expect(missingCredentialReason(REF, false)).toBe(`${start}; the instance materializes once it is set`);
        expect(missingCredentialReason(REF, true)).toBe(`${start}${vault}; the instance materializes once it is set`);
    });

    it('a listed name', () => {
        vi.stubEnv(LIST, REF);
        const start = `${unset(REF, REF)} or as the environment variable '${REF}'`;
        expect(missingCredentialReason(REF, false)).toBe(`${start}; the instance materializes once it is set, with no restart`);
        expect(missingCredentialReason(REF, true)).toBe(`${start}${vault}; the instance materializes once it is set, with no restart`);
    });

    it('a name that cannot be listed', () => {
        const why = `'3SCALE_KEY' is a name that cannot be listed in ${LIST}, so no connector reads a server variable of that name. To supply `
            + "it from one, give the credential a name of ASCII letters, digits, '_', '-' and '.' that starts with a letter or '_', such as "
            + "'BILLING_API_TOKEN'; the instance materializes once it is set";
        expect(missingCredentialReason('3SCALE_KEY', false)).toBe(`${unset('3SCALE_KEY', ':ref')}. ${why}`);
        expect(missingCredentialReason('3SCALE_KEY', true)).toBe(`${unset('3SCALE_KEY', ':ref')}${vault}. ${why}`);
    });

    it('a name the environment is never read for', () => {
        expect(missingCredentialReason('OS_BILLING', true)).toBe(
            "credential 'OS_BILLING' names a setting of the platform, never a credential of the app. Give the credential a name of its own, "
                + "such as 'BILLING_API_TOKEN', and set its value under that name",
        );
        expect(missingCredentialReason('BILLING=TOKEN', true)).toBe(
            "credential 'BILLING=TOKEN' is not a name an environment variable can have. Give the credential a name of its own, such as "
                + "'BILLING_API_TOKEN', and set its value under that name, or answer this one from a stored credential or the host's "
                + 'credential resolver, where the server has them',
        );
    });
});
