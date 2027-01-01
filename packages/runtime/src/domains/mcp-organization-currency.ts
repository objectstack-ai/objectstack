// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveLocalizationContext } from '@objectstack/core';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

/**
 * [#47750] The default currency of this caller's organization, for an amount
 * that has none of its own, as the HTTP MCP bridge answers it to the object
 * tools and the dataset executor: its ISO 4217 code, `null` when the
 * organization has set none, `undefined` when that is not known.
 *
 * The code is the request's `ExecutionContext.currency`, the one the analytics
 * columns carry. Absent there, it may be unset or it may not have been read, so
 * the same reading is asked again (it is memoized) and says which. A read that
 * failed is never answered as "none set".
 *
 * Every signed-in caller is told this currency already
 * (`GET /auth/me/localization`), so no `setup.access` is asked for it.
 */
export async function mcpOrganizationCurrency(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
): Promise<string | null | undefined> {
    const ec = context.executionContext;
    if (ec?.currency) return ec.currency;
    if (!ec?.userId) return undefined;
    const envId = context.environmentId;
    const service = (name: string) => deps.resolveService(context, name, envId).catch(() => undefined);
    const localization = await resolveLocalizationContext({
        ql: (await deps.getObjectQL(context, envId).catch(() => undefined)) ?? await service('objectql'),
        settings: await service('settings'),
        organizationId: ec.tenantId,
        userId: ec.userId,
    });
    return localization.currency ?? (localization.readFailed ? undefined : null);
}
