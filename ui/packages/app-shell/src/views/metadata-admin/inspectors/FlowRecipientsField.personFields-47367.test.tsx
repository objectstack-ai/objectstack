// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47367 — a notify step's Record field row suggests the fields that
 * can name a person, and a phone field where the step sends SMS, and keeps a stored field of any other kind.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const FIELDS = vi.hoisted(() => ({
  host: { type: 'user' },
  owner_id: { type: 'lookup', reference: 'sys_user' },
  approver: { type: 'master_detail', reference: 'sys_user' },
  contact_email: { type: 'email' },
  mobile: { type: 'phone' },
  company: { type: 'lookup', reference: 'account' },
  deposit: { type: 'currency' },
  photo: { type: 'image' },
  notes: { type: 'text' },
}));
// One client and one field list for the whole file, as the real hooks keep them
// across renders: a new one each render re-runs the effects that read it.
const mocks = vi.hoisted(() => ({
  client: { list: async () => [] as unknown[] },
  objectFields: {
    fields: Object.entries(FIELDS).map(([name, def]) => ({ name, label: name, type: def.type, hidden: false })),
    definitions: FIELDS,
    loading: false,
    error: null,
  },
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => mocks.client }));
vi.mock('../previews/useObjectFields', () => ({ useObjectFields: () => mocks.objectFields }));

import { FlowRecipientsField } from './FlowRecipientsField';

afterEach(cleanup);

function mount(field: string, channels: string | string[]) {
  const node = { id: 'tell', type: 'notify', config: { channels } };
  const draft = { nodes: [{ id: 'start', type: 'start', config: { triggerType: 'record-after-update', objectName: 'visitor' } }, node], edges: [] };
  const onCommit = vi.fn();
  render(
    <FlowRecipientsField label="Recipients" value={[{ dialect: 'cel', source: `record.${field}` }]} onCommit={onCommit} locale="en-US" context={{ draft, node }} />,
  );
  return onCommit;
}
const suggested = () => Array.from(document.querySelectorAll('datalist option')).map((o) => (o as HTMLOptionElement).value);

describe('the fields a notification can go to (objectstack#47367)', () => {
  it('suggests user, user-lookup and email fields only', () => {
    mount('host', ['inbox']);
    expect(suggested()).toEqual(['host', 'owner_id', 'approver', 'contact_email']);
  });

  it('on a step that sends email, an email field stays with the Email field row', () => {
    mount('host', ['email']);
    expect(suggested()).toEqual(['host', 'owner_id', 'approver']);
  });

  it.each([[['sms']], [['inbox', 'sms']], ['sms']])('on a step that sends SMS, a phone field too: %o', (channels) => {
    mount('host', channels);
    expect(suggested()).toEqual(['host', 'owner_id', 'approver', 'contact_email', 'mobile']);
  });

  it('on a step that sends email and SMS, a phone field and no email field', () => {
    mount('host', ['email', 'sms']);
    expect(suggested()).toEqual(['host', 'owner_id', 'approver', 'mobile']);
  });

  it('shows a stored field of another kind and does not touch it', () => {
    const onCommit = mount('notes', ['inbox']);
    expect(screen.getByDisplayValue('notes')).toBeTruthy();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
