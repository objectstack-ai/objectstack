// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0105 D1 (amended 2026-12-23) closes the `group` posture to deployments.
// Carries no relevance question: the posture is an environment variable of the
// deployment, so no stack can prove the notice irrelevant.
export const entry: SemanticMigration = {
  id: 'group-tenancy-posture-refused',
  surface: 'the environment variable OS_TENANCY_POSTURE set to group, on any host',
  replacement:
    'OS_TENANCY_POSTURE=isolated. Then declare organization on every time-triggered flow and packaged job, replace an '
    + 'API key that carries no organization with one minted in the organization it should reach, and remove '
    + 'organization from the approvers of an approval node. For records that every organization shares and that records '
    + 'of other organizations point at, declare their object tenancy: { enabled: false } when it is your own app\'s and '
    + 'every organization may see all of its records: the declaration opens every record of the object, not only the '
    + 'linked ones. Then drop its old organization column with os migrate apply --allow-destructive, which also applies '
    + 'every other pending destructive change: read os migrate plan first, try both on a copy of the database, and take '
    + 'a backup; if the command names os migrate organization-ownership, run that first. A link to a record that must '
    + 'stay closed to the other organizations cannot be kept under isolated. Such a deployment needs its companies in '
    + 'one organization with business units; no command moves records from one organization to another, so plan that '
    + 'move before the upgrade. Confirm or rescope an app\'s installation-wide unique constraints, which os '
    + 'doctor and os migrate plan list; the next install of such a package stops until they are confirmed. Do not set '
    + 'single on a deployment that holds several organizations: it draws no line between them.',
  reason:
    'The posture is no longer available. The boot is refused, naming the variable and the value to set, under os serve '
    + 'and in a composed kernel, with OS_ALLOW_DEGRADED_TENANCY as without it. The stored data and the memberships '
    + 'stay as they are and no migration runs; under isolated each person works in one organization at a time and reaches '
    + 'the records of another by switching to it. A record that points at a record of another organization keeps the '
    + 'stored value and takes other edits, but a person in its organization cannot open the target, a new or changed '
    + 'link to it is refused with reference_not_found, and the integrity audit reports it as a dangling reference. Companies '
    + 'that work as one organization are modelled as business units under single, on a deployment that holds one '
    + 'organization. A deployment that sets single, isolated, multi or '
    + 'nothing is not affected.',
  acceptanceCriteria:
    'os doctor reports no Tenancy posture error, and os serve starts with OS_TENANCY_POSTURE set to isolated and names '
    + 'no flow or job that declares no organization.',
};
