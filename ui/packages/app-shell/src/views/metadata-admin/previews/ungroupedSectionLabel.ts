// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The name of the bucket that holds an object's fields outside every declared
 * group — ONE name, on the record page and in every designer that draws it.
 *
 * The record page heads those fields with `common.ungroupedSection` (「其他」 /
 * "Other", `recordDetailSections.ts`), and the page designer's preview already
 * reads the same key (`PagePreview.tsx`). The object's field-layout designers
 * read a Studio-only key that said 「未分组」 / "Ungrouped", so an admin who
 * arranged the fields under 「未分组」 found them under 「其他」 on the page.
 * The designers now read the record page's key: what the designer calls the
 * bucket is what the page shows, in every language the console ships (the
 * Studio key had only `en` and `zh`).
 *
 * Provider-safe: with no `I18nProvider` above (tests, previews) the English
 * name stands.
 */

import { useSafeTranslate } from '@object-ui/i18n';

/** The key the record page heads the ungrouped fields with. */
export const UNGROUPED_SECTION_KEY = 'common.ungroupedSection';

/** The ungrouped bucket's name in the running app's language. */
export function useUngroupedSectionLabel(): string {
  const tt = useSafeTranslate();
  return tt(UNGROUPED_SECTION_KEY, 'Other');
}
