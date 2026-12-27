// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44709] The mark a flow run's failure carries when what stopped it was a
 * hook that crashed, or that the sandbox stopped.
 *
 * The flow engine hands a run's failure to its caller as one text
 * (`AutomationResult.error`): it names the node, the hook and the JS error, and
 * the run log, the stored run and `$error` keep it. A plain write answers the
 * same crash as "Internal server error", so a door that serves a run's failure
 * to a person has to tell this failure from every other one. ⛔ Never by
 * reading the text.
 *
 * It lives here because the engine that sets it (`service-automation`) and the
 * doors that read it (`runtime`) share this package. It is a symbol key: an
 * object spread carries it along, and JSON does not, so it cannot reach an
 * answer or a stored row.
 */
const HOOK_FAULT: unique symbol = Symbol.for('objectstack.automation.hookFault');

/** What a marked failure holds beside its declared members. */
export interface HookFaultMark {
    readonly [HOOK_FAULT]?: true;
}

/** The mark, to spread onto a node's failure or a run's result. */
export const HOOK_FAULT_MARK: HookFaultMark = Object.freeze<HookFaultMark>({ [HOOK_FAULT]: true });

/** Whether `value` carries {@link HOOK_FAULT_MARK}. */
export function carriesHookFault(value: unknown): boolean {
    return typeof value === 'object' && value !== null && (value as HookFaultMark)[HOOK_FAULT] === true;
}
