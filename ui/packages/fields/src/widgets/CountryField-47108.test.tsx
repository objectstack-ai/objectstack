/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The country of an address is picked from the country list
 * (objectstack#47108): one input writes `country` and `countryCode` together,
 * so the two never name different countries, and the reader sees the country in
 * their own language. A text field whose value domain is the country code draws
 * the same list and stores the code only.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { isValueDomainMember } from '@objectstack/spec/browser-safe';
import { getCellRenderer } from '../index';
import { AddressField, type AddressValue } from './AddressField';
import { TextField } from './TextField';
import { GridAddressCell } from './grid-field/GridAddressCell';
import { addressCountry, countryCodes, countryName, formatAddress, storedCountryName } from './address-format';

afterEach(() => cleanup());

const address = { name: 'ship_to', type: 'address' } as any;
const code = { name: 'country_code', type: 'text', valueDomain: 'iso_3166_alpha2' } as any;

const inLanguage = (language: string, element: React.ReactElement) =>
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      {element}
    </I18nProvider>,
  );

const list = () => screen.getByRole('listbox');
const search = (text: string) => {
  const box = list().closest('[cmdk-root]')!.querySelector('input')!;
  fireEvent.change(box, { target: { value: text } });
  return box;
};
const offered = () => within(list()).queryAllByRole('option').map((o) => o.textContent);

/** Opens the country of `value`; answers what the next choice writes. */
function openCountry(value: AddressValue | null, language = 'en', label = 'Country') {
  const onChange = vi.fn();
  inLanguage(language, <AddressField value={value} onChange={onChange} field={address} />);
  fireEvent.click(screen.getByLabelText(label));
  return onChange;
}

describe('the country of an address', () => {
  it('offers every country the platform accepts', () => {
    openCountry(null);
    expect(offered()).toHaveLength(countryCodes().length);
    expect(countryCodes()).toHaveLength(249);
    expect(countryCodes().every((c) => isValueDomainMember('iso_3166_alpha2', c))).toBe(true);
  });

  it('a stored Norway changed to Sweden does not keep the code of Norway', () => {
    const onChange = openCountry({ city: 'Oslo', country: 'Norway', countryCode: 'NO' });
    fireEvent.keyDown(search('swed'), { key: 'Enter' });
    expect(onChange.mock.calls).toEqual([[{ city: 'Oslo', country: 'Sweden', countryCode: 'SE' }]]);
  });

  it('a reader of another language picks by their own name, and the same name is stored', () => {
    const onChange = openCountry(null, 'zh', '国家 / 地区');
    search('挪威');
    fireEvent.click(within(list()).getByRole('option', { name: /挪威/ }));
    expect(onChange).toHaveBeenCalledWith({ country: 'Norway', countryCode: 'NO' });
  });

  it('finds a country by its code, by its English name and without accents', () => {
    openCountry(null, 'fr', 'Pays');
    search('no');
    expect(offered()[0]).toBe('NorvègeNO');
    search('germany');
    expect(offered()[0]).toBe('AllemagneDE');
    search('norvege');
    expect(offered()).toEqual(['NorvègeNO']);
  });

  it('takes a country the list does not have as typed, and drops the code', () => {
    const onChange = openCountry({ city: 'Pristina', country: 'Norway', countryCode: 'NO' });
    fireEvent.keyDown(search('Kosovo'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ city: 'Pristina', country: 'Kosovo' });
  });

  it('offers no typed row for a country the list has', () => {
    openCountry(null);
    search('norway');
    expect(offered()).toEqual(['NorwayNO']);
  });

  it('Clear removes both keys, and an address left with nothing is null', () => {
    const onChange = openCountry({ city: 'Oslo', country: 'Norway', countryCode: 'NO' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenLastCalledWith({ city: 'Oslo' });
    cleanup();
    const alone = openCountry({ country: 'Norway', countryCode: 'NO' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(alone).toHaveBeenLastCalledWith(null);
  });

  it('a stored address is not rewritten by being shown in another language or edited elsewhere', () => {
    const onChange = vi.fn();
    inLanguage('zh', <AddressField value={{ city: 'Oslo', country: 'Norway', countryCode: 'NO' }} onChange={onChange} field={address} />);
    expect(screen.getByLabelText('国家 / 地区')).toHaveTextContent('挪威');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('城市'), { target: { value: 'Bergen' } });
    expect(onChange).toHaveBeenCalledWith({ city: 'Bergen', country: 'Norway', countryCode: 'NO' });
  });
});

describe('the list and the surface it opens over', () => {
  // A dialog's scroll lock cancels every wheel and touch move outside it, and
  // the list is drawn outside. jsdom does no layout, so this holds the half of
  // `modal` a test can see; the scrolling was measured in a browser.
  it('is a layer of its own: the page behind it is hidden while it is open', () => {
    const { container } = inLanguage('en', <AddressField value={null} onChange={vi.fn()} field={address} />);
    fireEvent.click(screen.getByLabelText('Country'));
    expect(container).toHaveAttribute('aria-hidden', 'true');
    expect(list().closest('[aria-hidden="true"]')).toBeNull();
  });

  it('a plain Enter on the country stays with it; Ctrl or Cmd with Enter reaches the host', () => {
    const onKeyDown = vi.fn();
    inLanguage('en', <div onKeyDown={onKeyDown}><AddressField value={null} onChange={vi.fn()} field={address} /></div>);
    const country = screen.getByLabelText('Country');
    // Not prevented either, so the browser still clicks the button.
    expect(fireEvent.keyDown(country, { key: 'Enter' })).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(country, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(country, { key: 'Enter', metaKey: true });
    expect(onKeyDown).toHaveBeenCalledTimes(2);
  });
});

describe('the short names of Chinese', () => {
  const named = (locale: string) => ['TW', 'HK', 'MO', 'CN'].map((c) => countryName(c, locale));

  it('are used in either script, and the stored name stays the long English one', () => {
    for (const locale of ['zh', 'zh-CN', 'zh-Hans']) expect(named(locale), locale).toEqual(['台湾', '香港', '澳门', '中国']);
    for (const locale of ['zh-TW', 'zh-HK', 'zh-Hant']) expect(named(locale), locale).toEqual(['台灣', '香港', '澳門', '中國']);
    expect(countryName('US', 'en')).toBe('United States');
    expect(storedCountryName('GB')).toBe('United Kingdom');
  });

  it('are what the list offers and the closed control shows', () => {
    openCountry({ country: storedCountryName('HK'), countryCode: 'HK' }, 'zh', '国家 / 地区');
    expect(screen.getByLabelText('国家 / 地区')).toHaveTextContent(/^香港$/);
    search('澳门');
    expect(offered()).toEqual(['澳门MO']);
  });
});

describe('the English name an address stores is the same in every browser (objectstack#47901)', () => {
  // A browser whose CLDR calls every country something else.
  const inAnotherBrowser = async (check: (fresh: typeof import('./address-format')) => void) => {
    const spy = vi.spyOn(Intl.DisplayNames.prototype, 'of').mockImplementation((c) => `Another ${c}`);
    try {
      vi.resetModules();
      check(await import('./address-format'));
    } finally {
      spy.mockRestore();
    }
  };

  it("does not come from the browser's own names", async () => {
    await inAnotherBrowser((fresh) => {
      for (const c of ['HK', 'MO', 'PS', 'FK', 'NO']) expect(fresh.storedCountryName(c)).toBe(storedCountryName(c));
      expect(fresh.countryName('HK', 'en-US')).toBe('Hong Kong');
      expect(fresh.countryName('HK', 'fr')).toBe('Another HK');
    });
  });

  it('a pick stores the fixed name, found by either English name', () => {
    const onChange = openCountry(null);
    search('Hong Kong SAR');
    expect(offered()[0]).toBe('Hong KongHK');
    fireEvent.keyDown(search('hong kong'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ country: 'Hong Kong', countryCode: 'HK' });
  });

  it.each([
    ['HK', 'Hong Kong', 'Hong Kong SAR China'],
    ['MO', 'Macao', 'Macao SAR China'],
    ['PS', 'Palestine', 'Palestinian Territories'],
    ['FK', 'Falkland Islands', 'Falkland Islands (Islas Malvinas)'],
  ])("an address of %s holding either name is shown in the reader's language", (countryCode, fixed, other) => {
    expect(storedCountryName(countryCode)).toBe(fixed);
    for (const country of [fixed, other, other.toLowerCase()]) {
      for (const locale of ['zh-CN', 'en', 'fr']) {
        expect(addressCountry({ country, countryCode }, locale)).toEqual({ code: countryCode, text: countryName(countryCode, locale) });
      }
    }
    // The other name of one country is no name of another.
    expect(addressCountry({ country: other, countryCode: 'NO' }, 'zh-CN')).toEqual({ text: other });
  });
});

describe('which stored key is shown', () => {
  it.each([
    [{ country: 'Norway', countryCode: 'NO' }, '挪威'],
    [{ country: 'NO', countryCode: 'NO' }, '挪威'],
    [{ countryCode: 'NO' }, '挪威'],
    [{ country: 'Sweden', countryCode: 'NO' }, 'Sweden'],
    [{ country: 'NO' }, 'NO'],
    [{ country: '挪威' }, '挪威'],
    [{ country: 'Norway', countryCode: 'Norwayland' }, 'Norway'],
    [{}, ''],
  ])('%j reads %s in Chinese', (stored, shown) => {
    expect(addressCountry(stored, 'zh-CN').text).toBe(shown);
    expect(formatAddress({ ...stored, city: 'Oslo' }, 'zh-CN')).toBe([shown, 'Oslo'].filter(Boolean).join(', '));
  });
});

describe('the address panel of a line grid', () => {
  const open = (field: any, value: AddressValue | null) => {
    const onWrite = vi.fn();
    inLanguage('en', <GridAddressCell field={field} value={value} onWrite={onWrite} label="Address" onNavKeyDown={() => {}} data-cell="0-0" />);
    fireEvent.click(screen.getByRole('button', { name: 'Address' }));
    return onWrite;
  };
  const panel = () => screen.queryByTestId('line-items-address-panel');

  it('Enter on the country, and Enter and Tab in its list, do not end the edit', () => {
    const onWrite = open(address, null);
    const country = within(panel()!).getByLabelText('Country');
    expect(fireEvent.keyDown(country, { key: 'Enter' })).toBe(true);
    expect(panel()).toBeTruthy();
    fireEvent.click(country);
    const box = search('sweden');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(panel()).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(panel()).toBeTruthy();
    expect(onWrite).not.toHaveBeenCalled();
    expect(within(panel()!).getByLabelText('Country')).toHaveTextContent('Sweden');
    fireEvent.keyDown(within(panel()!).getByLabelText('City'), { key: 'Enter' });
    expect(onWrite).toHaveBeenCalledWith({ country: 'Sweden', countryCode: 'SE' });
  });

  it('Enter on an address that lacks its required country goes to the country', () => {
    open({ ...address, requiredParts: ['country'] }, { city: 'Oslo' });
    fireEvent.keyDown(within(panel()!).getByLabelText('City'), { key: 'Enter' });
    expect(document.activeElement).toBe(within(panel()!).getByLabelText(/^Country/));
  });
});

describe('a text field whose value domain is the country code', () => {
  it('stores the code, shows the name, and takes nothing outside the list', () => {
    const onChange = vi.fn();
    inLanguage('zh', <TextField value="NO" onChange={onChange} field={code} aria-label="country" />);
    const control = screen.getByRole('combobox', { name: 'country' });
    expect(control).toHaveTextContent('挪威 (NO)');
    fireEvent.click(control);
    search('Kosovo');
    expect(offered()).toEqual([]);
    fireEvent.keyDown(search('瑞典'), { key: 'Enter' });
    expect(onChange.mock.calls).toEqual([['SE']]);
  });

  it('can be emptied only where the field is optional', () => {
    const onChange = vi.fn();
    const { unmount } = inLanguage('en', <TextField value="NO" onChange={onChange} field={code} />);
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith(null);
    unmount();
    inLanguage('en', <TextField value="NO" onChange={onChange} field={{ ...code, required: true }} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('reads by name, and a stored value outside the list as it is', () => {
    const draw = (value: string) => inLanguage('en', <TextField value={value} onChange={vi.fn()} field={code} readonly />).container.textContent;
    expect(draw('NO')).toBe('Norway (NO)');
    expect(draw('Norwayland')).toBe('Norwayland');
    expect(draw('')).toBe('—');
  });
});

describe('the cell of a country code field (objectstack#48012)', () => {
  const cellText = (language: string, value: unknown, field: unknown = code) => {
    const Cell = getCellRenderer('text');
    const { container, unmount } = inLanguage(language, <Cell value={value} field={field as never} />);
    const text = container.textContent;
    unmount();
    return text;
  };

  it("shows the country's name in the reader's language, the one the form shows", () => {
    expect(cellText('en', 'FR')).toBe('France');
    expect(cellText('zh-Hans', 'FR')).toBe('法国');
    expect(cellText('zh-Hans', 'TW')).toBe(countryName('TW', 'zh-Hans'));
  });

  it('a value that is no code is shown as stored, and another text field keeps its text', () => {
    expect(cellText('en', 'ZZ')).toBe('ZZ');
    expect(cellText('en', 'France')).toBe('France');
    expect(cellText('en', 'FR', { name: 'note', type: 'text' })).toBe('FR');
  });
});
