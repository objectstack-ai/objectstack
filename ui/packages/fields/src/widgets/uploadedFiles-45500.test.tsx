/**
 * objectstack#45500 — an upload that ends adds its file to the files a field
 * holds by then, not to the ones it held when the file was picked. Each upload
 * here ends when the test says so.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { UploadProvider } from './UploadProvider';
import { FileCell, FileField } from './FileField';
import { ImageField } from './ImageField';
import { GridFieldWidget } from './grid-field/GridFieldWidget';
// Loaded up front, so the lazy cropper resolves from the module cache.
import './ImageCropperDialog';

vi.mock('./ImageCropperDialog', () => ({
  ImageCropperDialog: ({ onConfirm }: { onConfirm: (blob: Blob, name: string) => void }) => (
    <button type="button" data-testid="crop-confirm" onClick={() => onConfirm(new Blob(['x'], { type: 'image/png' }), 'crop')}>
      crop
    </button>
  ),
}));

type Draw = (value: any, onChange: (next: any) => void) => React.ReactElement;

/** Draws a widget over a host that keeps its value. A crop uploads as `crop`. */
function mount(start: any, draw: Draw) {
  const ends = new Map<string, () => void>();
  const adapter = {
    name: 'deferred',
    upload: async (file: File | Blob) => {
      const name = file instanceof File ? file.name.replace('.png', '') : 'crop';
      await new Promise<void>((resolve) => ends.set(name, resolve));
      return { url: `https://cdn.example/${name}`, name, size: file.size, mimeType: file.type, meta: { fileId: `file_${name}` } };
    },
  };
  let held = start;
  let replace: (next: any) => void = () => {};
  function Host() {
    const [value, setValue] = React.useState(start);
    held = value;
    replace = setValue;
    return draw(value, setValue);
  }
  const { container } = render(<UploadProvider adapter={adapter as any}><Host /></UploadProvider>);
  return {
    held: () => held,
    set: (next: any) => act(async () => replace(next)),
    pick: (name: string, within: ParentNode = container) => act(async () => {
      const file = new File(['x'], `${name}.png`, { type: 'image/png' });
      fireEvent.change(within.querySelector('input[type="file"]')!, { target: { files: [file] } });
    }),
    remove: (index: number, within: HTMLElement = container) => act(async () => {
      const buttons = Array.from(within.querySelectorAll<HTMLElement>('button[aria-label]'));
      fireEvent.click(buttons.filter((b) => /remove/i.test(b.getAttribute('aria-label')!))[index]);
    }),
    /** Ends the uploads in one go, before the widget can draw in between. */
    end: (...names: string[]) => act(async () => { names.forEach((name) => ends.get(name)!()); }),
    row: (index: number) => container.querySelectorAll<HTMLElement>('tbody tr')[index],
  };
}

const field = (type: string, multiple = true) => ({ name: 'files', label: 'Files', type, multiple }) as any;

const widgets: Array<[string, Draw]> = [
  ['FileField', (value, onChange) => <FileField value={value} onChange={onChange} field={field('file')} />],
  ['FileCell', (value, onChange) => <FileCell value={value} onChange={onChange} multiple />],
  ['ImageField', (value, onChange) => <ImageField value={value} onChange={onChange} field={field('image')} />],
];

describe.each(widgets)('%s: an upload that ends after the files have changed', (_name, draw) => {
  it('leaves a file removed meanwhile removed', async () => {
    const widget = mount(['file_a', 'file_b'], draw);
    await widget.pick('new');
    await widget.remove(0);
    await widget.end('new');
    expect(widget.held()).toEqual(['file_b', 'file_new']);
  });

  it('holds only the new file when every other one was removed', async () => {
    const widget = mount(['file_a'], draw);
    await widget.pick('new');
    await widget.remove(0);
    await widget.end('new');
    expect(widget.held()).toEqual(['file_new']);
  });

  it.each([
    ['the first ends first', [['one'], ['two']], ['file_a', 'file_one', 'file_two']],
    ['the second ends first', [['two'], ['one']], ['file_a', 'file_two', 'file_one']],
    ['both end together', [['one', 'two']], ['file_a', 'file_one', 'file_two']],
  ])('keeps both of two files whose uploads overlap: %s', async (_order, steps, expected) => {
    const widget = mount(['file_a'], draw);
    await widget.pick('one');
    await widget.pick('two');
    for (const names of steps) await widget.end(...names);
    expect(widget.held()).toEqual(expected);
  });

  it('sends a restricted file back as its id', async () => {
    const widget = mount([{ id: 'file_a', metadataRefused: true }, 'file_b'], draw);
    await widget.pick('new');
    await widget.end('new');
    expect(widget.held()).toEqual(['file_a', 'file_b', 'file_new']);
  });
});

describe('ImageField: a crop whose upload ends after the images have changed', () => {
  const draw: Draw = (value, onChange) => <ImageField value={value} onChange={onChange} field={field('image')} />;
  const crop = async (index: number) => {
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /crop/i })[index]); });
    fireEvent.click(await screen.findByTestId('crop-confirm'));
  };

  it.each([['the pick', ['new'], ['crop']], ['the crop', ['crop'], ['new']]])(
    'keeps the crop and a picked image when %s ends first',
    async (_first, ...steps) => {
      const widget = mount(['file_a', 'file_b'], draw);
      await widget.pick('new');
      await crop(0);
      for (const names of steps as string[][]) await widget.end(...names);
      expect(widget.held()).toEqual(['file_crop', 'file_b', 'file_new']);
    },
  );

  it('replaces the image that was cropped, wherever it stands, and nothing once it is gone', async () => {
    const widget = mount(['file_a', 'file_b'], draw);
    await crop(1);
    await widget.set(['file_b', 'file_c']);
    await widget.end('crop');
    expect(widget.held()).toEqual(['file_crop', 'file_c']);

    await crop(1);
    await widget.set(['file_crop']);
    await widget.end('crop');
    expect(widget.held()).toEqual(['file_crop']);
  });
});

describe('a line cell that takes several files', () => {
  const lines = () => [
    { id: 'l1', files: ['file_a'] },
    { id: 'l2', files: ['file_b1', 'file_b2'] },
    { id: 'l3', files: ['file_c'] },
  ];
  const draw: Draw = (value, onChange) => (
    <GridFieldWidget value={value} onChange={onChange} field={{ columns: [field('file')] } as any} />
  );
  const held = (rows: Array<{ files: string[] | null }>) => rows.map((r) => r.files);

  it('leaves a file removed from the line meanwhile removed', async () => {
    const grid = mount(lines(), draw);
    await grid.pick('new', grid.row(1));
    await grid.remove(0, grid.row(1).querySelector<HTMLElement>('td [data-testid="file-cell-chip"]')!);
    await grid.end('new');
    expect(held(grid.held())).toEqual([['file_a'], ['file_b2', 'file_new'], ['file_c']]);
  });

  // The cell the upload began in shows line 3 by the time it ends.
  it("keeps the line's own files after a line above was removed", async () => {
    const grid = mount(lines(), draw);
    await grid.pick('new', grid.row(1));
    await act(async () => { fireEvent.click(screen.getByTestId('line-items-remove-0')); });
    await grid.end('new');
    expect(held(grid.held())).toEqual([['file_b1', 'file_b2', 'file_new'], ['file_c']]);
  });

  it('and a file removed from the line after that stays removed', async () => {
    const grid = mount(lines(), draw);
    await grid.pick('new', grid.row(1));
    await act(async () => { fireEvent.click(screen.getByTestId('line-items-remove-0')); });
    await grid.remove(0, grid.row(0).querySelector<HTMLElement>('td [data-testid="file-cell-chip"]')!);
    await grid.end('new');
    expect(held(grid.held())).toEqual([['file_b2', 'file_new'], ['file_c']]);
  });
});
