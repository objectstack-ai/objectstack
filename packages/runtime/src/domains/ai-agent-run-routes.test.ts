// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40905 — what this repository's door answers for a customer agent's run
 * routes, `POST /ai/agents/:agentName/run` and `GET /ai/agents/:agentName/runs`
 * (ADR-0164 D4; contract `@objectstack/spec` `api/ai-agent-run.zod.ts`).
 *
 * The routes are cloud's (cloud#5687, cloud#5688). This repository adds no
 * branch for them: the `/ai/**` door already answers every path the same way,
 * and these pins hold the answers the Studio test panel reads.
 *
 *   - open edition (no AI service): 501 NOT_IMPLEMENTED with the remedy
 *     sentence for a signed-in caller, so the panel can say in words that
 *     nothing here will run the agent (ADR-0078). `GET .../runs` is NOT served
 *     the `GET /ai/agents` empty-list courtesy: an empty run list would read as
 *     "never run" on an edition where it cannot run;
 *   - an anonymous caller: 401 UNAUTHENTICATED, ahead of the 501;
 *   - an AI service whose route table predates the routes: 404
 *     ROUTE_NOT_FOUND, which the panel reads the same way as 501;
 *   - an AI service that registers the routes: the request reaches the handler
 *     with the path's agent name and the signed-in caller, the subject of the
 *     run (ADR-0164 D5).
 */

import { describe, it, expect } from 'vitest';
import { serviceUnavailableMessage } from '@objectstack/spec/system';
import { handleAIRequest } from './ai.js';
import { apiErrorResponse } from '../error-envelope.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

const AI_REMEDY = serviceUnavailableMessage('ai');

const anon = () => ({ request: { headers: {} } }) as unknown as HttpProtocolContext;
const authed = () => ({
    request: { headers: {} },
    executionContext: { userId: 'usr_1', isSystem: false, positions: [], permissions: [], systemPermissions: [] },
}) as unknown as HttpProtocolContext;

type Route = { method: string; path: string; auth?: boolean; handler: (req: any) => Promise<any> };

function makeDeps(opts: { aiService?: any; routes?: Route[] } = {}): DomainHandlerDeps {
    return {
        resolveService: (async (_ctx: HttpProtocolContext, name: string) =>
            (name === 'ai' ? opts.aiService : undefined)) as any,
        getRegisteredAiRoutes: () => opts.routes,
        isRequestKernelReady: () => true,
        success: (data: any) => ({ status: 200, body: { success: true, data } }),
        error: (message: string, httpStatus = 500, details?: any) =>
            apiErrorResponse({ message, httpStatus, details }),
        routeNotFound: (route: string) => apiErrorResponse({
            code: 'ROUTE_NOT_FOUND', message: `Route Not Found: ${route}`, httpStatus: 404,
        }),
        getObjectQL: () => undefined,
    } as unknown as DomainHandlerDeps;
}

const RUN: [string, string] = ['/ai/agents/ticket_summarizer/run', 'POST'];
const RUNS: [string, string] = ['/ai/agents/ticket_summarizer/runs', 'GET'];

/** A serveable AI service: what `isServiceServeable` admits. */
const serveable = { chat: async () => ({}) };

describe('#40905 — the run routes on an open-edition boot', () => {
    it('answers a signed-in caller 501 NOT_IMPLEMENTED with the remedy sentence, on both routes', async () => {
        for (const [path, method] of [RUN, RUNS]) {
            const result: any = await handleAIRequest(makeDeps(), path, method, { recordId: 'T-1', dryRun: true }, {}, authed());
            expect(result.handled, path).toBe(true);
            expect(result.response.status, path).toBe(501);
            expect(result.response.body.success, path).toBe(false);
            expect(result.response.body.error.code, path).toBe('NOT_IMPLEMENTED');
            expect(result.response.body.error.message, path).toBe(AI_REMEDY);
        }
    });

    it('does not serve the runs list the agent-list courtesy: no empty list where nothing can run', async () => {
        const result: any = await handleAIRequest(makeDeps(), RUNS[0], RUNS[1], {}, {}, authed());
        expect(result.response.status).toBe(501);
        expect(result.response.body.data).toBeUndefined();
    });

    it('answers an anonymous caller 401 UNAUTHENTICATED ahead of the 501', async () => {
        for (const [path, method] of [RUN, RUNS]) {
            const result: any = await handleAIRequest(makeDeps(), path, method, {}, {}, anon());
            expect(result.response.status, path).toBe(401);
            expect(result.response.body.error.code, path).toBe('UNAUTHENTICATED');
            expect(JSON.stringify(result.response.body), path).not.toContain(AI_REMEDY);
        }
    });
});

describe('#40905 — the run routes behind an AI service', () => {
    it('answers 404 ROUTE_NOT_FOUND when the service predates the routes', async () => {
        const routes: Route[] = [{ method: 'POST', path: '/api/v1/ai/agents/:agentName/chat', handler: async () => ({ status: 200, body: {} }) }];
        for (const [path, method] of [RUN, RUNS]) {
            const result: any = await handleAIRequest(makeDeps({ aiService: serveable, routes }), path, method, {}, {}, authed());
            expect(result.response.status, path).toBe(404);
            expect(result.response.body.error.code, path).toBe('ROUTE_NOT_FOUND');
        }
    });

    it('hands a registered route the agent name and the signed-in caller', async () => {
        const seen: any[] = [];
        const routes: Route[] = [
            { method: 'POST', path: '/api/v1/ai/agents/:agentName/run', handler: async (req) => { seen.push(req); return { status: 200, body: { success: true } }; } },
            { method: 'GET', path: '/api/v1/ai/agents/:agentName/runs', handler: async (req) => { seen.push(req); return { status: 200, body: { success: true } }; } },
        ];
        const deps = makeDeps({ aiService: serveable, routes });
        const ran: any = await handleAIRequest(deps, RUN[0], RUN[1], { recordId: 'T-1', dryRun: true }, {}, authed());
        const listed: any = await handleAIRequest(deps, RUNS[0], RUNS[1], {}, { limit: '20' }, authed());
        expect(ran.response.status).toBe(200);
        expect(listed.response.status).toBe(200);
        expect(seen).toHaveLength(2);
        expect(seen[0].params).toEqual({ agentName: 'ticket_summarizer' });
        expect(seen[0].body).toEqual({ recordId: 'T-1', dryRun: true });
        expect(seen[0].user?.id).toBe('usr_1');
        expect(seen[1].params).toEqual({ agentName: 'ticket_summarizer' });
        expect(seen[1].query).toEqual({ limit: '20' });
    });
});
