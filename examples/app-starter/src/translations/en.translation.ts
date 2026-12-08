// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — English (`en`), the source language.
 *
 * The tasks and notes entries of the menu carry no label of their own, so
 * they show the platform's translations of `sys_task` and `sys_note`.
 */
export const en: TranslationData = {
  objects: {
    biz_company: {
      label: 'Company',
      pluralLabel: 'Companies',
      fields: {
        name: { label: 'Company Name' },
        type: { label: 'Type' },
        industry: { label: 'Industry' },
        website: { label: 'Website' },
        phone: { label: 'Phone' },
        address: { label: 'Address' },
        description: { label: 'Description' },
        owner_id: { label: 'Owner' },
      },
    },
    biz_contact: {
      label: 'Contact',
      pluralLabel: 'Contacts',
      fields: {
        name: { label: 'Name' },
        company: { label: 'Company' },
        title: { label: 'Job Title' },
        influence: { label: 'Influence' },
        email: { label: 'Email' },
        phone: { label: 'Phone' },
        notes: { label: 'Notes' },
        owner_id: { label: 'Owner' },
      },
    },
    biz_article: {
      label: 'Article',
      pluralLabel: 'Articles',
      fields: {
        title: { label: 'Title' },
        body: { label: 'Body' },
        category: { label: 'Category' },
        status: { label: 'Status' },
        owner_id: { label: 'Owner' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'Getting Started',
      description: 'Companies, contacts and help articles, with tasks and notes',
    },
  },
};
