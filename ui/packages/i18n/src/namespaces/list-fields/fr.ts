/**
 * Français (fr) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/fr.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const fr = { … }` and `export default fr`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const fr = {
  list: {
    newField: {
      entry: 'Nouveau champ',
      forEveryone: 'Pour tous',
      mark: 'Non enregistré',
      separator: ', ',
      result: 'Nouveau champ : {{fields}}',
      unsaved: 'Non enregistré : nouveau champ {{fields}}. Tout le monde le verra après l’enregistrement.',
      unsavedOwn: 'Sa colonne est ajoutée à votre propre vue, {{view}}.',
      saved: 'Enregistré. Tout le monde dispose maintenant du champ {{fields}}.',
      savedOffRecordPage: 'Enregistré. Tout le monde dispose maintenant du champ {{fields}}. La page de l’enregistrement a sa propre mise en page : ajoutez-y le champ séparément.',
      takenSince: 'L’objet a maintenant un champ nommé « {{name}} ». Il n’a pas été remplacé.',
      ownViewGone: 'Votre vue « {{view}} » n’existe plus : la colonne n’y a pas été ajoutée.',
      name: 'Nom',
      description: 'Description (facultatif)',
      descriptionPlaceholder: 'Ce que contient ce champ',
      type: 'Type',
      options: 'Options',
      optionName: 'Nom de l’option',
      optionColor: 'Couleur de {{name}}',
      addOption: 'Ajouter une option',
      removeOption: 'Supprimer {{name}}',
      moveOption: 'Déplacer {{name}}',
      add: 'Ajouter',
      needsName: 'Saisissez un nom.',
      needsOption: 'Ajoutez au moins une option.',
      optionTwice: 'Deux options s’appellent « {{name}} ».',
      exists: 'Cette liste affiche déjà un champ nommé « {{name}} ». Choisissez un autre nom.',
      existsHidden: 'Un champ nommé « {{name}} » existe déjà. Cette liste ne l’affiche pas.',
      show: 'L’afficher dans cette liste',
      systemName: 'Nom dans le système',
      systemNameHint: 'Lettres a à z, chiffres et _ uniquement. Il ne pourra plus être modifié.',
      systemNameTaken: 'Un autre champ utilise déjà ce nom système.',
      moreTypes: 'Besoin d’un lien vers d’autres enregistrements ou d’un autre type ?',
      openSettings: 'Le créer dans les paramètres de l’objet',
      ownView: 'Votre propre vue est ouverte. Tout le monde obtient le champ ; sa colonne est ajoutée à votre vue.',
      checking: 'Vérification : cette vue peut-elle être modifiée…',
      objectNotWritable: 'Le paquet de cet objet ne peut pas être modifié ; aucun champ ne peut être créé ici.',
      objectPendingDraft: 'Cet objet a des modifications non publiées dans App Studio. Publiez-les ou abandonnez-les, puis créez le champ ici.',
      types: {
        text: 'Texte',
        textarea: 'Texte long',
        number: 'Nombre',
        currency: 'Devise',
        percent: 'Pourcentage',
        date: 'Date',
        datetime: 'Date et heure',
        boolean: 'Case à cocher',
        select: 'Choix unique',
        multiselect: 'Choix multiple',
        user: 'Personne',
        email: 'E-mail',
        phone: 'Téléphone',
        url: 'Lien',
      },
      colors: {
        gray: 'Gris',
        red: 'Rouge',
        orange: 'Orange',
        yellow: 'Jaune',
        green: 'Vert',
        blue: 'Bleu',
        indigo: 'Indigo',
        purple: 'Violet',
        pink: 'Rose',
      },
    },
  },
};

export default fr;
