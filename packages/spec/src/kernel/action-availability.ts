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
      /**
       * The refusal a door serves as its refusal or mark: names the gate and, where the
       * flag has guidance of its own, says where the change is made instead or, where
       * nothing makes it, that it is not done here. One sentence or more; read it
       * whole, never split it.
       */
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
 * What a cloud-managed environment is, the opening of every `cloudManaged`
 * refusal: the deployment mode, and that the hosting organisation owns the
 * environment's people, memberships and roles (cloud ADR-0024 D5.2, mirrored
 * here as ADR-0135 D5.2).
 */
const CLOUD_MANAGED_OPENING =
  "This action is not available on this deployment: the environment is cloud-managed (deployment feature 'cloudManaged'), "
  + 'so its people, their memberships and their roles are managed in the organisation that hosts it, and everyone signs '
  + "in through that organisation's identity provider.";

/**
 * Where a person is added on a cloud-managed environment instead of by an
 * invitation or a local account: the one home of the Setup → Users wording
 * here, as `CLOUD_MANAGED_REFUSAL_MESSAGES` keeps plugin-auth's in one place.
 */
const CLOUD_MANAGED_ADD_PERSON = 'Add the person in Setup → Users instead; they sign in through that identity provider.';

/**
 * The closing sentence of a `cloudManaged` refusal, per action: where the
 * change is made instead, or, where nothing in the environment makes it, what
 * is not done here. Each says what plugin-auth's own refusal of the door the
 * action calls says (`CLOUD_MANAGED_REFUSAL_MESSAGES`; `admit_invitation`'s
 * door keeps its own, `ADMIT_INVITATION_MESSAGES`), so the mark and the door's
 * answer send the reader to the same place. Keyed by the action's
 * `<object>.actions.<action>` path, one entry per action booked under
 * `cloudManaged` in {@link PUBLIC_AUTH_FEATURES}: the unit test refuses a booked
 * action that falls through to {@link CLOUD_MANAGED_DEFAULT_CLOSING}, so a
 * newly booked action arrives with its own sentence.
 */
const CLOUD_MANAGED_CLOSINGS: Readonly<Record<string, string>> = {
  'sys_user.actions.invite_user': CLOUD_MANAGED_ADD_PERSON,
  'sys_member.actions.invite_user': CLOUD_MANAGED_ADD_PERSON,
  'sys_invitation.actions.invite_user': CLOUD_MANAGED_ADD_PERSON,
  'sys_organization.actions.invite_user': CLOUD_MANAGED_ADD_PERSON,
  'sys_invitation.actions.resend_invitation': CLOUD_MANAGED_ADD_PERSON,
  'sys_invitation.actions.copy_invitation_link': CLOUD_MANAGED_ADD_PERSON,
  'sys_invitation.actions.admit_invitation': 'Add the person in the hosting organisation instead.',
  'sys_user.actions.create_user': CLOUD_MANAGED_ADD_PERSON,
  'sys_user.actions.set_user_password': 'No local password is set here for anyone, an administrator included.',
  'sys_member.actions.remove_member': "Remove the member in the hosting organisation's console instead.",
  'sys_member.actions.update_member_role': "Change the member's role in the hosting organisation's console instead.",
  'sys_member.actions.transfer_ownership': "Change the member's role in the hosting organisation's console instead.",
  'sys_organization.actions.leave_organization': 'Ask the hosting organisation to remove you instead.',
  'sys_invitation.actions.accept_invitation': 'Ask the hosting organisation to add you instead.',
  'sys_organization.actions.create_organization': 'An organization, which would make you its owner, is not created here.',
  'sys_organization.actions.delete_organization': 'An organization, and every membership in it, is not deleted here.',
};

/** The closing for a `cloudManaged`-booked action {@link CLOUD_MANAGED_CLOSINGS} has no entry for. */
const CLOUD_MANAGED_DEFAULT_CLOSING = "Make this change in the hosting organisation's console instead.";

/**
 * The refusal a flag withholds with when the flag has its own guidance: what
 * the deployment mode is and, per action, where the change is made instead.
 * `undefined` for a flag with none, which takes its semantics' sentence.
 */
const FEATURE_REASONS: Partial<Record<PublicAuthFeatureName, (path: string) => string>> = {
  cloudManaged: (path) => `${CLOUD_MANAGED_OPENING} ${CLOUD_MANAGED_CLOSINGS[path] ?? CLOUD_MANAGED_DEFAULT_CLOSING}`,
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
 * `available: false` with that flag and its reason ({@link ActionAvailability}).
 *
 * Not a predicate: the answer is an object either way, so test `.available`.
 */
export function resolveActionAvailability(subject: ActionAvailabilitySubject, features: DeploymentFeatures): ActionAvailability {
  const path = `${subject.object}.actions.${subject.action}`;
  for (const feature of actionFeatureGates(subject)) {
    const value = features[feature];
    if (typeof value !== 'boolean') continue;
    const { semantics } = PUBLIC_AUTH_FEATURES[feature];
    if (WITHHOLDS[semantics](value)) {
      const reason = FEATURE_REASONS[feature]?.(path) ?? REASONS[semantics](feature);
      return { available: false, feature, semantics, reason };
    }
  }
  return { available: true };
}
