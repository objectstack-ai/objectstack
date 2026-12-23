// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the flow lint says about a `screen` field whose `options` do not fit its
 * `type`: one warning per field, refusing nothing.
 *
 * A screen field that lists `options` is drawn as a picker whatever its `type`
 * says, and the picker submits the option's own `value`. The resume then checks
 * that value against the `type` (`validateScreenInputs`, service-automation),
 * so an option the `type` does not admit is refused every time it is picked;
 * when no option fits, the screen cannot be completed. The flow itself parses,
 * saves and publishes.
 *
 * Judged exactly where the resume judges, and nowhere else:
 *
 *  - only the types that are value domains there; every other type accepts any
 *    option;
 *  - not `file`: it is a value domain too, but it draws the upload control and
 *    never the picker, as a `record_link` and a `lookup` draw their own;
 *  - not an empty value (`null`, a blank string), which the resume reads as no
 *    answer;
 *  - not a screen that never asks for its `fields`: an object form
 *    (`objectName`), or `waitForInput: false`.
 *
 * This package cannot import the runtime, so the table below is a second copy
 * of the resume's. `packages/cli/test/flow-screen-option-type-parity.test.ts`
 * holds the two together: it resumes a real run with every type and value kind
 * and compares the answer with this finding.
 *
 * Called by `lintFlowPatterns` (`lint-flow-patterns.ts`) for every graph of a
 * flow, its own and each nested region's.
 */

type AnyRec = Record<string, unknown>;

/** The finding shape `lintFlowPatterns` returns (`FlowLintFinding`), as far as this rule fills it. */
export interface ScreenOptionFinding {
  where: string;
  message: string;
  hint: string;
  rule: string;
  severity: 'warning';
  path?: string;
}

/** A screen field lists an option whose value its `type` refuses on resume. */
export const FLOW_SCREEN_OPTION_TYPE_MISMATCH = 'flow-screen-option-type-mismatch';

/** Each option-drawing `type` the resume holds to one JSON kind. */
const OPTION_VALUE_KIND: ReadonlyMap<unknown, 'number' | 'string'> = new Map<unknown, 'number' | 'string'>([
  ['number', 'number'],
  ['currency', 'number'],
  ['percent', 'number'],
  ['text', 'string'],
  ['textarea', 'string'],
  ['email', 'string'],
  ['url', 'string'],
  ['phone', 'string'],
]);

/** How many option values one message spells out. */
const NAMED_OPTIONS = 5;

const isRecord = (v: unknown): v is AnyRec => v !== null && typeof v === 'object' && !Array.isArray(v);

const isBlank = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

const admits = (kind: 'number' | 'string', value: unknown): boolean =>
  kind === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === 'string';

/** An option's value as the author wrote it: `'low'`, `1`, `true`. */
const spelled = (value: unknown): string =>
  typeof value === 'string' ? `'${value}'` : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** Whether the run stops at this screen to ask for its declared `fields`. */
const asksForFields = (config: AnyRec): boolean =>
  config.waitForInput !== false && !(typeof config.objectName === 'string' && config.objectName.trim() !== '');

/**
 * Scan one graph's `nodes` (`at` names the graph in a finding's `where`).
 * `pathOf` places a node's finding on its document path where the caller knows it.
 */
export function scanScreenOptionTypes(
  at: string,
  nodes: readonly AnyRec[],
  findings: { push(finding: ScreenOptionFinding): unknown },
  pathOf?: (node: AnyRec) => string | undefined,
): void {
  for (const node of nodes) {
    if (node.type !== 'screen' || !isRecord(node.config) || !asksForFields(node.config)) continue;
    const fields = Array.isArray(node.config.fields) ? node.config.fields : [];
    const nodePath = pathOf?.(node);
    fields.forEach((field: unknown, index) => {
      if (!isRecord(field) || !Array.isArray(field.options)) return;
      const kind = OPTION_VALUE_KIND.get(field.type);
      if (!kind) return;
      const values = field.options.filter(isRecord).map((option) => option.value).filter((value) => !isBlank(value));
      const refused = values.filter((value) => !admits(kind, value));
      if (refused.length === 0) return;
      const named = refused.slice(0, NAMED_OPTIONS).map((value) => `\`${spelled(value)}\``).join(', ')
        + (refused.length > NAMED_OPTIONS ? ` and ${refused.length - NAMED_OPTIONS} more` : '');
      const name = typeof field.name === 'string' && field.name ? field.name : `fields[${index}]`;
      findings.push({
        severity: 'warning',
        where: `${at} · node '${String(node.id)}' (screen) · field '${name}'`,
        ...(nodePath ? { path: `${nodePath}.config.fields[${index}].options` } : {}),
        message:
          `screen field '${name}' is \`type: '${String(field.type)}'\`, which takes a ${kind}, but its options submit ` +
          `${named}: a user who picks one is refused, ` +
          (refused.length === values.length
            ? 'and no other option can be picked, so the field cannot be answered.'
            : 'while the other options are accepted.'),
        hint: `Use \`type: 'select'\`, which accepts any option value, or make every option \`value\` a ${kind}.`,
        rule: FLOW_SCREEN_OPTION_TYPE_MISMATCH,
      });
    });
  }
}
