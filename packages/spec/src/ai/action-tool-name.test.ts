// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  ACTION_TOOL_OBJECT_SEPARATOR,
  ACTION_TOOL_PREFIX,
  AI_TOOL_NAME_MAX_LENGTH,
  actionToolName,
  legacyActionToolName,
} from './action-tool-name';

// [#31531] The vectors are the cloud AI runtime's (`action-tool-name.test.ts`,
// cloud `caa857a`), computed there from the same function. All five are pinned
// exactly here, so a drift on either side reds the side that drifted.
describe('[#31531] actionToolName — the vectors shared with the cloud AI runtime', () => {
  it('keeps a top-level action\'s tool action_<action>', () => {
    const name = actionToolName({ name: 'convert_lead' });
    expect(name).toBe('action_convert_lead');
    expect(name).toHaveLength(19);
  });

  it('qualifies an object-bound action\'s tool action_<object>__<action>', () => {
    const name = actionToolName({ objectName: 'crm_lead', name: 'convert_lead' });
    expect(name).toBe('action_crm_lead__convert_lead');
    expect(name).toHaveLength(29);
  });

  it('past 64 characters keeps 48, then `_` and 8 hex of FNV-1a 32 over <object>:<action>', () => {
    const objectName = 'crm_knowledge_article_publish_timestamps';
    const region = actionToolName({ objectName, name: 'recompute_publication_window_for_region' });
    const country = actionToolName({ objectName, name: 'recompute_publication_window_for_country' });
    expect(region).toBe('action_crm_knowledge_article_publish_timestamps__recomp_d455a5f0');
    expect(country).toBe('action_crm_knowledge_article_publish_timestamps__recomp_7d992e8e');
    expect(region).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
    expect(country).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
    // Two actions sharing their first 48 characters stay two tools.
    expect(region).not.toBe(country);
  });

  it('keeps a name of exactly 64 characters whole', () => {
    const name = actionToolName({ objectName: 'o'.repeat(54), name: 'x' });
    expect(name).toBe(`action_${'o'.repeat(54)}__x`);
    expect(name).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
  });

  it('spells the qualified name from the exported prefix and separator', () => {
    expect(actionToolName({ objectName: 'crm_lead', name: 'convert_lead' })).toBe(
      `${ACTION_TOOL_PREFIX}crm_lead${ACTION_TOOL_OBJECT_SEPARATOR}convert_lead`,
    );
  });
});

describe('[#31531] legacyActionToolName — the spelling the cloud runtime still resolves', () => {
  it('spells action_<action> whatever object the action is bound to', () => {
    expect(legacyActionToolName({ name: 'convert_lead' })).toBe('action_convert_lead');
    expect(legacyActionToolName({ objectName: 'crm_lead', name: 'convert_lead' } as { name: string })).toBe(
      'action_convert_lead',
    );
  });

  it('equals actionToolName for a top-level action', () => {
    expect(legacyActionToolName({ name: 'convert_lead' })).toBe(actionToolName({ name: 'convert_lead' }));
  });
});
