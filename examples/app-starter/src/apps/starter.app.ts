// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { App } from '@objectstack/spec/ui';

/**
 * The starter's menu: the package's companies, contacts and help articles,
 * then the overview dashboard.
 *
 * The label says it is a sample: it stands beside the platform's workbench,
 * the everyday app, whose menu already has the platform's tasks and notes.
 * No entry carries a label: each shows the current, localized label of what
 * it opens.
 *
 * A package whose manifest type is 'app' holds at most one app, so this is
 * the one: to put another object in the Console, add a navigation entry for it
 * below (a 'group' entry with children nests them) rather than a second app,
 * and give it a list view — `objectstack generate view OBJECT` writes one.
 */
export const StarterApp = App.create({
  name: 'biz_app',
  label: 'Sample: Companies & Knowledge',
  icon: 'rocket',
  branding: {
    primaryColor: '#2563EB',
  },

  navigation: [
    { id: 'nav_companies', type: 'object', objectName: 'biz_company', icon: 'building-2' },
    { id: 'nav_contacts', type: 'object', objectName: 'biz_contact', icon: 'contact' },
    { id: 'nav_articles', type: 'object', objectName: 'biz_article', icon: 'book-open' },
    { id: 'nav_overview', type: 'dashboard', dashboardName: 'biz_overview_dashboard', icon: 'layout-dashboard' },
  ],
});
