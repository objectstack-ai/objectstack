/**
 * Español (es) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/es.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const es = { … }` and `export default es`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const es = {
  calendarSubscription: {
    button: 'Suscribirse al calendario',
    warning: 'Este enlace es la llave: quien lo tenga puede leer estos eventos. No lo reenvíes. El enlace solo se muestra ahora. Si lo pierdes, restablécelo en Cuenta → Suscripciones de calendario.',
    exists: 'Ya tienes un enlace para esta vista. Restablécelo para obtener uno nuevo; el anterior deja de funcionar al instante.',
    create: 'Obtener mi enlace',
    reset: 'Restablecer enlace',
  },
};

export default es;
