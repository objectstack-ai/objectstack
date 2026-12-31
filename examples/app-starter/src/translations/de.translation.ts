// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — German (`de`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const de: TranslationData = {
  packages: {
    'com.example.starter': {
      name: 'Starter',
      description: 'Unternehmen, Kontakte und Hilfeartikel, mit den Aufgaben und Notizen der Plattform im Menü.',
    },
  },
  objects: {
    biz_company: {
      label: 'Unternehmen',
      pluralLabel: 'Unternehmen',
      description: 'Ein Unternehmen, mit dem die Organisation zusammenarbeitet.',
      fields: {
        name: { label: 'Firmenname' },
        type: {
          label: 'Typ',
          options: {
            prospect: 'Interessent',
            customer: 'Kunde',
            partner: 'Partner',
            supplier: 'Lieferant',
            other: 'Sonstige',
          },
        },
        industry: {
          label: 'Branche',
          options: {
            technology: 'Technologie',
            manufacturing: 'Fertigung',
            retail: 'Einzelhandel',
            finance: 'Finanzen',
            healthcare: 'Gesundheitswesen',
            education: 'Bildung',
            other: 'Sonstige',
          },
        },
        website: { label: 'Website' },
        phone: { label: 'Telefon' },
        address: { label: 'Adresse' },
        description: { label: 'Beschreibung' },
        owner_id: { label: 'Verantwortlich' },
      },
      _views: {
        all: { label: 'Alle Unternehmen' },
        by_type: { label: 'Unternehmen nach Typ' },
      },
      _sections: {
        basic: { label: 'Grunddaten' },
        contact_info: { label: 'Kontaktdaten' },
        more: { label: 'Weitere' },
      },
    },
    biz_contact: {
      label: 'Kontakt',
      pluralLabel: 'Kontakte',
      description: 'Eine Person bei einem Unternehmen, mit dem die Organisation zusammenarbeitet.',
      fields: {
        name: { label: 'Name' },
        company: { label: 'Unternehmen' },
        title: { label: 'Position' },
        influence: {
          label: 'Einfluss',
          options: { decision_maker: 'Entscheider', influencer: 'Beeinflusser', user: 'Anwender', other: 'Sonstige' },
        },
        email: { label: 'E-Mail' },
        phone: { label: 'Telefon' },
        notes: { label: 'Notizen' },
        owner_id: { label: 'Verantwortlich' },
      },
      _views: {
        all: { label: 'Alle Kontakte' },
        by_influence: { label: 'Kontakte nach Einfluss' },
      },
      _sections: {
        basic: { label: 'Grunddaten' },
        contact_info: { label: 'Kontaktdaten' },
        more: { label: 'Weitere' },
      },
    },
    biz_article: {
      label: 'Artikel',
      pluralLabel: 'Artikel',
      description: 'Ein Hilfeartikel: eine Anleitung, eine häufige Frage oder eine Referenzseite.',
      fields: {
        title: { label: 'Titel' },
        body: { label: 'Inhalt' },
        category: {
          label: 'Kategorie',
          options: { how_to: 'Anleitung', faq: 'FAQ', reference: 'Referenz' },
        },
        status: {
          label: 'Status',
          options: { draft: 'Entwurf', published: 'Veröffentlicht' },
        },
        owner_id: { label: 'Verantwortlich' },
      },
      _views: {
        all: { label: 'Alle Artikel' },
      },
      _sections: {
        basic: { label: 'Artikel' },
        content: { label: 'Inhalt' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'Starter',
      description: 'Unternehmen, Kontakte und Hilfeartikel, mit den Aufgaben und Notizen der Plattform im Menü.',
    },
  },
  datasets: {
    biz_company_metrics: {
      label: 'Unternehmenskennzahlen',
      description: 'Wie viele Unternehmen es gibt, nach Typ und Branche',
      dimensions: {
        type: {
          label: 'Typ',
          description: 'Was das Unternehmen für die Organisation ist: Interessent, Kunde, Partner, Lieferant oder Sonstige.',
        },
        industry: {
          label: 'Branche',
          description: 'Die Branche des Unternehmens: Technologie, Fertigung, Einzelhandel, Finanzen, Gesundheitswesen, Bildung oder Sonstige. Ein Unternehmen ohne Branche wird unter „keine Branche“ gezählt.',
        },
      },
      measures: {
        company_count: { label: 'Unternehmen', description: 'Wie viele Unternehmen es gibt, unabhängig vom Typ.' },
      },
    },
    biz_contact_metrics: {
      label: 'Kontaktkennzahlen',
      description: 'Wie viele Kontakte es gibt, nach Unternehmen und Einfluss',
      dimensions: {
        company: {
          label: 'Unternehmen',
          description: 'Das Unternehmen, bei dem der Kontakt arbeitet; die Ergebnisse zeigen den Firmennamen. Ein Kontakt ohne Unternehmen wird unter „kein Unternehmen“ gezählt.',
        },
        influence: {
          label: 'Einfluss',
          description: 'Wie viel der Kontakt bei Entscheidungen des Unternehmens mitredet: Entscheider, Beeinflusser, Anwender oder Sonstige.',
        },
      },
      measures: {
        contact_count: { label: 'Kontakte', description: 'Wie viele Kontakte es gibt.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: 'Übersicht',
      description: 'Unternehmen und Kontakte auf einen Blick.',
      widgets: {
        total_companies: { title: 'Unternehmen', description: 'Alle Unternehmen, unabhängig vom Typ.' },
        customers: { title: 'Kunden', description: 'Unternehmen vom Typ Kunde.' },
        total_contacts: { title: 'Kontakte', description: 'Alle Kontakte.' },
        companies_by_type: { title: 'Unternehmen nach Typ', description: 'Wie viele Unternehmen es je Typ gibt.' },
        companies_by_industry: {
          title: 'Unternehmen nach Branche',
          description: 'Wie sich die Unternehmen auf Branchen verteilen.',
        },
        contacts_by_company: {
          title: 'Kontakte nach Unternehmen',
          description: 'Wie viele Kontakte jedes Unternehmen hat.',
        },
      },
    },
  },
  permissions: {
    biz_member: { label: 'Starter-Mitglieder', description: 'Liest, erstellt und bearbeitet Unternehmen, Kontakte und Hilfeartikel.' },
    biz_staff: {
      label: 'Starter-Mitarbeitende',
      description: 'Liest und exportiert Unternehmen, Kontakte und Hilfeartikel.',
    },
  },
  knowledgeSources: {
    biz_articles: { label: 'Hilfeartikel', description: 'Die veröffentlichten Hilfeartikel, ein Textabschnitt pro Kapitel.' },
  },
};
