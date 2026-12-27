/**
 * The display locale an action's answer is drawn in (objectstack#46181).
 *
 * A console page reads the served locale from the `LocalizationProvider` its
 * route mounts. The host that holds a result dialog stands above the routes, so
 * it draws an answer in the locale of the page that ran the action. Not through
 * a `LocalizationProvider` of its own: that one also sets the page-wide display
 * time zone, and clears it when it goes.
 */
import { createContext, useContext } from 'react';
import { useDisplayLocale } from '@object-ui/i18n';

export const AnswerLocale = createContext<string | undefined>(undefined);

/** The locale handed over with the answer, else the one of the page around it. */
export function useAnswerLocale(): string {
  const own = useDisplayLocale();
  return useContext(AnswerLocale) || own;
}
