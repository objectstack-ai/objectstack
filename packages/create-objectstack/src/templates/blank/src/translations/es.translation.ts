import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Spanish (`es`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const es: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
      label: 'Empresa',
      pluralLabel: 'Empresas',
      description: 'Una empresa con la que trabaja la organización.',
      fields: {
        name: { label: 'Nombre de la empresa' },
        type: {
          label: 'Tipo',
          options: {
            prospect: 'Cliente potencial',
            customer: 'Cliente',
            partner: 'Socio',
            supplier: 'Proveedor',
            other: 'Otro',
          },
        },
        industry: {
          label: 'Sector',
          options: {
            technology: 'Tecnología',
            manufacturing: 'Manufactura',
            retail: 'Comercio minorista',
            finance: 'Finanzas',
            healthcare: 'Salud',
            education: 'Educación',
            other: 'Otro',
          },
        },
        website: { label: 'Sitio web' },
        phone: { label: 'Teléfono' },
        address: { label: 'Dirección' },
        description: { label: 'Descripción' },
        owner_id: { label: 'Propietario' },
      },
      _views: {
        all: { label: 'Todas las empresas' },
        by_type: { label: 'Empresas por tipo' },
      },
      _sections: {
        basic: { label: 'Información básica' },
        contact_info: { label: 'Datos de contacto' },
        more: { label: 'Más' },
      },
    },
    blank_contact: {
      label: 'Contacto',
      pluralLabel: 'Contactos',
      description: 'Una persona de una empresa con la que trabaja la organización.',
      fields: {
        name: { label: 'Nombre' },
        company: { label: 'Empresa' },
        title: { label: 'Cargo' },
        influence: {
          label: 'Influencia',
          options: {
            decision_maker: 'Responsable de decisiones',
            influencer: 'Influenciador',
            user: 'Usuario',
            other: 'Otro',
          },
        },
        email: { label: 'Correo electrónico' },
        phone: { label: 'Teléfono' },
        notes: { label: 'Notas' },
        owner_id: { label: 'Propietario' },
      },
      _views: {
        all: { label: 'Todos los contactos' },
        by_influence: { label: 'Contactos por influencia' },
      },
      _sections: {
        basic: { label: 'Información básica' },
        contact_info: { label: 'Datos de contacto' },
        more: { label: 'Más' },
      },
    },
    blank_article: {
      label: 'Artículo',
      pluralLabel: 'Artículos',
      description: 'Un artículo de ayuda: una guía práctica, una pregunta frecuente o una página de referencia.',
      fields: {
        title: { label: 'Título' },
        body: { label: 'Cuerpo' },
        category: {
          label: 'Categoría',
          options: { how_to: 'Guía práctica', faq: 'Preguntas frecuentes', reference: 'Referencia' },
        },
        status: {
          label: 'Estado',
          options: { draft: 'Borrador', published: 'Publicado' },
        },
        owner_id: { label: 'Propietario' },
      },
      _views: {
        all: { label: 'Todos los artículos' },
      },
      _sections: {
        basic: { label: 'Artículo' },
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: 'Arranque',
      description: 'Empresas, contactos y artículos de ayuda, con las tareas y notas de la plataforma en el menú.',
    },
  },
  permissions: {
    blank_member: {
      label: 'Miembros de la aplicación de inicio',
      description: 'Consulta, crea y edita empresas, contactos y artículos de ayuda.',
    },
    blank_staff: {
      label: 'Personal de la aplicación de inicio',
      description: 'Consulta y exporta empresas, contactos y artículos de ayuda.',
    },
  },
};
