// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153] `POST /automation/_source-trial`: read a connector source once,
 * for a builder who has not saved a mapping yet.
 *
 * Who may is the synced-data gate (`./automation-sync-gate.ts`) with
 * `manage_metadata` beside `setup.write`: a sync asks for the first to be
 * created and the second to be started, and the address asked for here is typed
 * by the caller. The organization is the caller's current one, never a member
 * of the request. What is read, and how little, is the automation service's
 * (`IAutomationService.trialConnectorSource`).
 *
 * A source that was asked is a `200` whatever it answered, and the report says
 * how it went; an error means that it was not asked.
 */

import { ConnectorSourceTrialRequestSchema } from '@objectstack/spec/api';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { METADATA_AUTHORING_CAPABILITY } from '@objectstack/metadata-core';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';
import { VALIDATION_FAILED_STATUS, fieldsFromZodIssues, validationFailure } from '../validation-failure.js';
import { refuseUngrantedSyncAct, syncRefusalResponse } from './automation-sync-gate.js';
import { capabilityUnavailable } from './unavailable.js';

/** The door's literal segment (`NAMESPACE_POSITION_LITERALS.automation`). */
const SOURCE_TRIAL_SEGMENT = '_source-trial';

/** Whether the request addresses this door. */
export function isSourceTrialDoor(parts: readonly string[], method: string): boolean {
    return parts.length === 1 && parts[0] === SOURCE_TRIAL_SEGMENT && method === 'POST';
}

/** The synced-data gate, in this door's words. */
export function refuseUngrantedSourceTrial(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    delegated: string | undefined,
): HttpDispatcherResult | undefined {
    return refuseUngrantedSyncAct(deps, context, delegated, {
        because: 'Testing a source reads another system with its stored credential and shows what it holds, so',
        act: 'Testing a source',
        noOrganization: 'A source is tested in your current organization, and this request has none. Switch to the organization you build the sync in.',
        alsoNeeds: METADATA_AUTHORING_CAPABILITY,
    });
}

/** Serve the door, past {@link refuseUngrantedSourceTrial}. */
export async function respondToSourceTrial(
    deps: DomainHandlerDeps,
    automationService: unknown,
    body: unknown,
    query: unknown,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    const queryRefusal = unknownQueryParamRefusalMessage(query, []);
    if (queryRefusal !== undefined) return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    const parsed = ConnectorSourceTrialRequestSchema.safeParse(body);
    if (!parsed.success) {
        const fields = fieldsFromZodIssues(parsed.error.issues, body);
        const message = `Invalid source test request: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`;
        return { handled: true, response: deps.errorFromThrown(validationFailure(message, fields), VALIDATION_FAILED_STATUS) };
    }
    const service = automationService as Pick<IAutomationService, 'trialConnectorSource'>;
    if (typeof service.trialConnectorSource !== 'function') return capabilityUnavailable(deps, context, 'automation');
    const { package: packageId, ...read } = parsed.data;
    try {
        const report = await service.trialConnectorSource({
            ...read,
            callerPackageId: packageId === ENVIRONMENT_ADDRESS_SEGMENT ? null : packageId,
            // The gate refused a request without either.
            organizationId: context.executionContext!.tenantId!,
            requestedBy: context.executionContext!.userId!,
        });
        return { handled: true, response: deps.success(report) };
    } catch (error) {
        return { handled: true, response: syncRefusalResponse(deps, error) };
    }
}
