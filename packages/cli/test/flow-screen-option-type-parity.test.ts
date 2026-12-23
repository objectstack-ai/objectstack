// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `flow-screen-option-type-mismatch` says what the resume does.
 *
 * `@objectstack/lint` cannot import the runtime, so its table of the screen
 * field types that refuse a value of the wrong kind
 * (`lint-flow-screen-options.ts`) is a second copy of the one
 * `validateScreenInputs` judges a resume by. Here a real engine pauses at a
 * screen with one option per value kind and resumes with each option, for every
 * type; the finding must name exactly the options the resume refused. A type
 * that joins or leaves the value domains on one side alone turns this red.
 *
 * It lives in this package because `os validate` is where the two meet: the CLI
 * depends on both.
 */

import { describe, expect, it } from 'vitest';
import { lintFlowPatterns } from '@objectstack/lint';
import { AutomationEngine, registerScreenNodes } from '@objectstack/service-automation';
import { SCREEN_FIELD_TYPES } from '@objectstack/spec/automation';

const RULE = 'flow-screen-option-type-mismatch';

/** One option per value kind, as the finding spells it. */
const OPTIONS: ReadonlyArray<readonly [value: unknown, spelled: string]> = [['low', "`'low'`"], [7, '`7`'], [true, '`true`']];

/** The types that draw a control of their own, never the option picker. */
const OWN_CONTROL: ReadonlySet<string> = new Set(['file', 'lookup', 'record_link']);

/** Every type a screen field accepts that draws the option picker once it lists `options`, and no `type` at all. */
const TYPES = [...SCREEN_FIELD_TYPES.filter((type) => !OWN_CONTROL.has(type)), undefined];

/** What the resume must refuse, spelled out so that two sides wrong alike still fail. */
const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(['text', 'textarea', 'email', 'url', 'phone'].map((t) => [t, ['`7`', '`true`']])),
  ...Object.fromEntries(['number', 'currency', 'percent'].map((t) => [t, ["`'low'`", '`true`']])),
};

const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child() { return quiet; } };

const flowOf = (type: string | undefined) => ({
  name: 'intake',
  label: 'Intake',
  type: 'screen',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'ask', type: 'screen', label: 'Ask',
      config: {
        fields: [{
          name: 'level', label: 'Level', required: true,
          ...(type === undefined ? {} : { type }),
          options: OPTIONS.map(([value]) => ({ value, label: String(value) })),
        }],
      },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e0', source: 'start', target: 'ask' }, { id: 'e1', source: 'ask', target: 'end' }],
});

/** The options a resume refuses on a real run paused at the screen, one run per option. */
async function refusedOnResume(type: string | undefined): Promise<string[]> {
  const engine = new AutomationEngine(quiet);
  registerScreenNodes(engine, { logger: quiet, getService: () => undefined } as any);
  engine.registerFlow('intake', flowOf(type) as any);
  const refused: string[] = [];
  for (const [value, spelled] of OPTIONS) {
    const paused: any = await engine.execute('intake', {} as any);
    expect(paused.runId, `${type}: the run pauses at the screen`).toBeTruthy();
    const resumed: any = await engine.resume(paused.runId, { variables: { level: value } } as any);
    if (resumed.success) continue;
    expect(resumed.code).toBe('INVALID_SCREEN_INPUT');
    refused.push(spelled);
  }
  return refused;
}

describe(`${RULE} names exactly the options the resume refuses`, () => {
  it.each(TYPES)('type: %s', async (type) => {
    const refused = await refusedOnResume(type);
    expect(refused).toEqual(EXPECTED[String(type)] ?? []);
    const findings = lintFlowPatterns({ flows: [flowOf(type)] }).filter((f) => f.rule === RULE);
    expect(findings).toHaveLength(refused.length > 0 ? 1 : 0);
    for (const [, spelled] of OPTIONS) {
      expect(findings.some((f) => f.message.includes(spelled)), spelled).toBe(refused.includes(spelled));
    }
  });
});
