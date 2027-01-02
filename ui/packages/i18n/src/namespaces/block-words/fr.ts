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
  attachmentVersions: {
    nowVersion: "{{name}}, actuellement en version {{version}}",
    changeFile: "Choisir un autre fichier",
    note: "Ce qui a changé",
    noteOptional: "(facultatif)",
    uploadHint: "Ce fichier deviendra la version {{next}}. La version {{version}} est conservée et peut être restaurée à tout moment.",
    current: "Actuelle",
    noNote: "Aucune note",
    version: "Version",
    uploader: "Téléversé par",
    time: "Date",
    size: "Taille",
    download: "Télécharger la version {{version}}",
    restore: "Restaurer",
    restoreLabel: "Restaurer la version {{version}}",
    restoreTitle: "Restaurer la version {{version}} ?",
    restoreConfirm: "Le contenu de la version {{version}} devient la nouvelle version {{next}}, celle qui s'affiche à l'ouverture de la pièce jointe. La version {{current}} reste dans l'historique.",
    restoredNote: "Restaurée depuis la version {{version}}",
    limit: "Jusqu'à 100 versions sont conservées. Au-delà, les plus anciennes sont supprimées en premier.",
    loadFailed: "L'historique des versions n'a pas pu être chargé.",
    moved: "Quelqu'un a mis à jour cette pièce jointe avant vous : rien n'a été restauré. La liste affiche maintenant les dernières versions.",
    changedBy: "Pendant votre téléversement, {{name}} a ajouté la version {{version}} ({{time}}). Votre fichier est téléversé, mais pas encore utilisé.",
    changedAt: "Pendant votre téléversement, la version {{version}} a été ajoutée ({{time}}). Votre fichier est téléversé, mais pas encore utilisé.",
    view: "Voir la version {{version}}",
    uploadAs: "Téléverser comme version {{version}}",
    notLatest: "Vous consultez la version {{version}}, qui n’est pas la plus récente.",
    viewLatest: "Voir la plus récente",
    keepBoth: "Conserver les deux",
    keepBothHint: "Enregistré comme pièce jointe distincte",
    asVersion: "Téléverser comme nouvelle version",
    asVersionHint: "Devient la version {{version}} ; l'ancienne est conservée",
    sameName: "{{count}} fichiers portent le nom d'une pièce jointe existante",
    sameName_one: "{{count}} fichier porte le nom d'une pièce jointe existante",
    sameName_many: "{{count}} de fichiers portent le nom d'une pièce jointe existante",
    sameName_other: "{{count}} fichiers portent le nom d'une pièce jointe existante",
  },
  recordReadBasis: {
    approvalStep: "Cet enregistrement ne vous est ouvert que tant que votre approbation est attendue. Vous pouvez le lire et décider.",
  },
  navUnknownName: {
    reason: "Cet élément de menu ne peut pas être ouvert : ses réglages utilisent « {{name}} », qui n'existe pas. Demandez à un administrateur de le corriger.",
  },
  delegationSaveQuestion: {
    title: "Enregistrer sans date de fin ?",
    now: "Dès maintenant, chaque nouvelle approbation attribuée personnellement à {{delegator}} est transmise à {{delegate}}, jusqu'à ce que vous mettiez fin à cette délégation.",
    from: "À partir du {{start}}, chaque nouvelle approbation attribuée personnellement à {{delegator}} est transmise à {{delegate}}, jusqu'à ce que vous mettiez fin à cette délégation.",
    nowUnnamed: "Dès maintenant, chaque nouvelle approbation qui vous est attribuée personnellement est transmise au délégué choisi, jusqu'à ce que vous mettiez fin à cette délégation.",
    fromUnnamed: "À partir du {{start}}, chaque nouvelle approbation qui vous est attribuée personnellement est transmise au délégué choisi, jusqu'à ce que vous mettiez fin à cette délégation.",
    several: "Ces délégations n'auront pas de date de fin. Les nouvelles approbations qui vous sont attribuées personnellement sont transmises aux délégués choisis, jusqu'à ce que vous mettiez fin à ces délégations.",
    save: "Enregistrer sans date de fin",
    setEnd: "Définir une date de fin",
  },
};

export default fr;
