/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37802 — the object's `fieldTabs` (`ObjectSchema.fieldTabs`)
 * places field groups as tabs of the standard record PAGE only: the entry
 * form still draws every group, in one form, the tab's groups included.
 * CONTROL: the same object without `fieldTabs` draws the same form.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ModalForm } from './ModalForm';

registerAllFields();

const SCHEMA = {
  name: 'ticket',
  fieldGroups: [
    { key: 'basic', label: 'Basic Info' },
    { key: 'tracking', label: 'Tracking Info' },
  ],
  fields: {
    title: { type: 'text', label: 'Title', group: 'basic' },
    assignee: { type: 'text', label: 'Assignee', group: 'basic' },
    status_note: { type: 'text', label: 'Status Note', group: 'tracking' },
    channel: { type: 'text', label: 'Channel', group: 'tracking' },
  },
};

const makeDS = (objectSchema: any) =>
  ({
    getObjectSchema: vi.fn().mockResolvedValue(objectSchema),
    create: vi.fn().mockResolvedValue({ id: 't1' }),
    update: vi.fn().mockResolvedValue({ id: 't1' }),
    findOne: vi.fn().mockResolvedValue({ id: 't1' }),
  }) as any;

afterEach(() => cleanup());

async function drawnForm(objectSchema: any) {
  render(
    <ModalForm
      schema={{ type: 'object-form', formType: 'modal', objectName: 'ticket', mode: 'create', open: true } as any}
      dataSource={makeDS(objectSchema)}
    />,
  );
  await waitFor(() => expect(document.body.textContent).toContain('Tracking Info'));
  const forms = document.body.querySelectorAll('form');
  expect(forms.length).toBe(1);
  return {
    text: forms[0].textContent ?? '',
    inputs: Array.from(forms[0].querySelectorAll('input')).map((i) => i.getAttribute('name')),
  };
}

describe('fieldTabs leaves the entry form alone (objectstack#37802)', () => {
  it("draws every group, the tab's group included, as the same object without fieldTabs does", async () => {
    const control = await drawnForm(SCHEMA);
    cleanup();
    const withTabs = await drawnForm({ ...SCHEMA, fieldTabs: [{ key: 'tracking', groups: ['tracking'] }] });
    expect(withTabs.text).toContain('Basic Info');
    expect(withTabs.text).toContain('Tracking Info');
    expect(withTabs.inputs).toEqual(['title', 'assignee', 'status_note', 'channel']);
    expect(withTabs.inputs).toEqual(control.inputs);
  });
});
