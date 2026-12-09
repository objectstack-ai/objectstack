// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12110, item 7's second half (ruled B, comment 6115662567): a
 * rich-text field draws no editor hint line on the anonymous public form, and
 * none on an internal console form either.
 *
 * ## What this reproduces
 *
 * The HotCRM browser pass (findings A-09 / B-08) opened a public `/f/:slug`
 * form as an anonymous visitor and found two lines of editor chrome above
 * every rich-text field: "Format: markdown" and "Rich text editor (basic)".
 * `RichTextField` drew them in its shared editing surface, on every page. The
 * ruling removes them from the widget on every surface rather than teaching
 * the widget which page it is on: a widget cannot tell the public page from an
 * internal one, and a per-surface switch on the widget contract was the option
 * not taken. So this file renders the SAME rich-text fields through both
 * routes `FormPage` serves and asks each the same question.
 *
 * ## The legs
 *
 * - `NO_HINT_LINE` — on each route, for all three registry keys this widget
 *   serves (`markdown`, `html`, `richtext`), neither line is drawn anywhere on
 *   the page.
 * - `AUTHORED_GUIDANCE_STAYS` — the control the ruling names ("the field's own
 *   help text and placeholder stay where authored guidance lives"): the
 *   authored `placeholder` reaches the editor, in the markdown editor's visual
 *   and source modes both, and the authored help text renders under the row. A change that took the guidance channel away along
 *   with the chrome fails here, not in the leg above.
 *
 * Both legs first wait for every rich-text editor to be on screen by its label
 * (`liveEditors`), so an absence is read off rendered editors: a page that
 * never loaded cannot pass as "no hint line".
 *
 * The widget sits behind `React.lazy` (`getLazyFieldWidget`), but its module
 * is loaded at import time: `FormPage` imports the `@object-ui/fields` barrel,
 * which re-exports `./widgets/RichTextField.js` statically, so the lazy factory
 * resolves from the module cache instead of racing the bounded `waitFor`
 * window (AGENTS.md, the flaky-test discipline).
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// ─── Fixture ───────────────────────────────────────────────────────────────

/** One field per registry key `RichTextField` serves. */
const OBJECT_SCHEMA = {
  name: 'hc_case',
  label: 'Case',
  fields: {
    details: { type: 'markdown', label: 'Details' },
    notes: { type: 'html', label: 'Notes' },
    body: { type: 'richtext', label: 'Body' },
  },
};

/** The rows' labels, in section order — how each editor is found on screen. */
const EDITOR_LABELS = ['Details', 'Notes', 'Body'];

/** Authored guidance on the first row: the channel the ruling keeps. */
const PLACEHOLDER = 'What happened, and when?';
const HELP_TEXT = 'Steps to reproduce help us answer faster.';

/** The form view's one section, as both routes serve it. */
const SECTION_FIELDS = [
  { field: 'details', placeholder: PLACEHOLDER, helpText: HELP_TEXT },
  'notes',
  'body',
];

/**
 * The lines the editing surface drew before this card: the format label for
 * each syntax (`markdown`; `html` for both `html` and `richtext`) and the
 * basic-editor line, which was the same for all three.
 */
const HINT_LINES = ['Format: markdown', 'Format: html', 'Rich text editor (basic)'];

type Surface = 'public' | 'internal';

function stubFetch(routes: Array<{ match: string; body: unknown }>) {
  return vi.fn(async (url: string) => {
    const route = routes.find((r) => String(url).includes(r.match));
    if (!route) throw new Error(`unstubbed fetch: ${url}`);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => route.body,
      text: async () => JSON.stringify(route.body),
    } as unknown as Response;
  });
}

/**
 * Render one of the two routes over the same object and the same section:
 * the anonymous `/f/:slug` page (`GET /forms/:slug`), or the authed internal
 * `/forms/:name` page (`GET /meta/form/:name` + `GET /meta/object/:name`).
 */
function renderSurface(surface: Surface) {
  if (surface === 'public') {
    vi.stubGlobal(
      'fetch',
      stubFetch([
        {
          match: '/forms/support',
          body: {
            slug: 'support',
            object: 'hc_case',
            form: {
              type: 'simple',
              columns: 1,
              title: 'Support request',
              sections: [{ name: 'request', label: 'Request', fields: SECTION_FIELDS }],
            },
            objectSchema: OBJECT_SCHEMA,
          },
        },
      ]),
    );
    return render(
      <MemoryRouter initialEntries={['/f/support']}>
        <Routes>
          <Route path="/f/:slug" element={<FormPage mode="public" />} />
        </Routes>
      </MemoryRouter>,
    );
  }
  vi.stubGlobal(
    'fetch',
    stubFetch([
      {
        match: '/meta/form/',
        body: {
          name: 'hc_case.intake',
          object: 'hc_case',
          label: 'Case intake',
          ...{ type: 'simple', sections: [{ label: 'Request', fields: SECTION_FIELDS }] },
        },
      },
      { match: '/meta/object/', body: OBJECT_SCHEMA },
    ]),
  );
  return render(
    <MemoryRouter initialEntries={['/forms/hc_case.intake']}>
      <Routes>
        <Route path="/forms/:name" element={<FormPage mode="internal" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Harness-kill leg: every rich-text row's editor is on screen, named by its
 * label, and there is exactly one editor per row. Its message is unlike every
 * content assertion in this file on purpose, so a harness death is never read
 * as a hint line found or missed.
 */
async function liveEditors(): Promise<HTMLElement[]> {
  // `html` edits as a source textarea; `richtext` (objectstack#40012) and
  // `markdown`'s visual mode (objectstack#40474) in the formatted editor,
  // whose control is an editable element.
  const editor = (label: string) =>
    screen.getAllByLabelText(label).find((el) => el.tagName === 'TEXTAREA' || el.getAttribute('contenteditable') === 'true');
  await waitFor(() => {
    for (const label of EDITOR_LABELS) {
      expect(editor(label)).toBeDefined();
    }
  });
  const count = document.body.querySelectorAll('textarea, [contenteditable="true"]').length;
  if (count !== EDITOR_LABELS.length) {
    throw new Error(`HARNESS DEAD 12110: expected ${EDITOR_LABELS.length} editors, found ${count}`);
  }
  return EDITOR_LABELS.map((label) => editor(label)!);
}

/**
 * Where the authored placeholder lives on an editor control. A textarea
 * carries the native `placeholder`. The formatted editor's editable element
 * has no such attribute: it carries the text as `aria-placeholder` and draws
 * it, `aria-hidden`, inside its own frame while the document is empty
 * (`FormattedEditor`). Both halves are read, so a placeholder only announced
 * or only drawn fails.
 */
function expectPlaceholder(control: HTMLElement, text: string) {
  if (control.tagName === 'TEXTAREA') {
    expect(control).toHaveAttribute('placeholder', text);
    return;
  }
  expect(control).toHaveAttribute('aria-placeholder', text);
  const frame = control.closest('[data-testid="richtext-editor"]');
  expect(frame, 'the formatted editor frame around the editable element').not.toBeNull();
  expect(Array.from(frame!.querySelectorAll('[aria-hidden="true"]')).map((el) => el.textContent)).toContain(text);
}

beforeEach(() => {
  // The console mounts the `en` catalogue above both routes; the hint lines
  // were catalogue strings, so the page is read through the same catalogue.
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  // The markdown editor remembers the mode per browser; a switch in one test
  // must not open the next one in source mode.
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each<Surface>(['public', 'internal'])('objectui#12110 — rich-text editor hints, %s form', (surface) => {
  it('NO_HINT_LINE — no rich-text field draws a format label or the basic-editor line', async () => {
    renderSurface(surface);
    await liveEditors();

    const page = document.body.textContent ?? '';
    for (const line of HINT_LINES) {
      expect(page).not.toContain(line);
    }
  });

  it('AUTHORED_GUIDANCE_STAYS — the placeholder reaches the editor and the help text renders', async () => {
    renderSurface(surface);
    const [details] = await liveEditors();

    // A `markdown` row opens in the visual editor; its source mode is the
    // other half of the same field and carries the same placeholder.
    expect(details.getAttribute('contenteditable'), 'the markdown row opens in the visual editor').toBe('true');
    expectPlaceholder(details, PLACEHOLDER);
    fireEvent.click(screen.getByTestId('markdown-mode-source'));
    const source = await waitFor(() => {
      const textarea = screen.getAllByLabelText('Details').find((el) => el.tagName === 'TEXTAREA');
      expect(textarea).toBeDefined();
      return textarea!;
    });
    expectPlaceholder(source, PLACEHOLDER);
    expect(screen.getByText(HELP_TEXT)).toBeInTheDocument();
  });
});
