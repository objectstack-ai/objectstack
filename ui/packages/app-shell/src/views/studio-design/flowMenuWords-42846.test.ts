// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — the message a person reads when a switched-off flow
 * refuses to run says where in Studio an administrator turns it on again. It
 * named a list "Automations" while the menu lists the type as Flow, in the
 * group Automation. The sentence is `@objectstack/types`'s and the menu's words
 * are this package's, so the two are held together here.
 */

import { describe, it, expect } from 'vitest';
import { describeTurnedOffPackagedItem } from '@objectstack/types';
import { translateMetadataType } from '../metadata-admin/i18n';
import { studioMenuGroupLabel } from './studioMenuGroupLabel';

describe('the switched-off flow sentence names the Studio menu entry', () => {
  it('as the menu draws it: the group, then the type', () => {
    expect(describeTurnedOffPackagedItem('flow')).toContain(
      ` under ${studioMenuGroupLabel('automation', 'en-US')} > ${translateMetadataType('flow', 'en-US')} in its package in Studio, `,
    );
  });
});
