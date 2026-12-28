// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the two doors that save an organization's sharing rule
// (POST /api/v1/sharing/rules with SharingRuleService.defineRule behind it, and
// the data door on sys_sharing_rule), not of any key: a rule naming an object,
// a recipient or a criteria field the deployment does not have is refused 400
// VALIDATION_FAILED, where it was stored as active and shared nothing. No key
// is added, removed or re-shaped and no stored row changes, so no tombstone and
// no D2 conversion: what a stored inert rule was meant to name is its author's
// judgement. No relevance question: both doors take runtime writes, which no
// question over one stack can name.
export const entry: SemanticMigration = {
  id: 'sharing-rule-unknown-reference-refused',
  surface:
    'A sharing rule saved by an organization (POST /api/v1/sharing/rules, SharingRuleService.defineRule under a '
    + 'non-system context, and an insert or update of sys_sharing_rule through /api/v1/data) that names something the '
    + 'deployment does not have: an object that is not registered; a position no package or environment defines, that '
    + 'is not a membership role and that nobody in the rule\'s organization holds; a team, business unit or queue the '
    + 'rule\'s organization does not have (a queue a package declares counts for every organization, and so does '
    + 'another organization\'s team that has a member of this one); a recipient field the object lacks, or one that '
    + 'holds no users; a criteria key that is not a field of the object. An update is judged only on what it changes: '
    + 'the recipient it re-sends as stored is not, unless the rule moves to another organization, and the criteria '
    + 'and a recipient field are judged again when the rule moves to another object. Rules a package declares are '
    + 'not judged here',
  replacement:
    'Name something that exists: the object and its fields by API name, a position or a queue by its machine name, a '
    + 'team or a business unit by its id, in the organization the rule belongs to. Create the position, team, '
    + 'business unit or queue before the rule that names it.',
  reason:
    'Such a rule was accepted (201), listed as active and shared nothing: the evaluator found no object to read, no '
    + 'recipient to grant to or no record to match, and its author was never told. That is the silently inert '
    + 'metadata ADR-0078 prohibits, and the class the refusal of an unresolved user recipient already closed. A '
    + 'recipient of another organization is answered with the same sentence as one that does not exist, so the door '
    + 'tells no caller what another tenant has. Rules already stored are not rewritten or removed: there is no '
    + 'mechanical answer to what an inert rule was meant to name.',
  acceptanceCriteria:
    'POST /api/v1/sharing/rules and POST /api/v1/data/sys_sharing_rule with an unknown object, position, team, '
    + 'business unit, queue, recipient field or criteria field each answer 400 VALIDATION_FAILED naming the value, '
    + 'and store no rule; the same calls naming existing ones store the rule as before. Saving a stored rule again '
    + 'with its references unchanged (for example to set active false) succeeds as before. To find inert rules '
    + 'stored before this change, open each active rule in Setup and check that its object, recipient and criteria '
    + 'fields still exist, then correct or delete it.',
};
