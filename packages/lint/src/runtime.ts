// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `@objectstack/lint/runtime` — the NARROW entry. Not the light one (#4463).
 *
 * ## What it is, measured
 *
 * This entry narrows the EXPORT SURFACE. It does not narrow the module graph,
 * and reading it as a weight boundary is a trap that costs a console build to
 * disprove. Measured by walking the static import graph of `src/` from each
 * entry, and by `stat` on this package's own `tsup` output:
 *
 * |            | modules reached        | ESM bundle       | exported names |
 * |------------|------------------------|------------------|----------------|
 * | `.`        | 72                     | 552,936 B        | 263            |
 * | `./runtime`| 71, 70 shared with `.` | 518,583 B (93.8%)| 5              |
 *
 * So: **93.8% of the bytes, 1.9% of the surface.** The one non-barrel module
 * `.` reaches and this entry does not is `lint-startup-registry-verdict.ts`;
 * that single module IS the whole graph delta, and it is not the reason the
 * entry exists. (Re-derive rather than trust these: the numbers move with the
 * rule set, the ratio has not.)
 *
 * The published `.d.ts` is the one place the narrowing shows as bytes —
 * `dist/runtime.d.ts` is a 278 B re-export line against `dist/index.d.ts`'s
 * ~158 KB — because types are erased, and code is not.
 *
 * ## What it does NOT carry
 *
 * `validateCapabilityReferences` is not exported here, and switching to this
 * entry to get a cheaper capability check gets neither half: the rule's code is
 * compiled INTO `dist/runtime.js` (it is a member of the one shared registry),
 * it is only not named on the way out. You pay its bytes and cannot call it.
 * The root entry is where that rule, and the other 257 names, are reachable.
 *
 * ## Why it exists anyway
 *
 * So the kernel boot path can name only the gate functions below, and so a
 * test can prove it named nothing else. `@objectstack/metadata-protocol`'s
 * runtime gate must reach this package through this entry rather than the root
 * barrel, and `authoring-rule-wiring.test.ts` fails if it ever does otherwise.
 * That is an import-discipline boundary, machine-checked: it stops a
 * kernel-path consumer from hand-calling a CLI-only rule, which is the drift
 * #4463 closed. The value is the pin, not the payload.
 *
 * ## What is the PACKAGE's doing, not this entry's
 *
 * Lazy dependency loading. `lazy-deps.test.ts` pins that no `src/` file eagerly
 * imports `typescript` (~9 MB), `sucrase` or `ajv` — so importing `.` loads
 * none of them either, and this entry is not what buys that.
 * `runtime-lazy-deps.test.ts` adds the claim this consumer actually needs: that
 * RUNNING the gate on a real, gated body loads none of them, because the rules
 * #4463 wired to `runtime-publish` (flow / approval / expression / reference)
 * never parse authored source. Both are properties of which rules RUN. Neither
 * is a property of which entry you import — the react/jsx rules' modules are
 * present in this entry's graph, exactly as `runtime-lazy-deps.test.ts` states.
 *
 * The deliberate NON-goal: this is not a second, lighter rule set. It re-exports
 * a filtered view of the ONE registry in `authoring-rules.ts`. If the two ever
 * disagree it is a bug, and `authoring-rule-wiring.test.ts` is what makes them
 * unable to.
 */

export {
  buildRuntimeWriteSnapshots,
  narrowObjectsToPackageClosure,
  resolvePackageClosure,
  runRuntimeAuthoringRules,
  runtimeAuthoringRulesFor,
  runtimeGatedTypes,
  stackKeyForType,
} from './runtime-gate.js';
// [#28574] The closure prescription the save doors print, for a door outside
// this package that judges an object name under a package closure (the
// `object_extension` item gate in `@objectstack/metadata-protocol`), so the
// sentence is not spelled a second time.
export { closureDependencyRemedy } from './object-graph.js';
export type {
  RuntimeGateResult,
  RuntimePackageScope,
  RuntimeStackContext,
} from './runtime-gate.js';
export type { AuthoringFinding, AuthoringSeverity } from './authoring-rules.js';
// [#33494] The other packages' published extensions the `object_extension`
// door states for the written entry's target
// (`runRuntimeAuthoringRules({ storedObjectExtensions })`).
export type { StoredObjectExtension } from './object-graph.js';
// [ruling record 6819749037] The user-facing sentence of a finding, for the
// door that holds the request: it hands in the request's locale and the
// workspace default, and puts the answer on the wire as
// `RuntimeAuthoringIssueSchema.userMessage`.
export { findingUserMessage } from './finding-user-text.js';
export type { UserTextParams } from './finding-user-text.js';
// [ruling record 6929121584] The same ladder for a producer that keeps its own
// catalog beside its own findings: the post-publish build probes in
// `@objectstack/metadata-protocol` compose `RuntimeBuildIssueSchema.userMessage`
// through it. One ladder for every producer of platform-composed user text.
export { renderUserText, userTextLocaleOf } from './finding-user-text.js';
export type { UserTextEntry } from './finding-user-text.js';
// The wrappers an action body and a hook or job body run in, for the runtime
// that builds them (`@objectstack/runtime`'s QuickJS runner). The author-time
// rules `action-body-does-not-compile`, `hook-body-does-not-compile` and
// `job-body-does-not-compile` compile the body inside the same expression, so
// the check and the run cannot disagree about a wrapper.
export { actionBodyFunctionExpression, hookBodyFunctionExpression } from './action-body-wrapper.js';
// [ADR-0164 D1, point 1 「三处都拦」] The bounds of a customer agent, for the
// install door outside this package (install-local, in
// `@objectstack/cloud-connection`, step 1c-agent-bounds), which judges by the
// same function the build and the publish gate run, so the bounds are spelled
// once, and names its refusals by the same rule id.
export { AGENT_AUTHORING_WITHDRAWN, customerAgentBoundViolations } from './validate-ai-agent-authoring.js';
export type { AgentSkillCatalog, CustomerAgentBoundViolation } from './validate-ai-agent-authoring.js';
// [#48059] The same for a dataset with `sample: false`: the install door refuses
// one on an object the package does not define, by the build's own function.
export { foreignNeededSeeds } from './validate-seed-needed-objects.js';

// [#43647] The flow variable names no `{{ }}` hole reads, for the publish gate's
// one question the pure rule cannot answer: which of them the live flow already
// binds, and so are advisories on its edit instead of refusals.
export { FLOW_VARIABLE_NAME_UNREADABLE, unreadableFlowVariableNameSites } from './validate-flow-variable-names.js';

// The credential references that name a platform setting, for the publish gate's
// same question about a connector or a flow: which of them the live item already
// holds, and so are advisories on its edit instead of refusals.
export {
  CONNECTOR_CREDENTIAL_PLATFORM_NAME,
  FLOW_SECRET_PLATFORM_NAME,
  connectorPlatformCredentialNameSites,
  flowPlatformSecretNameSites,
} from './validate-connector-credential-names.js';

// [#48213] Which bodies hold records, and which of them the database here will
// refuse, for the two doors that hold the engine: the publish gate and the
// install door. The registry's own `validateHeldReads` does not know the
// database and is CLI-only.
export { HELD_READ_UNSUPPORTED, heldReadFindings, heldReadSupportIn, holdingBodies } from './held-read-support.js';
export type { HeldReadFinding, HeldReadSupport } from './held-read-support.js';
