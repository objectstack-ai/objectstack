/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — every word the map draws reads the bundle, MapLibre's own
 * (zoom buttons, canvas, popup) included: they go in through its `locale`
 * option. Read once in German, and once in English, unchanged.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider, useObjectTranslation } from '@object-ui/react';
import type { ObjectMapSchema } from '@object-ui/types';
import { ObjectMap } from './ObjectMap';
import './__tests__/webgl2Available';

type Slot = { children?: React.ReactNode };

type MapStubProps = Slot & {
  locale?: Record<string, string>;
  initialViewState?: Record<string, unknown>;
  onMoveEnd?: (e: { viewState: Record<string, unknown> }) => void;
};

vi.mock('react-map-gl/maplibre', () => ({
  // Keeps the words and the camera it was built with, as MapLibre does: only a
  // new map reads new ones.
  default: function MapStub({ children, locale, initialViewState, onMoveEnd }: MapStubProps) {
    const [built] = React.useState({
      words: Object.values(locale ?? {}).join('|'),
      camera: JSON.stringify(initialViewState),
    });
    return (
      <div data-testid="map" data-words={built.words} data-camera={built.camera}>
        <button onClick={() => onMoveEnd?.({ viewState: PANNED })}>pan</button>
        {children}
      </div>
    );
  },
  NavigationControl: () => null,
  Marker: ({ children, onClick }: Slot & { onClick?: (e: unknown) => void }) => (
    <div data-testid="map-marker" onClick={() => onClick?.({ originalEvent: { stopPropagation() {} } })}>{children}</div>
  ),
  // Closes itself when its map goes away, as MapLibre's popup does.
  Popup: function PopupStub({ children, onClose }: Slot & { onClose?: () => void }) {
    const close = React.useRef(onClose);
    React.useEffect(() => () => close.current?.(), []);
    return <div data-testid="map-popup"><button onClick={onClose}>x</button>{children}</div>;
  },
}));

const PANNED = { longitude: 9, latitude: 50, zoom: 7 };
const schema: ObjectMapSchema = { type: 'object-map', map: { locationField: 'location', titleField: 'title' } };
const row = { id: 't1', title: 'Rooftop unit', location: { lat: 47.6, lng: -122.3 } };
const twoClose = [row, { id: 't2', title: 'Boiler', location: { lat: 47.6001, lng: -122.3001 } }];

function mount(language: string, props: Partial<React.ComponentProps<typeof ObjectMap>> = {}) {
  return render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ObjectMap schema={schema} data={[row]} onEdit={() => {}} onDelete={() => {}} {...props} />
    </I18nProvider>,
  );
}

const innerWidth = window.innerWidth;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: innerWidth });
});

const WORDS = {
  de: {
    search: 'Orte suchen…', locate: 'Meinen Standort anzeigen', edit: 'Bearbeiten', remove: 'Löschen',
    noGeo: 'Die Standortbestimmung ist in diesem Browser nicht verfügbar.', noFix: 'Der Standort konnte nicht ermittelt werden.',
    you: 'Ihr Standort', sheet: 'Ortsdetails', close: 'Details schließen', cluster: '2 Markierungen',
    loading: 'Karte wird geladen…', failed: 'Fehler: HTTP 500', untitled: 'Markierung',
    maplibre: ['Vergrößern', 'Verkleinern', 'Ziehen, um die Karte zu drehen; klicken, um sie nach Norden auszurichten',
      'Quellenangaben ein- oder ausblenden', 'Karte', 'Pop-up schließen'],
  },
  en: {
    search: 'Search locations…', locate: 'Show my location', edit: 'Edit', remove: 'Delete',
    noGeo: 'Geolocation is not available in this browser.', noFix: 'Unable to retrieve location.',
    you: 'Your location', sheet: 'Location details', close: 'Close details', cluster: '2 markers',
    loading: 'Loading map…', failed: 'Error: HTTP 500', untitled: 'Marker',
    maplibre: ['Zoom in', 'Zoom out', 'Drag to rotate map, click to reset north', 'Toggle attribution',
      'Map', 'Close popup'],
  },
};

describe.each(Object.entries(WORDS))('ObjectMap words in %s (objectstack#44828)', (language, w) => {
  it('the search box, the location button, the popup actions and the words of MapLibre', async () => {
    vi.stubGlobal('navigator', { ...navigator, language: 'en', geolocation: undefined });
    mount(language);
    expect(await screen.findByPlaceholderText(w.search)).toBeInTheDocument();
    expect(screen.getByTestId('map').dataset.words).toBe(w.maplibre.join('|'));
    fireEvent.click(screen.getByTestId('map-marker'));
    expect(await screen.findByText(w.edit)).toBeInTheDocument();
    expect(screen.getByText(w.remove)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: w.locate }));
    expect(await screen.findByText(w.noGeo)).toBeInTheDocument();
  });

  it('a position the reader refuses, then one the browser gives', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const getCurrentPosition = vi
      .fn()
      .mockImplementationOnce((_ok: unknown, refuse: (e: { message: string }) => void) => refuse({ message: 'User denied Geolocation' }))
      .mockImplementationOnce((ok: (p: unknown) => void) => ok({ coords: { longitude: 1, latitude: 2 } }));
    vi.stubGlobal('navigator', { ...navigator, language: 'en', geolocation: { getCurrentPosition } });
    mount(language);
    const button = await screen.findByRole('button', { name: w.locate });
    fireEvent.click(button);
    expect(await screen.findByText(w.noFix)).toBeInTheDocument();
    // The browser's own English is for the console, not for the reader.
    expect(screen.queryByText(/User denied/)).not.toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith(expect.any(String), 'User denied Geolocation');
    fireEvent.click(button);
    expect(await screen.findByLabelText(w.you)).toBeInTheDocument();
  });

  it('the record sheet of a phone', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    mount(language);
    fireEvent.click(await screen.findByTestId('map-marker'));
    expect(await screen.findByRole('dialog', { name: w.sheet })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.close })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.edit })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.remove })).toBeInTheDocument();
  });

  it('a cluster and a record nothing names', async () => {
    mount(language, { data: twoClose, enableClustering: true });
    expect(await screen.findByTitle(w.cluster)).toBeInTheDocument();
    cleanup();
    mount(language, { data: [{ location: row.location }] });
    fireEvent.click(await screen.findByTestId('map-marker'));
    expect(await screen.findByRole('heading', { name: w.untitled })).toBeInTheDocument();
  });

  it('the loading and the failed read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (e: Error) => void = () => {};
    const dataSource = {
      find: vi.fn(() => new Promise((_ok, no) => { fail = no; })),
      getObjectSchema: vi.fn(async () => ({ name: 'site', fields: {} })),
    };
    mount(language, { data: undefined, schema: { ...schema, objectName: 'site' }, dataSource: dataSource as never });
    expect(await screen.findByText(w.loading)).toBeInTheDocument();
    await vi.waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    fail(new Error('HTTP 500'));
    expect(await screen.findByText(w.failed)).toBeInTheDocument();
  });
});

function SwitchTo({ language }: { language: string }) {
  const { changeLanguage } = useObjectTranslation();
  return <button onClick={() => void changeLanguage(language)}>switch</button>;
}

it('a language switch builds a map that speaks the new language, where the reader left it (objectstack#44828)', async () => {
  render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SwitchTo language="de" />
      <ObjectMap schema={schema} data={[row]} onEdit={() => {}} />
    </I18nProvider>,
  );
  await vi.waitFor(() => expect(screen.getByTestId('map').dataset.words).toBe(WORDS.en.maplibre.join('|')));
  fireEvent.click(screen.getByRole('button', { name: 'pan' }));
  fireEvent.click(screen.getByTestId('map-marker'));
  expect(await screen.findByText(WORDS.en.edit)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'switch' }));
  await vi.waitFor(() => expect(screen.getByTestId('map').dataset.words).toBe(WORDS.de.maplibre.join('|')));
  expect(screen.getByTestId('map').dataset.camera).toBe(JSON.stringify(PANNED));
  expect(screen.getByText(WORDS.de.edit)).toBeInTheDocument();

  // The reader's own close still closes.
  fireEvent.click(screen.getByRole('button', { name: 'x' }));
  await vi.waitFor(() => expect(screen.queryByTestId('map-popup')).not.toBeInTheDocument());
});
