// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Capability references (`validate-capability-references.ts`) ───────────

export const CAPABILITY_REFERENCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'capability-reference-unknown',
  covers: 'where a capability may come from, and why it only warns',
  paragraphs: [
    'A `requiredPermissions` entry names a capability the caller must hold. It is a free string, so ' +
      'a typo (`mange_users` for `manage_users`) parses and fails CLOSED at run time: the gate denies ' +
      'its callers, the safe direction, and nothing tells the author the capability exists nowhere.',
    // The three sources are held to the rule by its test, each one silencing it.
    'A capability is known when it is a built-in platform capability, when the stack or any package ' +
      'of the artifact it is built into declares it with `defineCapability` (`stack.capabilities`, ' +
      'ADR-0066 D1), or when a permission set there grants it through `systemPermissions` (granting ' +
      'declares it). A sibling package\'s grant counts because the runtime counts it: a caller holds ' +
      'the grants of every set it holds, whichever package declared the set. A seed row is no source: ' +
      'no runtime reader consults one, so ship the capability with `defineCapability` instead. ' +
      '`systemPermissions` itself is never reported: it is the declaration side.',
    // The positions are held to the rule by its test, each fired.
    'Judged at every position the key is declared: an object\'s `requiredPermissions` (the array ' +
      'form, or each operation of the per-operation map), each field\'s, each object action\'s and ' +
      'each top-level action\'s, each flow\'s, an app\'s and each of its nav entries (through `navigation`, ' +
      '`areas`, `tabs`, `children` and `items`), a view\'s (its own, its `config`\'s, its default ' +
      '`list`\'s and each `listViews` entry\'s, on views and on objects), a dashboard\'s, and a book\'s ' +
      '`audience.systemPermission`, the same gate on a manual\'s pages.',
    'A warning, not an error: the lint reads every package of the artifact being built, but it ' +
      'cannot see the capabilities other installed packages declare, and the reference fails closed ' +
      'anyway, so a dangling one is almost certainly a typo to surface, not a build to break. If ' +
      'another installed package declares the capability, the warning is expected: leave the ' +
      'reference as it is.',
  ],
};
