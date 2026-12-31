// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — French (`fr`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const fr: TranslationData = {
  packages: {
    'com.example.starter': {
      name: 'Démarrage',
      description: 'Entreprises, contacts et articles d\'aide, avec les tâches et notes de la plateforme dans le menu.',
    },
  },
  objects: {
    biz_company: {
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
    biz_contact: {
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
    biz_article: {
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
        content: { label: 'Contenu' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'Démarrage',
      description: 'Entreprises, contacts et articles d\'aide, avec les tâches et notes de la plateforme dans le menu.',
    },
  },
  datasets: {
    biz_company_metrics: {
      label: 'Indicateurs des entreprises',
      description: 'Nombre d\'entreprises, par type et par secteur',
      dimensions: {
        type: {
          label: 'Type',
          description: 'Ce que l\'entreprise est pour l\'organisation : Prospect, Client, Partenaire, Fournisseur ou Autre.',
        },
        industry: {
          label: 'Secteur',
          description: 'Le secteur de l\'entreprise : Technologie, Industrie manufacturière, Commerce de détail, Finance, Santé, Éducation ou Autre. Une entreprise sans secteur est comptée sous « aucun secteur ».',
        },
      },
      measures: {
        company_count: { label: 'Entreprises', description: 'Nombre d\'entreprises, quel que soit leur type.' },
      },
    },
    biz_contact_metrics: {
      label: 'Indicateurs des contacts',
      description: 'Nombre de contacts, par entreprise et par influence',
      dimensions: {
        company: {
          label: 'Entreprise',
          description: 'L\'entreprise où travaille le contact ; les résultats affichent le nom de l\'entreprise. Un contact sans entreprise est compté sous « aucune entreprise ».',
        },
        influence: {
          label: 'Influence',
          description: 'Le poids du contact dans les décisions de l\'entreprise : Décideur, Influenceur, Utilisateur ou Autre.',
        },
      },
      measures: {
        contact_count: { label: 'Contacts', description: 'Nombre de contacts.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: 'Vue d\'ensemble',
      description: 'Entreprises et contacts en un coup d\'œil.',
      widgets: {
        total_companies: { title: 'Entreprises', description: 'Toutes les entreprises, quel que soit leur type.' },
        customers: { title: 'Clients', description: 'Entreprises de type Client.' },
        total_contacts: { title: 'Contacts', description: 'Tous les contacts.' },
        companies_by_type: { title: 'Entreprises par type', description: 'Nombre d\'entreprises de chaque type.' },
        companies_by_industry: {
          title: 'Entreprises par secteur',
          description: 'Répartition des entreprises par secteur.',
        },
        contacts_by_company: { title: 'Contacts par entreprise', description: 'Nombre de contacts par entreprise.' },
      },
    },
  },
  permissions: {
    biz_member: { label: 'Membres de Démarrage', description: 'Consulte, crée et modifie les entreprises, contacts et articles d\'aide.' },
    biz_staff: {
      label: 'Personnel de Démarrage',
      description: 'Consulte et exporte les entreprises, contacts et articles d\'aide.',
    },
  },
  knowledgeSources: {
    biz_articles: { label: 'Articles d\'aide', description: 'Les articles d\'aide publiés, un passage par section.' },
  },
};
