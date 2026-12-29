/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/core - Validators
 *
 * Publishes the @deprecated `ObjectValidationEngine` (#3110). Object-level
 * validation rules are enforcement, and enforcement is single-implementation on
 * the server (`objectql`'s rule-validator); objectui renders the server's
 * rejection rather than predicting it, and pre-submit feedback belongs in a
 * validate-only (dry-run) write. This barrel keeps the API exported for host
 * applications that already depend on it — re-exporting is not wiring, and
 * `validation-engine-stays-unwired.test.ts` enforces that distinction.
 *
 * @module validators
 * @packageDocumentation
 */

export {
  ObjectValidationEngine,
  defaultObjectValidationEngine,
  validateRecord,
  type ObjectValidationContext,
  type ObjectValidationResult,
  type ValidationExpressionEvaluator,
} from './object-validation-engine.js';

// Not part of the deprecated engine: a presentation read of a declared
// `state_machine` transition map and entry point, so a choice control offers
// only the moves (#25933) and initial states (#27763) the server would accept.
// It imports nothing from the engine.
export { stateMachineNextValues, stateMachineInitialValues, isStateMachineField } from './state-machine-next-values.js';
