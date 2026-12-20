/**
 * Français (fr) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/fr.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const fr = { … }` and `export default fr`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const fr = {
  calendarSubscription: {
    button: 'S’abonner au calendrier',
    warning: 'Ce lien est la clé : quiconque l’a peut lire ces événements. Ne le transférez pas. Le lien ne s’affiche que maintenant. Si vous le perdez, réinitialisez-le dans Compte → Abonnements de calendrier.',
    exists: 'Vous avez déjà un lien pour cette vue. Réinitialisez-le pour en obtenir un nouveau ; l’ancien cesse aussitôt de fonctionner.',
    create: 'Obtenir mon lien',
    reset: 'Réinitialiser le lien',
  },
};

export default fr;
