// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D5/D9, #44414] What a write says when it ends the bare address of
 * a flow: it brought a second package's flow of the same name, so a caller
 * that names no package is refused from now on, and each flow answers at its
 * namespace address only. The write stands; only the change is said.
 *
 * A door captures the names BEFORE its write goes live
 * ({@link captureFlowBareAddresses}) and asks for the lines AFTER. Both times
 * the question is the registry's own by-name read for a caller with no package
 * (`SchemaRegistry.resolveItem`, over `resolvePackageScopedName`), which the
 * bare doors refuse by, so a line and a refusal cannot disagree: a disabled
 * package holds no name, and the environment's own flow keeps the address.
 * A name that did not answer before, or still answers, says nothing.
 */

import { PackageScopedNameRefusedError, type PackageScopedHolder } from '@objectstack/core';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { resolveFlowTriggerKind } from '@objectstack/spec/automation';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';
import {
    FLOW_BARE_ADDRESS_ENDED, flowAddressList, flowAddressUserMessage, flowAddressUserTextLocale,
} from './protocol-flow-address-advisory.user-text.js';

interface FlowAddressRegistry {
    listItems?(type: string): unknown[];
    resolveItem(type: string, name: string, callerPackageId?: string | null): unknown;
    getPackageScopedItem?(type: string, name: string, packageId: string): unknown;
    getNamespaceAddressOwners?(namespace: string, item?: { readonly type: string; readonly name: string }): string[];
    getPackage?(id: string): { manifest?: { name?: unknown; namespace?: unknown } } | undefined;
    residualOwnerNamespaceOf?(id: string): string | undefined;
}

/** One ended address: the flow's name, and the `advisories` element that says so. */
export interface FlowBareAddressEnded {
    readonly name: string;
    readonly issue: RuntimeAuthoringIssue;
}

export interface FlowBareAddressCapture {
    /** The captured names whose bare address the write ended, once it is live. Never throws. */
    ended(locales: readonly (string | null | undefined)[]): FlowBareAddressEnded[];
}

const NOTHING_ENDED: FlowBareAddressCapture = { ended: () => [] };

/**
 * Capture which of the flow `names` (omitted: every flow served) answer at
 * their bare address before a write goes live. Never throws: a read that fails
 * leaves the line out and is logged, because the write is not at fault.
 */
export function captureFlowBareAddresses(engine: unknown, names?: Iterable<string>): FlowBareAddressCapture {
    const registry = (engine as { registry?: FlowAddressRegistry } | null | undefined)?.registry;
    if (typeof registry?.resolveItem !== 'function') return NOTHING_ENDED;
    const asked = new Set(names ?? quietly('*', () => registry.listItems?.('flow').flatMap((flow) => textOf((flow as { name?: unknown } | null)?.name) ?? [])));
    const before = new Map<string, unknown>();
    for (const name of asked) {
        const flow = quietly(name, () => bareFlow(registry, name));
        if (flow?.item !== undefined) before.set(name, flow.item);
    }
    if (before.size === 0) return NOTHING_ENDED;
    return {
        ended: (locales) => [...before].flatMap(([name, item]) => quietly(name, () => {
            const { refusedFor } = bareFlow(registry, name);
            return refusedFor ? [{ name, issue: endedIssue(registry, name, item, refusedFor, locales) }] : [];
        }) ?? []),
    };
}

/** The bare name as a caller with no package is answered: the flow, nothing, or the holders it is refused for. */
function bareFlow(registry: FlowAddressRegistry, name: string): { item?: unknown; refusedFor?: readonly PackageScopedHolder[] } {
    try {
        return { item: registry.resolveItem('flow', name, null) };
    } catch (error) {
        if (error instanceof PackageScopedNameRefusedError) return { refusedFor: error.refusal.candidates };
        throw error;
    }
}

function quietly<T>(name: string, read: () => T): T | undefined {
    try {
        return read();
    } catch (error) {
        console.warn(`[Protocol] whether the bare address of flow '${name}' still answers could not be read, so nothing says so: ${(error as Error)?.message ?? String(error)}`);
        return undefined;
    }
}

const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/** Is the flow started by posts from outside? The engine's own reading of the trigger a flow asks for. */
const takesOutsideCalls = (flow: unknown): boolean => resolveFlowTriggerKind(flow) === 'api';

/** The address that reaches `packageId`'s flow alone, or `undefined` when none does: no namespace, or one that two holders share. */
function addressOf(registry: FlowAddressRegistry, name: string, packageId: string, holders: readonly string[]): string | undefined {
    const record = registry.getPackage?.(packageId);
    const namespace = textOf(record === undefined ? registry.residualOwnerNamespaceOf?.(packageId) : record.manifest?.namespace);
    if (namespace === undefined) return undefined;
    const reached = registry.getNamespaceAddressOwners?.(namespace, { type: 'flow', name }).filter((id) => holders.includes(id)) ?? [];
    if (reached.length !== 1 || reached[0] !== packageId) return undefined;
    return takesOutsideCalls(registry.getPackageScopedItem?.('flow', name, packageId))
        ? `/api/v1/automation/hooks/${namespace}/${name}/HOOK_ID`
        : `/api/v1/automation/${namespace}/${name}/trigger`;
}

function endedIssue(
    registry: FlowAddressRegistry,
    name: string,
    flow: unknown,
    candidates: readonly PackageScopedHolder[],
    locales: readonly (string | null | undefined)[],
): RuntimeAuthoringIssue {
    const ids = candidates.flatMap((holder) => (holder.kind === 'package' ? [holder.packageId] : []));
    const holders = ids.map((packageId) => ({
        packageId,
        label: textOf(registry.getPackage?.(packageId)?.manifest?.name) ?? packageId,
        address: addressOf(registry, name, packageId, ids),
    }));
    const outside = takesOutsideCalls(flow);
    const locale = flowAddressUserTextLocale(locales);
    const said = holders.map(({ packageId, address }) => `${packageId}: ${address ?? 'none, its package has no namespace of its own'}`).join('; ');
    return {
        rule: FLOW_BARE_ADDRESS_ENDED,
        severity: 'warning',
        where: `flow "${name}"`,
        path: '',
        message: `The bare address of flow '${name}' no longer answers: ${ids.length} packages hold a flow of that name now, and a call that names none of them is refused. `
            + (outside
                ? 'The flow takes calls from outside: a sender that still posts to /api/v1/automation/hooks/'
                    + `${name}/HOOK_ID gets an error and the flow does not run.`
                : `No call from outside starts the flow; a client that calls /api/v1/automation/${name}/trigger gets an error.`),
        hint: `Call each flow at its namespace address. ${said}`,
        userMessage: flowAddressUserMessage(outside, {
            flow: textOf(resolveI18nLabel((flow as { label?: I18nLabel } | undefined)?.label, locale)) ?? name,
            addresses: flowAddressList(holders, locale),
        }, locales),
    };
}
