/**
 * The import wizard waits for its strings: `grid.import.*` is the lazy
 * `@object-ui/i18n/namespaces/grid-import` namespace, and the exported
 * `ImportWizard` is its frame. Until the catalogue is resident in the page's
 * language the open dialog shows the object's label and a copy-free skeleton,
 * never an English sentence nor a raw key.
 *
 * The two hosts (`ObjectView.tsx` and `RelatedListImportWizard.tsx` in
 * app-shell) open this same export, so the frame here covers both.
 *
 * Each case takes a language no earlier case loaded: a catalogue is fetched
 * once per file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const zhChunk = vi.hoisted(() => {
  let release = () => {};
  const arrived = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { arrived, release: () => release() };
});
const koChunk = vi.hoisted(() => ({ fails: true }));

// The Chinese catalogue's chunk, on its way until the case releases it.
vi.mock('@object-ui/i18n/namespaces/grid-import/zh-Hans', async (importOriginal) => {
  await zhChunk.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

// The Korean catalogue's chunk, failing while the case says so.
vi.mock('@object-ui/i18n/namespaces/grid-import/ko', async (importOriginal) => {
  if (koChunk.fails) throw new Error('chunk offline');
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import ko from '@object-ui/i18n/locales/ko';
import de from '@object-ui/i18n/locales/de';
import fr from '@object-ui/i18n/locales/fr';
import { ImportWizard, IMPORT_DEFAULT_TRANSLATIONS } from '../ImportWizard';

registerBuiltInLocale('zh-Hans', zhHans);
registerBuiltInLocale('ko', ko);
registerBuiltInLocale('de', de);
registerBuiltInLocale('fr', fr);

const RAW_KEY = /\bgrid\.import\b/;
const ENGLISH = Object.values(IMPORT_DEFAULT_TRANSLATIONS).filter((text) => text.length > 12 && !text.includes('{{'));

function SwitchToGerman() {
  const { changeLanguage } = useObjectTranslation();
  return <button data-testid="switch-to-german" onClick={() => void changeLanguage('de')} />;
}

let observer: MutationObserver | undefined;
afterEach(() => {
  observer?.disconnect();
  cleanup();
});

/** Open the wizard in `language`, recording every text the page ever holds. */
function openWizard(language: string, onOpenChange: (open: boolean) => void = () => {}) {
  const texts: string[] = [];
  observer = new MutationObserver(() => texts.push(document.body.textContent ?? ''));
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <SwitchToGerman />
      <ImportWizard
        objectName="crm_lead"
        objectLabel="Lead-X"
        fields={[{ name: 'name', label: 'Name-X', type: 'text' }]}
        dataSource={{}}
        open
        onOpenChange={onOpenChange}
      />
    </I18nProvider>,
  );
  texts.push(document.body.textContent ?? '');
  return texts;
}

function expectNoEnglishNorKey(texts: string[]) {
  const shown = texts.join('\n');
  expect(shown).not.toMatch(RAW_KEY);
  expect(ENGLISH.filter((sentence) => shown.includes(sentence))).toEqual([]);
}

const importStrings = (language: 'zh-Hans' | 'ko' | 'de') => builtInLocales[language].grid.import;

describe('the import wizard waits for its strings', () => {
  it('zh-CN, a slow catalogue: the label and a skeleton, then Chinese, never English or a raw key', async () => {
    const texts = openWizard('zh-CN');
    const dialog = screen.getByRole('dialog', { name: 'Lead-X' });
    expect(dialog).toContainElement(screen.getByTestId('import-namespace-loading'));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
    expect(screen.getByTestId('import-namespace-loading')).toBeInTheDocument();

    await act(async () => zhChunk.release());
    expect(await screen.findByText(importStrings('zh-Hans').uploadDescription)).toBeInTheDocument();
    expect(screen.queryByTestId('import-namespace-loading')).toBeNull();
    expectNoEnglishNorKey(texts);
  });

  it('ko, a catalogue that cannot be fetched: said in resident words, and Retry fetches it', async () => {
    const texts = openWizard('ko');
    expect(await screen.findByTestId('import-namespace-failed')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Lead-X' })).toHaveAccessibleDescription(ko.console.errors.somethingWentWrong);

    koChunk.fails = false;
    await userEvent.click(screen.getByRole('button', { name: ko.common.retry }));
    expect(await screen.findByText(importStrings('ko').uploadDescription)).toBeInTheDocument();
    expectNoEnglishNorKey(texts);
  });

  it('can be closed while it waits', async () => {
    const onOpenChange = vi.fn();
    openWizard('fr', onOpenChange);
    expect(screen.getByTestId('import-namespace-loading')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('a language switch keeps the open wizard and what it holds', async () => {
    openWizard('zh-CN');
    const drawn = await screen.findByText(importStrings('zh-Hans').uploadDescription);
    fireEvent.click(screen.getByTestId('switch-to-german'));
    expect(await screen.findByText(importStrings('de').uploadDescription)).toBe(drawn);
  });
});

describe('only the wizard reads the namespace', () => {
  function readersOf(asks: RegExp): string[] {
    const ui = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
    const readers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (!['node_modules', 'dist', '__tests__', 'locales', 'namespaces', '.turbo'].includes(name)) walk(path);
        } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && asks.test(readFileSync(path, 'utf8'))) {
          readers.push(relative(ui, path).split('\\').join('/'));
        }
      }
    };
    for (const pkg of readdirSync(join(ui, 'packages'))) {
      const src = join(ui, 'packages', pkg, 'src');
      if (statSync(src, { throwIfNoEntry: false })?.isDirectory()) walk(src);
    }
    walk(join(ui, 'apps', 'console', 'src'));
    return readers.sort();
  }

  it('no other source file asks for a `grid.import.` key', () => {
    expect(readersOf(/['"`]grid\.import\./)).toEqual([
      'packages/plugin-grid/src/ImportDocumentParts.tsx',
      'packages/plugin-grid/src/ImportWizard.tsx',
      'packages/plugin-grid/src/importIdentityRowErrors.ts',
    ]);
  });

  // Drawn in the wizard's slots, and `IdentityImportUnitLabel` for the one label it takes as a prop.
  it('only the identity import panels ask for a `console.identityImport.` key', () => {
    expect(readersOf(/['"`]console\.identityImport\./)).toEqual([
      'packages/app-shell/src/views/IdentityImportPanels.tsx',
    ]);
  });
});
