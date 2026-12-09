import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — English (`en`), the source language.
 *
 * Your objects' own labels are written in English, in their definitions;
 * this file restates the app's. An object you add needs no entry here, but
 * each other language's file needs one: `pnpm i18n:check` lists what is
 * missing. The tasks and notes entries of the menu carry no label of their
 * own, so they show the platform's translations of `sys_task` and `sys_note`.
 */
export const en: TranslationData = {
  apps: {
    blank_app: { label: 'Workspace' },
  },
};
