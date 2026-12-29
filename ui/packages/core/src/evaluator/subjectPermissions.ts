/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The acting subject's effective object permissions and held system
 * capabilities, carried on the subject under a symbol to the one place this
 * repo hands a predicate to the CEL engine (objectui#4421, objectui#13006).
 *
 * The binding lives in `@objectstack/formula` (`subject-permissions.ts`, with
 * the full rationale: why a symbol, why absent is not empty), beside the
 * field-rule predicate evaluator that reads it, moved there with the
 * field-lock verdict (ruling 「5395 A」 on objectstack-ai/cloud#5395). This
 * module re-exports it unchanged; the symbol keys keep their
 * `@object-ui/core:` registry names.
 *
 * `SUBJECT_PERMISSIONS` / `SUBJECT_CAPABILITIES` stay off this package's entry
 * (objectstack#25921: zero consumers) — `evaluator/index.ts` names the four
 * functions only.
 */
export {
  SUBJECT_PERMISSIONS,
  SUBJECT_CAPABILITIES,
  bindSubjectPermissions,
  subjectPermissionsOf,
  bindSubjectCapabilities,
  subjectCapabilitiesOf,
} from '@objectstack/formula';
