// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Assignment rules (`validate-assignment-rules.ts`) ──

export const ASSIGNMENT_RULE_USER_TARGET_EXPLANATION: RuleExplanation = {
  rule: 'assignment-rule-user-target',
  covers: 'why an assignment rule should not name a user id',
  paragraphs: [
    'An assignment rule routes each inserted row of its object that is still unowned after the ' +
      '`beforeInsert` hooks have run (ADR-0142 D5). An entry whose `assignTo` is `{ type: \'user\' }` ' +
      'writes that user id as the row\'s owner. A user id is one organization\'s data, and a ' +
      'package declares metadata for every organization it is installed into (ADR-0086 D1): in any ' +
      'other organization the id names nobody, and the row it routes is owned by no member there.',
    'Route to a queue instead. A declared queue\'s members are positions, which each organization ' +
      'staffs with its own people, and the entry can pick one of them (`round_robin`, ' +
      '`least_loaded`) or park the row in the queue for a member to claim.',
    'A warning, not a refusal: the rule loads, and in the one organization the id belongs to it ' +
      'routes as written.',
  ],
};

export const ASSIGNMENT_RULE_QUEUE_UNSTAFFED_EXPLANATION: RuleExplanation = {
  rule: 'assignment-rule-queue-unstaffed',
  covers: 'why an empty declared queue parks every row it is sent',
  paragraphs: [
    'An entry that targets a queue picks from the queue\'s members in the row\'s organization, or ' +
      'parks the row in the queue when it declares no strategy. A queue this stack declares with ' +
      'no member at all is staffed only by an organization\'s own `sys_queue_member` rows, which ' +
      'are runtime data: until an organization adds members, every row the entry matches is parked ' +
      'unowned, and the engine logs the empty pool once per rule.',
    'Declare at least one member on the queue (`{ type: \'position\', value: \'<position name>\' }`). ' +
      'The rule cannot read runtime membership, so a queue that organizations staff themselves may be ' +
      'intended; a target this stack does not declare is an organization\'s own queue and is not judged.',
    'Advisory (`info`): the shape mirrors `approval-approvers-may-resolve-empty`, and the engine never ' +
      'refuses an insert on a rule\'s account.',
  ],
};
