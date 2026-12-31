// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Runs the script a flow's `script` step carries (`config.body`, #47329) in the
 * QuickJS sandbox — the flow half of `body-runner.ts`.
 *
 * ## What the script receives
 *
 * `ctx.input`, the values of the step's `inputs`; `ctx.timezone` and
 * `ctx.currency`, as every body has them; `ctx.log` and `ctx.crypto`, each
 * behind its capability. No `ctx.api`, mail or activity: the step computes and
 * returns a value, and the other steps of the flow read and write. The spec
 * refuses a grant of anything else, and none is wired here either, so a stored
 * body that names one still reaches nothing.
 */

import { FLOW_SCRIPT_CAPABILITIES, flowScriptCapabilityRefusal } from '@objectstack/spec/automation';
import type { FlowScriptCall, FlowScriptRunner } from '@objectstack/spec/contracts';

import { bodyLocalization, buildBodyLogSurface, type FactoryOptions } from './body-runner.js';
import { bodyErrorPositionFields } from './body-error-position.js';
import type { ScriptContext, ScriptRunner } from './script-runner.js';

const ungrantable = (capability: string): string | undefined =>
  (FLOW_SCRIPT_CAPABILITIES as readonly string[]).includes(capability) ? undefined : flowScriptCapabilityRefusal(capability);

export function flowScriptRunnerFactory(
  runner: ScriptRunner,
  opts: FactoryOptions,
  { runsAuthoredScripts }: { runsAuthoredScripts: boolean },
): FlowScriptRunner {
  return {
    runsAuthoredScripts,
    async run(call: FlowScriptCall): Promise<unknown> {
      const origin = { kind: 'flow', name: `${call.flow}/${call.nodeId}`, ungrantable } as const;
      const context = {
        timezone: call.timezone,
        ...(call.userId ? { userId: call.userId } : { isSystem: true }),
      };
      const sandboxCtx: ScriptContext = {
        input: call.input,
        log: buildBodyLogSurface(opts, origin),
        crypto: globalThis.crypto,
        ...(await bodyLocalization(opts, context, call.organizationId)),
      };
      try {
        opts.logger?.debug?.('[BodyRunner] flow script fired', { appId: opts.appId, flow: call.flow, node: call.nodeId });
        const { value } = await runner.runScript(call.body, sandboxCtx, { origin });
        return value;
      } catch (err: any) {
        opts.logger?.error?.('[BodyRunner] sandboxed flow script threw', err, {
          appId: opts.appId,
          flow: call.flow,
          node: call.nodeId,
          ...bodyErrorPositionFields(err, origin, call.body.source),
        });
        throw err;
      }
    },
  };
}
