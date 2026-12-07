// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3] A `runAs: 'user'` run whose acting user is an AI service
 * account carries `principalKind: 'agent'` onto every data operation it makes,
 * so the security plugin evaluates the run as the agent principal it is —
 * the agent ceiling, no member baseline — whether run setup resolved the
 * account's grants (a record-change trigger hands it only a `userId`) or a
 * door forwarded them with the kind. A person's run carries no kind (CONTROL),
 * and a decision that moves the run to a decider drops the trigger user's
 * kind with the rest of their facts.
 */

import { describe, it, expect, vi } from 'vitest';

import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';

import { resolveDecisionSegmentContext, seedRunGrants } from './run-resume.js';
import { resolveRunDataContext, runOnBehalfOf, runPerformedBy, runPrincipalKind } from './runtime-identity.js';

const host = (grants: Record<string, unknown>) => ({
    userGrantsResolver: vi.fn(async () => grants as any),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as any,
});

const ACCOUNT_GRANTS = { positions: ['org_member'], permissions: ['lead_reader'], org_user_ids: ['u_bot'], posture: 'MEMBER', principalKind: 'agent' };
const DECIDER_GRANTS = { positions: ['org_member'], permissions: ['dan_set'], org_user_ids: ['u_dan'], posture: 'MEMBER' };
const PERSON_GRANTS = { positions: ['org_member', 'everyone'], permissions: ['lead_reader'], org_user_ids: ['u_mia'], posture: 'MEMBER' };

describe('[ADR-0151 D3] an AI service account\'s run is an agent principal on every write', () => {
    it('run setup seeds the kind from the resolver, and every data operation carries it', async () => {
        const run: any = { userId: 'u_bot', tenantId: 'org_1', runAs: 'user' };
        await seedRunGrants.call(host(ACCOUNT_GRANTS), 'lead_triage', run, 'triggering');
        expect(run.principalKind).toBe('agent');
        expect(runPrincipalKind(run)).toBe('agent');
        expect(resolveRunDataContext(run)).toMatchObject({ userId: 'u_bot', principalKind: 'agent', permissions: ['lead_reader'] });
    });

    it('a door-forwarded kind beside forwarded grants is kept: setup does not re-resolve them', async () => {
        const run: any = { userId: 'u_bot', tenantId: 'org_1', runAs: 'user', positions: ['org_member'], permissions: ['lead_reader'], principalKind: 'agent', email: 'b@x.invalid' };
        const h = host(ACCOUNT_GRANTS);
        await seedRunGrants.call(h, 'lead_triage', run, 'triggering');
        expect(resolveRunDataContext(run)).toMatchObject({ principalKind: 'agent' });
    });

    it('a kind forwarded WITHOUT grants is not kept on its own: it is re-seeded only by the resolution', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', principalKind: 'agent' };
        await seedRunGrants.call(host(PERSON_GRANTS), 'lead_triage', run, 'triggering');
        expect(run.principalKind).toBeUndefined();
        expect('principalKind' in (resolveRunDataContext(run) as object)).toBe(false);
    });

    it('CONTROL: a person\'s run carries no kind', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'user' };
        await seedRunGrants.call(host(PERSON_GRANTS), 'lead_triage', run, 'triggering');
        expect(run.principalKind).toBeUndefined();
        expect('principalKind' in (resolveRunDataContext(run) as object)).toBe(false);
    });

    it('only the literal agent kind is read', () => {
        for (const value of ['human', 'AGENT', '', undefined, 1]) {
            expect(runPrincipalKind({ principalKind: value } as any)).toBeUndefined();
        }
    });
});

/**
 * [ADR-0151 Non-goals; ruling record 6812617393, letter C] Elevation is not a
 * change of kind. An AI service account a door admitted to start a
 * `runAs: 'system'` flow stays an agent on every data operation the elevated
 * run makes, so a hook reading its session (ADR-0151 D5) can tell an
 * agent-started elevated run from a person's. Run setup resolves no grants
 * for a system run, so the kind the launch door forwarded is the one kept.
 */
describe('[ADR-0151 Non-goals] an elevated run an AI service account started carries its kind', () => {
    it('the door-forwarded kind survives run setup and rides every data operation, beside isSystem', async () => {
        const h = host(ACCOUNT_GRANTS);
        const run: any = { userId: 'u_bot', tenantId: 'org_1', runAs: 'system', principalKind: 'agent' };

        await seedRunGrants.call(h, 'bank_verify', run, 'triggering');

        expect(run.principalKind).toBe('agent');
        expect(resolveRunDataContext(run)).toMatchObject({ isSystem: true, userId: 'u_bot', principalKind: 'agent' });
        // Elevation reads no grants: run setup asks the account's membership set
        // and rung for the organization wall, and takes nothing else from it.
        expect(h.userGrantsResolver).toHaveBeenCalledTimes(1);
        expect(run.permissions).toBeUndefined();
    });

    it('the kind is the door\'s, never one setup looks up: an elevated run handed only a user carries none', async () => {
        const h = host(ACCOUNT_GRANTS);
        const run: any = { userId: 'u_bot', tenantId: 'org_1', runAs: 'system' };

        await seedRunGrants.call(h, 'bank_verify', run, 'triggering');

        expect(run.principalKind).toBeUndefined();
        expect('principalKind' in (resolveRunDataContext(run) as object)).toBe(false);
        // The resolver is asked for the membership set and rung only: the kind it
        // answers is never taken.
        expect(h.userGrantsResolver).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: a person\'s elevated run carries no kind', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'system' };

        await seedRunGrants.call(host(PERSON_GRANTS), 'bank_verify', run, 'triggering');

        const facts = resolveRunDataContext(run);
        expect(facts).toMatchObject({ isSystem: true, userId: 'u_mia' });
        expect('principalKind' in (facts as object)).toBe(false);
    });

    it('CONTROL: only the literal agent kind is carried onto an elevated run\'s operations', () => {
        for (const value of ['human', 'AGENT', '', 1]) {
            const facts = resolveRunDataContext({ userId: 'u_mia', tenantId: 'org_1', runAs: 'system', principalKind: value } as any);
            expect('principalKind' in (facts as object)).toBe(false);
        }
    });
});

/**
 * [ADR-0090 D10] A run an OAuth-delegated agent started runs as that
 * delegation: the agent kind, the delegator and the agent's scope ceiling,
 * on both arms. Run setup never resolves the person's own grants in the
 * ceiling's place, and a decision that moves the run to a decider drops the
 * delegation with the rest of the trigger's facts. The AI service account's
 * run (above) carries no delegation.
 */
describe('[ADR-0090 D10] a run a delegated agent started at a launch door carries the delegation on every write', () => {
    const DELEGATION = { principalKind: 'agent', onBehalfOf: { userId: 'u_mia', principalKind: 'human' } };

    it('a door-forwarded ceiling is kept, and every operation carries the kind and the delegator', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', positions: [], permissions: ['mcp_agent_data_read'], ...DELEGATION };
        await seedRunGrants.call(host(PERSON_GRANTS), 'lead_triage', run, 'triggering');
        expect(resolveRunDataContext(run)).toMatchObject({
            isSystem: false, userId: 'u_mia', positions: [], permissions: ['mcp_agent_data_read'], ...DELEGATION, org_user_ids: ['u_mia'],
        });
    });

    it('a delegation with no ceiling runs on an empty one: the person\'s grants are never seeded in its place', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', onBehalfOf: { userId: 'u_mia' } };
        await seedRunGrants.call(host(PERSON_GRANTS), 'lead_triage', run, 'triggering');
        expect(resolveRunDataContext(run)).toMatchObject({ positions: [], permissions: [], ...DELEGATION });
        expect(run.posture).toBeUndefined();
    });

    it('a delegation is an agent whatever kind the context names', () => {
        expect(runPrincipalKind({ onBehalfOf: { userId: 'u_mia' } } as any)).toBe('agent');
        expect(runOnBehalfOf({ onBehalfOf: { userId: 'u_mia', principalKind: 'agent' } } as any)).toEqual({ userId: 'u_mia', principalKind: 'human' });
        for (const onBehalfOf of [undefined, null, {}, { userId: '' }, { userId: 1 }]) {
            expect(runOnBehalfOf({ onBehalfOf } as any)).toBeUndefined();
        }
    });

    it('an elevated run carries the delegation and the ceiling, so a hook its writes fire is bounded as the agent is', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'system', positions: [], permissions: ['mcp_agent_restricted'], ...DELEGATION };
        await seedRunGrants.call(host(PERSON_GRANTS), 'bank_verify', run, 'triggering');
        expect(resolveRunDataContext(run)).toMatchObject({ isSystem: true, userId: 'u_mia', positions: [], permissions: ['mcp_agent_restricted'], ...DELEGATION });
    });

    it('a decision that moves the run to a decider drops the delegation: the decider acts for themselves', async () => {
        const run: any = { flowName: 'lead_triage', context: { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', positions: [], permissions: ['mcp_agent_data_write'], ...DELEGATION } };
        const h: any = { seedRunGrants: (flow: string, ctx: any, whose: any) => seedRunGrants.call(host(DECIDER_GRANTS), flow, ctx, whose), tenantCurrencyResolver: undefined };
        const segment: any = await resolveDecisionSegmentContext.call(h, run, { resumedBy: 'u_dan', [RESUME_AUTHORITY_SERVICE]: true } as any);
        expect(segment.userId).toBe('u_dan');
        expect(segment.onBehalfOf).toBeUndefined();
        expect(segment.principalKind).toBeUndefined();
        expect(segment.permissions).toEqual(['dan_set']);
    });

    it('CONTROL: an AI service account\'s run carries no delegation', async () => {
        const run: any = { userId: 'u_bot', tenantId: 'org_1', runAs: 'user' };
        await seedRunGrants.call(host(ACCOUNT_GRANTS), 'lead_triage', run, 'triggering');
        expect('onBehalfOf' in (resolveRunDataContext(run) as object)).toBe(false);
    });
});


describe('[ADR-0090 D10] a decision a delegated agent makes moves the run to a segment bounded as that delegation', () => {
    const CEILING = ['mcp_agent_data_write'];
    const BY_AGENT = { onBehalfOf: { userId: 'u_dan' }, performedBy: { clientId: 'client_dan' }, permissions: CEILING };
    const decide = async (context: Record<string, unknown>, signal: Record<string, unknown>, grants: Record<string, unknown> = DECIDER_GRANTS) => {
        const resolver = host(grants);
        const h: any = { seedRunGrants: (flow: string, ctx: any, whose: any) => seedRunGrants.call(resolver, flow, ctx, whose), tenantCurrencyResolver: undefined };
        const segment: any = await resolveDecisionSegmentContext.call(h, { flowName: 'leave', context } as any, { [RESUME_AUTHORITY_SERVICE]: true, ...signal } as any);
        return { segment, resolver };
    };
    const MIA_RUN = { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', positions: ['org_member'], permissions: ['lead_reader'], posture: 'MEMBER', email: 'm@x.invalid', org_user_ids: ['u_mia'] };

    it('the agent\'s decision runs the segment on the ceiling, as the agent for the decider, never on the decider\'s own grants', async () => {
        const { segment } = await decide(MIA_RUN, { resumedBy: 'u_dan', ...BY_AGENT });
        expect(segment).toMatchObject({ userId: 'u_dan', principalKind: 'agent', onBehalfOf: { userId: 'u_dan' }, performedBy: { clientId: 'client_dan' }, positions: [], permissions: CEILING });
        expect(segment.posture).toBeUndefined();
        expect(resolveRunDataContext(segment)).toMatchObject({ isSystem: false, userId: 'u_dan', principalKind: 'agent', onBehalfOf: { userId: 'u_dan' }, positions: [], permissions: CEILING });
        // The decider's peers and email are still the delegator's, as the agent's own request carries them.
        expect(segment.org_user_ids).toEqual(['u_dan']);
    });

    it('the agent\'s decision on a run its own person started is bounded too', async () => {
        const { segment } = await decide({ ...MIA_RUN }, { resumedBy: 'u_mia', ...BY_AGENT, onBehalfOf: { userId: 'u_mia' } });
        expect(segment).toMatchObject({ userId: 'u_mia', principalKind: 'agent', onBehalfOf: { userId: 'u_mia' }, positions: [], permissions: CEILING });
        expect(segment.posture).toBeUndefined();
    });

    it('a delegation that names no ceiling runs the segment on an empty one', async () => {
        const { segment } = await decide(MIA_RUN, { resumedBy: 'u_dan', onBehalfOf: { userId: 'u_dan' } });
        expect(segment).toMatchObject({ principalKind: 'agent', positions: [], permissions: [] });
        expect(segment.performedBy).toBeUndefined();
    });

    it('fails closed: a delegation whose delegator is not the decider runs the decider\'s segment on an empty ceiling, never on either person\'s grants', async () => {
        const { segment } = await decide(MIA_RUN, { resumedBy: 'u_dan', ...BY_AGENT, onBehalfOf: { userId: 'u_mia' } });
        expect(segment).toMatchObject({ userId: 'u_dan', principalKind: 'agent', onBehalfOf: { userId: 'u_dan' }, positions: [], permissions: [] });
        expect(segment.performedBy).toBeUndefined();
        expect(segment.posture).toBeUndefined();
    });

    it('an elevated run keeps its elevation, and carries the delegation and the ceiling for the hooks its writes fire', async () => {
        const { segment } = await decide({ ...MIA_RUN, runAs: 'system' }, { resumedBy: 'u_dan', ...BY_AGENT });
        expect(resolveRunDataContext(segment)).toMatchObject({ isSystem: true, userId: 'u_dan', principalKind: 'agent', onBehalfOf: { userId: 'u_dan' }, positions: [], permissions: CEILING });
    });

    it('CONTROL: a decision the person makes herself keeps her own grants', async () => {
        const { segment } = await decide(MIA_RUN, { resumedBy: 'u_dan' });
        expect(segment).toMatchObject({ userId: 'u_dan', permissions: ['dan_set'] });
        expect(segment.onBehalfOf).toBeUndefined();
        expect(segment.principalKind).toBeUndefined();
        const same = await decide(MIA_RUN, { resumedBy: 'u_mia' });
        expect(same.segment).toBe(MIA_RUN);
    });

    it('CONTROL: an AI service account\'s decision runs on the account\'s own grants, as the agent it is, with no delegation', async () => {
        const { segment } = await decide(MIA_RUN, { resumedBy: 'u_bot' }, ACCOUNT_GRANTS);
        expect(segment).toMatchObject({ userId: 'u_bot', principalKind: 'agent', permissions: ['lead_reader'] });
        expect(segment.onBehalfOf).toBeUndefined();
    });

    it('CONTROL: a delegation with no decider, or without the service marker, changes nothing', async () => {
        const sla = await decide(MIA_RUN, { ...BY_AGENT });
        expect(sla.segment).toBe(MIA_RUN);
        const h: any = { seedRunGrants: vi.fn(), tenantCurrencyResolver: undefined };
        const body = await resolveDecisionSegmentContext.call(h, { flowName: 'leave', context: MIA_RUN } as any, { resumedBy: 'u_dan', ...BY_AGENT } as any);
        expect(body).toBe(MIA_RUN);
    });
});

/**
 * [ADR-0090 D10 rule 4] A write a delegated run makes names the agent beside
 * the person, as the agent's own write does: every data operation carries the
 * agent's OAuth client as `performedBy`, the `ExecutionContext` shape the /mcp
 * OAuth door stamps on the agent's own request, which ObjectQL copies onto the
 * write's provenance for the audit writer. Only beside the delegation: a
 * person's run and an AI service account's run name no performer.
 */
describe('[ADR-0090 D10 rule 4] a delegated run names the agent\'s client as the performer of every write', () => {
    const DELEGATED = { principalKind: 'agent', onBehalfOf: { userId: 'u_mia', principalKind: 'human' }, performedBy: { clientId: 'client_mia' } };
    const CEILING = ['mcp_agent_data_write'];

    it('a runAs:user run carries the agent\'s client beside the delegator on every operation', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', positions: [], permissions: CEILING, ...DELEGATED };
        await seedRunGrants.call(host(PERSON_GRANTS), 'lead_triage', run, 'triggering');
        expect(resolveRunDataContext(run)).toMatchObject({
            isSystem: false, userId: 'u_mia', onBehalfOf: { userId: 'u_mia' }, performedBy: { clientId: 'client_mia' }, permissions: CEILING,
        });
    });

    it('an elevated run carries it too, beside isSystem and the delegation', async () => {
        const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs: 'system', positions: [], permissions: CEILING, ...DELEGATED };
        await seedRunGrants.call(host(PERSON_GRANTS), 'bank_verify', run, 'triggering');
        expect(resolveRunDataContext(run)).toMatchObject({
            isSystem: true, userId: 'u_mia', onBehalfOf: { userId: 'u_mia' }, performedBy: { clientId: 'client_mia' },
        });
    });

    it('only a non-empty client is carried, and only the client', () => {
        for (const performedBy of [undefined, null, {}, { clientId: '' }, { clientId: 7 }]) {
            const run: any = { userId: 'u_mia', runAs: 'user', ...DELEGATED, performedBy };
            expect('performedBy' in (resolveRunDataContext(run) as object), JSON.stringify(performedBy)).toBe(false);
            expect(runPerformedBy(run)).toBeUndefined();
        }
        const run: any = { userId: 'u_mia', runAs: 'user', ...DELEGATED, performedBy: { clientId: 'client_mia', agentId: 'data_chat' } };
        expect(resolveRunDataContext(run)?.performedBy).toEqual({ clientId: 'client_mia' });
    });

    it('the agent\'s decision names the deciding agent\'s client on the segment\'s writes', async () => {
        const run: any = { flowName: 'leave', context: { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', positions: [], permissions: CEILING, ...DELEGATED } };
        const h: any = { seedRunGrants: (flow: string, ctx: any, whose: any) => seedRunGrants.call(host(DECIDER_GRANTS), flow, ctx, whose), tenantCurrencyResolver: undefined };
        const signal = { resumedBy: 'u_dan', onBehalfOf: { userId: 'u_dan' }, performedBy: { clientId: 'client_dan' }, permissions: CEILING, [RESUME_AUTHORITY_SERVICE]: true };
        const segment: any = await resolveDecisionSegmentContext.call(h, run, signal as any);
        expect(resolveRunDataContext(segment)).toMatchObject({ userId: 'u_dan', onBehalfOf: { userId: 'u_dan' }, performedBy: { clientId: 'client_dan' } });
    });

    it('a decision the person makes herself drops the agent\'s client with the delegation', async () => {
        const run: any = { flowName: 'leave', context: { userId: 'u_mia', tenantId: 'org_1', runAs: 'user', positions: [], permissions: CEILING, ...DELEGATED } };
        const h: any = { seedRunGrants: (flow: string, ctx: any, whose: any) => seedRunGrants.call(host(DECIDER_GRANTS), flow, ctx, whose), tenantCurrencyResolver: undefined };
        const segment: any = await resolveDecisionSegmentContext.call(h, run, { resumedBy: 'u_dan', [RESUME_AUTHORITY_SERVICE]: true } as any);
        expect('performedBy' in (resolveRunDataContext(segment) as object)).toBe(false);
    });

    it('CONTROL: a person\'s run names no performer, even where its context names a client without a delegation', async () => {
        for (const runAs of ['user', 'system'] as const) {
            const run: any = { userId: 'u_mia', tenantId: 'org_1', runAs, performedBy: { clientId: 'client_mia' } };
            await seedRunGrants.call(host(PERSON_GRANTS), 'lead_triage', run, 'triggering');
            expect('performedBy' in (resolveRunDataContext(run) as object), runAs).toBe(false);
        }
    });

    it('CONTROL: an AI service account\'s run names no performer, on either arm', async () => {
        for (const runAs of ['user', 'system'] as const) {
            const run: any = { userId: 'u_bot', tenantId: 'org_1', runAs, ...(runAs === 'system' ? { principalKind: 'agent' } : {}) };
            await seedRunGrants.call(host(ACCOUNT_GRANTS), 'lead_triage', run, 'triggering');
            const ctx: any = resolveRunDataContext(run);
            expect(ctx.principalKind, runAs).toBe('agent');
            expect('performedBy' in ctx, runAs).toBe(false);
        }
    });
});
