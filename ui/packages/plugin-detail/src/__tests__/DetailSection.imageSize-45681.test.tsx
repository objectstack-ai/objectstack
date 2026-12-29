/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `imageSize: 'large'` on a `record:details` section (objectstack#45681).
 *
 * The sighting: a complaint to a supplier carries the pictures of the damage,
 * and its printed page drew three of them as thumbnails and "+1". A section
 * that asks for large pictures draws every one, whole, over the full row, on
 * a print page and off it, so the preview is the sheet. A section that says
 * nothing draws what it drew.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import * as React from 'react';
import type { DetailViewSection } from '@object-ui/types';
import { PrintPageProvider, RecordContextProvider } from '@object-ui/react';
import { DetailSection } from '../DetailSection';
import { RecordDetailsRenderer } from '../renderers/record-details';

afterEach(() => cleanup());

const objectSchema = {
  fields: {
    number: { name: 'number', type: 'text', label: 'Number' },
    reason: { name: 'reason', type: 'text', label: 'Reason' },
    pictures: { name: 'pictures', type: 'image', label: 'Pictures', multiple: true },
    cover: { name: 'cover', type: 'image', label: 'Cover' },
    signed: { name: 'signed', type: 'signature', label: 'Signed' },
    face: { name: 'face', type: 'avatar', label: 'Face' },
  },
};

const picture = (n: number) => ({ name: `damage-${n}.png`, url: `/files/${n}` });

const data = {
  number: 'H-7',
  reason: 'Dents',
  pictures: [1, 2, 3, 4].map(picture),
  cover: picture(9),
  signed: 'data:image/png;base64,iVBORw0KGgo=',
  face: { name: 'face.png', url: '/files/face' },
};

type Name = keyof typeof objectSchema.fields;

const sectionOf = (fields: readonly Name[], rest: Partial<DetailViewSection> = {}) =>
  ({
    columns: 2,
    fields: fields.map((name) => ({ name, label: objectSchema.fields[name].label, type: objectSchema.fields[name].type })),
    ...rest,
  }) as unknown as DetailViewSection;

const draw = (section: DetailViewSection, record: Record<string, unknown> = data, print = false) => {
  const body = <DetailSection section={section} data={record} objectSchema={objectSchema} />;
  return render(print ? <PrintPageProvider value={{ paperSize: 'A4' }}>{body}</PrintPageProvider> : body);
};

const cellOf = (name: Name) => document.querySelector(`[data-detail-field="${name}"]`)!;
const largeIn = (name: Name) => cellOf(name).querySelectorAll('[data-large-images] img');

describe('a section with imageSize: large', () => {
  it.each([['on the screen', false], ['on a print page', true]] as const)(
    'draws every picture, with no "+N", %s',
    (_where, print) => {
      draw(sectionOf(['pictures'], { imageSize: 'large' }), data, print);
      expect([...largeIn('pictures')].map((img) => img.getAttribute('alt'))).toEqual(
        [1, 2, 3, 4].map((n) => `damage-${n}.png`),
      );
      expect(cellOf('pictures').textContent).not.toContain('+1');
    },
  );

  it('draws a single picture and a signature large too, and an avatar as before', () => {
    draw(sectionOf(['cover', 'signed', 'face'], { imageSize: 'large' }));
    expect(largeIn('cover')).toHaveLength(1);
    expect(largeIn('signed')).toHaveLength(1);
    expect(largeIn('face')).toHaveLength(0);
    expect(cellOf('face').querySelectorAll('img')).toHaveLength(1);
  });

  it('gives the pictures the whole row, and leaves the other fields their cells', () => {
    draw(sectionOf(['number', 'reason', 'cover'], { imageSize: 'large' }));
    expect(cellOf('cover').className.split(/\s+/)).toContain('md:col-span-2');
    expect(cellOf('number').className.split(/\s+/)).not.toContain('md:col-span-2');
  });

  it('opens the picture that was clicked, and the click is not one on the row', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    draw(sectionOf(['pictures'], { imageSize: 'large' }));
    fireEvent.click(largeIn('pictures')[3]!);
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe('/files/4');
    fireEvent.click(dialog.querySelector('img')!);
    expect(writeText).not.toHaveBeenCalled();
    // Lit control: the same row does copy when it is clicked beside a picture.
    fireEvent.click(cellOf('pictures').querySelector('[data-large-images]')!);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('is measured on the elements the widget draws, so a change of its markup shows here', () => {
    draw(sectionOf(['pictures'], { imageSize: 'large' }));
    const box = cellOf('pictures').querySelector('[data-large-images]')!;
    expect(box.querySelectorAll(':scope > div')).toHaveLength(1);
    expect(box.querySelectorAll(':scope > div > button > img')).toHaveLength(4);
  });

  it('keeps the lock mark of a picture the reader may not open, beside those they may', () => {
    draw(sectionOf(['pictures'], { imageSize: 'large' }), {
      ...data,
      pictures: [picture(1), { id: 'file_2', metadataRefused: true }],
    });
    expect(largeIn('pictures')).toHaveLength(1);
    expect(cellOf('pictures').querySelectorAll('[data-large-images] a')).toHaveLength(1);
  });
});

describe('CONTROL: a section without it, and with `small`', () => {
  it.each([[undefined], ['small']] as const)('draws three thumbnails and "+1" (%s)', (imageSize) => {
    draw(sectionOf(['pictures'], imageSize ? { imageSize } : {}));
    expect(largeIn('pictures')).toHaveLength(0);
    expect(cellOf('pictures').querySelectorAll('img')).toHaveLength(3);
    expect(cellOf('pictures').textContent).toContain('+1');
  });

  it('leaves a single picture in its one cell', () => {
    draw(sectionOf(['number', 'reason', 'cover']));
    expect(cellOf('cover').className.split(/\s+/)).not.toContain('md:col-span-2');
  });
});

describe('record:details with a section that names a field group', () => {
  const grouped = {
    name: 'complaint',
    fields: { ...objectSchema.fields, pictures: { ...objectSchema.fields.pictures, group: 'damage' } },
    fieldGroups: [{ key: 'damage', label: 'Damage' }],
  };
  const drawGroup = (section: Record<string, unknown>) =>
    render(
      <RecordContextProvider objectName="complaint" recordId="c-1" data={{ id: 'c-1', ...data }} objectSchema={grouped}>
        <RecordDetailsRenderer schema={{ type: 'record:details', sections: [section] } as never} />
      </RecordContextProvider>,
    );

  it('draws the pictures of the group large', () => {
    drawGroup({ group: 'damage', imageSize: 'large' });
    expect(largeIn('pictures')).toHaveLength(4);
  });

  it('CONTROL: draws them small without the key', () => {
    drawGroup({ group: 'damage' });
    expect(cellOf('pictures')).not.toBeNull();
    expect(largeIn('pictures')).toHaveLength(0);
  });
});
