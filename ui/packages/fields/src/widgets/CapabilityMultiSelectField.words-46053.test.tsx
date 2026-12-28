/**
 * The capability picker's hover text comes from the lazy `capability-words`
 * catalogue (objectstack#46053). The picker waits for nothing: until the
 * catalogue has landed, and where it cannot be fetched, a chip's title is the
 * English the capability registry serves, never a raw key; then it is the page
 * language's own sentence, on the chip that was already there.
 *
 * Each case takes a language no earlier case loaded: a catalogue is fetched
 * once per file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

const zhChunk = vi.hoisted(() => {
  let release = () => {};
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release() };
});

// The Chinese catalogue's chunk, on its way until the case releases it.
vi.mock('@object-ui/i18n/namespaces/capability-words/zh-Hans', async (importOriginal) => {
  await zhChunk.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

// The Korean catalogue's chunk, failing while the case says so.
const koChunk = vi.hoisted(() => ({ fails: true, asked: 0 }));
vi.mock('@object-ui/i18n/namespaces/capability-words/ko', async (importOriginal) => {
  koChunk.asked += 1;
  if (koChunk.fails) throw new Error('chunk offline');
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { loadCapabilityWordsCatalogue } from '@object-ui/i18n/namespaces/capability-words';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import ko from '@object-ui/i18n/locales/ko';
import { CapabilityMultiSelectField } from './CapabilityMultiSelectField';

// The packs alone, as the console registers them: neither holds a description.
registerBuiltInLocale('zh-Hans', zhHans);
registerBuiltInLocale('ko', ko);

// The registry serves what the English catalogue says (the spec-parity test holds
// the two equal), so the chip reads the same whichever of them answers first.
const REGISTRY_ENGLISH = builtInLocales.en.capability.description.manage_users;
const store = {
  ensureType: vi.fn(async () => [
    { name: 'manage_users', label: 'Manage Users', description: REGISTRY_ENGLISH, scope: 'platform' },
  ]),
} as unknown as MetadataContextValue;

function openPicker(language: string) {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={store}>
        <CapabilityMultiSelectField value="[]" onChange={vi.fn()} field={{ name: 'system_permissions' } as any} />
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe('the capability picker and its words', () => {
  it('a slow catalogue: the registry\'s English on the chip, then the page\'s language on the same chip', async () => {
    openPicker('zh-CN');
    const chip = await screen.findByRole('button', { name: zhHans.capability.label.manage_users });
    expect(chip).toHaveAttribute('title', REGISTRY_ENGLISH);

    await act(async () => zhChunk.release());
    await waitFor(() =>
      expect(chip).toHaveAttribute('title', builtInLocales['zh-Hans'].capability.description.manage_users));
  });

  it('a catalogue that cannot be fetched: the registry\'s English stays, and the chip works', async () => {
    openPicker('ko');
    const chip = await screen.findByRole('button', { name: ko.capability.label.manage_users });
    await waitFor(() => expect(koChunk.asked).toBeGreaterThan(0));
    // The picker's own request, joined: it has failed by the next line.
    await act(async () => { await expect(loadCapabilityWordsCatalogue('ko')).rejects.toThrow(); });
    expect(chip).toHaveAttribute('title', REGISTRY_ENGLISH);
    expect(chip).toBeEnabled();
  });
});
