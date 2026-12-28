/**
 * Français (fr) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/fr.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const fr = { … }` and `export default fr`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const fr = {
  chatWords: {
    responding: 'L’assistant est en train de répondre',
    receiving: 'Réception depuis le serveur',
    elapsed: '{{state}} · {{elapsed}} écoulé',
    quiet: '{{state}} ({{seconds}} s sans réponse) · {{elapsed}} écoulé',
    sourcesUsed: '{{count}} sources utilisées',
    sourcesUsed_one: '{{count}} source utilisée',
    sourcesUsed_many: '{{count}} de sources utilisées',
    sourcesUsed_other: '{{count}} sources utilisées',
    parameters: 'Paramètres',
    notSentInPreview: 'Les messages ne sont envoyés que sur la page réelle, pas dans cet aperçu.',
    notSentInDesignMode: 'Les messages ne sont pas envoyés en mode Conception.',
    decision: {
      submitting: 'Envoi de la décision…',
      approving: 'Envoi de l’approbation…',
      rejecting: 'Envoi du rejet…',
      executed: 'Approuvée : l’action a été exécutée.',
      rejected: 'Rejetée.',
      rejectedReason: 'Rejetée : {{reason}}',
      executionFailed: 'L’action a été approuvée, mais son exécution a échoué.',
      approvalFailed: 'Échec de l’approbation : HTTP {{status}}',
      rejectionFailed: 'Échec du rejet : HTTP {{status}}',
      unexpectedStatus: 'Le serveur a répondu avec un statut inattendu : {{status}}. Vérifiez l’élément avant de décider à nouveau.',
      noPendingAction: 'Aucune action en attente de décision pour cet appel.',
      failed: 'Échec de la décision.',
    },
  },
  appPages: {
    titlePlaceholder: 'Mon application',
    logoAlt: 'Logo de l’application',
    created: 'Application « {{title}} » créée',
    createFailed: 'Échec de la création de l’application',
    nameTaken: 'Une application portant l’identifiant « {{name}} » existe déjà. Ouvrez-la ou choisissez un autre identifiant.',
    updated: 'Application « {{title}} » mise à jour',
    updateFailed: 'Échec de la mise à jour de l’application',
    draftSaved: 'Brouillon enregistré',
    notFound: 'Application « {{name}} » introuvable.',
    unreadable: 'L’application « {{name}} » n’a pas pu être lue pour être modifiée.',
    unreadableReason: 'L’application « {{name}} » n’a pas pu être lue pour être modifiée : {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* Champ obligatoire',
    secureNotice: 'Vos informations sont transmises de façon sécurisée et servent uniquement à répondre à votre demande.',
    submitAnother: 'Envoyer une autre réponse',
    consentLabel: 'J’accepte la politique de confidentialité.',
    privacyPolicy: 'Politique de confidentialité',
    consentRequired: 'Veuillez accepter la politique de confidentialité pour continuer.',
    rateLimited: 'Prenez un instant pour relire vos réponses avant de les envoyer.',
    submitFailed: 'Échec de l’envoi du formulaire. Veuillez réessayer.',
  },
};

export default fr;
