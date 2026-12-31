// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The script a flow's `script` step carries in `config.body` (#47329): it must
 * compile in the wrapper the runtime runs it in, and it may call only what the
 * step may use.
 *
 * ## Compile (`flow-script-body-does-not-compile`)
 *
 * The runtime runs the source in the hook's wrapper, `(async (ctx) => { … })`,
 * so it is judged as a hook's and a job's body is
 * (`validate-hook-body-compiles.ts`, whose module note says how): one
 * expression, one {@link judgeBodyCompile}, the same severity split.
 *
 * ## Capabilities (`flow-script-capability-undeclared`)
 *
 * The calls are read as an action body's are ({@link bodyGatedCalls}). The step
 * computes only, so the remedy differs by token: `log` and `crypto.uuid` can be
 * granted, and for every other one the finding names the flow step that does
 * the work instead. A `capabilities` list that NAMES such a token is refused by
 * the step's own contract (`ScriptConfigSchema`) at every door; this rule finds
 * the call that nobody granted, which would fail at every run.
 *
 * Every step is walked, those inside a loop, a branch or a try included.
 */

import { FLOW_SCRIPT_CAPABILITIES, flowScriptCapabilityRefusal } from '@objectstack/spec/automation';

import { HOOK_BODY_PARAMETERS, hookBodyFunctionExpression } from './action-body-wrapper.js';
import { flowNodeLabel, walkFlowNodes } from './flow-walk.js';
import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';
import { bodyGatedCalls } from './validate-action-body-capabilities.js';
import { bodyCompileHint, bodyCompileMessage, judgeBodyCompile } from './validate-action-body-compiles.js';

export const FLOW_SCRIPT_BODY_DOES_NOT_COMPILE = 'flow-script-body-does-not-compile';
export const FLOW_SCRIPT_CAPABILITY_UNDECLARED = 'flow-script-capability-undeclared';

export interface FlowScriptBodyFinding {
  /** `error`, except a regular-expression pattern refused for a measured dialect gap (`warning`). */
  severity: 'error' | 'warning';
  rule: string;
  /** e.g. `flow "count_days" · node "Compute" › body`. */
  where: string;
  /** e.g. `flows[0].nodes[2].config.body.source`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** Every finding on a `script` step's `body`. Pure `(stack) => Finding[]` (ADR-0019). */
export function validateFlowScriptBodies(stack: AnyRec): FlowScriptBodyFinding[] {
  const findings: FlowScriptBodyFinding[] = [];
  if (!isRec(stack)) return findings;

  recordsOf(subjectCollection(stack, 'flows')).forEach((flow, flowIndex) => {
    const flowName = typeof flow.name === 'string' && flow.name ? flow.name : `#${flowIndex}`;
    walkFlowNodes(flow, `flows[${flowIndex}]`).forEach(({ node, path }, index) => {
      const body = node.type === 'script' && isRec(node.config) ? node.config.body : undefined;
      if (!isRec(body) || body.language !== 'js') return;
      const { source } = body;
      if (typeof source !== 'string' || source.trim() === '') return;
      const where = `flow "${flowName}" · node "${flowNodeLabel(node, index)}" › body`;

      const verdict = judgeBodyCompile(hookBodyFunctionExpression(source), HOOK_BODY_PARAMETERS);
      if (verdict) {
        findings.push({
          severity: verdict.severity,
          rule: FLOW_SCRIPT_BODY_DOES_NOT_COMPILE,
          where,
          path: `${path}.config.body.source`,
          message: bodyCompileMessage(verdict, hookBodyFunctionExpression('…'), 'this step'),
          hint: bodyCompileHint(verdict, {
            redeclared: (parameter) =>
              `\`${parameter}\` is already the parameter of the wrapper: use it as it is (the values of the step's ` +
              '`inputs` are `ctx.input`), or give the local another name, e.g. `const input = ctx.input`',
            other: 'Fix body.source so it compiles as the statements of an async function whose parameter is `ctx`',
          }),
        });
      }

      const granted: readonly unknown[] = Array.isArray(body.capabilities) ? body.capabilities : [];
      for (const { token, calls } of bodyGatedCalls(source, 'action')) {
        if (granted.includes(token)) continue;
        const grantable = (FLOW_SCRIPT_CAPABILITIES as readonly string[]).includes(token);
        findings.push({
          severity: 'error',
          rule: FLOW_SCRIPT_CAPABILITY_UNDECLARED,
          where,
          path: `${path}.config.body.capabilities`,
          message:
            `body calls ${calls.join(', ')} but its capabilities do not grant '${token}', so the sandbox refuses the ` +
            'call every time a run reaches it, and the step fails.',
          hint: grantable ? `Add '${token}' to the step's body.capabilities, or remove the call.` : flowScriptCapabilityRefusal(token),
        });
      }
    });
  });
  return findings;
}
