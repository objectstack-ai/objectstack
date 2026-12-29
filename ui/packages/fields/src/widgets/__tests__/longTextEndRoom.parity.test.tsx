/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One `maxLength` keeps one room beside the character counter, whichever path
 * draws the text box (objectstack#39768): the registered `TextAreaField`, or
 * the form renderer's built-in `textarea` branch. The room is computed in two
 * modules, `longTextEndRoom` here and `textareaEndRoom` in
 * `@object-ui/components`, because that package cannot import this one; this
 * file reads both off the rendered boxes and holds them equal.
 */

import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import '@object-ui/components';
import { TextAreaField } from '../TextAreaField';

afterEach(cleanup);

const paddingOf = (container: HTMLElement) =>
  container.querySelector('textarea')!.className.split(/\s+/).filter((c) => /^p[erlx]-/.test(c));

/** The registered widget, rendered directly. */
function widgetRoom(flags: Record<string, unknown>) {
  const { container } = render(
    <TextAreaField value="" onChange={() => {}} field={{ name: 'notes', type: 'textarea', ...flags } as any} />,
  );
  return paddingOf(container);
}

/** The built-in branch: no field widget is registered here, so the form draws its own control. */
function builtinRoom(flags: Record<string, unknown>) {
  const Form = ComponentRegistry.get('form')!;
  const { container } = render(
    <Form schema={{ type: 'form', showSubmit: false, showCancel: false, fields: [{ name: 'notes', label: 'Notes', type: 'textarea', ...flags }] }} />,
  );
  // Proof that this is the built-in branch: only its counter carries this id.
  if (flags.maxLength) expect(container.querySelector('[data-testid="form-textarea-character-count"]')).not.toBeNull();
  return paddingOf(container);
}

describe('the room beside the character counter is one value on both render paths', () => {
  it.each([undefined, 9, 99, 500, 5000, 32000, 131072])('maxLength %s, with the full-screen button and without it', (maxLength) => {
    for (const mobile_fullscreen of [false, true]) {
      const flags = { ...(maxLength ? { maxLength } : {}), mobile_fullscreen };
      expect(builtinRoom(flags), JSON.stringify(flags)).toEqual(widgetRoom(flags));
    }
  });
});
