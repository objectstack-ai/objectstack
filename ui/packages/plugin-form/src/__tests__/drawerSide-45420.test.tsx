/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45420: a form's drawer opens from the end of the page, the left
 * in Arabic, and a `drawerSide` the author wrote stays that side in every
 * language. `SheetContent`'s `right` is the end of the page (`end-0`) and its
 * `left` the start (`start-0`); which edge that is on screen is measured in
 * `e2e/drawer-reading-side-45420.spec.ts`.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { DrawerForm } from '../DrawerForm';

type DrawerFormNode = React.ComponentProps<typeof DrawerForm>['schema'];

afterEach(() => cleanup());

describe('the side a form’s drawer opens from (objectstack#45420)', () => {
  it.each([
    ['en', undefined, 'end-0'],
    ['en', 'right', 'end-0'],
    ['en', 'left', 'start-0'],
    ['ar', undefined, 'end-0'],
    ['ar', 'right', 'start-0'],
    ['ar', 'left', 'end-0'],
    ['ar', 'bottom', 'bottom-0'],
  ])('%s, drawerSide %s: %s', async (language, drawerSide, expected) => {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <DrawerForm
          schema={{
            type: 'object-form',
            formType: 'drawer',
            objectName: 'task',
            mode: 'create',
            title: 'New task',
            customFields: [{ name: 'title', label: 'Title', type: 'input' }],
            ...(drawerSide && { drawerSide }),
          } as unknown as DrawerFormNode}
        />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByRole('dialog').className.split(/\s+/)).toContain(expected));
  });
});
