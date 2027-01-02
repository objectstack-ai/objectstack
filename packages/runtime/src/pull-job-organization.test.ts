// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D8] Under a walled tenancy posture a pull job declares the
 * organization it runs in. Pinned here:
 *
 *   - the judge: the pull form only, `isolated` and `group` only, an unusable
 *     value read as none, and an artifact's enabled jobs in one refusal;
 *   - the boot, through `AppPlugin` on the REAL kernel's `kernel:ready`:
 *     `bootstrap()` rejects by name with nothing armed; an organization
 *     declared, `single`, or the switch off boots; and so does a composition
 *     that could arm no pull at all (no job service, or no `automation`
 *     service serving `pullConnectorSource`);
 *   - a `body` or `handler` job with no organization never refuses the boot;
 *   - the boot judges by the kernel's own host-handed policy.
 *
 * The install route and the rehydrate are pinned in
 * `packages/cloud-connection/src/marketplace-install-local-jobs.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin } from '@objectstack/core';
import { SCHEDULED_WORK_ENV, type ScheduledWorkPolicy } from '@objectstack/types';
import { AppPlugin } from './app-plugin.js';
import { noteInstalledPluginId } from './installed-plugin-identity.js';
import {
    collectPullJobsWithoutOrganization,
    judgePullJobOrganization,
    PullJobOrganizationMissingError,
} from './pull-job-organization.js';
// Paid at collection, not inside a case's clock: `AppPlugin` reaches it through a dynamic import.
import '@objectstack/metadata';

const APP_ID = 'com.example.syncapp';
const INTERVAL = { type: 'interval', intervalMs: 60_000 };
const MAPPING = {
    name: 'orders_pull',
    targetObject: 'order',
    fieldMapping: [{ source: 'id', target: 'external_id' }],
    mode: 'upsert',
    upsertKey: ['external_id'],
    connectorSource: { connector: 'orders_api', action: 'request' },
};
const PULL_JOB = { name: 'orders_hourly', schedule: INTERVAL, pull: { mapping: 'orders_pull' } };
const SCOPED_PULL = { ...PULL_JOB, organization: 'org_a' };
const BODY_JOB = {
    name: 'nightly_body',
    schedule: INTERVAL,
    body: { language: 'js', capabilities: ['api.read'], source: "await ctx.api.object('order').find({});" },
};
const HANDLER_JOB = { name: 'nightly_fn', schedule: INTERVAL, handler: 'sweep' };
const bundle = (jobs: unknown[]) => ({
    id: APP_ID, version: '0.1.0', type: 'app', jobs, mappings: [MAPPING], functions: { sweep: async () => undefined },
});

const WALLED = ['isolated', 'group'] as const;
/** The walled postures a deployment can request; the judge above still reads both. */
const BOOTABLE_WALLED = ['isolated'] as const;

describe('judgePullJobOrganization / collectPullJobsWithoutOrganization', () => {
    it.each(WALLED)('%s: a pull job declaring none is refused, naming the job, its mapping and the key', (posture) => {
        const refusal = judgePullJobOrganization(PULL_JOB, posture);
        expect(refusal).toMatchObject({
            reason: 'job_organization_missing', posture, jobs: [{ name: 'orders_hourly', mapping: 'orders_pull' }],
        });
        for (const named of ["'orders_hourly'", "'orders_pull'", `'${posture}'`, '`organization:']) {
            expect(refusal!.message).toContain(named);
        }
    });

    it.each(WALLED)('%s: owes nothing — an organization declared, a body or handler job, a pull that names no mapping', (posture) => {
        for (const job of [SCOPED_PULL, BODY_JOB, HANDLER_JOB, { ...PULL_JOB, pull: {} }]) {
            expect(judgePullJobOrganization(job, posture)).toBeUndefined();
        }
    });

    it('an unusable organization is not a declaration', () => {
        for (const organization of ['', 7, null]) {
            expect(judgePullJobOrganization({ ...PULL_JOB, organization }, 'group')?.reason).toBe('job_organization_missing');
        }
    });

    it('single owes nothing', () => {
        expect(judgePullJobOrganization(PULL_JOB, 'single')).toBeUndefined();
        expect(collectPullJobsWithoutOrganization(bundle([PULL_JOB]), 'single')).toBeUndefined();
    });

    it('an artifact answers one refusal naming every enabled job that owes one — a disabled job is not judged', () => {
        const jobs = [PULL_JOB, SCOPED_PULL, { ...PULL_JOB, name: 'orders_daily' }, { ...PULL_JOB, name: 'orders_off', enabled: false }, BODY_JOB];
        const refusal = collectPullJobsWithoutOrganization(bundle(jobs), 'group');
        expect(refusal?.jobs.map((j) => j.name)).toEqual(['orders_hourly', 'orders_daily']);
        expect(refusal?.message).not.toContain('orders_off');
        expect(collectPullJobsWithoutOrganization(bundle([SCOPED_PULL, BODY_JOB]), 'group')).toBeUndefined();
    });
});

describe('the boot, through AppPlugin on the real kernel', () => {
    let prior: Record<string, string | undefined>;
    beforeEach(() => {
        prior = { [SCHEDULED_WORK_ENV]: process.env[SCHEDULED_WORK_ENV], OS_TENANCY_POSTURE: process.env.OS_TENANCY_POSTURE };
        process.env[SCHEDULED_WORK_ENV] = 'true';
    });
    afterEach(() => {
        for (const [key, value] of Object.entries(prior)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    const PULLS = { pullConnectorSource: vi.fn() };

    /** Boot one app; answers what the job service held when the boot settled, and the boot's refusal if it had one. */
    async function boot(
        jobs: unknown[],
        opts: { job?: boolean; automation?: unknown; policy?: ScheduledWorkPolicy; installedId?: string } = {},
    ) {
        const armed: string[] = [];
        const cancel = vi.fn(async () => undefined);
        const services: Plugin = {
            name: 'test.services',
            version: '1.0.0',
            init: async (ctx) => {
                ctx.registerService('manifest', { register: vi.fn() });
                ctx.registerService('objectql', {});
                if (opts.job !== false) {
                    ctx.registerService('job', { schedule: async (name: string) => { armed.push(name); }, cancel, trigger: async () => undefined });
                }
                const automation = 'automation' in opts ? opts.automation : PULLS;
                if (automation) ctx.registerService('automation', automation);
            },
        };
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true } as never);
        await kernel.use(services);
        const app = new AppPlugin(bundle(jobs), undefined, opts.policy ? { scheduledWorkPolicy: opts.policy } : {});
        if (opts.installedId) noteInstalledPluginId(app, opts.installedId);
        await kernel.use(app);
        let refusal: unknown;
        try {
            await kernel.bootstrap();
        } catch (err) {
            refusal = err;
        }
        if (refusal === undefined) await kernel.shutdown();
        return { armed, cancel, refusal };
    }

    it.each(BOOTABLE_WALLED)('%s, switch on: refused by name, with nothing armed — not even the app\'s other jobs', async (posture) => {
        process.env.OS_TENANCY_POSTURE = posture;
        const { armed, cancel, refusal } = await boot([BODY_JOB, SCOPED_PULL, { ...PULL_JOB, name: 'orders_unscoped' }]);

        expect(refusal).toBeInstanceOf(PullJobOrganizationMissingError);
        expect(refusal).toMatchObject({
            reason: 'job_organization_missing', posture, appId: APP_ID, jobs: [{ name: 'orders_unscoped', mapping: 'orders_pull' }],
        });
        expect((refusal as Error).message).toContain("'orders_unscoped'");
        expect(armed).toEqual([]);
        expect(cancel).not.toHaveBeenCalled();
    });

    it.each(BOOTABLE_WALLED)('%s: with the organization declared it boots, and the job is armed', async (posture) => {
        process.env.OS_TENANCY_POSTURE = posture;
        const { armed, refusal } = await boot([SCOPED_PULL]);
        expect(refusal).toBeUndefined();
        expect(armed).toEqual(['orders_hourly']);
    });

    it('an installed plugin: the refusal also names it by its installed id, and the commands that let the server start', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const { armed, refusal } = await boot([PULL_JOB], { installedId: 'com.acme.installed' });
        expect(refusal).toBeInstanceOf(PullJobOrganizationMissingError);
        expect(refusal).toMatchObject({ reason: 'job_organization_missing', appId: APP_ID, jobs: [{ name: 'orders_hourly' }] });
        const { message } = refusal as Error;
        expect(message).toContain("'orders_hourly'");
        expect(message).toContain('`os plugin uninstall com.acme.installed`');
        expect(message).toContain('`os plugin disable com.acme.installed`');
        expect(armed).toEqual([]);

        const own = await boot([PULL_JOB]);
        expect((own.refusal as Error).message).not.toContain('os plugin');
    });

    it('single: boots, and the undeclared job is armed as before', async () => {
        process.env.OS_TENANCY_POSTURE = 'single';
        const { armed, refusal } = await boot([PULL_JOB]);
        expect(refusal).toBeUndefined();
        expect(armed).toEqual(['orders_hourly']);
    });

    it.each(BOOTABLE_WALLED)('%s, switch off: judges nothing and boots', async (posture) => {
        process.env.OS_TENANCY_POSTURE = posture;
        process.env[SCHEDULED_WORK_ENV] = 'false';
        const { armed, refusal } = await boot([PULL_JOB]);
        expect(refusal).toBeUndefined();
        expect(armed).toEqual([]);
    });

    it('a composition that can arm no pull is not refused: no job service, no automation service, one serving no pull', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        for (const opts of [{ job: false }, { automation: undefined }, { automation: { execute: vi.fn() } }]) {
            const { armed, refusal } = await boot([PULL_JOB], opts);
            expect(refusal, JSON.stringify(Object.keys(opts))).toBeUndefined();
            expect(armed).toEqual([]);
        }
    });

    it('a pull job with a second defect of its own is still refused: its mapping is not declared', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const { refusal } = await boot([{ ...PULL_JOB, pull: { mapping: 'orders_pul' } }]);
        expect(refusal).toMatchObject({ jobs: [{ name: 'orders_hourly', mapping: 'orders_pul' }] });
    });

    it('a body or handler job with no organization never refuses: it is skipped under isolated', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const isolated = await boot([BODY_JOB, HANDLER_JOB]);
        expect(isolated.refusal).toBeUndefined();
        expect(isolated.armed).toEqual([]);
    });

    it('judges by the policy the kernel\'s host handed, in place of the deployment\'s', async () => {
        const walled: ScheduledWorkPolicy = { enabled: true, posture: 'isolated', requiresActingOrganization: true, runOwnership: 'declared' };
        process.env.OS_TENANCY_POSTURE = 'single';
        expect((await boot([PULL_JOB], { policy: walled })).refusal).toBeInstanceOf(PullJobOrganizationMissingError);

        process.env.OS_TENANCY_POSTURE = 'isolated';
        expect((await boot([PULL_JOB], { policy: { ...walled, enabled: false, requiresActingOrganization: false } })).refusal).toBeUndefined();
        expect((await boot([PULL_JOB], { policy: { ...walled, posture: 'single', requiresActingOrganization: false, runOwnership: 'unscoped' } })).refusal).toBeUndefined();
    });
});
