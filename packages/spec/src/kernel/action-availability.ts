// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  PUBLIC_AUTH_FEATURES,
  type PublicAuthFeatureName,
  type PublicAuthFeatureSemantics,
} from './public-auth-features';

/**
 * # Action availability under the deployment's feature gate
 *
 * An action whose input path `<object>.actions.<action>` is booked in a flag's
 * `gatedInputs` ({@link PUBLIC_AUTH_FEATURES}) carries that flag's gate as a
 * conjunct of its `visible` predicate — the platform-objects completeness
 * guard holds the two in lockstep. The console reads the gate through
 * `visible`; a door that offers actions without rendering them (the MCP
 * `list_actions` / `run_action` pair, a host's ask registry) reads it here,
 * from the same registry, so every door answers one question one way:
 * "can this deployment run this action at all?"
 *
 * Only the deployment-level gate is answered. The rest of an action's
 * `visible` (positions, the record's state) is a per-caller or per-record
 * matter each door judges on its own terms.
 *
 * A flag the given `features` does not carry decides nothing: an action's
 * `visible` is fail-soft, so a gate that cannot be read leaves the action
 * offered (see `PublicAuthFeatureSemantics`). Only a flag present with the
 * value its semantics withholds on makes the action unavailable.
 *
 * Pure and import-free beyond the registry (Prime Directive #2): constants and
 * a lookup, no runtime reads. The caller passes the live `features` it holds.
 */

/** The deployment flags an action can be judged against — `/auth/config`'s `features`, or any subset of it. */
export type DeploymentFeatures = Partial<Record<PublicAuthFeatureName, boolean>>;

/** Which action is asked about: its owning object's machine name and its own name. */
export type ActionAvailabilitySubject = { object: string; action: string };

/**
 * The answer of {@link resolveActionAvailability}: always an object, so read
 * its `available` member, never the object itself as a boolean.
 */
export type ActionAvailability =
  | { available: true }
  | {
      available: false;
      /** The registry flag whose gate withholds the action. */
      feature: PublicAuthFeatureName;
      /** That flag's semantics, which decided the verdict. */
      semantics: PublicAuthFeatureSemantics;
      /** One sentence naming the gate, for a door to serve as its refusal or mark. */
      reason: string;
    };

/**
 * Does `value` withhold the action, under this semantics? Absent (`undefined`)
 * never does: the gate cannot be read, and the action slot is fail-soft. A
 * total map, so a fourth semantics fails to compile here.
 */
const WITHHOLDS: Record<PublicAuthFeatureSemantics, (value: boolean) => boolean> = {
  'opt-in': (value) => value !== true,
  'default-on': (value) => value === false,
  'hide-when-on': (value) => value === true,
};

/**
 * The sentence a flag withholds with when the flag has its own guidance: what
 * the deployment mode is and where the change is made instead. The hosting
 * organisation owns a cloud-managed environment's people, memberships and
 * roles, the guidance plugin-auth's own cloud-managed refusals give
 * (`CLOUD_MANAGED_REFUSAL_MESSAGES`), so the sentence sends the reader there.
 */
const FEATURE_REASONS: Partial<Record<PublicAuthFeatureName, string>> = {
  cloudManaged:
    "This action is not available on this deployment: the environment is cloud-managed (deployment feature 'cloudManaged'), "
    + 'so its people, their memberships and their roles are managed in the organisation that hosts it, and everyone signs '
    + "in through that organisation's identity provider. Make this change in the hosting organisation's console instead; "
    + 'a person is added to this environment in Setup → Users.',
};

/** The sentence each semantics withholds with, for a flag with no guidance of its own. */
const REASONS: Record<PublicAuthFeatureSemantics, (feature: string) => string> = {
  'opt-in': (feature) =>
    `This action is not available on this deployment: it needs the deployment feature '${feature}', which is not on here.`,
  'default-on': (feature) =>
    `This action is not available on this deployment: it needs the deployment feature '${feature}', which is switched off here.`,
  'hide-when-on': (feature) =>
    `This action is not available on this deployment: it is withdrawn while the deployment feature '${feature}' is on, and it is on here.`,
};

/** `<object>.actions.<action>` → the flags booking that exact path, in registry order. */
function buildActionGateIndex(): ReadonlyMap<string, readonly PublicAuthFeatureName[]> {
  const index = new Map<string, PublicAuthFeatureName[]>();
  for (const [name, entry] of Object.entries(PUBLIC_AUTH_FEATURES) as Array<
    [PublicAuthFeatureName, { gatedInputs?: readonly string[] }]
  >) {
    for (const path of entry.gatedInputs ?? []) {
      // An action path has exactly three segments; params and field groups
      // are not actions and gate nothing here.
      const segments = path.split('.');
      if (segments.length !== 3 || segments[1] !== 'actions') continue;
      const flags = index.get(path) ?? [];
      flags.push(name);
      index.set(path, flags);
    }
  }
  return index;
}

const ACTION_GATE_INDEX = buildActionGateIndex();

/**
 * The deployment flags gating an action, in registry order — empty when no
 * flag books it.
 */
export function actionFeatureGates(subject: ActionAvailabilitySubject): readonly PublicAuthFeatureName[] {
  return ACTION_GATE_INDEX.get(`${subject.object}.actions.${subject.action}`) ?? [];
}

/**
 * This action's availability on a deployment serving these `features`. Reads
 * every flag that books the action in {@link PUBLIC_AUTH_FEATURES}; the first
 * one, in registry order, whose value its semantics withholds on answers
 * `available: false` with that flag and a reason sentence.
 *
 * Not a predicate: the answer is an object either way, so test `.available`.
 */
export function resolveActionAvailability(subject: ActionAvailabilitySubject, features: DeploymentFeatures): ActionAvailability {
  for (const feature of actionFeatureGates(subject)) {
    const value = features[feature];
    if (typeof value !== 'boolean') continue;
    const { semantics } = PUBLIC_AUTH_FEATURES[feature];
    if (WITHHOLDS[semantics](value)) {
      return { available: false, feature, semantics, reason: FEATURE_REASONS[feature] ?? REASONS[semantics](feature) };
    }
  }
  return { available: true };
}
