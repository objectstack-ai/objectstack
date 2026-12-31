// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx` of the script a flow's `script` step carries: {@link FlowScriptContext}.
 *
 * Type-only: nothing in this module exists at run time.
 */

import type { BodyContext } from '../data/body-context';

/**
 * `ctx` of a script step. The step computes: it reads the values of its
 * `inputs`, and the flow's other steps read and write the records.
 */
export interface FlowScriptContext<Input = Record<string, unknown>> extends Pick<BodyContext, 'log' | 'crypto' | 'timezone' | 'currency'> {
  /** The values of the step's `inputs`. */
  input: Input;
}
