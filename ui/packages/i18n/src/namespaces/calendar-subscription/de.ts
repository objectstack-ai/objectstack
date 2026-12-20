/**
 * Deutsch (de) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/de.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const de = { … }` and `export default de`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const de = {
  calendarSubscription: {
    button: 'Kalender abonnieren',
    warning: 'Dieser Link ist der Schlüssel: Wer ihn hat, kann diese Termine lesen. Leiten Sie ihn nicht weiter. Der Link wird nur jetzt angezeigt. Wenn Sie ihn verlieren, setzen Sie ihn unter Konto → Kalenderabonnements zurück.',
    exists: 'Sie haben für diese Ansicht bereits einen Link. Setzen Sie ihn zurück, um einen neuen zu erhalten; der alte funktioniert sofort nicht mehr.',
    create: 'Meinen Link abrufen',
    reset: 'Link zurücksetzen',
  },
};

export default de;
