// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The next step under an empty catalog (objectstack#39869 item 5).
 *
 * A catalog with no approved app ended the page on 「No apps have been approved
 * for the marketplace yet.」 and nothing else: the marketplace was the place
 * Home and the 「Add app」 menu sent a first-time administrator to, and it
 * offered no way on. Under that sentence the page now offers the one other
 * door the 「Add app」 list holds, 「New blank app」, from the same list
 * (`useAddAppEntries`) and to the same viewers (`useMayAddApp`), so the
 * marketplace never offers a door the menu would not.
 *
 * A viewer the list admits no build door for (no metadata authoring here, or
 * not an administrator who may author) is offered nothing more, as before.
 * Drawn only for an empty catalog, never for a filter that matches nothing:
 * clearing the filter is that page's way on.
 *
 * @module
 */

import { useNavigate } from 'react-router-dom';
import { Button } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAddAppEntries, useMayAddApp } from '../../hooks/useAddAppEntries.js';

/** The 「Add app」 entry that builds an app here rather than installing one. */
const BUILD_ENTRY_KEY = 'new-in-studio';

export function MarketplaceEmptyNextStep() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const mayAddApp = useMayAddApp();
  const build = useAddAppEntries().find((entry) => entry.key === BUILD_ENTRY_KEY);
  if (!mayAddApp || !build) return null;
  const Icon = build.icon;
  return (
    <div className="mt-4 flex flex-col items-center gap-3" data-testid="marketplace-empty-next-step">
      <p>{t('marketplace.emptyNextStep')}</p>
      <Button size="sm" variant="outline" onClick={() => (build.onSelect ? build.onSelect() : navigate(build.to))} data-testid="marketplace-empty-build">
        <Icon className="mr-1.5 h-4 w-4" aria-hidden />
        {build.label}
      </Button>
    </div>
  );
}
