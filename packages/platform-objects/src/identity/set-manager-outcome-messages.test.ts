// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#47939] Set Manager on a banned person: the door answers `outcome:
// 'manager_banned'` and the action has a warning for it, in every locale.

import { describe, expect, it } from 'vitest';
import { SysUser } from './sys-user.object.js';
import { SET_MANAGER_OUTCOME_MESSAGES } from './set-manager-outcome-messages.js';
import { SetupAppTranslations } from '../apps/translations/index.js';

describe('[#47939] set_user_manager warns about a banned manager', () => {
  it('declares the sentence with a warning tone', () => {
    const action = (SysUser.actions as Array<Record<string, any>>).find((a) => a.name === 'set_user_manager')!;
    const copy = action.outcomeMessages?.manager_banned;
    expect(typeof copy === 'string' ? copy : copy?.source).toBe(SET_MANAGER_OUTCOME_MESSAGES.manager_banned);
    expect(action.outcomeSeverity).toEqual({ manager_banned: 'warning' });
  });

  it.each(Object.keys(SetupAppTranslations).filter((locale) => locale !== 'en'))('%s: is translated', (locale) => {
    const served = SetupAppTranslations[locale]?.objects?.sys_user?._actions?.set_user_manager?.outcomeMessages?.manager_banned;
    expect(served).toBeTruthy();
    expect(served).not.toBe(SET_MANAGER_OUTCOME_MESSAGES.manager_banned);
  });
});
