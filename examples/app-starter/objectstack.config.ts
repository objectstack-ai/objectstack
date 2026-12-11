// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineStack } from '@objectstack/spec';

import * as objects from './src/objects/index.js';
import * as views from './src/views/index.js';
import * as apps from './src/apps/index.js';
import * as dashboards from './src/dashboards/index.js';
import * as datasets from './src/datasets/index.js';
import * as translations from './src/translations/index.js';
import * as permissionSets from './src/security/index.js';
import * as data from './src/data/index.js';
import * as knowledge from './src/knowledge/index.js';

/**
 * Starter app — companies and the people at them, and help articles, with the
 * platform's tasks and notes in the same menu.
 *
 * A small, complete app an organization installs and then makes its own:
 * companies and contacts (`biz_company`, `biz_contact`) with a grid and a
 * board for each and the company's contacts on its record page, help articles
 * (`biz_article`) with a grid, sample rows, and one dashboard, and two
 * permission sets: `biz_member`, which every signed-in member holds, to read,
 * add and edit all three, and `biz_staff`, a role set that may read and export
 * them.
 * Tasks and notes are not part of the package: the menu points at the
 * platform's `sys_task` and `sys_note`, so they stay when the package goes.
 */
export default defineStack({
  manifest: {
    id: 'com.example.starter',
    namespace: 'biz',
    version: '0.1.0',
    type: 'app',
    name: 'Starter',
    description: 'Companies, contacts and help articles, with the platform\'s tasks and notes in the menu.',
    // The metadata-protocol major this package is authored against.
    engines: { protocol: '^19' },
    // A starter is taken over by the organization that installs it: an
    // unmanaged install copies every item into the environment, where it is
    // edited like anything authored in Studio. `managed` stays permitted for
    // a deployment that walls organizations, where an unmanaged copy is
    // refused, and for an install that names no mode.
    installModes: ['managed', 'unmanaged'],
  },

  objects: Object.values(objects),
  views: Object.values(views),
  apps: Object.values(apps),
  dashboards: Object.values(dashboards),
  datasets: Object.values(datasets),
  // Who may export companies, contacts and articles — no built-in set grants it.
  permissions: Object.values(permissionSets),

  data: Object.values(data),

  // The published help articles as a knowledge source. No `requires:
  // ['knowledge']`: the source itself mounts the knowledge service, which
  // serves it only once the deployment has an embedder; with none, the source
  // is held and nothing is indexed or offered to AI clients.
  knowledgeSources: Object.values(knowledge),

  // Every platform locale (`PLATFORM_LOCALE_TAGS`), written out: the app's own
  // languages. The Console's language menu offers every platform locale
  // whatever an app lists; one the app does not list shows the app's content
  // in `defaultLocale` and is marked `*`. `zh-Hans` is the write tag for
  // Simplified Chinese; `zh-CN` is only read as an alias of it.
  i18n: {
    defaultLocale: 'en',
    supportedLocales: ['en', 'zh-Hans', 'zh-Hant', 'es', 'ar', 'fr', 'pt-BR', 'ru', 'de', 'ja', 'ko'],
    fallbackLocale: 'en',
  },
  translations: Object.values(translations),
});
