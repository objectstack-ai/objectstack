// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47682] The one language the HTTP MCP door answers a request in: every
 * label it translates, every manual page it picks and every sentence its tools
 * compose. An MCP client usually names no language (an agent is not a browser),
 * so the door asks who is calling before it takes the app's default.
 *
 * First answer wins:
 *
 *   1. **The request's own**: `Accept-Language`, then `?locale=`
 *      (`metaRequestLocale`, the reading every `/meta` answer takes). `*` names
 *      none.
 *   2. **The caller's saved language**, `sys_user.locale`. On a delegated agent
 *      envelope the user is the person it acts for (ADR-0090 D10).
 *   3. **The organization's language, when somebody SET it**, then the app's
 *      declared `i18n.defaultLocale` (`readOrganizationTextLocale`,
 *      `@objectstack/core`: the one reader that tells a chosen language from
 *      the setting's `en-US` placeholder).
 *
 * ⛔ Not `ExecutionContext.workspaceLocale`: `resolveLocalizationContext`
 * answers the `en-US` placeholder there when nobody chose, and an app whose
 * declared default is `zh-CN` would turn English.
 *
 * The tag is handed on as it was written. Matching it to a bundle (`zh-CN` →
 * `zh-Hans`) is the translator's ladder, ⛔ never a second one here.
 *
 * The answer is a courtesy: a read that fails is logged and the next step
 * answers, never a failed tool call.
 */

import { readOrganizationTextLocale } from '@objectstack/core';
import { metaRequestLocale, type MetaRequestHttp } from '@objectstack/rest';
import { LocaleSchema, SystemObjectName } from '@objectstack/spec/system';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

/** The language of this door's answers, resolved once however many tools ask; `undefined`: nothing names one. */
export type McpDoorLocale = () => Promise<string | undefined>;

/** One reading per request, asked for lazily: a request that serves no text reads nothing. */
export function createMcpDoorLocale(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    http: MetaRequestHttp,
): McpDoorLocale {
    let read: Promise<string | undefined> | undefined;
    return () => (read ??= resolveDoorLocale(deps, context, http));
}

async function resolveDoorLocale(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    http: MetaRequestHttp,
): Promise<string | undefined> {
    const requested = metaRequestLocale(http);
    if (requested) return requested;
    const saved = await savedUserLocale(deps, context);
    if (saved) return saved;

    const service = async (name: string): Promise<unknown> => {
        try {
            return await deps.resolveService(context, name, context.environmentId);
        } catch {
            return undefined;
        }
    };
    const [settings, i18n] = await Promise.all([service('settings'), service('i18n')]);
    try {
        return await readOrganizationTextLocale(
            (name) => (name === 'settings' ? settings : name === 'i18n' ? i18n : undefined),
            context.executionContext?.tenantId,
        );
    } catch (error) {
        warn(deps, "the organization's language could not be read, so the app's default language answers", error);
        return metaRequestLocale(undefined, i18n);
    }
}

/** The request's data engine, or `undefined`: a host without one, or one that cannot be reached, holds no saved language. */
async function dataEngine(deps: DomainHandlerDeps, context: HttpProtocolContext): Promise<any> {
    try {
        return (await deps.getObjectQL(context, context.environmentId))
            ?? (await deps.resolveService(context, 'objectql', context.environmentId));
    } catch {
        return undefined;
    }
}

/**
 * The language the caller saved for themselves, read by their own id under a
 * system context: the identity tables' row wall is not asked about the one
 * column a person may always see of themselves. A host that declares no
 * `sys_user` has nowhere to save one, and a value that is no language tag is no
 * answer.
 */
async function savedUserLocale(deps: DomainHandlerDeps, context: HttpProtocolContext): Promise<string | undefined> {
    const userId = context.executionContext?.userId;
    if (!userId) return undefined;
    const ql = await dataEngine(deps, context);
    if (typeof ql?.find !== 'function' || typeof ql.getSchema !== 'function') return undefined;
    try {
        if (!ql.getSchema(SystemObjectName.USER)) return undefined;
        const rows = await ql.find(SystemObjectName.USER, {
            where: { id: userId },
            fields: ['id', 'locale'],
            limit: 1,
            context: { isSystem: true },
        });
        const stored = Array.isArray(rows) ? rows[0]?.locale : undefined;
        if (typeof stored !== 'string') return undefined;
        const parsed = LocaleSchema.safeParse(stored.trim());
        return parsed.success ? parsed.data : undefined;
    } catch (error) {
        warn(deps, "the caller's saved language could not be read, so the organization's answers", error);
        return undefined;
    }
}

function warn(deps: DomainHandlerDeps, what: string, error: unknown): void {
    (deps.logger ?? console).warn?.(`[MCP] ${what}.`, { error: error instanceof Error ? error.message : String(error) });
}
