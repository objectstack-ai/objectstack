// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Developer component registrations.
 *
 * Binds the `developer:*` registry keys to the lazy-loaded console pages
 * that already host these tools. The framework's Studio app names the first
 * two from its Developer navigation group.
 *
 * URL shape resolved by `ComponentNavView`:
 *   developer:api-console  → /apps/<app>/component/developer/api-console
 *   developer:flow-runs    → /apps/<app>/component/developer/flow-runs
 *   developer:public-forms → /apps/<app>/component/developer/public-forms
 *   developer:integrations → /apps/<app>/component/developer/integrations
 *
 * `developer:public-forms` (objectstack#37087) is no page any more. The
 * Public Forms page it opened is retired: a public form is a `form` item
 * designed in Studio's form editor and switched on or off in Setup → Public
 * forms (ADR-0159 D9). No navigation names the key; it stays registered
 * so that a bookmark of its address lands on Studio's list of forms, as the
 * standalone `developer/public-forms` route in `AppContent.tsx` does.
 *
 * `developer:integrations` (objectui#10520): the Integrations & APIs page
 * was linked from exactly one place, a card on the console's Developer Hub
 * page, and that hub had no in-app link of its own once the System Hub card
 * wall retired (objectui#3743). With this key, all four of the hub's
 * destinations are registry keys, so the hub page is retired and navigation
 * is the one way in. The page is kept, not retired: when objectui#10520
 * compared it with Studio, no Studio surface showed the environment's base URL
 * or the `x-api-key` cURL sample it carries (a one-time reading that nothing
 * re-derives).
 *
 * The standalone `/developer/*` routes in `AppContent.tsx` stay in place,
 * because bookmarks and deep links carry them. This module only wires the
 * metadata-driven entry from app sidebars. Pinned in
 * `__tests__/orphanedPageComponentRefs-10520.test.tsx`.
 */

import { lazy, Suspense } from 'react';
import { Navigate } from 'react-router-dom';
import { useObjectTranslation } from '@object-ui/i18n';
import { SETUP_PACKAGES_PATH, registerAppComponent, setupMetadataStudioPath } from '@object-ui/app-shell';

const ApiConsolePage = lazy(() =>
  import('./pages/developer/ApiConsolePage').then((m) => ({ default: m.ApiConsolePage })),
);
const FlowRunsPage = lazy(() =>
  import('./pages/developer/FlowRunsPage').then((m) => ({ default: m.FlowRunsPage })),
);
const IntegrationsPage = lazy(() =>
  import('./pages/developer/IntegrationsPage').then((m) => ({ default: m.IntegrationsPage })),
);

function DeveloperFallback() {
  const { t } = useObjectTranslation();
  return (
    <div className="p-6 text-sm text-muted-foreground">
      {t('common.loading', { defaultValue: 'Loading…' })}
    </div>
  );
}

registerAppComponent({
  ref: 'developer:api-console',
  label: 'API Console',
  source: '@object-ui/console',
  component: (props: any) => (
    <Suspense fallback={<DeveloperFallback />}>
      <ApiConsolePage {...props} />
    </Suspense>
  ),
});

registerAppComponent({
  ref: 'developer:flow-runs',
  label: 'Flow Runs',
  source: '@object-ui/console',
  component: (props: any) => (
    <Suspense fallback={<DeveloperFallback />}>
      <FlowRunsPage {...props} />
    </Suspense>
  ),
});

// objectstack#37087 — the retired Public Forms page. A bookmark of its address
// lands on Studio's list of forms across every package, where each row opens
// the form in its own package. The retired page read no query, so none is
// carried. The standalone route in `AppContent.tsx` lands on the same list.
registerAppComponent({
  ref: 'developer:public-forms',
  label: 'Public Forms',
  source: '@object-ui/console',
  component: () => <Navigate to={setupMetadataStudioPath('form', '') ?? SETUP_PACKAGES_PATH} replace />,
});

registerAppComponent({
  ref: 'developer:integrations',
  label: 'Integrations & APIs',
  source: '@object-ui/console',
  component: (props: any) => (
    <Suspense fallback={<DeveloperFallback />}>
      <IntegrationsPage {...props} />
    </Suspense>
  ),
});
