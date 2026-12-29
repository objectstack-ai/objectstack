/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43897 — the Radix controls read in the page's direction.
 *
 * Radix takes a control's direction from its own context and writes it on the
 * element; with no provider it writes `ltr` over an Arabic page. The provider
 * hands it `I18nProvider`'s direction, so a language change reaches a mounted
 * control without a reload.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import { TextDirectionProvider } from '../lib/text-direction';
import { Select, SelectTrigger, SelectValue } from '../ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { RadioGroup } from '../ui/radio-group';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu';

afterEach(() => cleanup());

function LanguageButtons() {
  const { changeLanguage } = useObjectTranslation();
  return (
    <>
      <button onClick={() => void changeLanguage('ar')}>to-ar</button>
      <button onClick={() => void changeLanguage('en')}>to-en</button>
    </>
  );
}

function Controls() {
  return (
    <>
      <Select>
        <SelectTrigger data-testid="select">
          <SelectValue placeholder="x" />
        </SelectTrigger>
      </Select>
      <Tabs defaultValue="a" data-testid="tabs">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
        <TabsContent value="a">A</TabsContent>
      </Tabs>
      <RadioGroup data-testid="radios" />
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger>m</DropdownMenuTrigger>
        <DropdownMenuContent data-testid="menu">
          <DropdownMenuItem>i</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const directions = () =>
  ['select', 'tabs', 'radios', 'menu'].map((id) => screen.getByTestId(id).getAttribute('dir'));

const ALL_RTL = ['rtl', 'rtl', 'rtl', 'rtl'];
const ALL_LTR = ['ltr', 'ltr', 'ltr', 'ltr'];

function mount(defaultLanguage: string) {
  render(
    <I18nProvider config={{ defaultLanguage, detectBrowserLanguage: false }}>
      <TextDirectionProvider>
        <LanguageButtons />
        <Controls />
      </TextDirectionProvider>
    </I18nProvider>,
  );
}

describe('TextDirectionProvider (objectstack#43897)', () => {
  it('Arabic: select, tabs, radio group and menu all read right to left', async () => {
    mount('ar');
    await screen.findByTestId('select');
    expect(directions()).toEqual(ALL_RTL);
  });

  it('follows a language change on the mounted controls, both ways', async () => {
    mount('en');
    const select = await screen.findByTestId('select');
    expect(directions()).toEqual(ALL_LTR);
    await act(async () => screen.getByText('to-ar').click());
    expect(directions()).toEqual(ALL_RTL);
    await act(async () => screen.getByText('to-en').click());
    expect(directions()).toEqual(ALL_LTR);
    // The same element throughout: nothing was remounted.
    expect(screen.getByTestId('select')).toBe(select);
  });

  it('outside an I18nProvider it answers ltr, as Radix does', () => {
    render(
      <TextDirectionProvider>
        <Tabs defaultValue="a" data-testid="tabs" />
      </TextDirectionProvider>,
    );
    expect(screen.getByTestId('tabs').getAttribute('dir')).toBe('ltr');
  });
});
