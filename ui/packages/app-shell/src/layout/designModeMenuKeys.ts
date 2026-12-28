// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { KeyboardCode, type KeyboardCodes } from '@dnd-kit/core';

/**
 * The keys of a keyboard move in the design mode (objectstack#36538, review
 * N13): Space picks an entry or an area up, so Enter on one still opens it, as
 * on any link or button; Space or Enter drops it, Escape puts it back.
 */
export const MENU_KEYBOARD_CODES: KeyboardCodes = {
  start: [KeyboardCode.Space],
  cancel: [KeyboardCode.Esc],
  end: [KeyboardCode.Space, KeyboardCode.Enter],
};
