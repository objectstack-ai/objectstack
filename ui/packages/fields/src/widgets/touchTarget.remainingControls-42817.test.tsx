/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The form controls that were still below 44 px on a phone (objectstack#42817):
 * the checkbox and the switch, the location field, the image field's upload
 * button and the tag input, then the button that removes a tag
 * (objectstack#42965).
 *
 * jsdom has no layout engine, so this file pins which element carries which
 * classes; `ui/e2e/form-controls-phone-touch.spec.ts` measures the sizes.
 */

import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PHONE_TOUCH_HEIGHT, PHONE_TOUCH_SQUARE } from './touchTarget';
import { BooleanField } from './BooleanField';
import { LocationField } from './LocationField';
import { ImageField } from './ImageField';
import { TagsField } from './TagsField';
import { SliderField } from './SliderField';

const base = { onChange: vi.fn(), readonly: false } as any;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the remaining form controls are phone touch targets (objectstack#42817)', () => {
  it.each([
    ['boolean', 'checkbox', 'h-4'],
    ['toggle', 'switch', 'h-6'],
  ])('%s: the %s keeps its drawing, and its tap area is an ::after in a 44 px row', (type, role, drawn) => {
    render(<BooleanField {...base} field={{ name: 'flag', label: 'Flag', type } as any} value={false} className="host-x" />);
    const control = screen.getByRole(role);
    expect(control).toHaveClass(drawn, 'max-sm:after:absolute', 'max-sm:after:size-11', 'host-x');
    expect(control.className).not.toMatch(/(^|\s)(sm:)?min-[hw]-/);
    expect(control.parentElement).toHaveClass('max-sm:relative', ...PHONE_TOUCH_SQUARE.split(' '));
  });

  it('location: both boxes and "Use my location"', () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: vi.fn() } });
    render(<LocationField {...base} field={{ name: 'site', type: 'location' } as any} value={null} />);
    expect(screen.getByTestId('location-latitude')).toHaveClass(...PHONE_TOUCH_HEIGHT.split(' '));
    expect(screen.getByTestId('location-longitude')).toHaveClass(...PHONE_TOUCH_HEIGHT.split(' '));
    expect(screen.getByTestId('location-use-my-location')).toHaveClass('h-8', 'w-8', ...PHONE_TOUCH_SQUARE.split(' '));
  });

  it('image: the upload button', () => {
    render(<ImageField {...base} field={{ name: 'photo', type: 'image' } as any} value={undefined} />);
    expect(screen.getByTestId('image-field-upload-button')).toHaveClass('w-full', ...PHONE_TOUCH_HEIGHT.split(' '));
  });

  it('tags: the input', () => {
    render(<TagsField {...base} field={{ name: 'labels', type: 'tags' } as any} value={['a']} />);
    expect(screen.getByRole('textbox')).toHaveClass('h-7', ...PHONE_TOUCH_HEIGHT.split(' '));
  });

  it('tags: each remove button takes a 44 px tap inside its own tag, and stays a named button (objectstack#42965)', () => {
    const onChange = vi.fn();
    render(<TagsField {...base} onChange={onChange} field={{ name: 'labels', type: 'tags' } as any} value={['a', 'b']} />);
    const remove = screen.getByRole('button', { name: 'Remove a' });
    expect(remove).toHaveClass('max-sm:w-11', 'max-sm:relative', 'max-sm:after:absolute', 'max-sm:after:size-11');
    // The margins that hold what the tap area adds above and below the tag.
    expect(remove.parentElement).toHaveClass('max-sm:my-1.5', 'max-sm:min-h-8', 'max-sm:max-w-full', 'max-sm:whitespace-normal');
    fireEvent.click(remove);
    expect(onChange).toHaveBeenCalledWith(['b']);
  });

  it('slider and progress: the whole track takes the tap, and a host class joins it (objectstack#46632)', () => {
    const { container } = render(
      <SliderField {...base} field={{ name: 'progress', type: 'progress' } as any} value={40} className="host-x" />,
    );
    const root = container.querySelector('[data-orientation="horizontal"]')!;
    expect(root).toContainElement(screen.getByRole('slider'));
    expect(root).toHaveClass('host-x', ...PHONE_TOUCH_HEIGHT.split(' '));
  });
});
