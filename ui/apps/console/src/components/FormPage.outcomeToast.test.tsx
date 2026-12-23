// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#7252 — a form never ends on a screen that asserts BOTH outcomes.
 *
 * The card was filed against the console's WIZARD path, where the refusal and
 * the confirmation are raised by two different modules (`@object-ui/components`'
 * form renderer and `@object-ui/plugin-form`'s `WizardForm`); that end-to-end
 * flow is pinned in
 * `packages/plugin-form/src/WizardForm.outcomeToastSupersede.test.tsx`.
 *
 * This page carried the SAME defect in a single function. `handleSubmit` clears
 * the `error` banner at the top of every attempt but published its toast under
 * sonner's auto-generated id, so nothing here could retire it: a refused submit
 * left its toast up, and the confirmation of the retry landed beside it. Both
 * outcomes now travel under one per-form id, so the later one supersedes the
 * earlier in place.
 *
 * ## Why the assertion is a registry rather than a call count
 *
 * `toast.error` was called and `toast.success` was called is true both before
 * and after the fix — it is exactly the reading under which the defect looks
 * fine. What the card is about is what remains ON SCREEN, so `sonner` is
 * replaced by a registry modelling the one behaviour the fix relies on: raising
 * a toast under an id the registry already holds REPLACES that entry.
 *
 * ## Reverse verification — predicted, then measured
 *
 * Dropping `{ id: outcomeToastId }` from the two submit-outcome toasts turns
 * the first test RED (two entries on screen: the refusal and the confirmation)
 * and leaves the second one — which asserts that the redirect refusal is NOT
 * folded into that id — green, since it never depended on the id at all.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';
// Before a public form shows its thank-you panel, it reads the submit answer
// with a schema module it loads with `import()` (`readThankYouAnswerFields`).
// Importing it here pays that first load, the `@objectstack/spec/api` graph, at
// collection, so no case's wait for that panel measures it.
import '../specApiSchemas';

type ToastEntry = { type: string; message: string };

const { toastRegistry, fakeToast } = vi.hoisted(() => {
  const toastRegistry = new Map<string | number, { type: string; message: string }>();
  let auto = 0;
  const raise =
    (type: string) =>
    (message: unknown, options?: { id?: string | number }) => {
      // No id is sonner's auto-id — a NEW toast every time, which is precisely
      // the pre-fix behaviour that let two outcomes share the screen.
      const id = options?.id ?? `auto:${(auto += 1)}`;
      toastRegistry.set(id, { type, message: String(message) });
      return id;
    };
  const fakeToast = {
    success: raise('success'),
    error: raise('error'),
    info: raise('info'),
    warning: raise('warning'),
    dismiss: (id?: string | number) => {
      if (id === undefined) toastRegistry.clear();
      else toastRegistry.delete(id);
      return id;
    },
  };
  return { toastRegistry, fakeToast };
});

vi.mock('sonner', () => ({ toast: fakeToast }));

/** What the submitter can actually see, in the order sonner holds it. */
const onScreen = (): ToastEntry[] => [...toastRegistry.values()];

const publicPayload = (submitBehavior?: unknown) => ({
  slug: 'contact-us',
  object: 'showcase_inquiry',
  label: 'Contact us',
  form: {
    type: 'simple',
    sections: [{ fields: ['title'] }],
    ...(submitBehavior ? { submitBehavior } : {}),
  },
  objectSchema: { name: 'showcase_inquiry', fields: { title: { type: 'text', label: 'Title' } } },
});

/**
 * Answers the form resolver, then refuses the first N submits with a 400 the
 * way the reported flow was refused, and accepts every one after that.
 */
function stubFetchRefusingFirst(refusals: number, payload: Record<string, unknown>) {
  let posts = 0;
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts += 1;
      if (posts <= refusals) {
        return {
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          text: async () => 'Invalid project status transition.',
          json: async () => ({ error: 'Invalid project status transition.' }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 201,
        statusText: 'Created',
        json: async () => ({ object: 'showcase_inquiry', id: 'inq-1', record: { id: 'inq-1' } }),
        text: async () => '{}',
      } as unknown as Response;
    }
    if (!String(url).includes('/forms/')) throw new Error(`unstubbed fetch: ${url}`);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    } as unknown as Response;
  });
}

const renderPublic = () =>
  render(
    <MemoryRouter initialEntries={['/f/contact-us']}>
      <Routes>
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  toastRegistry.clear();
  // FormPage's feedback chrome reads the i18n catalogue (objectui#11039)
  // through the provider `main.tsx` mounts above this route. The app's own
  // factory registers its instance as react-i18next's global, which is how
  // this unwrapped route reaches the `en` pack; the harness restores the
  // global after every test (`installI18nGlobalReset`).
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FormPage — the later submit outcome supersedes the earlier one', () => {
  it('leaves only the confirmation after a refused submit is retried and accepted', async () => {
    vi.stubGlobal('fetch', stubFetchRefusingFirst(1, publicPayload()));
    renderPublic();

    await screen.findByLabelText(/Title/);
    await userEvent.type(screen.getByLabelText(/Title/), 'Ship it');

    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(onScreen()).toHaveLength(1));
    expect(onScreen()[0].type).toBe('error');
    expect(onScreen()[0].message).toContain('Invalid project status transition.');

    // The retry the card describes: same form, same page, and it is accepted.
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    expect(await screen.findByText('Your submission has been received successfully.')).toBeInTheDocument();

    await waitFor(() => expect(onScreen()).toEqual([{ type: 'success', message: 'Submitted' }]));
  });

  /**
   * The objectui#4190 arm is NOT a submit outcome: the write succeeded and only
   * the declared destination is out of contract, so its refusal has to stay
   * readable BESIDE the confirmation. It therefore keeps its own toast — folding
   * it into the shared id would silently delete the confirmation of a write that
   * really happened.
   */
  it('keeps a refused redirect destination beside the confirmation it qualifies', async () => {
    vi.stubGlobal(
      'fetch',
      stubFetchRefusingFirst(0, publicPayload({ kind: 'redirect', url: 'https://evil.example/x' })),
    );
    renderPublic();

    await screen.findByLabelText(/Title/);
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));

    await waitFor(() => expect(onScreen()).toHaveLength(2));
    expect(onScreen().map((e) => e.type)).toEqual(['success', 'error']);
  });
});

/**
 * objectstack#43218: the environment was still starting and executed nothing.
 * The page says so once, above the buttons, and keeps what was typed. The two
 * body shapes a server answers with are both read.
 */
describe('FormPage: a submit the starting environment did not execute', () => {
  const retry = { code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: 15 };
  const refusing = (body: unknown) => {
    const answers = stubFetchRefusingFirst(0, publicPayload());
    return vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? ({
            ok: false,
            status: 503,
            statusText: 'Service Unavailable',
            text: async () => JSON.stringify(body),
            json: async () => body,
          } as unknown as Response)
        : answers(url, init));
  };
  const posts = (fetchStub: ReturnType<typeof refusing>) =>
    fetchStub.mock.calls.filter(([, init]) => init?.method === 'POST').length;

  it.each([
    ['flat', { error: 'The environment is starting.', ...retry }],
    ['wrapped', { success: false, error: { message: 'The environment is starting.', ...retry } }],
  ])('says it was not submitted, keeps the value, one request (%s body)', async (_shape, body) => {
    const fetchStub = refusing(body);
    vi.stubGlobal('fetch', fetchStub);
    renderPublic();
    await screen.findByLabelText(/Title/);
    await userEvent.type(screen.getByLabelText(/Title/), 'Ship it');
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('this save was not submitted'));
    expect(screen.getByRole('alert')).toHaveTextContent('Click "Submit" again');
    expect(screen.getByLabelText(/Title/)).toHaveValue('Ship it');
    expect(screen.getByRole('button', { name: /Submit/ })).toBeEnabled();
    expect(onScreen()).toEqual([]);
    expect(posts(fetchStub)).toBe(1);
  });

  it('a plain 503 stays a failure', async () => {
    vi.stubGlobal('fetch', refusing({ error: 'Service Unavailable' }));
    renderPublic();
    await screen.findByLabelText(/Title/);
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(onScreen()).toHaveLength(1));
    expect(onScreen()[0].type).toBe('error');
    expect(screen.queryByText(/was not submitted/)).toBeNull();
  });
});

/**
 * objectstack-ai/objectstack#40503 — an internal submit names the record it
 * wrote (`ux-conventions.write-feedback`), as the primary New dialog does:
 * `Task "Quarterly review" created`, through the shared `recordSaveMessage`.
 * The public route above keeps its bare "Submitted".
 */
describe('FormPage — an internal submit confirms with the record-named message', () => {
  const TASK_FIELDS = {
    title: { type: 'text', label: 'Title' },
    notes: { type: 'textarea', label: 'Notes' },
  };

  function json(ok: boolean, status: number, body: unknown): Response {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return {
      ok,
      status,
      statusText: ok ? 'OK' : 'Refused',
      json: async () => JSON.parse(text),
      text: async () => text,
    } as unknown as Response;
  }

  /**
   * The internal form route: the view, the object, the edit read, and writes
   * answering the spec's `{ object, id, record }` triple with `saved` — after
   * refusing the first `refusals` of them.
   */
  function renderInternal(opts: {
    saved: Record<string, unknown>;
    fields?: Record<string, unknown>;
    nameField?: string;
    recordId?: string;
    refusals?: number;
  }) {
    let writes = 0;
    const fields = opts.fields ?? TASK_FIELDS;
    const view = {
      name: 'showcase_task.tabbed',
      object: 'showcase_task',
      type: 'simple',
      sections: [{ fields: Object.keys(fields) }],
    };
    const object = {
      name: 'showcase_task',
      label: 'Task',
      fields,
      ...(opts.nameField ? { nameField: opts.nameField } : {}),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST' || init?.method === 'PATCH') {
          writes += 1;
          if (writes <= (opts.refusals ?? 0)) {
            return json(false, 400, { error: 'Invalid project status transition.' });
          }
          return json(true, init.method === 'POST' ? 201 : 200, {
            object: 'showcase_task',
            id: opts.saved.id,
            record: opts.saved,
          });
        }
        if (String(url).includes('/meta/form/')) return json(true, 200, view);
        if (String(url).includes('/meta/object/')) return json(true, 200, object);
        if (opts.recordId && String(url).includes(`/data/showcase_task/${opts.recordId}`)) {
          return json(true, 200, {
            object: 'showcase_task',
            id: opts.recordId,
            record: { id: opts.recordId, title: 'Draft plan' },
          });
        }
        throw new Error(`unstubbed fetch: ${url}`);
      }),
    );
    const entry = opts.recordId
      ? `/forms/showcase_task.tabbed?recordId=${opts.recordId}`
      : '/forms/showcase_task.tabbed';
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/forms/:name" element={<FormPage mode="internal" />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('a create names the record, and still replaces an earlier refusal in place', async () => {
    renderInternal({ saved: { id: 't-1', title: 'Quarterly review' }, refusals: 1 });

    await userEvent.type(await screen.findByLabelText(/Title/), 'Quarterly review');
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(onScreen()).toHaveLength(1));
    expect(onScreen()[0].type).toBe('error');

    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() =>
      expect(onScreen()).toEqual([{ type: 'success', message: 'Task "Quarterly review" created' }]),
    );
  });

  it('a create whose record has no name says the object was created', async () => {
    renderInternal({
      fields: { progress: { type: 'number', label: 'Progress' } },
      saved: { id: 't-2', progress: 40 },
    });

    await userEvent.type(await screen.findByLabelText(/Progress/), '40');
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() =>
      expect(onScreen()).toEqual([{ type: 'success', message: 'Task created successfully' }]),
    );
  });

  it('a create names the record by the declared nameField, not the derived name', async () => {
    renderInternal({
      fields: { ...TASK_FIELDS, code: { type: 'text', label: 'Code' } },
      nameField: 'code',
      saved: { id: 't-4', title: 'Quarterly review', code: 'TSK-7' },
    });

    await userEvent.type(await screen.findByLabelText(/Title/), 'Quarterly review');
    await userEvent.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() =>
      expect(onScreen()).toEqual([{ type: 'success', message: 'Task "TSK-7" created' }]),
    );
  });

  it('an edit names the record it updated', async () => {
    renderInternal({ recordId: 't-3', saved: { id: 't-3', title: 'Final plan' } });

    const title = await screen.findByDisplayValue('Draft plan');
    await userEvent.clear(title);
    await userEvent.type(title, 'Final plan');
    await userEvent.click(screen.getByRole('button', { name: /Submit|Save|Update/ }));
    await waitFor(() =>
      expect(onScreen()).toEqual([{ type: 'success', message: 'Task "Final plan" updated' }]),
    );
  });
});
