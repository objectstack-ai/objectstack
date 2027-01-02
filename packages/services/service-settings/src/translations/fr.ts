// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * Français (fr) — built-in settings manifest translations.
 */
export const fr: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: {
      env: 'Environnement',
      global: 'Global',
      tenant: 'Organisation',
      user: 'Utilisateur',
      default: 'Par défaut',
    },
  },
  settings: {
    mail: {
      title: 'Canal e-mail',
      description: 'Le serveur ou le fournisseur qui envoie les e-mails de ce système. Configurez-le pour que les invitations, les réinitialisations de mot de passe et les notifications partent. S’applique à tout le système.',
      groups: {
        provider: { title: 'Fournisseur', description: 'Choisissez comment ce système envoie les e-mails sortants.' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'Clé API' },
        from_address: { title: 'Adresse d’expédition' },
        delivery: { title: 'Envoi', description: 'Comment les e-mails sortants sont remis au fournisseur.' },
        notifications: { title: 'E-mail de notification', description: 'Ce que l’e-mail de notification montre à ses destinataires.' },
      },
      keys: {
        provider: {
          label: 'Fournisseur',
          help: 'Seuls les fournisseurs par lesquels ce serveur peut réellement envoyer sont listés. SendGrid et Amazon SES se configurent en SMTP.',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: 'Aucun (journalisation seule — aucun envoi réel)',
          },
        },
        smtp_host: { label: 'Hôte', help: 'Exemple : smtp.example.com' },
        smtp_port: { label: 'Port' },
        smtp_secure: { label: 'Utiliser TLS' },
        smtp_user: { label: 'Nom d’utilisateur' },
        smtp_password: { label: 'Mot de passe' },
        api_key: { label: 'Clé API' },
        from_email: { label: 'E-mail d’expédition', help: 'Exemple : no-reply@example.com' },
        from_name: {
          label: 'Nom d’expéditeur',
          help: 'Laissez vide pour utiliser le nom du produit (Image de marque) ou le nom avec lequel ce déploiement a été configuré.',
        },
        queue_delivery: {
          label: 'Envoi via une file durable',
          help: 'Chaque message est confié à la file de tâches au lieu d’être envoyé directement : un envoi en échec est relancé par un worker avec un délai croissant et survit à un redémarrage. Nécessite la capacité de file avec un adaptateur durable. « Envoyer un e-mail de test » envoie toujours directement.',
        },
        sender_avatar_outside_recipients: {
          label: 'Afficher la photo de l’expéditeur aux destinataires externes',
          help: 'Un e-mail de notification affiche la photo de la personne qui a agi, intégrée au message. Les membres de l’organisation la voient dès qu’il y en a une ; les destinataires externes ne la voient que si cette option est activée.',
        },
      },
      actions: {
        test: { label: 'Envoyer un e-mail de test' },
      },
    },
    sms: {
      title: 'Canal SMS',
      description: 'Le fournisseur qui envoie les SMS de ce système. Configurez-le si les codes de connexion, les invitations ou les notifications doivent partir par SMS. S’applique à tout le système.',
      groups: {
        provider: { title: 'Fournisseur', description: 'Choisissez comment ce système envoie les SMS sortants.' },
        aliyun: { title: 'Aliyun SMS' },
        twilio: { title: 'Twilio' },
        limits: {
          title: 'Limites de dépense',
          description: 'Plafonne le volume de SMS sortants du déploiement. Le SMS est un canal payant et chaque envoi coûte de l’argent réel.',
        },
      },
      keys: {
        provider: {
          label: 'Fournisseur',
          options: {
            log: 'Aucun (journalisation seule — aucun envoi réel)',
            aliyun: 'Aliyun SMS',
            twilio: 'Twilio',
          },
        },
        aliyun_access_key_id: { label: 'AccessKey ID' },
        aliyun_access_key_secret: { label: 'AccessKey Secret' },
        aliyun_sign_name: { label: 'Nom de signature' },
        aliyun_template_code: {
          label: 'Code de modèle par défaut',
          help: 'Utilisé lorsqu’un envoi ne précise aucun modèle. Un modèle générique avec une seule variable ${content} permet les SMS de notification génériques.',
        },
        twilio_account_sid: { label: 'Account SID' },
        twilio_auth_token: { label: 'Jeton d’authentification' },
        twilio_from_number: {
          label: 'Numéro d’expédition',
          help: 'Expéditeur au format E.164, par ex. +15005550006. Soit ce numéro, soit un Messaging Service SID.',
        },
        twilio_messaging_service_sid: { label: 'Messaging Service SID' },
        daily_quota: {
          label: 'Limite d’envoi quotidienne',
          help: 'Nombre maximal de SMS que ce déploiement peut envoyer par jour UTC, connexion par OTP, invitations et notifications comprises. 0 signifie aucune limite. Les envois au-delà de la limite sont refusés jusqu’à 00:00 UTC.',
        },
      },
      actions: {
        test: { label: 'Envoyer un SMS de test' },
      },
    },
    branding: {
      title: 'Image de marque',
      description: 'Le nom, le logo et la couleur affichés par la console et la page de connexion. Une valeur non définie reprend l’image de marque du déploiement.',
      groups: {
        identity: { title: 'Identité' },
        appearance: { title: 'Apparence' },
      },
      keys: {
        workspace_name: {
          label: 'Nom du produit',
          help: 'Le nom du produit dans la console, sur la page de connexion et dans le titre du navigateur, ainsi que dans les e-mails de connexion, l’application d’authentification et la connexion MCP. Laissez vide pour utiliser le nom avec lequel ce déploiement a été configuré. Ce n’est pas le nom de l’organisation elle-même, qui se modifie en haut de Paramètres de l’entreprise → Informations sur l’entreprise.',
        },
        accent_color: {
          label: 'Couleur du navigateur et de la connexion',
          help: 'La couleur de la barre d’onglets du navigateur et de l’application installée, et la couleur principale des pages de connexion, d’inscription et de mot de passe. Chaque application garde ses propres couleurs.',
        },
        logo_url: {
          label: 'URL du logo',
          help: 'Affiché sur la page de connexion, l’écran de chargement et l’en-tête d’accueil. Exemple : https://…/logo.svg',
        },
      },
    },
    company: {
      title: 'Informations sur l’entreprise',
      description: 'La raison sociale, l’adresse, les identifiants fiscaux et le contact principal de votre entreprise. À remplir à la mise en service, puis à chaque changement. S’applique à cette organisation seulement.',
      groups: {
        identity: { title: 'Identité' },
        address: { title: 'Adresse du siège' },
        contact: { title: 'Contact' },
      },
      keys: {
        legal_name: {
          label: 'Raison sociale',
          help: 'Nom légal enregistré de l’organisation, pour les contrats et les factures. Tant que vous n’en avez enregistré aucun, c’est le nom de l’organisation.',
        },
        registration_number: {
          label: 'Numéro d’immatriculation',
          help: 'Numéro d’immatriculation ou de constitution de l’entreprise (par ex. EIN).',
        },
        tax_id: { label: 'N° fiscal / TVA', help: 'Affiché sur les factures (par ex. TVA, GST, ABN).' },
        address_line1: { label: 'Adresse (ligne 1)' },
        address_line2: { label: 'Adresse (ligne 2)' },
        city: { label: 'Ville' },
        state: { label: 'État / Province' },
        postal_code: { label: 'Code postal' },
        country: {
          label: 'Pays',
          help: 'Pays de l’adresse du siège. Saisissez un nom de pays et choisissez-le dans la liste.',
          options: countryOptionLabels('fr'),
        },
        phone: { label: 'Téléphone', help: 'Le numéro de téléphone principal de l’entreprise. Tous les formats sont acceptés ; indiquez de préférence l’indicatif du pays, par ex. +33 1 55 55 01 00 (E.164).' },
        website: { label: 'Site web', help: 'Exemple : https://example.com' },
        primary_contact_name: { label: 'Nom du contact principal' },
        primary_contact_email: { label: 'E-mail du contact principal', help: 'Exemple : ops@example.com' },
      },
    },
    localization: {
      title: 'Langue et région',
      description: 'Fuseau horaire, langue, pays, devise et exercice fiscal par défaut de cette organisation. À vérifier à la mise en service : les dates et les montants en dépendent. S’applique à cette organisation seulement.',
      groups: {
        region: { title: 'Région' },
        finance: { title: 'Finance' },
      },
      keys: {
        timezone: {
          label: 'Fuseau horaire par défaut',
          help: 'Détermine ce que « aujourd’hui » signifie dans les formules, comment les rapports regroupent les dates et comment les dates et heures s’affichent. Recherchez par ville ou par nom de fuseau IANA (par ex. Europe/Paris).',
          options: {
            UTC: 'UTC',
            'America/Los_Angeles': '(UTC−08/−07) Los Angeles',
            'America/Denver': '(UTC−07/−06) Denver',
            'America/Chicago': '(UTC−06/−05) Chicago',
            'America/New_York': '(UTC−05/−04) New York',
            'America/Sao_Paulo': '(UTC−03) São Paulo',
            'Europe/London': '(UTC±00/+01) Londres',
            'Europe/Paris': '(UTC+01/+02) Paris',
            'Europe/Berlin': '(UTC+01/+02) Berlin',
            'Europe/Moscow': '(UTC+03) Moscou',
            'Asia/Dubai': '(UTC+04) Dubaï',
            'Asia/Kolkata': '(UTC+05:30) Calcutta',
            'Asia/Singapore': '(UTC+08) Singapour',
            'Asia/Shanghai': '(UTC+08) Shanghai',
            'Asia/Tokyo': '(UTC+09) Tokyo',
            'Australia/Sydney': '(UTC+10/+11) Sydney',
            'Pacific/Auckland': '(UTC+12/+13) Auckland',
          },
        },
        locale: {
          label: 'Langue par défaut',
          help: 'Définit la langue des messages et le format des nombres et des dates. Prend une étiquette de langue BCP-47, par ex. fr-FR.',
        },
        default_country: {
          label: 'Pays par défaut',
          help: 'Sert de valeur par défaut pour les adresses et les téléphones. Saisissez un nom de pays et choisissez-le dans la liste.',
          options: countryOptionLabels('fr'),
        },
        currency: {
          label: 'Devise par défaut',
          help: 'Devise utilisée lorsqu’un champ devise n’indique pas la sienne. Laissez vide pour afficher les montants sans code comme de simples nombres. Prend un code ISO 4217, par ex. EUR.',
          options: {
            USD: 'USD — Dollar américain',
            EUR: 'EUR — Euro',
            GBP: 'GBP — Livre sterling',
            JPY: 'JPY — Yen japonais',
            CNY: 'CNY — Yuan chinois',
            INR: 'INR — Roupie indienne',
            AUD: 'AUD — Dollar australien',
            CAD: 'CAD — Dollar canadien',
            BRL: 'BRL — Réal brésilien',
          },
        },
        fiscal_year_start: {
          label: 'Début de l’exercice fiscal',
          help: 'Premier mois de l’exercice fiscal — détermine « ce trimestre / cet exercice » dans les rapports.',
          options: {
            january: 'Janvier',
            february: 'Février',
            march: 'Mars',
            april: 'Avril',
            may: 'Mai',
            june: 'Juin',
            july: 'Juillet',
            august: 'Août',
            september: 'Septembre',
            october: 'Octobre',
            november: 'Novembre',
            december: 'Décembre',
          },
        },
      },
    },
    auth: {
      title: 'Méthodes de connexion',
      description: 'Comment les personnes s’inscrivent et se connectent, et les règles des mots de passe et des sessions. À modifier pour ouvrir ou restreindre la connexion. S’applique à tous, dans tout le système.',
      groups: {
        email_password: {
          title: 'E-mail et mot de passe',
          description: 'Gère la connexion locale par e-mail et mot de passe et l’inscription en libre-service.',
        },
        membership: {
          title: 'Adhésion',
          description: 'Ce que rejoint un utilisateur nouvellement créé. Va de pair avec l’inscription en libre-service ci-dessus.',
        },
        audience: {
          title: 'Public',
          description: 'Qui peut devenir utilisateur des applications de ce système. Les domaines e-mail autorisés imposent toujours la vérification de l’e-mail. Ouvert l’impose aussi, sauf si le déploiement la désactive ; une valeur enregistrée dans cette console ne le peut pas. Les invitations, les utilisateurs créés par un administrateur, le provisionnement SCIM et le SSO d’entreprise sont admis quel que soit le mode.',
        },
        password_policy: {
          title: 'Politique de mot de passe',
          description: 'Bornes de longueur imposées par le fournisseur d’authentification à l’inscription et à la réinitialisation du mot de passe.',
        },
        anti_abuse: {
          title: 'Anti-abus',
          description: 'Protection contre la force brute : verrouillage du compte par identité et limitation du débit par IP sur les points de terminaison d’authentification.',
        },
        multi_factor: {
          title: 'Multifacteur',
          description: 'Exige que les membres protègent leur compte avec une application d’authentification (TOTP).',
        },
        sessions: { title: 'Sessions', description: 'Durée de validité d’une session ouverte.' },
        network: {
          title: 'Réseau',
          description: 'Restreint les lieux depuis lesquels les utilisateurs peuvent s’authentifier.',
        },
        api_keys: {
          title: 'Clés API',
          description: 'Durée de vie des clés API personnelles. Une clé expirée, inutilisée au-delà de la période d’inactivité ou révoquée est refusée avec son propre code d’erreur, et le remède est toujours une nouvelle clé.',
        },
        social: {
          title: 'Connexion sociale',
          description: 'Configure le fournisseur de connexion Google intégré. Les identifiants définis dans la configuration du serveur restent prioritaires.',
        },
      },
      keys: {
        email_password_enabled: {
          label: 'Activer la connexion par e-mail et mot de passe',
          confirmOffText: 'Les personnes qui se connectent avec un mot de passe auront besoin d’un autre moyen d’accès.',
        },
        signup_enabled: {
          label: 'Autoriser l’inscription par e-mail',
          help: 'Ouvre le formulaire d’inscription par e-mail et mot de passe. Qui il admet dépend du Public de l’inscription libre ci-dessous : avec Sur invitation uniquement, seule une adresse ayant une invitation en attente ; avec Domaines e-mail autorisés, les domaines autorisés et les adresses invitées ; avec Ouvert, tout le monde. Désactivé, le formulaire est fermé quel que soit le public, invitations comprises.',
        },
        require_email_verification: { label: 'Exiger la vérification de l’e-mail' },
        membership_policy: {
          label: 'Adhésion des nouveaux utilisateurs',
          help: 'Automatique rattache chaque nouvel utilisateur à l’organisation par défaut. Sur invitation uniquement n’accorde l’adhésion que par un acte explicite — créer une organisation, accepter une invitation, être ajouté par un administrateur ou être provisionné à la volée par SSO.',
          options: {
            auto: 'Rejoindre automatiquement l’organisation par défaut',
            'invite-only': 'Sur invitation uniquement — jamais d’adhésion automatique',
          },
        },
        audience_posture: {
          label: 'Public de l’inscription libre',
          help: 'Sur invitation uniquement ferme l’inscription libre : on ne devient utilisateur que lorsqu’un administrateur vous invite, vous crée ou vous importe, ou via le provisionnement d’annuaire (SCIM) ou l’authentification unique d’entreprise. Domaines e-mail autorisés l’ouvre aux domaines listés ci-dessous. Ouvert admet tout le monde. Domaines e-mail autorisés comme Ouvert nécessitent l’ensemble d’autorisations d’inscription libre ci-dessous. Domaines e-mail autorisés exige toujours la vérification de l’e-mail. Ouvert l’exige sauf si la configuration du serveur la désactive ; la désactiver dans cette console est refusé en mode Ouvert.',
          options: {
            invite_only: 'Sur invitation uniquement — pas d’inscription libre (par défaut)',
            email_domain: 'Domaines e-mail autorisés uniquement',
            open: 'Ouvert — tout le monde peut s’inscrire',
          },
        },
        audience_allowed_email_domains: {
          label: 'Domaines e-mail autorisés',
          help: 'Domaines nus, un par ligne ou séparés par des virgules (par ex. acme.com). La correspondance est exacte et insensible à la casse ; les sous-domaines nécessitent leur propre entrée ; pas de caractères génériques.',
        },
        audience_self_registration_permission_set: {
          label: 'Ensemble d’autorisations de l’inscription libre',
          help: 'Nom de l’ensemble d’autorisations reçu par chaque utilisateur inscrit librement. L’ensemble membre standard convient ; l’ensemble administrateur complet est refusé. Obligatoire dès que le public permet l’inscription libre.',
        },
        password_min_length: { label: 'Longueur minimale du mot de passe' },
        password_max_length: {
          label: 'Longueur maximale du mot de passe',
          help: 'Protège contre le déni de service par hachage de mots de passe très longs.',
        },
        password_reject_breached: {
          label: 'Refuser les mots de passe compromis',
          help: 'Bloque les mots de passe présents dans les fuites publiques via Have I Been Pwned (vérification par plage en k-anonymat ; le mot de passe n’est jamais envoyé en entier).',
        },
        password_require_complexity: {
          label: 'Exiger des mots de passe complexes',
          help: 'Exige que les mots de passe mélangent des classes de caractères (majuscules, minuscules, chiffres, symboles) à l’inscription et lors du changement ou de la réinitialisation.',
        },
        password_min_classes: {
          label: 'Classes de caractères minimales',
          help: 'Combien des quatre classes (majuscule / minuscule / chiffre / symbole) un mot de passe doit contenir.',
        },
        password_history_count: {
          label: 'Historique des mots de passe (pas de réutilisation)',
          help: 'Empêche de réutiliser ce nombre de mots de passe précédents lors d’un changement ou d’une réinitialisation. 0 désactive la vérification.',
        },
        password_expiry_days: {
          label: 'Expiration du mot de passe (jours)',
          help: 'Impose un changement de mot de passe après ce nombre de jours. 0 désactive l’expiration. Tant que le mot de passe est expiré, l’utilisateur n’a plus accès aux données jusqu’à ce qu’il le change.',
        },
        lockout_threshold: {
          label: 'Seuil de verrouillage du compte',
          help: 'Verrouille un compte après ce nombre d’échecs de connexion consécutifs — mauvais mots de passe comme mauvais codes à deux facteurs. Pendant le verrouillage, la connexion est refusée même avec les bons identifiants. 0 désactive le verrouillage à l’étape du mot de passe ; la vérification à deux facteurs garde alors sa limite intégrée de 10 tentatives par 15 minutes, puisqu’elle est le dernier contrôle avant l’émission d’une session.',
        },
        lockout_duration_minutes: {
          label: 'Durée du verrouillage (minutes)',
          help: 'Durée pendant laquelle un compte reste verrouillé une fois le seuil franchi, à l’une ou l’autre étape de connexion.',
        },
        rate_limit_max: {
          label: 'Limitation d’authentification : requêtes max.',
          help: 'Nombre maximal de requêtes par IP et par fenêtre vers les points de terminaison de connexion / inscription / réinitialisation du mot de passe.',
        },
        rate_limit_window_seconds: {
          label: 'Limitation d’authentification : fenêtre (secondes)',
          help: 'Fenêtre glissante sur laquelle le plafond de requêtes ci-dessus est compté.',
        },
        mfa_required: {
          label: 'Exiger l’authentification multifacteur',
          options: { off: 'Désactivé', administrators: 'Administrateurs', everyone: 'Tout le monde' },
          help: 'Les utilisateurs sans application d’authentification enregistrée perdent l’accès aux données à la fin de leur délai de grâce. L’activer active aussi la fonction à deux facteurs pour que les utilisateurs puissent s’enregistrer.',
        },
        mfa_grace_period_days: {
          label: 'Délai de grâce MFA (jours)',
          help: 'Durée pendant laquelle les utilisateurs peuvent différer l’enregistrement avant le blocage. 0 bloque immédiatement.',
        },
        session_expiry_days: {
          label: 'Durée de session (jours)',
          help: 'Une session expire ce nombre de jours après la connexion.',
        },
        session_refresh_days: {
          label: 'Seuil de renouvellement (jours)',
          help: 'Une session active est prolongée lorsqu’elle est plus ancienne que cette durée.',
        },
        session_idle_timeout_minutes: {
          label: 'Délai d’inactivité (minutes)',
          help: 'Déconnecte un utilisateur après ce nombre de minutes d’inactivité. 0 désactive.',
        },
        session_absolute_max_hours: {
          label: 'Durée de session absolue (heures)',
          help: 'Impose une nouvelle authentification ce nombre d’heures après la connexion, quelle que soit l’activité. 0 désactive.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Sessions simultanées max. par utilisateur',
          help: 'Plafonne les sessions ouvertes simultanément par utilisateur ; les plus anciennes sont déconnectées au-delà. 0 = illimité.',
        },
        allowed_ip_ranges: {
          label: 'Plages IP autorisées',
          help: 'N’autorise la connexion que depuis ces adresses. Une fois définies, la connexion depuis l’extérieur de ces plages est refusée, tout comme toute requête dont le serveur ne peut établir l’adresse cliente. Vide = aucune restriction. L’adresse jugée est celle d’où vient la connexion ; derrière un proxy inverse, le serveur doit être configuré pour faire confiance à ce proxy afin que l’adresse cliente d’origine soit jugée à la place. Format : plages CIDR ou IP exactes (une par ligne, ou séparées par des virgules), par ex. 203.0.113.0/24.',
        },
        api_key_default_expiry_days: {
          label: 'Durée de vie par défaut des clés (jours)',
          help: 'Une clé créée sans date d’expiration expire ce nombre de jours après sa création. Jamais plus longtemps que la durée maximale ci-dessous.',
        },
        api_key_max_expiry_days: {
          label: 'Durée de vie maximale des clés (jours)',
          help: 'Date d’expiration la plus lointaine qu’une nouvelle clé peut demander, comptée depuis sa création. Au-delà, elle est refusée ; exactement ce nombre de jours est accepté.',
        },
        api_key_inactivity_days: {
          label: 'Expiration pour inactivité (jours)',
          help: 'Une clé sans utilisation enregistrée depuis ce nombre de jours est refusée. Elle n’est pas révoquée ; créez une nouvelle clé. Une clé jamais utilisée compte depuis sa création, ou depuis le début de la politique ci-dessous si elle est plus ancienne. 0 désactive l’expiration pour inactivité.',
        },
        api_key_policy_started_at: {
          label: 'Début de la politique des clés',
          help: 'Enregistré automatiquement (UTC, ISO 8601) la première fois que le serveur tourne avec cette politique. Les clés créées avant sans date d’expiration expirent un an après ; les clés sans utilisation enregistrée comptent leur inactivité à partir de là. Le modifier déplace ces deux dates pour les clés qui ne les ont pas encore reçues.',
        },
        google_enabled: {
          label: 'Activer la connexion Google',
          help: 'Propose la connexion Google dès qu’un ID client et un secret client sont tous deux disponibles : enregistrés ci-dessous, ou définis dans la configuration du serveur, qui l’emporte sur les valeurs enregistrées. Tant que les deux ne sont pas disponibles, la page de connexion n’affiche aucun bouton Google, même si ce réglage est activé. Désactivé, la connexion Google est retirée même si le serveur définit les deux. Créez le client OAuth dans Google Cloud Console.',
        },
        google_client_id: {
          label: 'ID client Google',
          help: 'ID client OAuth issu de Google Cloud Console. Il peut aussi être défini dans la configuration du serveur.',
        },
        google_client_secret: {
          label: 'Secret client Google',
          help: 'Stocké chiffré. Il peut aussi être défini dans la configuration du serveur.',
        },
      },
    },
    calendar_feeds: {
      title: 'Abonnements d’agenda',
      description: 'Indique si les membres de cette organisation peuvent s\'abonner à des vues d\'agenda depuis Apple Calendar, Google Agenda ou Outlook au moyen d\'un lien privé.',
      keys: {
        enabled: {
          label: 'Autoriser les abonnements d\'agenda',
          help: 'Activé, un membre peut créer un lien privé vers une vue d\'agenda et l\'ajouter à sa propre application d\'agenda ; l\'application ne lit que ce que ce membre peut voir. Désactivé, tous les liens de cette organisation cessent aussitôt de fonctionner et aucun nouveau lien ne peut être créé. Réactivé, les liens qui n\'ont pas été supprimés fonctionnent de nouveau.',
        },
      },
    },

    access_policy: {
      title: 'Politique d’accès',
      description: 'Les restrictions de connexion de cette organisation. Les paramètres d’authentification du déploiement s’appliquent toujours ; ceux-ci ne peuvent qu’y ajouter.',
      groups: {
        network: { title: 'Réseau', description: 'D’où les membres de cette organisation peuvent se connecter.' },
        sessions: { title: 'Sessions', description: 'Combien de temps la session d’un membre reste valide. Chaque limite peut seulement être plus courte que celle du déploiement.' },
        multi_factor: { title: 'Multifacteur', description: 'Qui, dans cette organisation, doit protéger son compte avec une application d’authentification (TOTP).' },
      },
      keys: {
        allowed_ip_ranges: {
          label: 'Plages d’adresses IP autorisées',
          help: 'Les membres ne peuvent utiliser cette organisation que depuis ces adresses. Une fois définies, la session d’un membre n’est pas ouverte pour cette organisation depuis l’extérieur de ces plages, et une session qui arrive ensuite de l’extérieur est déconnectée ; il en va de même pour toute requête dont le serveur ne peut établir l’adresse cliente. Chaque plage doit se trouver dans les plages d’adresses IP autorisées du déploiement, s’il en définit, et la liste doit inclure l’adresse depuis laquelle vous l’enregistrez. Vide = seules les plages du déploiement s’appliquent. Les administrateurs de la plateforme ne sont soumis qu’aux plages du déploiement. Format : plages CIDR ou IP exactes (une par ligne, ou séparées par des virgules), par ex. 203.0.113.0/24.',
        },
        session_idle_timeout_minutes: {
          label: 'Délai d’inactivité (minutes)',
          help: 'Déconnecte un membre après ce nombre de minutes d’inactivité. Pas plus long que le délai d’inactivité du déploiement, s’il en définit un. 0 = le délai d’inactivité du déploiement.',
        },
        session_absolute_max_hours: {
          label: 'Durée de vie maximale de la session (heures)',
          help: 'Impose une nouvelle authentification ce nombre d’heures après la connexion, quelle que soit l’activité. Pas plus longue que la durée de vie du déploiement, s’il en définit une. 0 = la durée de vie du déploiement.',
        },
        max_concurrent_sessions_per_user: {
          label: 'Sessions simultanées max. par utilisateur',
          help: 'Plafonne les sessions connectées simultanées d’un membre dans cette organisation ; au-delà du plafond, les plus anciennes sont déconnectées, et les sessions dans d’autres organisations ne sont ni comptées ni déconnectées. Vérifié à la connexion et lorsqu’un membre bascule vers cette organisation. Pas plus élevé que le plafond du déploiement, s’il en définit un, qui compte toujours toutes les sessions d’un membre. 0 = le plafond du déploiement uniquement.',
        },
        mfa_required: {
          label: 'Exiger l’authentification multifacteur',
          options: { off: 'Désactivé', administrators: 'Administrateurs', everyone: 'Tout le monde' },
          help: 'Qui doit utiliser une application d’authentification : les administrateurs (de la plateforme, de l’organisation et délégués) ou tout le monde. Les personnes concernées qui ne se sont pas enregistrées perdent l’accès aux données à la fin du délai de grâce du déploiement. Un niveau plus faible que celui du déploiement est refusé ; Désactivé = l’exigence du déploiement. Nécessite que l’authentification à deux facteurs soit activée pour ce déploiement ; tant qu’elle est désactivée, l’enregistrement d’une exigence est refusé.',
        },
      },
    },

    storage: {
      title: 'Stockage des fichiers',
      description: 'Où sont conservés les pièces jointes et les autres fichiers envoyés : sur le disque de ce serveur ou dans un stockage objet. À décider avant les premiers envois. S’applique à tout le système.',
      groups: {
        adapter: { title: 'Backend', description: 'Choisissez où sont stockés les fichiers envoyés.' },
        local: { title: 'Local' },
        s3: { title: 'S3' },
        limits: { title: 'Limites' },
      },
      keys: {
        adapter: {
          label: 'Adaptateur',
          options: { local: 'Système de fichiers local', s3: 'S3 / compatible S3' },
        },
        local_root: {
          label: 'Répertoire racine',
          help: 'Chemin du système de fichiers sous lequel les fichiers sont stockés. Les chemins relatifs sont résolus depuis le CWD du serveur.',
        },
        s3_bucket: {
          label: 'Bucket',
          help: 'Bucket partagé de l’hôte. Les fichiers de chaque environnement sont séparés par le préfixe projects/<environmentId>/.',
        },
        s3_region: { label: 'Région', help: 'Exemple : us-east-1' },
        s3_endpoint: {
          label: 'Point de terminaison',
          help: 'Point de terminaison personnalisé pour les fournisseurs compatibles S3 (R2, MinIO, Wasabi). Laissez vide pour AWS S3.',
        },
        s3_access_key_id: { label: 'ID de clé d’accès' },
        s3_secret_access_key: { label: 'Clé d’accès secrète' },
        s3_force_path_style: {
          label: 'Forcer les URL de style chemin',
          help: 'À activer pour MinIO et la plupart des fournisseurs compatibles S3 ; à désactiver pour AWS S3.',
        },
        presigned_ttl: { label: 'Durée de validité des URL présignées (secondes)' },
        session_ttl: {
          label: 'Durée de validité de la session d’envoi (secondes)',
          help: 'Durée pendant laquelle une session d’envoi par morceaux reste reprenable.',
        },
        max_upload_mb: { label: 'Taille d’envoi max. (Mo)' },
      },
      actions: {
        test: { label: 'Tester la connexion' },
      },
      banners: {
        adapter_switch_warning: {
          title: 'Les fichiers existants ne sont pas migrés',
          text: 'Changer d’adaptateur ne migre pas les fichiers existants — les fichiers envoyés avec l’adaptateur précédent deviennent inaccessibles via le nouveau.',
        },
      },
    },
    ai: {
      title: 'Service de modèles d’IA',
      description: 'Le fournisseur, le modèle et la clé qu’utilise l’IA de la plateforme. À configurer avant d’utiliser les fonctions d’IA. S’applique à tout le système.',
      groups: {
        provider: { title: 'Fournisseurs',
          description: 'Activez chaque fournisseur dont les modèles peuvent être utilisés. Le fournisseur par défaut est toujours activé.' },
        structured_output: { title: 'Sortie structurée',
          description: 'Le modèle des appels qui doivent répondre dans une forme de données fixe. Laissez vide pour utiliser le modèle par défaut.' },
        gateway: {
          title: 'Vercel AI Gateway',
          description: 'Routeur multifournisseur. Le modèle s’écrit provider/model, par ex. anthropic/claude-sonnet-4.6.',
        },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        deepseek: {
          title: 'DeepSeek',
          description: 'API compatible OpenAI sur https://api.deepseek.com. La Base URL est renseignée automatiquement.',
        },
        dashscope: {
          title: 'Alibaba Cloud DashScope',
          description: 'Point de terminaison compatible OpenAI sur dashscope.aliyuncs.com/compatible-mode/v1. La Base URL est renseignée automatiquement.',
        },
        cloudflare: {
          title: 'Cloudflare AI Gateway',
          description: 'Utilise le point de terminaison /compat : le modèle s’écrit donc provider/model (par ex. openai/gpt-6-luna, anthropic/claude-sonnet-4.6). Remarque : alibaba/qwen* n’est PAS pris en charge par Cloudflare /compat — utilisez le fournisseur DashScope pour Qwen.',
        },
        siliconflow: {
          title: 'SiliconFlow',
          description: 'Point de terminaison compatible OpenAI sur api.siliconflow.cn/v1. La Base URL est renseignée automatiquement.',
        },
        openrouter: {
          title: 'OpenRouter',
          description: 'Routeur multifournisseur sur openrouter.ai/api/v1. La Base URL est renseignée automatiquement.',
        },
        titles: {
          title: 'Titres des conversations',
          description: 'Génère automatiquement un court titre de synthèse pour les nouvelles conversations.',
        },
        defaults: {
          title: 'Valeurs de génération par défaut',
          description: 'Appliquées lorsqu’une requête d’agent ou de chat ne précise pas sa propre valeur.',
        },
        embedder: {
          title: 'Embedder',
          description:
            'Fournisseur texte → vecteur utilisé par les sources de connaissances et le RAG. Indépendant du fournisseur de chat ci-dessus. ' +
            'Une fois un fournisseur enregistré et le serveur redémarré, les champs de contenu listés par chaque source de connaissances ' +
            'sont envoyés à ce fournisseur pour chaque ligne retenue par la source, et le fournisseur les facture.',
        },
      },
      keys: {
        provider: {
          label: 'Fournisseur par défaut',
          help: 'Traite toutes les requêtes qui ne nomment aucun modèle.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (compatible OpenAI)',
            dashscope: 'Alibaba Cloud DashScope (compatible OpenAI)',
            cloudflare: 'Cloudflare AI Gateway (compatible OpenAI)',
            siliconflow: 'SiliconFlow (compatible OpenAI)',
            openrouter: 'OpenRouter (compatible OpenAI)',
          },
        },
        gateway_model: {
          label: 'Modèle Gateway',
          help: 'Utilisé à la place du modèle défini dans la configuration du serveur. Exemple : anthropic/claude-sonnet-4.6',
        },
        gateway_api_key: {
          label: 'Clé API Gateway',
          help: 'Facultatif — nécessaire uniquement si la passerelle impose une authentification.',
        },
        openai_api_key: {
          label: 'Clé API OpenAI',
          help: 'Utilisée à la place de la clé définie dans la configuration du serveur. Stockée chiffrée.',
        },
        openai_model: { label: 'Modèle', help: 'ID du modèle par défaut. Les surcharges par agent sont prioritaires.' },
        openai_base_url: {
          label: 'Base URL',
          help: 'Surcharge pour Azure OpenAI ou des passerelles auto-hébergées. Laissez vide pour api.openai.com.',
        },
        anthropic_api_key: {
          label: 'Clé API Anthropic',
          help: 'Utilisée à la place de la clé définie dans la configuration du serveur. Stockée chiffrée.',
        },
        anthropic_model: { label: 'Modèle' },
        google_api_key: {
          label: 'Clé API Google',
          help: 'Utilisée à la place de la clé définie dans la configuration du serveur. Stockée chiffrée.',
        },
        google_model: { label: 'Modèle' },
        deepseek_api_key: { label: 'Clé API DeepSeek', help: 'sk-... — délivrée sur platform.deepseek.com.' },
        deepseek_model: {
          label: 'Modèle',
          help: 'Exemples : deepseek-flash, deepseek-v4-pro.',
        },
        dashscope_api_key: { label: 'Clé API DashScope', help: 'sk-... — délivrée sur dashscope.console.aliyun.com.' },
        dashscope_model: { label: 'Modèle', help: 'Exemples : qwen3.7-plus, qwen4-max, qwen3.8-flash.' },
        cloudflare_account_id: {
          label: 'ID de compte Cloudflare',
          help: 'L’ID hexadécimal de 32 caractères présent dans l’URL de votre tableau de bord Cloudflare.',
        },
        cloudflare_gateway_id: {
          label: 'ID de la passerelle',
          help: 'Nom de passerelle configuré dans Cloudflare → AI Gateway. Par défaut « default ».',
        },
        cloudflare_api_key: {
          label: 'Jeton Cloudflare AI Gateway',
          help: 'Délivré dans AI Gateway → onglet « API tokens » (cfut_… ou sk_…).',
        },
        cloudflare_model: {
          label: 'Modèle',
          help: 'Format : provider/model. Fournisseurs autorisés (selon Cloudflare /compat) : anthropic, openai, groq, mistral, cohere, perplexity, workers-ai, google-ai-studio, vertex, grok, deepseek, cerebras, baseten, parallel.',
        },
        siliconflow_api_key: { label: 'Clé API SiliconFlow' },
        siliconflow_model: {
          label: 'Modèle',
          help: 'Exemples : Qwen/Qwen3.8-27B, deepseek-ai/DeepSeek-V4.1-Flash, zai-org/GLM-5.3.',
        },
        openrouter_api_key: { label: 'Clé API OpenRouter', help: 'sk-or-...' },
        openrouter_model: {
          label: 'Modèle',
          help: 'Format : provider/model (par ex. anthropic/claude-sonnet-4.6, google/gemini-3.6-flash).',
        },
        title_generation_enabled: {
          label: 'Résumer automatiquement les titres des conversations',
          help: 'Activé, le LLM est invité à produire un titre court après la première réponse de l’assistant. Désactivez-le pour économiser des tokens, ou laissez le titre vide pour que les utilisateurs nomment eux-mêmes les conversations.',
        },
        title_max_length: {
          label: 'Longueur max. du titre (caractères)',
          help: 'Plafond strict du titre généré. Tout dépassement est tronqué côté serveur.',
        },
        temperature: {
          label: 'Température',
          help: '0 = déterministe, 2 = très créatif. L’assistant intégré utilise 0.2 tant que cette valeur n’est pas modifiée. Un agent ou une requête qui a sa propre température la conserve. Certains modèles ignorent ce réglage, surtout ceux qui raisonnent avant de répondre.',
        },
        max_tokens: { label: 'Jetons de sortie max.', help: 'Nombre maximal de jetons que le modèle peut produire en un appel, réflexion comprise. Une valeur basse coupe les réponses. Laissez vide pour utiliser la limite propre au modèle. Un agent ou une requête qui a sa propre limite la conserve.' },
        request_timeout_ms: { label: 'Délai d’expiration de la requête (ms)',
          help: 'Durée maximale d’un appel au modèle avant son arrêt. Une réponse peut demander plusieurs appels. Laissez vide pour utiliser la limite propre au service d’IA.' },
        default_model: { label: 'Modèle par défaut', help: 'L\'un des modèles du fournisseur par défaut. Laissez vide pour utiliser son premier modèle.' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: 'Alibaba Cloud DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: 'SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        openai_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        anthropic_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        google_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        deepseek_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        dashscope_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        cloudflare_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        siliconflow_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        openrouter_models: { label: 'Autres modèles', help: 'Autres ID de modèle de ce fournisseur, un par ligne. Le modèle ci-dessus vient en premier.' },
        structured_output_provider: {
          label: 'Fournisseur',
          help: 'Un fournisseur activé. Laissez vide pour utiliser le fournisseur par défaut.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
            deepseek: 'DeepSeek (compatible OpenAI)',
            dashscope: 'Alibaba Cloud DashScope (compatible OpenAI)',
            cloudflare: 'Cloudflare AI Gateway (compatible OpenAI)',
            siliconflow: 'SiliconFlow (compatible OpenAI)',
            openrouter: 'OpenRouter (compatible OpenAI)',
          },
        },
        structured_output_model: { label: 'Modèle', help: 'L\'un des modèles de ce fournisseur. Laissez vide pour utiliser son premier modèle.' },
        embedder_provider: {
          label: 'Fournisseur',
          help: 'Lu au démarrage du serveur : une modification enregistrée d’un paramètre de l’embedder prend effet au prochain redémarrage.',
          options: {
            none: 'Désactivé (aucun embedding)',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: 'Alibaba Cloud DashScope',
            zhipu: 'Zhipu BigModel',
            siliconflow: 'SiliconFlow',
            doubao: 'Volcano Engine Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama (local)',
            custom: 'Personnalisé (compatible OpenAI)',
          },
        },
        embedder_api_key: {
          label: 'Clé API Embedder',
          help: 'Jeton Bearer envoyé dans l’en-tête Authorization. Pour Ollama, toute valeur non vide convient.',
        },
        embedder_model: {
          label: 'Modèle',
          help: 'Exemples — OpenAI: text-embedding-3-small · DashScope: text-embedding-v3 · Zhipu: embedding-3 · SiliconFlow: BAAI/bge-m3 · Ollama: bge-m3',
        },
        embedder_base_url: {
          label: 'Base URL',
          help: 'Racine du point de terminaison (sans /embeddings). Renseignée depuis le préréglage ; à surcharger pour un proxy ou une passerelle auto-hébergée.',
        },
        embedder_dimensions: {
          label: 'Dimensions',
          help: 'Surcharge la dimensionnalité de sortie (modèles Matryoshka uniquement). Laissez vide pour la valeur par défaut du modèle.',
        },
        embedder_batch_size: {
          label: 'Taille de lot',
          help: 'Nombre de morceaux envoyés au fournisseur d’embeddings par requête. Réduisez-le si vous atteignez les limites de débit ou de taille du fournisseur.',
        },
      },
      actions: {
        test: { label: 'Tester la connexion' },
        test_gateway: { label: 'Tester la connexion' },
        test_openai: { label: 'Tester la connexion' },
        test_anthropic: { label: 'Tester la connexion' },
        test_google: { label: 'Tester la connexion' },
        test_deepseek: { label: 'Tester la connexion' },
        test_dashscope: { label: 'Tester la connexion' },
        test_cloudflare: { label: 'Tester la connexion' },
        test_siliconflow: { label: 'Tester la connexion' },
        test_openrouter: { label: 'Tester la connexion' },
        test_embedder: { label: 'Tester l’Embedder' },
        reset: { label: 'Rétablir les valeurs de l’environnement' },
      },
    },
    knowledge: {
      title: 'Connaissances',
      description: 'Valeurs d’indexation par défaut des sources de connaissances. Le fournisseur d’embeddings se configure dans Service de modèles d’IA → Embedder ; un fournisseur enregistré s’applique après un redémarrage du serveur. Les sources de connaissances se créent dans App Studio → IA → Sources de connaissances.',
      groups: {
        indexing: {
          title: 'Valeurs d’indexation par défaut',
          description: 'Une valeur définie sur la source de connaissances elle-même l’emporte sur ces valeurs par défaut.',
        },
      },
      keys: {
        chunk_target: {
          label: 'Passage le plus long (caractères)',
          help: 'Longueur maximale d’un passage, en caractères, lorsque le service de connaissances découpe un document ; un passage peut être plus court. Une taille fixée sur la source elle-même l’emporte ; la limite d’entrée du modèle d’embedding peut l’abaisser.',
        },
      },
    },
    lifecycle: {
      title: 'Conservation des données',
      description: 'Durée de conservation des enregistrements système et moment où une table qui grossit est signalée. La plateforme applique ces réglages à chaque nettoyage.',
      keys: {
        enabled: {
          label: 'Nettoyer les enregistrements expirés',
          help: 'Désactivé, le nettoyage ne s’exécute pas : rien n’est effacé ni archivé, et les tables continuent de grossir.',
        },
        retention_overrides: {
          label: 'Conservation personnalisée',
          help: 'Durée de conservation des enregistrements d’un objet, à la place de sa durée par défaut. Un objet sans ligne ici garde sa durée par défaut. Au-delà, les enregistrements sont effacés définitivement, ou déplacés vers l’archive si l’objet en a une. Définie par organisation : une organisation réglementée peut conserver des années, une organisation de développement quelques jours. Une durée plus courte que le minimum requis par une fonction de la plateforme (par exemple le contrôle des doublons de la file de tâches) n’est pas appliquée, et la durée par défaut reste en vigueur.',
          keyColumn: { label: 'Objet' },
          columns: { maxAge: { label: 'Conserver depuis la création' }, expireAfter: { label: 'Conserver depuis une autre date' } },
        },
        quotas: {
          label: 'Limites d’enregistrements',
          help: 'Nombre maximal d’enregistrements qu’un objet devrait contenir. Au-delà, un avertissement est écrit dans le journal du serveur ; rien n’est effacé.',
          keyColumn: { label: 'Objet' },
          columns: { max_rows: { label: 'Enregistrements max.' } },
        },
        quota_defaults: {
          label: 'Limites d’enregistrements par défaut',
          help: 'Limite des objets sans ligne ci-dessus, selon le type de données qu’ils contiennent.',
          keyColumn: { label: 'Type de données' },
          columns: { max_rows: { label: 'Enregistrements max.' } },
          options: { audit: 'Enregistrements d’audit', telemetry: 'Journaux d’exécution et d’activité', transient: 'Enregistrements temporaires', event: 'Messages d’événements' },
        },
        growth_alert_rows: {
          label: 'Alerte de croissance (nouveaux enregistrements entre deux nettoyages)',
          help: 'Écrit un avertissement dans le journal du serveur lorsqu’une table gagne plus que ce nombre d’enregistrements entre deux nettoyages. 0 la désactive.',
        },
      },
    },
  },
};
