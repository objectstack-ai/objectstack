/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40011 — on the record page a `markdown`, `html` or `richtext`
 * value opens the long-content panel: its own size, Save and Cancel in a
 * footer, Expand to the fullscreen dialog. `html` is written as source beside
 * Write | Preview; Preview draws the read renderer, so HTML is sanitized as on
 * the read face. Esc over a changed value asks first; an unchanged value writes
 * nothing. The save rules are the panel's, the same for every type, so they are
 * driven here through the source editor; `markdown` is written in the record
 * form's visual / source editor (markdownEditorSurfaces-40590.test.tsx) and
 * `richtext` in its formatted editor (LongContentEditorPanel.richtext-40012.test.tsx).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DetailViewSection } from '@object-ui/types';
import { getCellRenderer } from '@object-ui/fields';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
// The source editor loads behind `React.lazy`: import it at module scope so the
// lazy factory resolves at once (ui/AGENTS.md, flaky-test discipline).
import '../../../fields/src/widgets/RichTextField';
import { DetailSection } from '../DetailSection';
import { DefaultRecordPageContext, DetailsColumnCapContext } from '../defaultRecordPage';
import { createEmptyFieldTally, RecordFieldListContext } from '../recordFieldList';
import { LONG_CONTENT_FACES, LONG_CONTENT_LAYER_CLASS, LONG_CONTENT_TYPES } from '../LongContentEditorPanel';

const OBJECT = 'zoo';
const objectSchema = {
  name: OBJECT,
  fields: {
    f_markdown: { type: 'markdown', label: 'Markdown' },
    f_html: { type: 'html', label: 'HTML' },
    f_richtext: { type: 'richtext', label: 'Rich text' },
  },
};

const section = {
  title: 'Long content',
  fields: [
    { name: 'f_markdown', label: 'Markdown' },
    { name: 'f_html', label: 'HTML' },
    { name: 'f_richtext', label: 'Rich text' },
  ],
} as unknown as DetailViewSection;

const record = {
  id: 'r1',
  f_markdown: 'Plain **bold** words',
  f_html: '<p>Hello html</p>',
  f_richtext: '<p>Hello rich</p>',
  updated_at: '2026-12-07T00:00:00.000Z',
};

function Section() {
  const inline = useInlineEdit();
  return (
    <DetailSection
      section={section}
      data={{ ...record, ...(inline?.draft ?? {}) }}
      objectSchema={objectSchema}
      objectName={OBJECT}
      isEditing={inline?.editing ?? false}
      onFieldChange={inline?.setField}
      onEnterInlineEdit={vi.fn()}
    />
  );
}

function setup() {
  const dataSource = { update: vi.fn(async (..._args: unknown[]) => ({})) };
  const reread = vi.fn(async () => {});
  render(
    <RecordContextProvider
      objectName={OBJECT}
      recordId="r1"
      data={record}
      objectSchema={objectSchema as any}
      dataSource={dataSource as any}
      reread={reread}
    >
      <InlineEditProvider canEdit>
        <DefaultRecordPageContext.Provider value>
          <DetailsColumnCapContext.Provider value={1}>
            <RecordFieldListContext.Provider
              value={{ showEmpty: true, toggleShowEmpty: vi.fn(), emptyFields: createEmptyFieldTally() }}
            >
              <Section />
              <div data-testid="elsewhere">elsewhere</div>
            </RecordFieldListContext.Provider>
          </DetailsColumnCapContext.Provider>
        </DefaultRecordPageContext.Provider>
      </InlineEditProvider>
    </RecordContextProvider>,
  );
  return { dataSource, reread };
}

const layerOf = (name: string) =>
  document.querySelector(`[data-field-in-place-editor="${name}"]`) as HTMLElement | null;
const panelOf = (name: string) => layerOf(name)?.querySelector('[data-long-content-editor]') as HTMLElement | null;

/** One click on the row's value (the markdown read face loads lazily, so its text is not the target). */
async function open(name: string, _valueText: string) {
  const row = document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement;
  fireEvent.click(row.querySelector('[title="Click to edit"]') as HTMLElement);
  await waitFor(() => expect(panelOf(name)).not.toBeNull());
  const area = await waitFor(() => {
    const el = layerOf(name)!.querySelector('textarea');
    expect(el).not.toBeNull();
    return el as HTMLTextAreaElement;
  });
  return area;
}

const clickElsewhere = () => {
  const target = screen.getByTestId('elsewhere');
  fireEvent.pointerDown(target);
  fireEvent.mouseDown(target);
  fireEvent.click(target);
};

afterEach(() => {
  cleanup();
  delete (window as any).__longContentPwned;
});

describe('the long-content panel opens on one click (objectstack#40011)', () => {
  it.each([
    ['f_html', 'html', 'Hello html'],
    // `richtext` opens its formatted editor instead (objectstack#40012,
    // LongContentEditorPanel.richtext-40012.test.tsx), and `markdown` the
    // record form's visual / source editor (markdownEditorSurfaces-40590.test.tsx).
  ])('%s opens the panel at its own size, with the source editor', async (name, type, text) => {
    setup();
    const area = await open(name, text);
    expect(panelOf(name)!.getAttribute('data-long-content-editor')).toBe(type);
    expect(layerOf(name)!.className).toContain(LONG_CONTENT_LAYER_CLASS);
    // The other faces' shared width rule is not applied to this layer.
    expect(layerOf(name)!.className).not.toContain('max-w-[min(32rem');
    expect(area.value).toBe(record[name as keyof typeof record]);
    // Header: the label, the toggle, Expand. Footer: the hint, Cancel, Save.
    expect(panelOf(name)!.textContent).toContain(objectSchema.fields[name as keyof typeof objectSchema.fields].label);
    expect(screen.getByRole('button', { name: 'Write' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Preview' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Expand' })).toBeTruthy();
    expect(panelOf(name)!.textContent).toMatch(/↵ to save · Esc to cancel/);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });
});

describe('Preview draws the read face', () => {
  it('the faces table offers Preview for the source-edited type, drawn by the read renderer', () => {
    for (const type of LONG_CONTENT_TYPES) {
      // `richtext` is written formatted, so its toggle is "Source"
      // (objectstack#40012); `markdown`'s visual mode is its own preview, and
      // its "Visual | Source" switch is the editor's (objectstack#40590).
      expect(LONG_CONTENT_FACES[type]?.preview, type).toBe(type === 'html');
    }
    // The read face of all three is the rich-text table's renderer, the one the
    // grid and the record page's read row resolve too.
    expect(getCellRenderer('html')).toBe(getCellRenderer('richtext'));
  });

  it('Preview shows the typed text formatted, and Write returns to the source', async () => {
    setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: '<h2>Typed heading</h2>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = panelOf('f_html')!.querySelector('[data-long-content-preview]') as HTMLElement;
    expect(preview).not.toBeNull();
    expect(preview.querySelector('h2')?.textContent).toBe('Typed heading');
    expect(panelOf('f_html')!.querySelector('textarea')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Write' }));
    await waitFor(() => expect(panelOf('f_html')!.querySelector('textarea')?.value).toBe('<h2>Typed heading</h2>'));
  });

  it('a <script> typed into html is not executed or kept in Preview', async () => {
    setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, {
      target: {
        value: '<p>safe text</p><script>window.__longContentPwned = 1</script><img src="x" onerror="window.__longContentPwned = 2">',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = panelOf('f_html')!.querySelector('[data-long-content-preview]') as HTMLElement;
    expect(preview.textContent).toContain('safe text');
    expect(preview.querySelector('script')).toBeNull();
    expect(preview.querySelector('[onerror]')).toBeNull();
    expect((window as any).__longContentPwned).toBeUndefined();
  });
});

describe('save rules', () => {
  it('Save writes the field once, closes the panel and reads the record again', async () => {
    const { dataSource, reread } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: '<h2>New</h2>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update).toHaveBeenCalledWith(OBJECT, 'r1', { f_html: '<h2>New</h2>' }, { ifMatch: record.updated_at });
    await waitFor(() => expect(layerOf('f_html')).toBeNull());
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it('Enter is a new line and Ctrl+Enter saves', async () => {
    const { dataSource } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: '<p>one</p>\n<p>two</p>' } });
    fireEvent.keyDown(area, { key: 'Enter' });
    expect(dataSource.update).not.toHaveBeenCalled();
    fireEvent.keyDown(area, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_html: '<p>one</p>\n<p>two</p>' });
  });

  it('a click outside saves', async () => {
    const { dataSource } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: '<p>changed</p>' } });
    clickElsewhere();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_html: '<p>changed</p>' });
  });

  it('an unchanged value writes nothing, by Save or by a click outside', async () => {
    const { dataSource } = setup();
    await open('f_html', 'Hello html');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(layerOf('f_html')).toBeNull());
    await open('f_html', 'Hello html');
    clickElsewhere();
    await waitFor(() => expect(layerOf('f_html')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('Esc over an unchanged value closes at once', async () => {
    const { dataSource } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.keyDown(area, { key: 'Escape' });
    await waitFor(() => expect(layerOf('f_html')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('Esc over a changed value asks "Discard changes?" first; Keep editing keeps the text', async () => {
    const { dataSource } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: 'draft text' } });
    fireEvent.keyDown(area, { key: 'Escape' });
    expect(await screen.findByText('Discard changes?')).toBeTruthy();
    expect(layerOf('f_html')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect((layerOf('f_html')!.querySelector('textarea') as HTMLTextAreaElement).value).toBe('draft text');
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('asked, Discard (or Esc again) throws the edit away and writes nothing', async () => {
    const { dataSource } = setup();
    let area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: 'draft text' } });
    fireEvent.keyDown(area, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(layerOf('f_html')).toBeNull());

    area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: 'second draft' } });
    fireEvent.keyDown(area, { key: 'Escape' });
    await screen.findByText('Discard changes?');
    fireEvent.keyDown(layerOf('f_html')!, { key: 'Escape' });
    await waitFor(() => expect(layerOf('f_html')).toBeNull());
    expect(dataSource.update).not.toHaveBeenCalled();
  });
});

describe('Expand opens the fullscreen editor', () => {
  it('with the typed text; Save there writes once and returns to the page', async () => {
    const { dataSource } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: 'typed in the panel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const dialog = await screen.findByTestId('long-content-fullscreen-dialog');
    expect(layerOf('f_html')).toBeNull();
    const dialogArea = await waitFor(() => {
      const el = dialog.querySelector('textarea');
      expect(el).not.toBeNull();
      return el as HTMLTextAreaElement;
    });
    expect(dialogArea.value).toBe('typed in the panel');
    // The same toggle is there.
    expect(dialog.querySelector('[data-long-content-mode="preview"]')).not.toBeNull();
    fireEvent.change(dialogArea, { target: { value: 'finished in fullscreen' } });
    fireEvent.click(screen.getByTestId('long-content-fullscreen-save'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toEqual({ f_html: 'finished in fullscreen' });
    await waitFor(() => expect(screen.queryByTestId('long-content-fullscreen-dialog')).toBeNull());
    expect(layerOf('f_html')).toBeNull();
    expect(dataSource.update).toHaveBeenCalledTimes(1);
  });

  it('Cancel there returns to the page and writes nothing', async () => {
    const { dataSource } = setup();
    const area = await open('f_html', 'Hello html');
    fireEvent.change(area, { target: { value: '<p>never saved</p>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    await screen.findByTestId('long-content-fullscreen-dialog');
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(screen.queryByTestId('long-content-fullscreen-dialog')).toBeNull());
    expect(layerOf('f_html')).toBeNull();
    expect(dataSource.update).not.toHaveBeenCalled();
  });
});
