// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Retired permission residue (`validate-retired-permission-residue.ts`) ──

export const PERMISSION_RETIRED_LIFECYCLE_RESIDUE_EXPLANATION: RuleExplanation = {
  rule: 'permission-retired-lifecycle-residue',
  covers: 'why a retired default is accepted, and why it is flagged',
  paragraphs: [
    // The keys and their residue value are held to the rule by its test.
    '`allowRestore` and `allowPurge` were removed from object permissions in `@objectstack/spec` 17 ' +
      '(ADR-0049). The parse still accepts each at its retired default, `false`, as inert residue ' +
      'and strips it without a word, because real built artifacts carry that residue once per ' +
      'permission entry and a notice per occurrence would be a storm; every other value is refused ' +
      'at the parse, with the prescription attached.',
    'The loud channels for a retired key miss one author: TypeScript\'s `never` reaches only typed ' +
      'sources (`definePermissionSet`), and the ADR-0087 D2 conversion that `os migrate meta` runs ' +
      'speaks only when someone runs it, never on the load path. So a JSON or YAML author who writes ' +
      'the key at its residue value gets a clean parse, no signal, and a line that grants nothing. ' +
      'This rule is that missing signal, judged on the raw authored stack before the parse, where ' +
      'the residue is still attributable to a line somebody wrote.',
    'A warning: the line is harmless, only dead. The fix line is the "Delete the key" sentence of the ' +
      'retirement\'s own prescription, read from the tombstone on `ObjectPermissionSchema` and cut, never ' +
      'retyped, so the parse-time refusal and this finding never word it differently. Deleting the key opens ' +
      'nothing: the key granted nothing when it was retired, and the recycle bin\'s `restore` and `purge` ' +
      'operations are granted by their own keys, `allowRestoreOwnDeleted` and `manageRecycleBin` ' +
      '(ADR-0148); `os migrate meta` lists the mechanical edits for existing sources. Judged at every ' +
      'CLI door and at the runtime publish gate for a `permission` write.',
  ],
};
