// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48202] The services an installed package requires and this server does not
 * run, said where the package is installed and at each start.
 *
 * ## Why an install does not mount them
 *
 * `os serve` chooses the services from the stack it boots, before the kernel
 * stands; an installed package is registered after that. So a package that
 * declares `requires: ['automation', 'triggers']` on a server started without
 * them is installed, lists its flows, and none of them ever runs.
 *
 * ## Who decides what
 *
 * What a package requires is `stackDeclaredCapabilities` and
 * `stackItemCapabilities`, the two readings a served boot composes. Which
 * plugin provides a service is `CAPABILITY_PROVIDERS` and
 * `CLOUD_TIER_PROVIDER_IDENTITIES`, asked of the plugins the kernel holds.
 * Which edition has it is `classifyRequiredCapability`. ⛔ Nothing of that is
 * listed here. A token nobody here can be asked about is not reported:
 * `auth`, `ui` and `i18n` (the boot decides them by its own flags and says so
 * itself), `hierarchy-security` (mounts nothing), and a word this release does
 * not know.
 *
 * Nothing is refused over this, and nothing is mounted.
 */

import { join } from 'node:path';
import {
    CAPABILITY_PROVIDERS,
    CLOUD_TIER_PROVIDER_IDENTITIES,
    isCloudManaged,
    isControlPlaneDeclined,
    providesCapability,
    stackDeclaredCapabilities,
    stackItemCapabilities,
    type PluginContext,
} from '@objectstack/core';
import { classifyRequiredCapability, type CapabilityEdition } from '@objectstack/spec/kernel';

/** The rule id of the warning. */
export const REQUIRED_CAPABILITY_NOT_RUNNING = 'required-capability-not-running';

/** One service a package requires and this server does not run, and the edition that has it. */
interface MissingCapability {
    capability: string;
    edition: CapabilityEdition;
    /** The edition row's own remark, for a service this edition does not have. */
    note?: string;
}

/** The advisory shape of `advisories`, plus what a client draws without parsing a sentence. */
export interface MissingCapabilityAdvisory {
    rule: typeof REQUIRED_CAPABILITY_NOT_RUNNING;
    severity: 'warning';
    where: string;
    path: 'requires';
    message: string;
    hint: string;
    packageId: string;
    capabilities: Array<{ capability: string; edition: CapabilityEdition }>;
    /** Set where someone else provides the environment: whoever does can turn on each of them, whichever edition has it. */
    hosted?: true;
}

/** The slice of a kernel this reads: its plugin table. `hasPlugin` is `ObjectKernel`'s, `getPlugins` `LiteKernel`'s. */
interface PluginTable {
    hasPlugin?: (name: string) => boolean;
    getPlugins?: () => ReadonlyMap<string, unknown>;
}

/** Does the kernel hold a plugin of one of these identities? `undefined`: it cannot be asked. */
function providerProbe(ctx: PluginContext): ((identities: readonly string[]) => boolean) | undefined {
    let table: PluginTable | undefined;
    try { table = ctx.getKernel?.() as unknown as PluginTable | undefined; } catch { /* no kernel handed over */ }
    if (typeof table?.hasPlugin === 'function') return (identities) => identities.some((name) => table.hasPlugin!(name));
    if (typeof table?.getPlugins === 'function') {
        const plugins = [...table.getPlugins().values()];
        return (identities) => providesCapability(plugins, identities);
    }
    return undefined;
}

/** What `body` (one package body, flat) requires and this server does not run, in the order it is declared. */
async function missingCapabilitiesOf(ctx: PluginContext, body: unknown): Promise<MissingCapability[]> {
    const tokens = new Set([...stackDeclaredCapabilities(body), ...stackItemCapabilities(body)]);
    if (tokens.size === 0) return [];
    const holds = providerProbe(ctx);
    if (!holds) return [];
    const missing: MissingCapability[] = [];
    for (const token of tokens) {
        const identities = ownRow(CAPABILITY_PROVIDERS, token)?.identities ?? ownRow(CLOUD_TIER_PROVIDER_IDENTITIES, token);
        const running = identities !== undefined ? holds(identities)
            // Both ride on the one AI service, and this repository declares no plugin identity of it. Loaded where asked,
            // as the install door loads the same question for a package's agents.
            : token === 'ai' || token === 'ai-studio' ? await (await import('@objectstack/runtime')).deploymentRunsAgents(ctx)
            : true;
        const { provider } = classifyRequiredCapability(token, () => false);
        if (running || !provider) continue;
        missing.push({ capability: token, edition: provider.edition, ...(provider.note ? { note: provider.note } : {}) });
    }
    return missing;
}

function ownRow<T>(table: Readonly<Record<string, T>>, token: string): T | undefined {
    return Object.prototype.hasOwnProperty.call(table, token) ? table[token] : undefined;
}

/** `"a"`, `"a" and "b"`, `"a", "b" and "c"`. */
function listed(names: readonly string[]): string {
    const quoted = names.map((name) => `"${name}"`);
    return quoted.length < 2 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/** What does not work, where the service is one whose absence a user meets first. */
function consequence(names: readonly string[]): string {
    const parts = [
        ...(names.includes('automation')
            ? ['its flows do not run']
            : names.includes('triggers') ? ['its flows do not start by themselves'] : []),
        ...(names.includes('approvals') ? ['its approvals do not start'] : []),
    ];
    return parts.length > 0 ? parts.join(' and ') : 'what needs this does not work';
}

/**
 * How whoever runs the server turns services on.
 *
 * A server started with no app at all boots the stub `os start` keeps at
 * `<home>/dist/objectstack.json` (`ensureEmptyBootStub`, `@objectstack/runtime`),
 * whose own `requires` list is empty: that file is the one place to edit, and
 * every later start reads it, over the same database. Any other server starts
 * from an app that has a `requires` list of its own.
 */
async function howToTurnOn(ctx: PluginContext, names: readonly string[]): Promise<string> {
    if (isCloudManaged()) return 'Whoever provides this environment has to turn this on.';
    const { EMPTY_BOOT_STUB_ID, resolveObjectStackHome } = await import('@objectstack/runtime');
    const noApp = providerProbe(ctx)?.([`plugin.app.${EMPTY_BOOT_STUB_ID}`]) === true;
    // `push` without a transport of its own delivers through the control plane. Where there is none it refuses to start,
    // and a declared service that does not start stops the server: it is never among the names to add there.
    const noPush = names.includes('push') && isControlPlaneDeclined();
    const add = noPush ? names.filter((name) => name !== 'push') : names;
    const way = noApp
        ? `the \`requires\` list in the file ${join(resolveObjectStackHome(), 'dist', 'objectstack.json')} on the server`
        : 'the `requires` list of the app this server starts from (in its objectstack.config.ts, then build that app again)';
    return [
        ...(add.length > 0 ? [`To turn this on, add ${listed(add)} to ${way}, then restart the server.`] : []),
        ...(noPush ? [noApp
            ? '"push" cannot be turned on on this server as it is started: it has no control plane.'
            : '"push" is not turned on by that list alone: this server has no control plane, so the app it starts from has to set up a push transport of its own.'] : []),
    ].join(' ');
}

/**
 * The warnings for one package body: one for what can be turned on here, one
 * for what this edition does not have. None when it lacks nothing.
 */
export async function missingCapabilityAdvisories(
    ctx: PluginContext,
    packageId: string,
    body: unknown,
): Promise<MissingCapabilityAdvisory[]> {
    const missing = await missingCapabilitiesOf(ctx, body);
    if (missing.length === 0) return [];
    const hosted = isCloudManaged() || undefined;
    const advisory = (of: readonly MissingCapability[], message: string, hint: string): MissingCapabilityAdvisory => ({
        rule: REQUIRED_CAPABILITY_NOT_RUNNING,
        severity: 'warning',
        where: `package "${packageId}"`,
        path: 'requires',
        message,
        hint,
        packageId,
        capabilities: of.map(({ capability, edition }) => ({ capability, edition })),
        ...(hosted ? { hosted } : {}),
    });
    // A hosted environment runs the edition that has them all, so nothing is said of an edition there.
    const here = missing.filter((m) => hosted || m.edition === 'open');
    const elsewhere = missing.filter((m) => !hosted && m.edition !== 'open');
    const out: MissingCapabilityAdvisory[] = [];
    if (here.length > 0) {
        const names = here.map((m) => m.capability);
        out.push(advisory(
            here,
            `"${packageId}" requires ${listed(names)}, which this server does not run: ${consequence(names)}.`,
            await howToTurnOn(ctx, names),
        ));
    }
    if (elsewhere.length > 0) {
        const names = elsewhere.map((m) => m.capability);
        const remarks = [...new Set(elsewhere.map((m) => m.note).filter((note): note is string => note !== undefined))];
        out.push(advisory(
            elsewhere,
            `"${packageId}" requires ${listed(names)}, which this edition of ObjectStack does not have`
            + `${remarks.length > 0 ? ` (${remarks.join('; ')})` : ''}: what needs this does not work.`,
            'This cannot be turned on on this server.',
        ));
    }
    return out;
}
