/**
 * Français (fr) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/fr.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const fr = { … }` and `export default fr`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const fr = {
  capability: {
    description: {
      manage_users: "Créer, modifier et désactiver des utilisateurs sur toute la plateforme.",
      manage_org_users: "Gérer les membres de l'organisation de l'appelant.",
      manage_metadata: "Créer et publier des objets, vues, flux et autres métadonnées. Son détenteur peut modifier ce qu'accorde chaque ensemble d'autorisations et chaque poste : ne l'accordez qu'à des personnes que vous nommeriez administrateurs.",
      manage_platform_settings: "Configurer les paramètres globaux de la plateforme (messagerie, stockage, IA, licences, …) et les pages de configuration réservées à la plateforme.",
      setup_access: "Entrer dans l'application de configuration.",
      setup_write: "Enregistrer les modifications des pages de paramètres du locataire et de la configuration, lancer immédiatement une synchronisation de données, et supprimer les lignes écrites par une synchronisation de données.",
      studio_access: "Entrer dans les surfaces de conception des métadonnées d'App Studio.",
      manage_sharing: "Administrer le partage des enregistrements : créer et évaluer des règles de partage, et gérer le partage d'enregistrements individuels au-delà des siens.",
      view_all_audit_log: "Lire chaque ligne du journal de conformité (sys_audit_log) qu'atteignent le droit sur le journal et la portée de lignes du titulaire, au-delà du contrôle de lecture de l'enregistrement parent : lignes sur des enregistrements supprimés, des sessions terminées et des enregistrements que le titulaire ne peut pas ouvrir. Derrière un cloisonnement par organisation, la portée de lignes d'un lecteur d'organisation est l'ensemble des lignes concernant son organisation (tenant_id) ; un administrateur de la plateforme lit toutes les lignes, y compris celles de niveau déploiement. En mode locataire unique aussi, où aucun cloisonnement n'est appliqué, les lignes de niveau déploiement (sans tenant_id) ne sont servies qu'à l'administrateur de la plateforme. La sécurité au niveau des champs restreint toujours les instantanés avant/après de chaque ligne.",
      manage_mailboxes: "Administrer les boîtes de réception : lire l'annuaire des boîtes et lire chaque message entrant répliqué et ses associations d'enregistrements dans l'organisation du titulaire, au-delà des contrôles de lecture du courrier, y compris le lot non associé (messages qu'aucun enregistrement n'a fait correspondre). Sans cette capacité, un message n'est servi qu'au propriétaire de sa boîte et à un appelant qui peut lire un enregistrement associé.",
      manage_connector_connections: "Connecter, reconnecter et révoquer la connexion de l'organisation du titulaire à une instance de connecteur OAuth2, et lire son état. Une connexion autorise la plateforme à appeler le fournisseur au nom de l'organisation ; aucun jeton n'est jamais montré au titulaire.",
      manage_knowledge_sources: "Créer, modifier et supprimer des sources de connaissances, avec Gérer les métadonnées. Une source de connaissances envoie les champs qu'elle liste, pour chaque enregistrement qu'elle sélectionne, au fournisseur d'embeddings et lance une construction d'index qui peut être facturée.",
    },
  },
};

export default fr;
