/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A save the starting environment did not execute (objectstack#43218): the form
 * keeps every value, offers Save again, says so in its own banner as a warning,
 * and sends nothing again by itself. Every other failure reads as before.
 */

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { toast } from '../../../ui/sonner';
// Registers the renderers at module scope, NOT inside a `beforeAll` — see
// object-ui/no-dynamic-import-in-test-hook.
import '../../../renderers';
// `react-page` reaches a dynamic `import('@object-ui/react-runtime')`: pay its load
// at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@object-ui/react-runtime';

const NOTICE =
  'The system is starting up, so this save was not submitted. Everything you entered is still here. Click "Save" again in a moment.';

let toastErrorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'id' as any);
  if (!(Element.prototype as any).scrollIntoView) {
    (Element.prototype as any).scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderForm(onSubmit: (data: any) => Promise<unknown>, extra: Record<string, unknown> = {}) {
  const Form = ComponentRegistry.get('form')!;
  return render(
    <Form
      schema={{
        type: 'form',
        mode: 'create',
        showSubmit: true,
        showCancel: false,
        submitLabel: 'Save',
        fields: [{ name: 'title', label: 'Title', type: 'input' }],
        onSubmit,
        ...extra,
      }}
    />,
  );
}

const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
const title = (container: HTMLElement) => container.querySelector('[data-field="title"] input') as HTMLInputElement;
const banner = (container: HTMLElement) => container.querySelector('[role="alert"]') as HTMLElement;

async function typeAndSave(container: HTMLElement) {
  fireEvent.change(title(container), { target: { value: 'Ship it' } });
  fireEvent.click(save());
  await waitFor(() => expect(banner(container)).toBeTruthy());
}

const declared = () =>
  Object.assign(new Error('The environment is starting.'), {
    httpStatus: 503,
    code: 'SERVICE_UNAVAILABLE',
    retryable: true,
    retryAfterSeconds: 15,
    userMessage: 'The environment is starting.',
  });

describe('form renderer: a save the starting environment did not execute (#43218)', () => {
  it('says it was not submitted, keeps the value, offers Save again and sends one request', async () => {
    const onSubmit = vi.fn().mockRejectedValue(declared());
    const { container } = renderForm(onSubmit);
    await typeAndSave(container);

    expect(banner(container).textContent).toBe(NOTICE);
    expect(container.querySelector('[data-form-not-executed]')).toBe(banner(container));
    expect(title(container).value).toBe('Ship it');
    await waitFor(() => expect(save().disabled).toBe(false));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(toastErrorSpy).not.toHaveBeenCalled();
  });

  it('names the button by its own label, and none when the host draws a button it did not label', async () => {
    const first = renderForm(vi.fn().mockRejectedValue(declared()), { submitLabel: 'Create' });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(banner(first.container)?.textContent).toContain('Click "Create" again in a moment.'));
    cleanup();

    const second = renderForm(vi.fn().mockRejectedValue(declared()), { submitLabel: undefined, showSubmit: false });
    fireEvent.submit(second.container.querySelector('form')!);
    await waitFor(() => expect(banner(second.container)?.textContent).toContain('Try again in a moment.'));
  });

  it('Save pressed again sends the same values, and the notice is gone once it is saved', async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(declared()).mockResolvedValue({ id: 'r1' });
    const { container } = renderForm(onSubmit);
    await typeAndSave(container);
    await waitFor(() => expect(save().disabled).toBe(false));

    fireEvent.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1][0]).toMatchObject({ title: 'Ship it' });
    await waitFor(() => expect(banner(container)).toBeNull());
  });

  it.each([
    ['a plain 503', Object.assign(new Error('Service Unavailable'), { httpStatus: 503 })],
    ['a 400', Object.assign(new Error('Title is taken'), { httpStatus: 400, code: 'VALIDATION_FAILED' })],
    ['a rejected fetch', new TypeError('Failed to fetch')],
  ])('%s keeps its own text and stays a failure', async (_name, err) => {
    const onSubmit = vi.fn().mockRejectedValue(err);
    const { container } = renderForm(onSubmit);
    await typeAndSave(container);

    expect(banner(container).textContent).not.toContain('was not submitted');
    expect(container.querySelector('[data-form-not-executed]')).toBeNull();
    expect(title(container).value).toBe('Ship it');
  });

  it('a save refused for its size says how many changes one save takes, as a failure (#45358)', async () => {
    const body = { error: 'Batch too large: 501 records (max 200)', code: 'BATCH_TOO_LARGE', count: 501, max: 200 };
    const onSubmit = vi.fn().mockRejectedValue(
      Object.assign(new Error(body.error), { httpStatus: 400, code: body.code, details: body }),
    );
    const { container } = renderForm(onSubmit);
    await typeAndSave(container);

    expect(banner(container).textContent).toBe(
      'This save holds 501 changes, and one save takes at most 200. Nothing was saved, and everything you entered is still here. Undo at least 301 of the changes, save, then make them again.',
    );
    expect(container.querySelector('[data-form-not-executed]')).toBeNull();
    expect(title(container).value).toBe('Ship it');
  });

  it('a different failure after the notice is drawn as a failure again', async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(declared()).mockRejectedValue(new TypeError('Failed to fetch'));
    const { container } = renderForm(onSubmit);
    await typeAndSave(container);
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(banner(container)?.textContent ?? NOTICE).not.toBe(NOTICE));
    expect(container.querySelector('[data-form-not-executed]')).toBeNull();
  });
});
