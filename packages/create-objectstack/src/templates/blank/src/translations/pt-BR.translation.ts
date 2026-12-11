import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Brazilian Portuguese (`pt-BR`).
 *
 * The package name is this project's own name, as `objectstack.config.ts`
 * writes it: translate it here when you have a name for it in this language.
 * An object you add is untranslated in this language until you add its labels
 * here: `pnpm i18n:check` lists what is missing. The tasks and notes entries
 * of the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const ptBR: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank' },
  },
  apps: {
    blank_app: { label: 'Espaço de trabalho' },
  },
};
