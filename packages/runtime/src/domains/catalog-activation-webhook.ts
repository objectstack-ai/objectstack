// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0078, ADR-0131 D6] The one thing the activation door asks of a webhook's
 * own text before it switches it ON: that it names a trigger event.
 * `catalog-activation.ts` carries the door; this module carries the refusal.
 *
 * A webhook with no trigger never fires on any path: the dispatcher drops it
 * and only the server log says so. The metadata save door refuses one that is
 * active, so the switch refuses to make one active, by the same rule
 * (`webhook/without-triggers`, {@link checkWebhookCompleteness}) and with the
 * same `422 INVALID_METADATA` and `issues[]` entry. Switching one OFF is never
 * refused: that is how a webhook left on before this rule is put right.
 */

import { checkWebhookCompleteness } from '@objectstack/spec/kernel';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { isWritablePackage } from '@objectstack/metadata-protocol';
import type { HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The declaration the door resolved, at whichever of its three addresses. */
export interface DeclaredWebhookAddress {
    readonly name: string;
    /** The holder's package; absent for the environment's own webhook. */
    readonly packageId?: string;
    /** The declaration itself, as the declared-webhook reader answers it. */
    readonly webhook: unknown;
}

/**
 * The door's refusal to switch on a webhook that names no trigger, or
 * `undefined` for one that names any.
 *
 * Who can add the trigger decides the sentence. A package that is not writable
 * here ({@link isWritablePackage}, the predicate the save door asks) is an app
 * somebody ships, and its webhook cannot be edited in this environment: the fix
 * is a new version of the app. Any other webhook is edited where it was made.
 */
export function refuseTriggerlessWebhookActivation(
    deps: Pick<DomainHandlerDeps, 'error'>,
    engine: unknown,
    { name, packageId, webhook }: DeclaredWebhookAddress,
): HttpDispatcherResult | undefined {
    const findings = checkWebhookCompleteness(webhook);
    if (findings.length === 0) return undefined;
    // The entry the save door answers for the same webhook (`RuntimeAuthoringIssueSchema`).
    const issues = findings.map((f): RuntimeAuthoringIssue => ({
        rule: f.rule,
        path: `webhooks[0].${f.path}`,
        where: `webhook "${name}"`,
        message: f.message,
        hint: f.fix,
        severity: f.severity,
    }));
    const shipped = packageId !== undefined && !isWritablePackage(engine, packageId);
    return {
        handled: true,
        response: deps.error(
            `Webhook '${name}' cannot be switched on: it names no trigger event, so it would never send anything ` +
            `[${findings[0].rule}]. Nothing was changed. ` +
            (shipped
                ? `The trigger is missing in the app that ships the webhook, package '${packageId}', so the fix is a new ` +
                  `version of that app that names one.`
                : `Name an event in the webhook, for example \`${findings[0].fix}\`, then switch it on.`),
            422,
            { code: 'INVALID_METADATA', issues },
        ),
    };
}
