import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — French (`fr`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const fr: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
      label: 'Entreprise',
      pluralLabel: 'Entreprises',
      description: 'Une entreprise avec laquelle l\'organisation travaille.',
      fields: {
        name: { label: 'Nom de l\'entreprise' },
        type: {
          label: 'Type',
          options: {
            prospect: 'Prospect',
            customer: 'Client',
            partner: 'Partenaire',
            supplier: 'Fournisseur',
            other: 'Autre',
          },
        },
        industry: {
          label: 'Secteur',
          options: {
            technology: 'Technologie',
            manufacturing: 'Industrie manufacturière',
            retail: 'Commerce de détail',
            finance: 'Finance',
            healthcare: 'Santé',
            education: 'Éducation',
            other: 'Autre',
          },
        },
        website: { label: 'Site web' },
        phone: { label: 'Téléphone' },
        address: { label: 'Adresse' },
        description: { label: 'Description' },
        owner_id: { label: 'Propriétaire' },
      },
      _views: {
        all: { label: 'Toutes les entreprises' },
        by_type: { label: 'Entreprises par type' },
      },
      _sections: {
        basic: { label: 'Informations générales' },
        contact_info: { label: 'Coordonnées' },
        more: { label: 'Plus' },
      },
    },
    blank_contact: {
      label: 'Contact',
      pluralLabel: 'Contacts',
      description: 'Une personne d\'une entreprise avec laquelle l\'organisation travaille.',
      fields: {
        name: { label: 'Nom' },
        company: { label: 'Entreprise' },
        title: { label: 'Poste' },
        influence: {
          label: 'Influence',
          options: { decision_maker: 'Décideur', influencer: 'Influenceur', user: 'Utilisateur', other: 'Autre' },
        },
        email: { label: 'E-mail' },
        phone: { label: 'Téléphone' },
        notes: { label: 'Notes' },
        owner_id: { label: 'Propriétaire' },
      },
      _views: {
        all: { label: 'Tous les contacts' },
        by_influence: { label: 'Contacts par influence' },
      },
      _sections: {
        basic: { label: 'Informations générales' },
        contact_info: { label: 'Coordonnées' },
        more: { label: 'Plus' },
      },
    },
    blank_article: {
      label: 'Article',
      pluralLabel: 'Articles',
      description: 'Un article d\'aide : un guide pratique, une question fréquente ou une page de référence.',
      fields: {
        title: { label: 'Titre' },
        body: { label: 'Contenu' },
        category: {
          label: 'Catégorie',
          options: { how_to: 'Guide pratique', faq: 'FAQ', reference: 'Référence' },
        },
        status: {
          label: 'Statut',
          options: { draft: 'Brouillon', published: 'Publié' },
        },
        owner_id: { label: 'Propriétaire' },
      },
      _views: {
        all: { label: 'Tous les articles' },
      },
      _sections: {
        basic: { label: 'Article' },
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: 'Démarrage',
      description: 'Entreprises, contacts et articles d\'aide, avec les tâches et notes de la plateforme dans le menu.',
    },
  },
  permissions: {
    blank_member: {
      label: 'Membres de l\'application de démarrage',
      description: 'Consulte, crée et modifie les entreprises, contacts et articles d\'aide.',
    },
    blank_staff: {
      label: 'Personnel de l\'application de démarrage',
      description: 'Consulte et exporte les entreprises, contacts et articles d\'aide.',
    },
  },
};
