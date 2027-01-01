// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ScriptBody } from '../data/hook-body.zod';

/** One run of the script a flow's `script` step carries in `config.body`. */
export interface FlowScriptCall {
  /** The name of the flow, and the id of the step in it. Both name the script in the log and in an error. */
  readonly flow: string;
  readonly nodeId: string;
  readonly body: ScriptBody;
  /** The step's `inputs`, evaluated: the script reads them as `ctx.input`. */
  readonly input: Readonly<Record<string, unknown>>;
  /** The person, the organization and the time zone of the run, where it has them. */
  readonly userId?: string;
  readonly organizationId?: string;
  readonly timezone?: string;
}

/**
 * Runs the script a flow's `script` step carries, in a sandbox, and answers
 * the value it returns. A script that throws, or that runs out of time, rejects.
 *
 * The runtime registers one as the kernel service {@link FLOW_SCRIPT_RUNNER_SERVICE},
 * and the automation service asks for it at each step.
 */
export interface FlowScriptRunner {
  /**
   * `false` where the operator switched off the scripts that were written in the
   * environment (`OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1`). The caller then runs only
   * the scripts of flows that an installed app's own code ships.
   */
  readonly runsAuthoredScripts: boolean;
  run(call: FlowScriptCall): Promise<unknown>;
}

/** The name of the kernel service that holds the {@link FlowScriptRunner}. */
export const FLOW_SCRIPT_RUNNER_SERVICE = 'flow-script-runner';
