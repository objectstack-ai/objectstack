/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — the words the field controls draw themselves read the
 * bundle: once in German, once in English, and once with no provider, where
 * the English stands.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { getCellRenderer } from '../index';
import { CapabilityMultiSelectField } from './CapabilityMultiSelectField';
import { GeolocationField } from './GeolocationField';
import { QRCodeField } from './QRCodeField';
import { SelectionTray } from './SelectionTray';
import { SignatureField } from './SignatureField';
import { TagsField } from './TagsField';

afterEach(cleanup);

const field = (type: string) => ({ name: 'f', type, label: 'F' }) as never;

const draw = (node: React.ReactNode, language?: string) =>
  render(
    language ? (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {node}
      </I18nProvider>
    ) : (
      <>{node}</>
    ),
  );

const EN = {
  useCurrent: 'Use Current Location', latitude: 'Latitude', longitude: 'Longitude', accuracy: 'Accuracy: ±12m', map: 'View on map',
  hint: 'Sign above', clear: 'Clear', captured: 'Signature captured', none: 'No signature', alt: 'Signature',
  qrPlaceholder: 'Enter text for QR code', qrLength: 'QR code contains: 3 characters', show: 'Show QR code', hide: 'Hide QR code',
  clearAll: 'Clear', remove: 'Remove Amy', removeTag: 'Remove red', capabilities: 'Loading capabilities…',
  vector: '[Vector]', grid: '[Grid]',
};
const DE: typeof EN = {
  useCurrent: 'Aktuellen Standort verwenden', latitude: 'Breitengrad', longitude: 'Längengrad', accuracy: 'Genauigkeit: ±12 m', map: 'Auf der Karte anzeigen',
  hint: 'Oben unterschreiben', clear: 'Löschen', captured: 'Unterschrift erfasst', none: 'Keine Unterschrift', alt: 'Unterschrift',
  qrPlaceholder: 'Text für den QR-Code eingeben', qrLength: 'Der QR-Code enthält 3 Zeichen', show: 'QR-Code anzeigen', hide: 'QR-Code verbergen',
  clearAll: 'Zurücksetzen', remove: 'Amy entfernen', removeTag: 'red entfernen', capabilities: 'Fähigkeiten werden geladen…',
  vector: '[Vektor]', grid: '[Tabelle]',
};

describe.each([
  ['German', 'de', DE],
  ['English', 'en', EN],
  ['no provider', undefined, EN],
] as const)('the field controls in %s', (_name, language, w) => {
  it.each(['vector', 'grid'] as const)('a stored %s in a list cell', (type) => {
    const Cell = getCellRenderer(type);
    draw(<Cell value={[1]} field={field(type)} />, language);
    expect(screen.getByText(w[type])).toBeInTheDocument();
  });

  it('a location: its two inputs, its buttons and its accuracy', () => {
    draw(
      <GeolocationField
        field={field('geolocation')}
        value={{ latitude: 1, longitude: 2, accuracy: 12 } as never}
        onChange={vi.fn()}
      />,
      language,
    );
    expect(screen.getByRole('button', { name: w.useCurrent })).toBeInTheDocument();
    expect(screen.getByLabelText(w.latitude)).toBeInTheDocument();
    expect(screen.getByLabelText(w.longitude)).toBeInTheDocument();
    expect(screen.getByText(w.accuracy)).toBeInTheDocument();
    cleanup();
    draw(<GeolocationField field={field('geolocation')} value={{ latitude: 1, longitude: 2 } as never} onChange={vi.fn()} readonly />, language);
    expect(screen.getByRole('button', { name: w.map })).toBeInTheDocument();
  });

  it('a signature: empty, signed and read-only', () => {
    const { unmount } = draw(<SignatureField field={field('signature')} value="" onChange={vi.fn()} />, language);
    expect(screen.getByText(w.hint)).toBeInTheDocument();
    unmount();
    draw(<SignatureField field={field('signature')} value="data:image/png;base64,AA" onChange={vi.fn()} />, language);
    expect(screen.getByText(w.captured)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.clear })).toBeInTheDocument();
    cleanup();
    draw(<SignatureField field={field('signature')} value="" onChange={vi.fn()} readonly />, language);
    expect(screen.getByText(w.none)).toBeInTheDocument();
    cleanup();
    draw(<SignatureField field={field('signature')} value="data:image/png;base64,AA" onChange={vi.fn()} readonly />, language);
    expect(screen.getByAltText(w.alt)).toBeInTheDocument();
  });

  it('a QR code: placeholder, length and its button, which changes as it opens', () => {
    draw(<React.Suspense fallback={null}><QRCodeField field={field('qrcode')} value="abc" onChange={vi.fn()} /></React.Suspense>, language);
    expect(screen.getByPlaceholderText(w.qrPlaceholder)).toBeInTheDocument();
    expect(screen.getByText(w.qrLength)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: w.show }));
    expect(screen.getByRole('button', { name: w.hide })).toBeInTheDocument();
  });

  it('picked people and tags: the names of their remove buttons', () => {
    draw(
      <>
        <SelectionTray records={[{ id: '1', name: 'Amy' }]} onRemove={vi.fn()} onClear={vi.fn()} label="L" />
        <TagsField field={field('tags')} value={['red']} onChange={vi.fn()} />
      </>,
      language,
    );
    expect(screen.getByTestId('selection-clear')).toHaveTextContent(w.clearAll);
    expect(screen.getByRole('button', { name: w.remove })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.removeTag })).toBeInTheDocument();
  });

  it('capabilities still loading', () => {
    const store = { ensureType: () => new Promise(() => {}), getItemsByType: () => [] } as never;
    draw(
      <MetadataCtx.Provider value={store}>
        <CapabilityMultiSelectField field={field('textarea')} value="" onChange={vi.fn()} />
      </MetadataCtx.Provider>,
      language,
    );
    expect(screen.getByText(w.capabilities)).toBeInTheDocument();
  });
});
