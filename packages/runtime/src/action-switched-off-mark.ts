// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42847] The mark MCP `list_actions` puts on a packaged action an
 * administrator turned off: the code and the sentence `run_action` refuses it
 * with (`disabledActionRefusal`, `409 ACTION_DISABLED`).
 *
 * ⛔ It never asks the engine for the sentence. `ObjectQL.describeDisabledAction`
 * also writes the log line that says the action was refused, because the run
 * doors ask for it exactly when they refuse. A listing refuses nothing, so
 * asking there logged a refusal for every switched-off action on every listing.
 *
 * The sentence is still the one producer's (`describeTurnedOffPackagedItem`).
 * What is judged here is which of its two forms applies: Studio has no switch
 * for an action of a kernel package. The engine judges the package its ledger
 * row names, and this the package that declares the listed action. A test
 * holds the two sentences equal, on the engine itself.
 */

import { READ_ONLY_PACKAGE_SCOPES } from '@objectstack/metadata-protocol';
import { describeTurnedOffPackagedItem } from '@objectstack/types';
import { ACTION_DISABLED_CODE } from './action-execution.js';

/** The mark, or `undefined` when the action is on, or the engine keeps no switch. */
export function switchedOffActionMark(
    engine: any,
    action: { name?: unknown } | undefined,
    packageId: string | undefined,
): { code: typeof ACTION_DISABLED_CODE; message: string } | undefined {
    const name = action?.name;
    if (typeof name !== 'string' || name === '') return undefined;
    if (typeof engine?.isActionEnabled !== 'function' || engine.isActionEnabled(name) !== false) return undefined;
    const scope = packageId === undefined ? undefined : engine.registry?.getPackage?.(packageId)?.manifest?.scope;
    const platform = typeof scope === 'string' && READ_ONLY_PACKAGE_SCOPES.includes(scope);
    return { code: ACTION_DISABLED_CODE, message: describeTurnedOffPackagedItem('action', { platform }) };
}
