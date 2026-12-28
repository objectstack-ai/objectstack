// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Organization-axis red lines (`validate-org-axis-red-lines.ts`) ─────────

/** What ADR-0105 D6 protects — both org-axis ids. */
const ORG_AXIS_RED_LINES =
  'ADR-0105 makes the organization tree a reporting and grouping dimension, never a permission ' +
  'hierarchy, and D6 draws two red lines to keep it so: no permission inheritance along the ' +
  'organization tree (`org-axis-permission-inheritance`), and business-unit trees stay inside one ' +
  'organization (`org-axis-cross-org-bu-grant`).';

export const ORG_AXIS_PERMISSION_INHERITANCE_EXPLANATION: RuleExplanation = {
  rule: 'org-axis-permission-inheritance',
  covers: 'why access never walks the organization tree',
  paragraphs: [
    ORG_AXIS_RED_LINES,
    'An RLS policy (`using` or `check`) or a sharing rule (`condition` or `sharedWith`) that reads ' +
      '`parent_organization_id` builds a second permission hierarchy beside the business-unit tree. It ' +
      'would not grant what it appears to either: a Layer-1 policy cannot widen the engine\'s Layer 0 ' +
      'wall, which it sits behind.',
    'Cross-organization visibility comes from MEMBERSHIP: a user who should see several organizations is ' +
      'made a member of each and works in one at a time (ADR-0105 D2). For a hierarchy INSIDE one organization, use the business-unit ' +
      'tree: `unit_and_subordinates` sharing, or a depth scope anchored on `sys_user_position`.',
    'An error: it mirrors a real enforcement property, the Layer 0 wall\'s independence, so the failure ' +
      'moves from a rule that silently grants nothing to an authoring fix.',
  ],
};

export const ORG_AXIS_CROSS_ORG_BU_GRANT_EXPLANATION: RuleExplanation = {
  rule: 'org-axis-cross-org-bu-grant',
  covers: 'why business-unit trees stay inside one organization',
  paragraphs: [
    ORG_AXIS_RED_LINES,
    'This is the second line: business-unit trees stay inside one organization. ' +
      '`sys_business_unit` is org-scoped, and every business-unit mechanism (`unit_and_subordinates` ' +
      'sharing, `adminScope` delegation, depth scopes) resolves within one organization.',
    // The recipients and both opt-out spellings are held to the rule by its test.
    'A sharing rule whose `sharedWith` recipient is `business_unit` (that unit\'s members) or ' +
      '`unit_and_subordinates` (that unit plus every descendant unit), on an object that opted out ' +
      'of tenancy (`tenancy.enabled: false`, or `systemFields.tenant: false`), has no organization ' +
      'column to scope against: the grant reaches every organization\'s rows, the ' +
      'cross-organization business-unit tree the ADR rejected, arrived at by accident.',
    'The other recipients are the sanctioned way to share a platform-global object (ADR-0066): ' +
      '`user`, `team` and `position` expand flat, `field` reads the users a column on the record ' +
      'itself names (with `expandAs`, the one business unit it names, and each grant then stays in that ' +
      'unit\'s own organization), and a `queue` is a work-distribution list whose declared members are positions, ' +
      'so none of them spans organizations by a business-unit tree here (a queue an organization staffs with a unit ' +
      'resolves that unit through the same org-predicated resolver at runtime). A platform-global catalog everyone ' +
      'should read wants an organization-wide default of `public_read`, not a business-unit grant. ' +
      'An error: it mirrors a real enforcement property, the org-predicated business-unit resolver, ' +
      'so the failure moves from a silent wrong answer to an authoring fix.',
  ],
};
