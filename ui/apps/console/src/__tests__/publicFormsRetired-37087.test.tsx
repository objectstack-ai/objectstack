// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37087 — the console's Developer → Public Forms page is retired,
 * and both of its addresses land on Studio's list of forms.
 *
 * The page listed an environment's public forms and edited each one in a
 * dialog, reading and writing `view` items. Forms are a metadata type of their
 * own now (ADR-0159): a form is designed in Studio's form editor, and its
 * public link is switched on or off in Setup → Public forms. So the page, its
 * tests and its `console.developer.publicForms.*` keys are gone, and Studio's
 * Developer group no longer names it.
 *
 * What stays is the two addresses a bookmark may carry:
 *   - the standalone route `/apps/<app>/developer/public-forms` (`AppContent`);
 *   - the component address `/apps/<app>/component/developer/public-forms`,
 *     which the retired navigation entry opened (`registerDeveloperComponents`).
 * Each lands, in one hop, on `/studio/~all/metadata/form`: the list of forms
 * across every package, where each row opens the form in its own package.
 *
 * `ChainRecorder` records every location the router settles on, so "one hop"
 * is measured, not assumed. The two redirects are the modules' own: the route
 * table and the registered component are imported, never transcribed.
 *
 * CONTROL: the neighbouring developer route still renders a page, so a harness
 * that redirected everything would not pass.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useParams } from 'react-router-dom';

vi.mock('../pages/developer/IntegrationsPage', () => ({
  IntegrationsPage: () => <div data-testid="integrations-probe" />,
}));

import { getAppComponent, componentRefToUrlSegments } from '@object-ui/app-shell';
import { systemRoutes } from '../AppContent';
// Side-effect import: the module under test, imported the way `main.tsx` imports it.
import '../registerDeveloperComponents';

/** Where both addresses land: Studio's cross-package list of the `form` type. */
const FORM_LIST = '/studio/~all/metadata/form';

function ChainRecorder({ sink }: { sink: string[] }) {
  const location = useLocation();
  const here = `${location.pathname}${location.search}${location.hash}`;
  if (sink[sink.length - 1] !== here) sink.push(here);
  return null;
}

function Probe({ id }: { id: string }) {
  const params = useParams();
  return <div data-testid={id}>{JSON.stringify(params)}</div>;
}

/** The component the registry holds for the retired key, mounted where `ComponentNavView` mounts it. */
function RegisteredPublicForms() {
  const Registered = getAppComponent('developer:public-forms')!.component;
  return <Registered />;
}

function renderAt(url: string): string[] {
  const chain: string[] = [];
  render(
    <MemoryRouter initialEntries={[url]}>
      <ChainRecorder sink={chain} />
      <Routes>
        <Route path="/apps/:appName">
          {systemRoutes}
          <Route path="component/developer/public-forms" element={<RegisteredPublicForms />} />
        </Route>
        {/* The Studio app the host mounts beside `/apps/*`. */}
        <Route path="/studio/*" element={<Probe id="studio" />} />
        <Route path="*" element={<Probe id="unmatched" />} />
      </Routes>
    </MemoryRouter>,
  );
  return chain;
}

describe('the retired Public Forms page lands on Studio\'s list of forms (objectstack#37087)', () => {
  it.each(['studio', 'setup', 'crm'])('the standalone route of app %s redirects there in one hop', async (app) => {
    const chain = renderAt(`/apps/${app}/developer/public-forms`);
    expect(await screen.findByTestId('studio')).toHaveTextContent(JSON.stringify({ '*': '~all/metadata/form' }));
    expect(chain).toEqual([`/apps/${app}/developer/public-forms`, FORM_LIST]);
  });

  it('the component address the retired navigation entry opened redirects there in one hop', async () => {
    expect(componentRefToUrlSegments('developer:public-forms')).toEqual(['developer', 'public-forms']);
    const chain = renderAt('/apps/studio/component/developer/public-forms');
    expect(await screen.findByTestId('studio')).toHaveTextContent(JSON.stringify({ '*': '~all/metadata/form' }));
    expect(chain).toEqual(['/apps/studio/component/developer/public-forms', FORM_LIST]);
    expect(screen.queryByText('Component not registered')).not.toBeInTheDocument();
  });

  it('carries no query and no fragment: the retired page read neither', async () => {
    for (const url of ['/apps/studio/developer/public-forms?package=crm&x=1#top', '/apps/studio/component/developer/public-forms?package=crm#top']) {
      const chain = renderAt(url);
      expect((await screen.findAllByTestId('studio')).length).toBeGreaterThan(0);
      expect(chain[chain.length - 1], url).toBe(FORM_LIST);
    }
  });

  it('the key stays registered by the console, as a redirect and not a page', () => {
    const entry = getAppComponent('developer:public-forms');
    expect(entry).toBeDefined();
    expect(entry?.source).toBe('@object-ui/console');
  });

  it('the page module and its tests are gone', () => {
    expect(Object.keys(import.meta.glob('../pages/developer/PublicFormsPage*'))).toEqual([]);
    // CONTROL: the glob reads this directory.
    expect(Object.keys(import.meta.glob('../pages/developer/FlowRunsPage.tsx'))).toEqual(['../pages/developer/FlowRunsPage.tsx']);
  });

  it('CONTROL: the neighbouring developer route still renders its page, and nothing redirects it', async () => {
    const chain = renderAt('/apps/studio/developer/integrations');
    expect(await screen.findByTestId('integrations-probe')).toBeInTheDocument();
    expect(chain).toEqual(['/apps/studio/developer/integrations']);
    expect(screen.queryByTestId('studio')).not.toBeInTheDocument();
  });
});
