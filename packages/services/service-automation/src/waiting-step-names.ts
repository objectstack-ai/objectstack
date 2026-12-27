// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A step that waits for a resume keeps what the resume sends in `output` under
 * its own id, and a resume may not write where the run already holds a value
 * or where another step keeps its own (`./step-answers.ts`). So a step whose id
 * is also the name of a variable, or the start of another step's id, may refuse
 * a resume its author meant to take, and so may one with a variable declared
 * under its id that has a value before the step is reached. Said once when the flow is registered, at `warn`: the flow loads and
 * runs, and a resume without the colliding key goes on.
 */

import { collectFlowGraphs, type ActionDescriptor, type FlowParsed } from '@objectstack/spec/automation';
import type { Logger } from '@objectstack/spec/contracts';
import { eachVariableKey } from './flow-registration-checks.js';
import { isStepRecordName } from './scope-key-segments.js';

/** Steps that wait for a run they called and hand a resume down to it: they take no `output` of a caller. */
const HANDS_A_RESUME_DOWN: ReadonlySet<string> = new Set(['subflow', 'map']);

/** The names every run of a flow a record change starts holds, declared or not. */
const TRIGGER_NAMES = ['record', 'previous'];

/** The condition that holds once `name` is set: each part is asked for in turn, since a part of what is absent cannot be read. */
const asksWhetherSet = (name: string): string =>
    name.split('.').map((_part, i, parts) => `has(vars.${parts.slice(0, i + 1).join('.')})`).join(' && ');

/** Warn of each declared variable of `flow` whose name is one the engine keeps about a step: a start binds none. */
export function warnStepRecordNames(logger: Pick<Logger, 'warn'>, flowName: string, flow: FlowParsed): void {
    for (const { name } of flow.variables ?? []) {
        if (!isStepRecordName(name)) continue;
        logger.warn(
            `[flow '${flowName}'] variable '${name}' has a \`.$\` in its name, which is the engine's own: a start binds no ` +
                `variable under it, neither a value it is handed nor the default. Give the variable another name.`,
            { variable: name },
        );
    }
}

/** Warn of each step of `flow` that a caller may resume and whose id is taken; a type not registered yet is not judged. */
export function warnWaitingStepNames(
    logger: Pick<Logger, 'warn'>,
    describe: (nodeType: string) => ActionDescriptor | undefined,
    flowName: string,
    flow: FlowParsed,
): void {
    const waiting = flow.nodes.filter((node) => {
        const descriptor = HANDS_A_RESUME_DOWN.has(node.type) ? undefined : describe(node.type);
        return descriptor?.supportsPause === true && descriptor.resumeAuthority === 'any';
    });
    if (waiting.length === 0) return;

    const variables = new Set(TRIGGER_NAMES);
    eachVariableKey(flow, (key, _path, position) => {
        if (position !== 'nodeId' && typeof key === 'string') variables.add(key.trim());
    });
    const steps = collectFlowGraphs(flow).flatMap((graph) => graph.nodes.map((node) => node.id));

    for (const { id } of waiting) {
        const variable = [...variables].find((name) => name === id || (name !== '' && id.startsWith(`${name}.`)));
        const step = steps.find((other) => other.startsWith(`${id}.`) || id.startsWith(`${other}.`));
        if (variable === undefined && step === undefined) {
            const set = flow.variables?.find((declared) => declared.name.startsWith(`${id}.`) && (declared.defaultValue !== undefined || declared.isInput));
            if (set) {
                logger.warn(
                    `[flow '${flowName}'] step '${id}' waits for a resume, and the variable '${set.name}' under its id has a ` +
                        `value before the step is reached: it is declared ${set.defaultValue !== undefined ? 'with a default' : 'as an input'}. ` +
                        `A resume may not write over it. Declare it without one, and let a condition ask whether the answer ` +
                        `is there: \`${asksWhetherSet(set.name)}\`.`,
                    { step: id, variable: set.name },
                );
            }
            continue;
        }
        const taken = variable === undefined
            ? step!.startsWith(`${id}.`) ? `the start of the id of step '${step}'` : `inside the place of step '${step}'`
            : variable === id ? `the name of a variable of this flow` : `inside the variable '${variable}' of this flow`;
        logger.warn(
            `[flow '${flowName}'] step '${id}' waits for a resume, and its id is ${taken}. What a resume sends in ` +
                `\`output\` is kept under the step's id, and is refused where the run or another step keeps a value. Give the ` +
                `step an id that no variable has, and that shares no start with another step's id.`,
            { step: id },
        );
    }
}
