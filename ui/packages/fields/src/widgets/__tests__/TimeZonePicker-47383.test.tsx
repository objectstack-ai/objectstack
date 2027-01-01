/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * TimeZonePicker lists every zone the `iana_time_zone` domain takes and finds
 * one by its city's name in the reader's language, by the English name or by the
 * zone id (objectstack#47383).
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { isValueDomainMember } from '@objectstack/spec/browser-safe';
import { BUILT_IN_LANGUAGE_CODES, I18nProvider } from '@object-ui/i18n';

import { TimeZonePicker } from '../TimeZonePicker';
import {
  loadTimeZoneCities,
  timeZoneCity,
  timeZoneIds,
  timeZoneKey,
  timeZoneLabel,
  timeZoneOffset,
  timeZoneOptions,
} from '../timeZones';

afterEach(cleanup);

const COMMON = [
  { value: 'UTC', label: 'UTC' },
  { value: 'Asia/Shanghai', label: '(UTC+08) 上海' },
  { value: 'Asia/Kolkata', label: '(UTC+05:30) 加尔各答' },
];

function renderPicker(props: Partial<React.ComponentProps<typeof TimeZonePicker>> = {}, language = 'zh-CN') {
  const onChange = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <TimeZonePicker aria-label="zone" value="UTC" onChange={onChange} commonZones={COMMON} {...props} />
    </I18nProvider>,
  );
  return { onChange, trigger: screen.getByRole('combobox', { name: 'zone' }) };
}

/** The zone ids the open list shows, in order. */
const listed = () => screen.queryAllByRole('option').map((o) => o.getAttribute('data-value'));

async function search(trigger: HTMLElement, text: string) {
  fireEvent.click(trigger);
  const box = await screen.findByPlaceholderText(/./);
  fireEvent.change(box, { target: { value: text } });
}

describe('TimeZonePicker finds a zone by its city', () => {
  it.each(['上海', 'Shanghai', 'shanghai', 'Asia/Shanghai'])('%s finds and stores Asia/Shanghai', async (text) => {
    const { onChange, trigger } = renderPicker();
    await search(trigger, text);
    await waitFor(() => expect(listed()).toEqual(['Asia/Shanghai']));
    fireEvent.click(screen.getByRole('option'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Asia/Shanghai');
  });

  it('a zone outside the common ones is found in the reader language, accents aside', async () => {
    const { onChange, trigger } = renderPicker();
    await search(trigger, '苏黎世');
    await waitFor(() => expect(listed()).toEqual(['Europe/Zurich']));
    expect(screen.getByRole('option')).toHaveTextContent('(UTC+01/+02) 苏黎世');
    fireEvent.click(screen.getByRole('option'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Europe/Zurich');
  });

  it('a renamed zone is listed once and found by both of its names', async () => {
    const { trigger } = renderPicker();
    await search(trigger, 'calcutta');
    await waitFor(() => expect(listed()).toEqual(['Asia/Kolkata']));
  });

  it('a search nothing answers says so and stores nothing', async () => {
    const { onChange, trigger } = renderPicker();
    await search(trigger, 'Mars/Olympus');
    await waitFor(() => expect(listed()).toEqual([]));
    expect(screen.getByText('未找到结果')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('opens on the common zones, then every other zone', async () => {
    const { trigger } = renderPicker();
    fireEvent.click(trigger);
    await waitFor(() => expect(listed().length).toBeGreaterThan(300));
    expect(listed().slice(0, 3)).toEqual(COMMON.map((o) => o.value));
    expect(new Set(listed()).size).toBe(listed().length);
  });
});

describe('TimeZonePicker names the stored zone', () => {
  it('by the common label, by its city, or as stored when it is no zone', async () => {
    expect(renderPicker({ value: 'Asia/Shanghai' }).trigger).toHaveTextContent('(UTC+08) 上海');
    cleanup();
    const { trigger } = renderPicker({ value: 'Asia/Seoul' });
    await waitFor(() => expect(trigger).toHaveTextContent('(UTC+09) 首尔'));
    cleanup();
    expect(renderPicker({ value: 'Mars/Olympus' }).trigger).toHaveTextContent('Mars/Olympus');
  });

  it('picking the stored zone again changes nothing', async () => {
    const { onChange, trigger } = renderPicker({ value: 'Asia/Calcutta' });
    await search(trigger, '加尔各答');
    await waitFor(() => expect(listed()).toEqual(['Asia/Kolkata']));
    fireEvent.click(screen.getByRole('option'));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the zone list and its names', () => {
  it('offers every zone once, and only what the domain takes', () => {
    const { rest } = timeZoneOptions([], undefined);
    expect(rest.map((o) => o.value)).toEqual([...timeZoneIds()]);
    const enumerated = Intl.supportedValuesOf('timeZone');
    expect(enumerated.length).toBeGreaterThan(300);
    for (const zone of enumerated) expect(timeZoneIds()).toContain(zone);
    for (const { value } of rest) expect(isValueDomainMember('iana_time_zone', value), value).toBe(true);
  });

  it('writes offsets as the curated zones do', () => {
    expect(timeZoneOffset('America/New_York', 2026)).toBe('UTC\u221205/\u221204');
    expect(timeZoneOffset('Europe/London', 2026)).toBe('UTC±00/+01');
    expect(timeZoneOffset('Australia/Sydney', 2026)).toBe('UTC+10/+11');
    expect(timeZoneOffset('Asia/Kathmandu', 2026)).toBe('UTC+05:45');
    expect(timeZoneOffset('Mars/Olympus', 2026)).toBe('');
    expect(timeZoneLabel('UTC', undefined)).toBe('UTC');
  });

  it('reads both names of a renamed zone as one', () => {
    expect(timeZoneKey('Asia/Kolkata')).toBe(timeZoneKey('Asia/Calcutta'));
    expect(timeZoneKey('Asia/Shanghai')).toBe('Asia/Shanghai');
  });

  // A language added to the platform without a table would read English here.
  it.each([...BUILT_IN_LANGUAGE_CODES].filter((tag) => tag !== 'en'))('%s has city names of its own', async (tag) => {
    const cities = await loadTimeZoneCities(tag);
    expect(cities).not.toBe(await loadTimeZoneCities('en'));
    expect(timeZoneCity('Europe/Moscow', cities)).not.toBe('Moscow');
  });
});
