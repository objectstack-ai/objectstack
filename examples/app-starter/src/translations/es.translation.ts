// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Spanish (`es`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const es: TranslationData = {
  packages: {
    'com.example.starter': {
      name: 'Arranque',
      description: 'Empresas, contactos y artículos de ayuda, con las tareas y notas de la plataforma en el menú.',
    },
  },
  objects: {
    biz_company: {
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
    biz_contact: {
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
    biz_article: {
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
        content: { label: 'Cuerpo' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'Arranque',
      description: 'Empresas, contactos y artículos de ayuda, con las tareas y notas de la plataforma en el menú.',
    },
  },
  datasets: {
    biz_company_metrics: {
      label: 'Métricas de empresas',
      description: 'Cuántas empresas hay, por tipo y por sector',
      dimensions: {
        type: {
          label: 'Tipo',
          description: 'Qué es la empresa para la organización: Cliente potencial, Cliente, Socio, Proveedor u Otro.',
        },
        industry: {
          label: 'Sector',
          description: 'El sector de la empresa: Tecnología, Manufactura, Comercio minorista, Finanzas, Salud, Educación u Otro. Una empresa sin sector se cuenta como «sin sector».',
        },
      },
      measures: {
        company_count: { label: 'Empresas', description: 'Cuántas empresas hay, sea cual sea su tipo.' },
      },
    },
    biz_contact_metrics: {
      label: 'Métricas de contactos',
      description: 'Cuántos contactos hay, por empresa y por influencia',
      dimensions: {
        company: {
          label: 'Empresa',
          description: 'La empresa donde trabaja el contacto; los resultados muestran el nombre de la empresa. Un contacto sin empresa se cuenta como «sin empresa».',
        },
        influence: {
          label: 'Influencia',
          description: 'Cuánto pesa el contacto en las decisiones de la empresa: Responsable de decisiones, Influenciador, Usuario u Otro.',
        },
      },
      measures: {
        contact_count: { label: 'Contactos', description: 'Cuántos contactos hay.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: 'Resumen',
      description: 'Empresas y contactos de un vistazo.',
      widgets: {
        total_companies: { title: 'Empresas', description: 'Todas las empresas, sea cual sea su tipo.' },
        customers: { title: 'Clientes', description: 'Empresas de tipo Cliente.' },
        total_contacts: { title: 'Contactos', description: 'Todos los contactos.' },
        companies_by_type: { title: 'Empresas por tipo', description: 'Cuántas empresas hay de cada tipo.' },
        companies_by_industry: {
          title: 'Empresas por sector',
          description: 'Cómo se reparten las empresas entre sectores.',
        },
        contacts_by_company: { title: 'Contactos por empresa', description: 'Cuántos contactos tiene cada empresa.' },
      },
    },
  },
  permissions: {
    biz_member: { label: 'Miembros de Arranque', description: 'Consulta, crea y edita empresas, contactos y artículos de ayuda.' },
    biz_staff: {
      label: 'Personal de Arranque',
      description: 'Consulta y exporta empresas, contactos y artículos de ayuda.',
    },
  },
  knowledgeSources: {
    biz_articles: { label: 'Artículos de ayuda', description: 'Los artículos de ayuda publicados, un pasaje por sección.' },
  },
};
