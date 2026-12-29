/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40011 item 5 — a record page row's "Edit in form" opens the
 * record dialog AT that field (`focusField`): its section is drawn open even
 * when the object declares it collapsed, and focus goes to its control instead
 * of the first editable field. A name the form does not draw falls back to the
 * first editable field, as a dialog with no name opens.
 *
 * The full-page form's counterpart, `watchNamedFieldFocus`, is pinned below it.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ModalForm } from '../ModalForm';
import { watchNamedFieldFocus } from '../initialFieldFocus';

registerAllFields();
afterEach(() => cleanup());

const HOOK = {
  name: 'hook',
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'secrets', label: 'Secrets', collapse: 'collapsed' },
  ],
  fields: {
    title: { type: 'text', label: 'Title', group: 'basic' },
    url: { type: 'text', label: 'URL', group: 'basic' },
    api_key: { type: 'password', label: 'API Key', group: 'secrets' },
  },
};

const dataSource = () =>
  ({
    getObjectSchema: vi.fn().mockResolvedValue(HOOK),
    findOne: vi.fn().mockResolvedValue({ id: 'h1', title: 'Hook', url: 'https://example.com' }),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(),
  }) as any;

function openEdit(focusField?: string) {
  render(
    <ModalForm
      schema={{
        type: 'object-form',
        formType: 'modal',
        objectName: 'hook',
        mode: 'edit',
        recordId: 'h1',
        open: true,
        ...(focusField ? { focusField } : {}),
      } as any}
      dataSource={dataSource()}
    />,
  );
}

describe('the record dialog opens at a named field (objectstack#40011)', () => {
  it('opens the collapsed section holding it and focuses its control', async () => {
    openEdit('api_key');
    const key = await screen.findByLabelText('API Key');
    await waitFor(() => expect(document.activeElement).toBe(key));
    expect(key.closest('[hidden]')).toBeNull();
  });

  it('CONTROL: with no name, the collapsed section stays closed and the first field takes focus', async () => {
    openEdit();
    const title = await screen.findByLabelText('Title');
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.queryByLabelText('API Key')).toBeNull();
  });

  it('a name the form does not draw falls back to the first editable field', async () => {
    openEdit('not_a_field');
    const title = await screen.findByLabelText('Title');
    await waitFor(() => expect(document.activeElement).toBe(title));
  });
});

describe('watchNamedFieldFocus (the full-page form)', () => {
  function rowWithInput(name: string) {
    const row = document.createElement('div');
    row.setAttribute('data-field', name);
    const input = document.createElement('input');
    row.appendChild(input);
    return { row, input };
  }

  it('focuses the field once its row is drawn', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const stop = watchNamedFieldFocus(root, 'api_key');
    const { row, input } = rowWithInput('api_key');
    await act(async () => {
      root.appendChild(rowWithInput('title').row);
      root.appendChild(row);
    });
    await waitFor(() => expect(document.activeElement).toBe(input));
    stop();
    root.remove();
  });

  it('does not take focus from a control the person reached first', async () => {
    const root = document.createElement('div');
    const other = document.createElement('button');
    document.body.append(root, other);
    const stop = watchNamedFieldFocus(root, 'api_key');
    other.focus();
    const { row } = rowWithInput('api_key');
    await act(async () => { root.appendChild(row); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.activeElement).toBe(other);
    stop();
    root.remove();
    other.remove();
  });
});
