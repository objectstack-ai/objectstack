/**
 * objectstack#43217 — the texts a person reads while their environment starts
 * say 「系统」 / "system": 「环境」 is the word of developers and operators.
 */
import { describe, it, expect } from 'vitest';
import { builtInLocales } from '../locales';

/** "Environment" in each shipped language, as these texts once spelled it. */
const ENVIRONMENT: Record<keyof typeof builtInLocales, RegExp> = {
  en: /environment/iu,
  'zh-Hans': /环境/u,
  'zh-Hant': /環境/u,
  ja: /環境/u,
  ko: /환경/u,
  de: /umgebung/iu,
  fr: /environnement/iu,
  es: /entorno/iu,
  'pt-BR': /ambiente/iu,
  ru: /сред[аеуы]/iu,
  ar: /بيئ[ةت]/u,
};

describe('the texts of a starting environment name the system (objectstack#43217)', () => {
  it.each(Object.entries(ENVIRONMENT))('%s', (locale, environment) => {
    const { form, console: shell } = builtInLocales[locale as keyof typeof builtInLocales];
    for (const text of [
      shell.wakingEnvironment,
      shell.environmentUnreachable,
      form.environmentStarting,
      form.environmentStartingNoButton,
    ]) {
      expect(text).toBeTruthy();
      expect(text).not.toMatch(environment);
    }
  });

  it('every shipped language is read', () => {
    expect(Object.keys(ENVIRONMENT).sort()).toEqual(Object.keys(builtInLocales).sort());
  });
});
