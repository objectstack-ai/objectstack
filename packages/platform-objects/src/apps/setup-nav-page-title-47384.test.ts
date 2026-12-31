// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A Setup menu entry that opens an object list, and the title of that list,
 * are one name in every language.
 *
 * The menu label is written in this package's `<locale>.ts`; the page title is
 * the object's plural label, written in the generated objects bundle. Nothing
 * tied the two, so a renamed menu entry kept the old page title: an admin
 * clicked 「标准单位小数位」 and landed on 「标准单位设置」. This walks every
 * entry this package contributes and compares the two strings.
 *
 * Only objects this package translates are walked here. The Delivery Log and
 * Webhooks pages are titled by their own packages' bundles and are pinned
 * there, the queue and record-share pages in plugin-sharing.
 */

import { describe, expect, it } from 'vitest';
import { SETUP_NAV_CONTRIBUTIONS } from './setup-nav.contributions.js';
import { SetupAppTranslations } from './translations/index.js';

type NavItem = { id?: string; type?: string; label?: string; objectName?: string; recordId?: string };
type Bundle = {
  apps?: { setup?: { navigation?: Record<string, { label?: string }> } };
  objects?: Record<string, { label?: string; pluralLabel?: string }>;
};

/** Entries whose name differs from their page on purpose, each with why. */
const DIFFERENT_NAME: Readonly<Record<string, string>> = {
  nav_organizations: 'says "all organizations" where the language has no plural to tell it from the active organization entry',
  nav_sessions: 'names the live sessions the entry opens on; the object also lists ended ones',
};

const ENTRIES = SETUP_NAV_CONTRIBUTIONS
  .flatMap((c) => (c.items ?? []) as NavItem[])
  .filter((item): item is NavItem & { id: string; objectName: string } =>
    // An entry with a record id opens that record, titled by its own name.
    item.type === 'object' && !!item.id && !!item.objectName && !item.recordId);

describe('Setup: a menu entry and the page it opens have one name', () => {
  const differing = new Set<string>();

  for (const [locale, data] of Object.entries(SetupAppTranslations)) {
    const bundle = data as Bundle;
    const named = ENTRIES.filter(({ objectName }) => bundle.objects?.[objectName]?.pluralLabel);

    it(`${locale}: every entry reads as its page title`, () => {
      expect(named.length).toBeGreaterThan(10);
      const wrong: Record<string, { menu?: string; page?: string }> = {};
      for (const { id, label, objectName } of named) {
        const menu = bundle.apps?.setup?.navigation?.[id]?.label ?? label;
        const page = bundle.objects![objectName]!.pluralLabel;
        if (menu === page) continue;
        differing.add(id);
        if (!(id in DIFFERENT_NAME)) wrong[id] = { menu, page };
      }
      expect(wrong).toEqual({});
    });
  }

  it('every listed exception still differs somewhere', () => {
    expect([...differing].filter((id) => id in DIFFERENT_NAME).sort()).toEqual(Object.keys(DIFFERENT_NAME).sort());
  });
});
