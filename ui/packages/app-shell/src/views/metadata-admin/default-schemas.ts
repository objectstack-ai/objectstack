// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * default-schemas — minimal JSONSchemas used by SchemaForm ONLY when the
 * framework's `/meta/types` registry row carries no `schema` field. The
 * framework derives that field from each type's Zod schema (and keeps a
 * hand-crafted fallback for a type whose schema does not derive), so against
 * a current server the served schema wins and the entry here is not read:
 * `ResourceEditPage` takes `entry.schema` first and `defaultSchema` second.
 * What an entry here still decides is the form shown against a server that
 * serves no schema for the type — so an entry must never offer a key the
 * spec has retired, because the save would send it and be refused.
 *
 * These schemas cover the universal metadata header (name/label/
 * description/scope) plus the small set of per-type "obvious" fields
 * users expect on day one. Anything that doesn't fit here can still be
 * edited via the raw JSON escape hatch — the schema is intentionally
 * lax (no `additionalProperties: false`) so unknown payload keys round-
 * trip untouched.
 */

import { EXTENSION_DOOR_TYPES, ExtensionCreateRedirect } from './extensionDoorTypes.js';
import { registerMetadataResource } from './registry.js';

/** Shared header fields every metadata item has. */
const headerProps = {
  name: {
    type: 'string',
    title: 'Name',
    description: 'Machine name. snake_case, used as the URL path and DB key.',
    pattern: '^[a-z_][a-z0-9_]*$',
  },
  label: {
    type: 'string',
    title: 'Label',
    description: 'Human-readable display name.',
  },
  description: {
    type: 'string',
    title: 'Description',
    format: 'multiline',
  },
} as const;

/** Per-type fallback schemas. */
const SCHEMAS: Record<string, Record<string, unknown>> = {
  // Position is deliberately flat (ADR-0090 D3) — no level, no parent; the
  // hierarchy lives on the business-unit tree. `role`/`profile` schemas are
  // gone with the spec-13 vocabulary (positions replace roles; D2 removed
  // the profile concept).
  position: {
    type: 'object',
    title: 'Position',
    required: ['name'],
    properties: {
      ...headerProps,
    },
  },

  permission: {
    type: 'object',
    title: 'Permission',
    required: ['id', 'resource', 'actions', 'description'],
    properties: {
      id: {
        type: 'string',
        title: 'ID',
        description: 'Stable identifier (e.g. crm.account.read).',
      },
      resource: {
        type: 'string',
        title: 'Resource',
        description: 'What this permission applies to.',
        enum: [
          'data.object', 'data.record', 'data.field',
          'ui.view', 'ui.dashboard', 'ui.report',
          'system.config', 'system.plugin', 'system.api', 'system.service',
          'storage.file', 'storage.database',
          'network.http', 'network.websocket',
          'process.spawn', 'process.env',
        ],
      },
      actions: {
        type: 'array',
        title: 'Actions',
        description: 'Permitted operations on the resource.',
        items: {
          type: 'string',
          enum: [
            'create', 'read', 'update', 'delete',
            'execute', 'admin', 'manage', 'configure',
            'import', 'export', 'share',
          ],
        },
      },
      description: {
        type: 'string',
        title: 'Description',
        description: 'Why this permission exists (shown in admin UIs).',
      },
      scope: {
        type: 'string',
        title: 'Scope',
        enum: ['tenant', 'user', 'plugin', 'global', 'resource'],
        default: 'tenant',
      },
      required: {
        type: 'boolean',
        title: 'Required',
        description: 'Must be present for the holder to function.',
      },
      justification: {
        type: 'string',
        title: 'Justification',
      },
    },
  },

  translation: {
    type: 'object',
    title: 'Translation Bundle',
    required: ['name'],
    properties: {
      name: { ...headerProps.name, description: 'Bundle id (e.g. zh_CN, en_US, package-locale).' },
      label: headerProps.label,
      description: headerProps.description,
      locale: {
        type: 'string',
        title: 'Locale',
        description: 'BCP-47 tag, e.g. en, zh-Hans, ja-JP.',
      },
      strings: {
        type: 'object',
        title: 'Strings',
        description: 'Key → translated string map.',
      },
    },
  },

  tool: {
    type: 'object',
    title: 'AI Tool',
    required: ['name'],
    properties: {
      ...headerProps,
      kind: {
        type: 'string',
        title: 'Kind',
        enum: ['function', 'http', 'mcp'],
      },
      inputSchema: { type: 'object', title: 'Input Schema (JSON Schema)' },
      outputSchema: { type: 'object', title: 'Output Schema (JSON Schema)' },
    },
  },

  skill: {
    type: 'object',
    title: 'AI Skill',
    required: ['name'],
    properties: {
      ...headerProps,
      instructions: { type: 'string', title: 'Instructions', format: 'multiline' },
      tools: { type: 'array', title: 'Tools', items: { type: 'string' } },
      surface: {
        type: 'string',
        title: 'Surface',
        description: "Agent surface this skill binds to (ADR-0063).",
        enum: ['ask', 'build', 'both'],
      },
      // No `triggerPhrases`: retired in spec 17 (objectstack#3896) — the
      // phrases were never matched against anything, and the spec now refuses
      // the key with a migration note.
      triggerConditions: {
        type: 'array',
        title: 'Trigger Conditions',
        description: 'Programmatic activation conditions (context field / operator / value). The activation-critical field — previously only hand-editable (objectstack-ai/objectstack#1878 / objectstack-ai/objectstack#1895).',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', title: 'Field' },
            operator: {
              type: 'string',
              title: 'Operator',
              enum: ['eq', 'neq', 'in', 'not_in', 'contains'],
            },
            value: { type: 'string', title: 'Value' },
          },
        },
      },
    },
  },

  app: {
    type: 'object',
    title: 'Application',
    required: ['name'],
    properties: {
      ...headerProps,
      icon: { type: 'string', title: 'Icon' },
      navigation: { type: 'array', title: 'Navigation', items: { type: 'object' } },
    },
  },

  page: {
    type: 'object',
    title: 'Page',
    required: ['name'],
    properties: {
      ...headerProps,
      route: { type: 'string', title: 'Route', description: 'URL path under the app.' },
      layout: { type: 'string', title: 'Layout' },
    },
  },

  view: {
    type: 'object',
    title: 'View',
    required: ['name'],
    properties: {
      ...headerProps,
      type: {
        type: 'string',
        title: 'View Type',
        enum: ['grid', 'kanban', 'calendar', 'gantt', 'simple', 'tabbed', 'wizard'],
      },
    },
  },

  dashboard: {
    type: 'object',
    title: 'Dashboard',
    required: ['name'],
    properties: {
      ...headerProps,
      widgets: { type: 'array', title: 'Widgets', items: { type: 'object' } },
    },
  },

  report: {
    type: 'object',
    title: 'Report',
    required: ['name'],
    properties: {
      ...headerProps,
      object: { type: 'string', title: 'Object' },
      filters: { type: 'array', title: 'Filters', items: { type: 'object' } },
    },
  },

  book: {
    type: 'object',
    title: 'Documentation Book',
    required: ['name', 'groups'],
    properties: {
      ...headerProps,
      slug: {
        type: 'string',
        title: 'Slug',
        description: 'Portal URL segment; defaults to the name without its package prefix.',
      },
      icon: { type: 'string', title: 'Icon' },
      order: {
        type: 'number',
        title: 'Order',
        description: 'Orders books within the portal.',
      },
      audience: {
        title: 'Audience',
        description:
          "Access audience. 'org' (default) inherits the package grant; 'public' is anonymously readable; { permissionSet } gates by a permission set the reader must hold (ADR-0090); { systemPermission } gates by a capability the reader holds through any permission set (ADR-0046 §6.7).",
        // Union of the two scalar literals and the two gated object forms — kept lax
        // so either gated form round-trips untouched through the form.
        oneOf: [
          { type: 'string', enum: ['org', 'public'] },
          {
            type: 'object',
            title: 'Permission-set gated',
            properties: { permissionSet: { type: 'string', title: 'Permission set' } },
            required: ['permissionSet'],
          },
          {
            type: 'object',
            title: 'Capability gated',
            properties: { systemPermission: { type: 'string', title: 'Capability' } },
            required: ['systemPermission'],
          },
        ],
      },
      groups: {
        type: 'array',
        title: 'Groups (spine)',
        description: 'Ordered sections. Membership is derived from each group\'s include rule — edit the structure visually in the Preview tab.',
        items: {
          type: 'object',
          required: ['key', 'label'],
          properties: {
            key: { type: 'string', title: 'Key', pattern: '^[a-z][a-z0-9_]*$' },
            label: { type: 'string', title: 'Label' },
            order: { type: 'number', title: 'Order' },
            include: { title: 'Include rule', description: 'Glob over doc names (e.g. crm_guide_*) or { tag }.' },
            package: { type: 'string', title: 'Package scope' },
            pages: { type: 'array', title: 'Explicit pages (override)', items: {} },
          },
        },
      },
    },
  },

  email_template: {
    type: 'object',
    title: 'Email Template',
    required: ['name', 'label', 'subject', 'bodyHtml'],
    properties: {
      ...headerProps,
      // No `category` and no `isSystem`: both are retired from the spec's
      // `EmailTemplateDefinitionSchema` (objectstack-ai/objectstack#22876,
      // ADR-0049 enforce-or-remove). Nothing ever read either one, and a
      // fallback form that offered them would write a key the server refuses.
      locale: { type: 'string', title: 'Locale', default: 'en-US', description: 'BCP-47 tag (en-US, zh-CN, …)' },
      subject: { type: 'string', title: 'Subject', description: 'Supports {{var.path}} interpolation' },
      bodyHtml: { type: 'string', title: 'HTML Body', format: 'multiline' },
      bodyText: { type: 'string', title: 'Plain-Text Body', format: 'multiline' },
      variables: { type: 'array', title: 'Variables', items: { type: 'object' } },
      fromOverride: { type: 'object', title: 'From Override' },
      replyTo: { type: 'string', title: 'Reply-To' },
      active: { type: 'boolean', title: 'Active', default: true },
    },
  },
};

/**
 * Register fallback schemas for every writable type. Idempotent — uses
 * `registerMetadataResource` so any prior registration (e.g. a bespoke
 * EditPage from PermissionMatrixEditor) is merged via the engine.
 */
/**
 * objectstack#42387 — the extension types whose identity is the item they
 * extend (`extend`), each with that item's type: Studio's list names a row by
 * the extended item and heads the column by its type ("Picklist", "Position",
 * "Permission Set"). `object_extension` keeps its own "Object" header.
 */
export const EXTENSION_TARGET_TYPES: Readonly<Record<string, string>> = Object.freeze({
  picklist_extension: 'picklist',
  position_extension: 'position',
  permission_extension: 'permission',
});

export function registerDefaultMetadataSchemas(): void {
  for (const [type, schema] of Object.entries(SCHEMAS)) {
    registerMetadataResource({
      type,
      defaultSchema: schema,
      fieldOrder: ['name', 'label', 'description'],
    });
  }

  // `doc` (ADR-0046) carries NO fallback schema: the server serves
  // `DocSchema`'s own on `/meta/types`, and a copy here could only drift from
  // it. What it does carry is the create form's hints, because its body is
  // written on the canvas (`previews/DocPreview`, objectui#10188): the form
  // asks for the header keys only, suggests `name` from the title, and seeds
  // the one other key the spec requires — an empty `content` is a valid doc.
  registerMetadataResource({
    type: 'doc',
    createFields: ['label', 'name', 'description'],
    createDerive: [{ from: 'label', to: 'name', transform: 'slugify' }],
    createDefaults: { content: '' },
  });

  // objectui#13337 — a position is created together with the permission sets
  // it distributes (ADR-0131 D4). With no list declared, the create form falls
  // back to the required fields plus the header keys, so the `permissionSets`
  // row appeared only after the first save, and binding a set took a save, an
  // edit and a second save. The row is the served form's `ref-multi:permission`
  // picker, whose catalog loads in create mode as well.
  registerMetadataResource({
    type: 'position',
    createFields: ['label', 'name', 'description', 'permissionSets'],
  });

  // objectstack#40519 — a tool record is refused without a `binding`
  // (ADR-0109 amendment A4), but the schema declares the key optional (the
  // requirement is a cross-key rule), so the required-fields default left the
  // Binding row off the create form and no tool could be saved. The create
  // form asks for the rows a valid record needs, through the served form's
  // `tool-parameters` and `tool-binding` widgets. `effect` follows the
  // binding (objectstack#40564, ADR-0109 "Policy fields"): a record bound to
  // a flow is refused without it, and one bound to an action leaves it empty
  // (the served row's `visibleWhen` draws it under a flow binding only).
  registerMetadataResource({
    type: 'tool',
    createFields: ['label', 'name', 'description', 'parameters', 'binding', 'effect'],
  });

  // objectstack#40935 — a skill is written in one sitting: its instructions
  // are what an `ask` skill tells the agent, so the create form offers every
  // row the edit form does. `SkillSchema` declares `instructions`,
  // `optionalTools`, `context`, `answersFrom` and `triggerConditions` optional,
  // so the required-fields default would keep the AI Instructions and Triggers
  // sections off the create form. The served form's collapsed Triggers section stays collapsed.
  // `tools` is a create row but `SkillSchema` requires the array, so the create
  // body starts from the spec seed's empty list (`metadata-create-seeds.ts`):
  // without it a save made before `/meta/types` serves the seed omits `tools`
  // and is refused (objectstack#41157).
  registerMetadataResource({
    type: 'skill',
    createDefaults: { tools: [] },
    createFields: [
      'label',
      'name',
      'description',
      'active',
      'surface',
      'instructions',
      'tools',
      'optionalTools',
      'context',
      'answersFrom',
      'triggerConditions',
    ],
  });

  // objectstack#41697 — an agent is written in one sitting: its name,
  // instructions, skills and write-back target. `AgentSchema` declares `skills`
  // and `writeBack` optional, so the required-fields default left the
  // Capabilities and Write-back sections off the create form until the first
  // save. The rows the default kept (the header keys plus the keys the served
  // schema lists as required, defaulted ones included) stay, in the served
  // form's order. `instructions` is required, so the spec's create seed
  // fills it with stand-in English to validate; the create form starts it
  // empty under the row's placeholder instead, and a blank one refuses the save.
  // The identifier is suggested from the display name, as every other type a
  // builder names here does (objectstack#44775).
  registerMetadataResource({
    type: 'agent',
    createSeedPlaceholders: ['instructions'],
    createFields: ['label', 'name', 'role', 'description', 'active', 'instructions', 'skills', 'writeBack'],
    createDerive: [{ from: 'label', to: 'name', transform: 'slugify', untilUserEdits: true }],
  });

  // objectstack#26649 — two locales of one template are two members of one
  // name; the list tells them apart by `locale` and opens each by it.
  //
  // objectstack#43644 — the spec's create seed fills the two required texts
  // with stand-in English to validate; a mail with those words is never meant,
  // so the create form starts them empty and a blank one refuses the save.
  registerMetadataResource({
    type: 'email_template',
    bundleMemberField: 'locale',
    createSeedPlaceholders: ['subject', 'bodyHtml'],
  });

  // objectstack#29569 (ADR-0146 D10) — an `object_extension` is stored under
  // the name of the object it extends, and its body carries `extend` and no
  // `name` (`ObjectExtensionSchema` refuses one; the list read serves the body
  // as stored). Its identity key is therefore `extend`: the list's name cell,
  // its row link, its search and its customization mark all read it, so a row
  // shows and opens the extended object instead of "—" and `(unnamed-N)`.
  registerMetadataResource({
    type: 'object_extension',
    primaryKey: 'extend',
    searchableFields: ['extend', 'label', 'description'],
  });

  // objectstack#42387 — a shared picklist's added options, a position's and a
  // permission set's adjustments are stored the same way (ADR-0168 D3.2 /
  // D3.3): under the extended item's name, a body with `extend` and no `name`
  // or `label`. The same identity key, so Studio's list names each row by the
  // picklist, position or set it extends, never "—".
  for (const type of Object.keys(EXTENSION_TARGET_TYPES)) {
    registerMetadataResource({ type, primaryKey: 'extend', searchableFields: ['extend'] });
  }

  // objectstack#43585 — an extension is made on the page of the item it
  // extends: its create address opens the list, which says where.
  for (const type of EXTENSION_DOOR_TYPES) {
    registerMetadataResource({ type, CreatePage: ExtensionCreateRedirect });
  }
}
