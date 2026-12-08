// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ROUND_NARRATION_PROVIDER_METADATA, isRoundNarrationPart } from './round-narration';

describe('isRoundNarrationPart', () => {
  it('reads the declared mark on a text part', () => {
    expect(isRoundNarrationPart({ type: 'text', text: 'Let me check.', providerMetadata: ROUND_NARRATION_PROVIDER_METADATA })).toBe(true);
  });

  it.each([
    ['a text part with no mark', { type: 'text', text: 'Ten days.' }],
    ['another mark', { type: 'text', text: 'note', providerMetadata: { objectstack: { modelNote: true } } }],
    ['a value that is not true', { type: 'text', text: 'x', providerMetadata: { objectstack: { narration: 'true' } } }],
    ['null metadata', { type: 'text', text: 'x', providerMetadata: null }],
    ['a part that is not text', { type: 'reasoning', text: 'x', providerMetadata: ROUND_NARRATION_PROVIDER_METADATA }],
    ['no part', undefined],
  ])('%s is not narration', (_label, part) => {
    expect(isRoundNarrationPart(part)).toBe(false);
  });
});
