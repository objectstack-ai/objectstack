// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5] The author and the first request read the same sentence for a
 * gap: the authoring rule's catalog (`@objectstack/lint`,
 * `validate-approval-closed-states.user-text.ts`) holds a copy of this
 * plugin's `approvalOpening*` sentences, and this test holds the two equal,
 * kind by kind and locale by locale.
 */

import { describe, expect, it } from 'vitest';
import { APPROVAL_CLOSED_STATE_GAP, findingUserMessage } from '@objectstack/lint';
import { approvalMessages } from './translations/messages.js';

/** Each gap kind the authoring rule reports, and the first request's message id for it. */
const KIND_TO_ID = {
  no_pending_option: 'approvalOpeningNoPendingOption',
  closes_in_flight: 'approvalOpeningClosesInFlight',
  state_machine_no_pending: 'approvalOpeningStateMachine',
  readonly_when: 'approvalOpeningReadonlyWhen',
  option_visible_when: 'approvalOpeningOptionVisibleWhen',
  other_field: 'approvalOpeningOtherField',
  no_field: 'approvalOpeningNoField',
  pause_between_steps: 'approvalOpeningPause',
  map_with_approval: 'approvalOpeningMapApproval',
} as const;

/** The platform locale tag the rule's catalog uses, and the plugin's pack for it. */
const LOCALES = {
  en: 'en', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-Hant', es: 'es-ES', ar: 'ar', fr: 'fr',
  'pt-BR': 'pt-BR', ru: 'ru', de: 'de', ja: 'ja-JP', ko: 'ko',
} as const;

const HOLES = ['field', 'object', 'step', 'flow', 'value', 'rule', 'other', 'node', 'type'];

describe('the authoring rule and the first request: one sentence per gap', () => {
  for (const [tag, pack] of Object.entries(LOCALES)) {
    it(`agrees in ${tag}`, () => {
      for (const [kind, id] of Object.entries(KIND_TO_ID)) {
        // Each hole rendered as its own spelling, so the two templates compare as written.
        const params: Record<string, string> = { kind };
        for (const h of HOLES) params[h] = `{{${h}}}`;
        const authored = findingUserMessage({ rule: APPROVAL_CLOSED_STATE_GAP, userTextParams: params }, [tag]);
        expect([kind, authored]).toEqual([kind, (approvalMessages[pack] as Record<string, string>)[id]]);
      }
    });
  }
});
