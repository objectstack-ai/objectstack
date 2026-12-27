// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's API tab gives a choice field bound to a shared list a real option
 * code in its example create body — objectstack#42846.
 *
 * The defect: a select that names a picklist (`picklist: NAME`) carries no
 * inline `options` in the authored draft the panel reads, so the sample fell
 * through to `"string"`, and the copied create answered `400
 * VALIDATION_FAILED` (`invalid_option_picklist`: the value must be one of the
 * picklist's values). The fix reads the list (`GET /meta/picklist/NAME`) and
 * takes its first option code.
 *
 * The fixture is the showcase's own list, `showcase_lead_source`
 * (`examples/app-showcase`), bound the way the field designer binds it:
 * `{ type: 'select', label, picklist }`, no options.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const get = vi.fn();
vi.mock('../metadata-admin/useMetadata.js', () => ({
  useMetadataClient: () => client,
}));
const client = { get };

import { ObjectApiPanel } from './ObjectApiPanel';

const LEAD_SOURCE = {
  name: 'showcase_lead_source',
  label: 'Lead Source',
  options: [
    { label: 'Website', value: 'website' },
    { label: 'Referral', value: 'referral' },
    { label: 'Partner', value: 'partner' },
  ],
};

function shownBody(): Record<string, unknown> {
  const pre = document.querySelector('pre');
  expect(pre).not.toBeNull();
  return JSON.parse(pre!.textContent ?? '{}') as Record<string, unknown>;
}

afterEach(() => {
  cleanup();
  get.mockReset();
});

describe('ObjectApiPanel — a picklist-bound select takes a code of its list (objectstack#42846)', () => {
  it('shows the first option code of the picklist, never "string"', async () => {
    get.mockResolvedValue(LEAD_SOURCE);
    render(
      <ObjectApiPanel
        name="qs_api"
        draft={{
          fields: {
            name: { type: 'text', label: 'Name', required: true },
            src: { type: 'select', label: 'Src', picklist: 'showcase_lead_source' },
          },
        }}
      />,
    );
    await waitFor(() => expect(shownBody().src).toBe('website'));
    expect(get).toHaveBeenCalledWith('picklist', 'showcase_lead_source');
    expect(shownBody().name).toBe('string');
  });

  it('a multi-option field bound to a picklist shows an array of one code', async () => {
    get.mockResolvedValue(LEAD_SOURCE);
    render(
      <ObjectApiPanel
        name="qs_api"
        draft={{ fields: { srcs: { type: 'multiselect', label: 'Sources', picklist: 'showcase_lead_source' } } }}
      />,
    );
    await waitFor(() => expect(shownBody().srcs).toEqual(['website']));
  });

  it('an unreadable picklist leaves a placeholder naming the list, not a value the write path refuses', async () => {
    get.mockRejectedValue(new Error('404'));
    render(
      <ObjectApiPanel
        name="qs_api"
        draft={{ fields: { src: { type: 'select', label: 'Src', picklist: 'showcase_lead_source' } } }}
      />,
    );
    await waitFor(() => expect(get).toHaveBeenCalled());
    await screen.findByText(/an option of picklist showcase_lead_source/);
    expect(shownBody().src).toBe('<an option of picklist showcase_lead_source>');
  });

  it('an inline-options select keeps its first option and reads no picklist', () => {
    render(
      <ObjectApiPanel
        name="qs_api"
        draft={{
          fields: {
            status: {
              type: 'select',
              label: 'Status',
              options: [
                { label: 'Open', value: 'open' },
                { label: 'Closed', value: 'closed' },
              ],
            },
          },
        }}
      />,
    );
    expect(shownBody().status).toBe('open');
    expect(get).not.toHaveBeenCalled();
  });

  it('a served bound field carrying the resolved options uses them without a read', () => {
    render(
      <ObjectApiPanel
        name="qs_api"
        draft={{
          fields: {
            src: { type: 'select', label: 'Src', picklist: 'showcase_lead_source', options: LEAD_SOURCE.options },
          },
        }}
      />,
    );
    expect(shownBody().src).toBe('website');
    expect(get).not.toHaveBeenCalled();
  });
});
