// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two groups of words left the packs for lazy catalogues (objectstack#46053).
 * What a person sees while each is on its way:
 *
 *   - the permission set editor's system functions tab draws a copy-free
 *     skeleton, then the page language's sentences: never the registry's
 *     English, never a raw key;
 *   - the import wizard's one identity label that is handed to it as a prop is
 *     handed again, in the page's language, once the wizard's catalogue lands.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const chunks = vi.hoisted(() => {
  const gate = () => {
    let release = () => {};
    const arrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { arrived, release: () => release() };
  };
  return { capability: gate(), wizard: gate() };
});

vi.mock('@object-ui/i18n/namespaces/capability-words/zh-Hans', async (importOriginal) => {
  await chunks.capability.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});
vi.mock('@object-ui/i18n/namespaces/grid-import/zh-Hans', async (importOriginal) => {
  await chunks.wizard.arrived;
  return { ...(await importOriginal<Record<string, unknown>>()) };
});

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import { IdentityImportUnitLabel, identityImportFields } from '../IdentityImportPanels';
import { SystemFunctionsTab } from '../setup/permission-sets/PermissionSetEditorTabs';

// The pack alone, as the console registers it: it holds neither group.
registerBuiltInLocale('zh-Hans', zhHans);

const complete = builtInLocales['zh-Hans'];

const inChinese = (node: React.ReactNode) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }} persistLanguage={false}>
      {node}
    </I18nProvider>,
  );

let observer: MutationObserver | undefined;
afterEach(() => {
  observer?.disconnect();
  cleanup();
});

describe('words that arrive after the page', () => {
  it('the system functions tab waits for the capability descriptions', async () => {
    const texts: string[] = [];
    observer = new MutationObserver(() => texts.push(document.body.textContent ?? ''));
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    inChinese(
      <SystemFunctionsTab
        definition={{ systemPermissions: ['manage_users'] } as never}
        capabilities={[
          { name: 'manage_users', label: 'Manage Users', description: 'REGISTRY ENGLISH', source: { kind: 'platform' } },
        ]}
      />,
    );
    expect(screen.getByTestId('capability-words-namespace-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('permission-set-system')).toBeNull();

    await act(async () => chunks.capability.release());
    const tab = await screen.findByTestId('permission-set-system');
    expect(tab).toHaveTextContent(complete.capability.description.manage_users);
    texts.push(document.body.textContent ?? '');
    expect(texts.join('\n')).not.toMatch(/REGISTRY ENGLISH|capability\.description/);
  });

  it("the business unit column's label is handed again in the page's language", async () => {
    inChinese(
      <IdentityImportUnitLabel>
        {(businessUnitLabel) => (
          <p data-testid="target">
            {identityImportFields({}, null, businessUnitLabel).find((field) => field.name === 'business_unit')?.label}
          </p>
        )}
      </IdentityImportUnitLabel>,
    );
    expect(screen.getByTestId('target')).toHaveTextContent('Business Unit');

    await act(async () => chunks.wizard.release());
    expect(await screen.findByText(complete.console.identityImport.notSaved.businessUnit)).toBe(screen.getByTestId('target'));
  });
});
