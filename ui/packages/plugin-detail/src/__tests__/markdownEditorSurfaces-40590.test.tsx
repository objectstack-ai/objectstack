/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40590 — every surface that edits a `markdown` field mounts the
 * one editor the record form mounts: `RichTextField`'s visual / source editor
 * (objectstack#40474), with its pre-check and its source fallback.
 *
 * The surfaces, each driven through its real host:
 *
 * - the record form's widget (`RichTextField`), the reference;
 * - the long-text tab's Edit and Add on the synthesized record page
 *   (objectstack#40473), which open the long-content panel;
 * - a field row's click on the record page's field face, the same panel;
 * - the panel's Expand, the fullscreen dialog;
 * - the whole-record edit session of a details section, and the header
 *   highlights inside it (`InlineFieldInput`).
 *
 * The editor is recognised by what only it draws: its root
 * (`markdown-editor-visual` / `markdown-editor-source`), the 「可视 | 源码」
 * radio group and its toolbar. Beside it, on the tab: an unedited save writes
 * the stored bytes (nothing at all), an edit writes Markdown, out-of-subset
 * content opens in source with the one-line reason, and `html` / `richtext`
 * keep their own editors.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DetailViewSection } from '@object-ui/types';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
// The registry must hold the record renderers and the field widgets before the
// first render, and the editors load behind `import()`: all imported at module
// scope so the lazy boundaries resolve at once (ui/AGENTS.md, flaky-test
// discipline).
import '@object-ui/components';
import '@object-ui/fields';
import { RichTextField } from '../../../fields/src/widgets/RichTextField';
import { MODE_STORAGE_KEY } from '../../../fields/src/widgets/rich-text-editor/MarkdownEditor';
import '../../../fields/src/widgets/rich-text-editor/RichTextEditor';
import '../index';
import { DetailSection } from '../DetailSection';
import { DefaultRecordPageContext, DetailsColumnCapContext } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext } from '../recordFieldList';
import { HeaderHighlight } from '../HeaderHighlight';
import { RecordPageColumns } from '../RecordPageColumns';
import { buildDefaultPageSchema, type ObjectDefLike } from '../synth/buildDefaultPageSchema';
import { buildDefaultPageColumns } from '../synth/recordPageColumns';

/** `useRecordEditable`'s explain probe, answered with its fail-open 501 (the binding suites do the same). */
vi.stubGlobal('fetch', (async () => new Response(null, { status: 501 })) as unknown as typeof globalThis.fetch);

let width = 0;
beforeEach(() => {
  width = 1600;
  localStorage.removeItem(MODE_STORAGE_KEY);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.removeItem(MODE_STORAGE_KEY);
});

/** In the visual editor's subset, but not in its canonical style: a rewrite would change `*` to `-`. */
const STORED = 'Open the sign-in page first.\n\n* Wi-Fi\n* Printing\n';
/** An image is outside the visual subset (objectstack#40474 item 7). */
const OUT_OF_SUBSET = 'See the diagram:\n\n![router](https://example.com/router.png)\n';
const REASON = 'This content has formatting the visual editor cannot keep, so it opened in source mode.';

const article = {
  name: 'article',
  label: 'Article',
  fieldGroups: [{ key: 'basic', label: 'Basic' }],
  fields: {
    title: { name: 'title', label: 'Title', type: 'text', group: 'basic' },
    body: { name: 'body', label: 'Body', type: 'markdown', group: 'basic' },
    status: { name: 'status', label: 'Status', type: 'text', group: 'basic' },
  },
};
const RECORD = { id: 'a1', title: 'Wi-Fi and printing FAQ', body: STORED, status: 'published', updated_at: 'v1' };

/** The synthesized record page, with the article's body in its own tab (objectstack#40473). */
function drawPage(def: Record<string, unknown> = article, data: Record<string, unknown> = RECORD) {
  const columns = buildDefaultPageColumns(buildDefaultPageSchema(def as ObjectDefLike, { related: [], hideDiscussion: true }))!;
  expect(columns, 'the synthesized page lays out').not.toBeNull();
  const dataSource = { update: vi.fn(async (..._args: unknown[]) => ({})) };
  render(
    <InlineEditProvider canEdit>
      <RecordContextProvider objectName="article" recordId="a1" data={data} objectSchema={def} dataSource={dataSource as any}>
        <RecordPageColumns tier="wide" columns={columns} fullPage onEnlargeRelated={vi.fn()} />
      </RecordContextProvider>
      <div data-testid="elsewhere">elsewhere</div>
    </InlineEditProvider>,
  );
  return { dataSource };
}

const layerOf = (name: string) => document.querySelector(`[data-field-in-place-editor="${name}"]`) as HTMLElement | null;

/**
 * THE assertion: `scope` holds the form's markdown editor, in `mode`, with its
 * radio group (and, visually, its toolbar and editable element).
 */
async function expectMarkdownEditor(scope: () => HTMLElement | null, mode: 'visual' | 'source' = 'visual') {
  const root = await waitFor(() => {
    const el = scope()?.querySelector<HTMLElement>(`[data-testid="markdown-editor-${mode}"]`);
    expect(el, `the markdown editor, in ${mode} mode`).toBeTruthy();
    return el as HTMLElement;
  });
  const radios = root.querySelector('[role="radiogroup"][data-testid="markdown-mode-switch"]');
  expect(radios, 'the Visual | Source switch').not.toBeNull();
  expect(radios!.querySelector(`[data-testid="markdown-mode-${mode}"]`)!.getAttribute('aria-checked')).toBe('true');
  if (mode === 'visual') {
    expect(root.querySelector('[role="toolbar"]'), 'the markdown toolbar').not.toBeNull();
    expect(root.querySelector('[contenteditable="true"]'), 'the visual editor').not.toBeNull();
    expect(root.querySelector('textarea'), 'no source textarea in visual mode').toBeNull();
  } else {
    expect(root.querySelector('textarea')).not.toBeNull();
  }
  return root;
}

/** The part of the TipTap editor these tests drive (TipTap stores it on the editable element). */
interface Editor {
  commands: { insertContentAt: (position: number, content: string) => boolean };
  state: { doc: { content: { size: number } } };
}
const editorIn = (root: HTMLElement): Editor => {
  const editor = (root.querySelector('[contenteditable="true"]') as HTMLElement & { editor?: Editor }).editor;
  expect(editor, 'the editable element carries its editor').toBeDefined();
  return editor!;
};

async function openFromTab() {
  const { dataSource } = drawPage();
  fireEvent.click(document.querySelector('[data-long-text-tab-edit]') as HTMLElement);
  await waitFor(() => expect(layerOf('body')).not.toBeNull());
  return { dataSource };
}

describe('every editing surface of a markdown field mounts the form\'s editor (objectstack#40590)', () => {
  it('the record form (the reference): RichTextField', async () => {
    render(<RichTextField field={{ name: 'body', type: 'markdown', label: 'Body' } as any} value={STORED} onChange={vi.fn()} />);
    await expectMarkdownEditor(() => document.body);
  });

  it('the long-text tab: Edit opens it in the long-content panel, visual by default', async () => {
    await openFromTab();
    const panel = () => layerOf('body')?.querySelector<HTMLElement>('[data-long-content-editor="markdown"]') ?? null;
    await expectMarkdownEditor(panel);
    // The panel adds no toggle of its own: the switch is the editor's.
    expect(screen.queryByRole('button', { name: 'Write' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('the long-text tab, empty: Add opens it too', async () => {
    drawPage(article, { ...RECORD, body: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Add Body' }));
    await expectMarkdownEditor(() => layerOf('body'));
  });

  it('a field row on the record page\'s field face: a click opens it', async () => {
    // A composed section that draws the body beside another field is a row,
    // not the tab's face; the click opens the same panel.
    const section = { fields: [{ name: 'title', label: 'Title' }, { name: 'body', label: 'Body' }] } as unknown as DetailViewSection;
    function Section() {
      const inline = useInlineEdit();
      return (
        <DetailSection
          section={section}
          data={{ ...RECORD, ...(inline?.draft ?? {}) }}
          objectSchema={article}
          objectName="article"
          isEditing={inline?.editing ?? false}
          onFieldChange={inline?.setField}
          onEnterInlineEdit={vi.fn()}
        />
      );
    }
    render(
      <RecordContextProvider objectName="article" recordId="a1" data={RECORD} objectSchema={article as any} dataSource={{ update: vi.fn() } as any}>
        <InlineEditProvider canEdit>
          <DefaultRecordPageContext.Provider value>
            <DetailsColumnCapContext.Provider value={1}>
              <RecordFieldListContext.Provider value={{ showEmpty: true, toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() }}>
                <Section />
              </RecordFieldListContext.Provider>
            </DetailsColumnCapContext.Provider>
          </DefaultRecordPageContext.Provider>
        </InlineEditProvider>
      </RecordContextProvider>,
    );
    const row = document.querySelector('[data-detail-field="body"]') as HTMLElement;
    fireEvent.click(row.querySelector('[title="Click to edit"]') as HTMLElement);
    await expectMarkdownEditor(() => layerOf('body'));
  });

  it('the panel\'s Expand: the fullscreen dialog', async () => {
    await openFromTab();
    await expectMarkdownEditor(() => layerOf('body'));
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const dialog = await screen.findByTestId('long-content-fullscreen-dialog');
    await expectMarkdownEditor(() => dialog);
    expect(dialog.querySelector('[data-long-content-mode]'), 'no panel toggle in the dialog either').toBeNull();
  });

  it('the whole-record edit session of a details section', async () => {
    const { container } = render(
      <DetailSection
        section={{ fields: [{ name: 'body', label: 'Body' }] } as unknown as DetailViewSection}
        data={RECORD}
        objectSchema={article}
        isEditing
        onEnterInlineEdit={vi.fn()}
      />,
    );
    await expectMarkdownEditor(() => container);
  });

  it('the header highlights inside the edit session', async () => {
    function EnterEdit() {
      const inline = useInlineEdit();
      return <button type="button" onClick={() => inline!.enter('body')}>enter-edit</button>;
    }
    const { container } = render(
      <InlineEditProvider canEdit>
        <HeaderHighlight fields={[{ name: 'body', label: 'Body' }]} data={RECORD} objectSchema={article} />
        <EnterEdit />
      </InlineEditProvider>,
    );
    fireEvent.click(screen.getByText('enter-edit'));
    await expectMarkdownEditor(() => container);
  });
});

describe('the tab\'s editor keeps the form editor\'s fidelity rules (objectstack#40590 acceptance)', () => {
  it('an unedited save writes the stored bytes: nothing is written, though the value is not in canonical style', async () => {
    const { dataSource } = await openFromTab();
    await expectMarkdownEditor(() => layerOf('body'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(layerOf('body')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('CONTROL: a visual edit and Save write Markdown, once', async () => {
    const { dataSource } = await openFromTab();
    const root = await expectMarkdownEditor(() => layerOf('body'));
    const editor = editorIn(root);
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, '<p>Ask IT.</p>');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ body: 'Open the sign-in page first.\n\n- Wi-Fi\n- Printing\n\nAsk IT.' });
  });

  it('the Source switch shows the stored bytes in the textarea', async () => {
    await openFromTab();
    await expectMarkdownEditor(() => layerOf('body'));
    fireEvent.click(screen.getByRole('radio', { name: 'Source' }));
    const root = await expectMarkdownEditor(() => layerOf('body'), 'source');
    expect((root.querySelector('textarea') as HTMLTextAreaElement).value).toBe(STORED);
  });

  it('out-of-subset content opens in source with the one-line reason, and an unedited save writes nothing', async () => {
    const { dataSource } = drawPage(article, { ...RECORD, body: OUT_OF_SUBSET });
    fireEvent.click(document.querySelector('[data-long-text-tab-edit]') as HTMLElement);
    const root = await expectMarkdownEditor(() => layerOf('body'), 'source');
    expect((root.querySelector('textarea') as HTMLTextAreaElement).value).toBe(OUT_OF_SUBSET);
    const notice = root.querySelector('[data-testid="richtext-source-notice"]') as HTMLElement;
    expect(notice.textContent).toBe(REASON);
    expect(root.querySelector('textarea')!.getAttribute('aria-describedby')).toContain(notice.id);
    expect(screen.getByRole('radio', { name: 'Visual' }).getAttribute('title')).toBe(REASON);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(layerOf('body')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });
});

describe('CONTROL: html and richtext keep their own editors on the tab', () => {
  it.each([
    ['html', '<p>Hello html</p>'],
    ['richtext', '<p>Hello rich</p>'],
  ])('%s', async (type, value) => {
    const def = { ...article, fields: { ...article.fields, body: { ...article.fields.body, type } } };
    drawPage(def, { ...RECORD, body: value });
    fireEvent.click(document.querySelector('[data-long-text-tab-edit]') as HTMLElement);
    const panel = await waitFor(() => {
      const el = layerOf('body')?.querySelector<HTMLElement>(`[data-long-content-editor="${type}"]`);
      expect(el).toBeTruthy();
      return el as HTMLElement;
    });
    if (type === 'html') {
      // Source beside Write | Preview (objectstack#40011).
      await waitFor(() => expect((panel.querySelector('textarea') as HTMLTextAreaElement).value).toBe(value));
      expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    } else {
      // The formatted HTML editor with its Source toggle (objectstack#40012).
      await waitFor(() => expect(panel.querySelector('[contenteditable="true"]')).not.toBeNull());
      expect(screen.getByRole('button', { name: 'Source' }).getAttribute('data-long-content-mode')).toBe('source');
    }
    expect(panel.querySelector('[data-testid^="markdown-editor-"]')).toBeNull();
  });
});
