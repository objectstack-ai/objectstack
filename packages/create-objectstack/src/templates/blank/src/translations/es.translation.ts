import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Spanish (`es`).
 *
 * The package name is this project's own name, as `objectstack.config.ts`
 * writes it: translate it here when you have a name for it in this language.
 * An object or an app you add is untranslated in this language until you add
 * its labels here: `pnpm i18n:check` lists what is missing.
 */
export const es: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank' },
  },
};
