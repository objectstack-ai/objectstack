import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — German (`de`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const de: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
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
    blank_contact: {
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
    blank_article: {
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
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: 'Starter',
      description: 'Unternehmen, Kontakte und Hilfeartikel, mit den Aufgaben und Notizen der Plattform im Menü.',
    },
  },
  permissions: {
    blank_member: {
      label: 'Starter-App-Mitglieder',
      description: 'Liest, erstellt und bearbeitet Unternehmen, Kontakte und Hilfeartikel.',
    },
    blank_staff: {
      label: 'Starter-App-Mitarbeitende',
      description: 'Liest und exportiert Unternehmen, Kontakte und Hilfeartikel.',
    },
  },
};
