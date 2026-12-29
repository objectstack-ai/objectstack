/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `requiredParts` on the address control: which inputs carry the star, and
 * where the error is written when one of them is blank.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { AddressField, type AddressValue } from './AddressField';

const LABELS = ['Street Address', 'City', 'State / Province', 'ZIP / Postal Code', 'Country'];
const PARTS = { name: 'ship_to', type: 'address', requiredParts: ['street', 'city'] };

const input = (label: string) => screen.getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const labelled = (test: (el: HTMLInputElement) => boolean) => LABELS.filter((label) => test(input(label)));
const starred = () => labelled((el) => !!document.querySelector(`label[for="${el.id}"] [data-required-marker]`));
const announcedRequired = () => labelled((el) => el.getAttribute('aria-required') === 'true');
const invalid = () => labelled((el) => el.getAttribute('aria-invalid') === 'true');
const errorUnder = (label: string) => {
  const ids = (input(label).getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent).filter(Boolean).join(' ');
};

function draw(value: AddressValue | null, props: Record<string, unknown> = {}, field: object = PARTS) {
  return render(<AddressField value={value} onChange={() => {}} field={field as any} {...props} />).container;
}

describe('the star', () => {
  it('is on the listed inputs of a required address, empty or not', () => {
    draw(null, { 'aria-required': true });
    expect(starred()).toEqual(['Street Address', 'City']);
    expect(announcedRequired()).toEqual(['Street Address', 'City']);
  });

  it('is on the listed inputs of an optional address once any part is filled', () => {
    draw({ country: 'NO' });
    expect(starred()).toEqual(['Street Address', 'City']);
    expect(announcedRequired()).toEqual(['Street Address', 'City']);
  });

  it('is on no input of an optional address with nothing filled in', () => {
    draw(null);
    expect(starred()).toEqual([]);
    expect(announcedRequired()).toEqual([]);
  });

  it('is only on the parts listed, the first input included', () => {
    draw(null, { 'aria-required': true }, { ...PARTS, requiredParts: ['city'] });
    expect(starred()).toEqual(['City']);
    expect(announcedRequired()).toEqual(['City']);
  });
});

describe('the error', () => {
  it('is written under the blank listed input, and only that input is invalid', () => {
    draw({ street: '1 Main St', country: 'NO' }, { error: 'Ship to must include City', 'aria-describedby': 'help' });
    expect(invalid()).toEqual(['City']);
    expect(errorUnder('City')).toBe('City is required');
    expect(errorUnder('Street Address')).toBe('');
    expect(input('Street Address').getAttribute('aria-describedby')).toBe('help');
  });

  it('is under every listed input of an address with nothing filled in', () => {
    draw(null, { error: 'Ship to is required', 'aria-describedby': 'help' });
    expect(invalid()).toEqual(['Street Address', 'City']);
    expect(errorUnder('Street Address')).toBe('Street Address is required');
    expect(input('Street Address').getAttribute('aria-describedby')).toMatch(/ help$/);
  });

  it('is about the whole address when no listed part is blank', () => {
    draw({ street: '1 Main St', city: 'Oslo' }, { error: 'Refused' });
    expect(invalid()).toEqual(LABELS);
    expect(document.querySelector('[data-address-part-error]')).toBeNull();
  });

  it('reads a postal code stored under its older key as filled', () => {
    draw({ street: '1 Main St', zipCode: '0150' } as AddressValue, { error: 'Refused' }, { ...PARTS, requiredParts: ['postalCode', 'city'] });
    expect(invalid()).toEqual(['City']);
  });
});

describe('a field that lists no part', () => {
  it('has no star and no error text of its own; an error is on every input', () => {
    const container = draw({ street: '1 Main St' }, { error: 'Refused', 'aria-required': true }, { name: 'ship_to', type: 'address' });
    expect(starred()).toEqual([]);
    expect(invalid()).toEqual(LABELS);
    expect(announcedRequired()).toEqual(['Street Address']);
    expect(container.querySelector('p')).toBeNull();
  });
});
