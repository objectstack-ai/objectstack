/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/types/zod - Product-page block Zod Validators
 *
 * The arms for the product-neutral blocks `@object-ui/app-shell` registers
 * for pages a product composes as metadata: `hero`, `stat`, `usage-bar`,
 * `checklist` and `tile-grid` (objectui#12197), `row-table` (#31856) and
 * `avatar-stack` (`console/blocks/productBlocks.tsx`). The TypeScript twin is
 * `../product-blocks.ts`.
 *
 * ## Why the arms land with the registrations
 *
 * `AnyComponentSchema` refuses a registered type it has no arm for, with one
 * `invalid_union` issue at `type`, so a page placing the block could not pass
 * `safeValidateSchema` or `objectui validate`. The count of registered types
 * still refused there is ratcheted by
 * `packages/cli/src/__tests__/registered-types-validate-ratchet-10859.test.ts`,
 * which never rises, so each registration and its arm ship together.
 *
 * ## Declared here, measured from the blocks' read points
 *
 * `@objectstack/spec` has no `ComponentPropsMap` row for these blocks, so
 * nothing but the binding and the label shape is read by reference: the
 * members below are the keys each renderer reads, and no other. Every bag is
 * strict, and both content channels are refused by name (objectui#9256's rule
 * for a node that reads neither).
 *
 * ## The API binding, and its holes
 *
 * Each block reads the spec's API binding (`ElementApiDataSourceSchema`, by
 * reference) as its `dataSource`. `SchemaRenderer` binds the value it selects
 * as `data`, so a member the response may supply also accepts a whole-string
 * `${…}` hole ({@link expressionHole}) beside its literal type. A hole is
 * accepted only where it stands for the WHOLE value — `'${data.used}'`, never
 * `'used: ${data.used}'` — because only a whole-string hole evaluates to the
 * typed value (a number, a boolean, a list) rather than to text.
 *
 * ⛔ No `.default()` anywhere in this module — see the "authors no default"
 * note in `index.zod.ts`.
 *
 * @module zod/product-blocks
 * @packageDocumentation
 */

import { z } from 'zod';
import {
  ElementApiDataSourceSchema as SpecElementApiDataSourceSchema,
  I18nLabelSchema as SpecI18nLabelSchema,
} from '@objectstack/spec/ui';
import { navigationTargetRefusal } from '@objectstack/spec/browser-safe';
import { BaseSchema, SchemaNodeSchema } from './base.zod.js';
import { ExpressionWireSchema } from './expression.zod.js';
import { stripImportedDefaults } from './imported-defaults.js';
import { retirementTombstone } from './tombstone.zod.js';

/** A whole-string `${…}` hole: the single template the evaluator returns typed. */
const WHOLE_HOLE_RE = /^\$\{[^}]+\}$/;

/**
 * A whole-string `${…}` hole, evaluated against the block's bound `data` —
 * e.g. `'${data.storage.usedMb}'`.
 */
const expressionHole = (what: string) =>
  z
    .string()
    .regex(WHOLE_HOLE_RE, {
      error: () =>
        `A string here must be one whole \`\${…}\` hole that evaluates to ${what}, such as `
        + '`${data.used}`; write the value itself otherwise.',
    })
    .describe(`A whole-string \`\${…}\` hole that evaluates to ${what} against the block's bound \`data\``);

/** A copy string: plain, or an inline translation map resolved in the viewer's language. */
const label = (description: string) => stripImportedDefaults(SpecI18nLabelSchema).describe(description);

/** The API binding every product block reads as `dataSource`. */
const apiBinding = () =>
  stripImportedDefaults(SpecElementApiDataSourceSchema)
    .optional()
    .describe(
      'API binding — `@objectstack/spec` `ElementApiDataSourceSchema`, the API shape of '
      + '`PageComponentSchema.dataSource`, by reference: { provider: \'api\', read: { url }, path? }. '
      + 'The value it selects is `data` in this block\'s `${…}` holes and its `visibleWhen`.',
    );

/** One refusal string for both content channels of a product block. */
const neitherChannel = (type: string, reads: string) =>
  `REFUSED (objectui#12197) — \`${type}\` reads NEITHER content channel: it draws ${reads} from its `
  + '`properties` bag, and `SchemaRenderer` strips both channels out of the props bag it spreads. An authored '
  + 'value would render NOTHING — no render-time error or warning and no element; only the parser tier\'s '
  + '`not-a-container` warning (objectui#9910) noticed it, because the registration declares no `children` input.';

/**
 * Who or what an avatar stands for: `hero`'s `avatar` and each `avatar-stack`
 * item. Both members may be holes, because the block evaluates each avatar
 * against its bound `data` one member at a time.
 */
export const ProductBlockAvatarSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .describe('The name: the avatar\'s letters when it has no picture, and its accessible name. A `${…}` hole is evaluated against the bound `data`.'),
  src: z
    .string()
    .min(1)
    .optional()
    .describe('The picture\'s URL; the letters are drawn when omitted.'),
});

/** `hero` — the page-top card of a product page. Pinned by `../__tests__/product-block-arms-12197.test.ts`. */
export const HeroBlockSchema = BaseSchema.extend({
  type: z.literal('hero'),
  properties: z
    .strictObject({
      title: label('The card\'s heading.'),
      avatar: ProductBlockAvatarSchema.extend({
        shape: z
          .enum(['circle', 'square'])
          .optional()
          .describe('The avatar\'s shape: `circle` when omitted, or `square` with rounded corners, for a logo whose corners a circle would cut.'),
      })
        .optional()
        .describe('An avatar before the heading: the picture at `src`, else the first letter of `name`.'),
      subtitle: label('One line under the heading.').optional(),
      meta: z
        .string()
        .optional()
        .describe('A value drawn in monospace with a copy-to-clipboard button, e.g. a hostname.'),
      status: label('A status chip beside the heading.').optional(),
      statusTone: z
        .enum(['neutral', 'info', 'success', 'warning', 'danger'])
        .optional()
        .describe('The status chip\'s colour; `neutral` when omitted.'),
      primary: SchemaNodeSchema.optional().describe('The primary action: an `element:button` or `action:button` node.'),
      secondary: SchemaNodeSchema.optional().describe('The secondary action, drawn after the primary one.'),
    })
    .describe('The `hero` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('hero', 'its heading, lines and actions')),
  children: retirementTombstone(neitherChannel('hero', 'its heading, lines and actions')),
});

/** `stat` — one labelled figure. */
export const StatBlockSchema = BaseSchema.extend({
  type: z.literal('stat'),
  properties: z
    .strictObject({
      label: label('What the figure counts.'),
      value: z
        .union([z.number(), z.string()])
        .describe('The figure: a number, formatted in the viewer\'s locale, or text drawn as written (a `${…}` hole included).'),
      hint: label('One muted line under the figure.').optional(),
    })
    .describe('The `stat` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('stat', 'its label, figure and hint')),
  children: retirementTombstone(neitherChannel('stat', 'its label, figure and hint')),
});

/** `usage-bar` — how much of a limit is used, as a bar. */
export const UsageBarBlockSchema = BaseSchema.extend({
  type: z.literal('usage-bar'),
  properties: z
    .strictObject({
      label: label('What is being used.'),
      used: z.union([z.number(), expressionHole('a number')]).describe('How much is used.'),
      limit: z
        .union([z.number(), expressionHole('a number')])
        .optional()
        .describe('The limit. Absent or 0 means unlimited: the block draws the amount used and no bar.'),
      unit: label('The unit drawn after each amount, e.g. `MB`.').optional(),
    })
    .describe('The `usage-bar` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('usage-bar', 'its label, amounts and bar')),
  children: retirementTombstone(neitherChannel('usage-bar', 'its label, amounts and bar')),
});

/** One `checklist` item. */
export const ChecklistBlockItemSchema = z.strictObject({
  label: label('The step.'),
  done: z.union([z.boolean(), expressionHole('a boolean')]).describe('Whether the step is done.'),
  action: SchemaNodeSchema.optional().describe('An action drawn beside an open step: an `element:button` or `action:button` node.'),
});

/** `checklist` — steps that tick as they are done. */
export const ChecklistBlockSchema = BaseSchema.extend({
  type: z.literal('checklist'),
  properties: z
    .strictObject({
      items: z.array(ChecklistBlockItemSchema).min(1).describe('The steps, in order.'),
      collapsedWhenDone: z
        .boolean()
        .optional()
        .describe('Draw nothing once every step is done; `false` when omitted.'),
    })
    .describe('The `checklist` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('checklist', 'its steps')),
  children: retirementTombstone(neitherChannel('checklist', 'its steps')),
});

/** One `tile-grid` tile. */
export const TileGridBlockItemSchema = z.strictObject({
  label: label('The tile\'s name.'),
  href: z.string().min(1).describe('Where the tile leads: a console route, or an absolute URL.'),
  icon: z.string().optional().describe('A Lucide icon name; a generic app icon when omitted.'),
  caption: label('One muted line under the name.').optional(),
});

/** `tile-grid`'s trailing "add" tile. */
export const TileGridBlockAddTileSchema = z.strictObject({
  label: label('The add tile\'s name.'),
  href: z.string().min(1).describe('Where the add tile leads.'),
});

/**
 * A `tile-grid` column count: the counts the block maps to a column class at
 * each breakpoint (`TILE_GRID_COLUMN_CLASSES`, `console/blocks/productBlocks.tsx`),
 * and no other.
 */
const tileGridColumnCount = z.literal([1, 2, 3, 4, 5, 6]);

/** `tile-grid` — the console home's launcher tiles, as a block. */
export const TileGridBlockSchema = BaseSchema.extend({
  type: z.literal('tile-grid'),
  properties: z
    .strictObject({
      items: z
        .union([z.array(TileGridBlockItemSchema), expressionHole('a list of tiles')])
        .describe('The tiles, or a hole naming a list of them in the bound `data`.'),
      addTile: TileGridBlockAddTileSchema.optional().describe('A dashed "add" tile after the others.'),
      columns: z
        .union([
          tileGridColumnCount,
          z.partialRecord(z.enum(['xs', 'sm', 'md', 'lg', 'xl', '2xl']), tileGridColumnCount),
        ])
        .optional()
        .describe(
          'Lay the tiles out in columns that fill the row: a count from 1 to 6 at every width, or such counts '
          + 'keyed by breakpoint, e.g. `{ xs: 3, md: 4 }` (three on a phone, four from `md`). The tiles wrap at '
          + 'their own width when omitted.',
        ),
      fallback: z
        .enum(['icon', 'letter'])
        .optional()
        .describe('What a tile with no `icon` draws: a generic icon (`icon`, the default) or the first letter of its label (`letter`).'),
      empty: SchemaNodeSchema.optional().describe(
        'Drawn in place of the tiles, the add tile included, when `items` is an empty list: a node, or a plain '
        + 'string drawn as one muted line.',
      ),
    })
    .describe('The `tile-grid` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('tile-grid', 'its tiles')),
  children: retirementTombstone(neitherChannel('tile-grid', 'its tiles')),
});

/**
 * A column's dotted `path` into one row: segments of letters, digits, `_` or
 * `-` joined by single dots, a numeric segment indexing a list. The grammar of
 * the binding's own `path`, which the renderer walks with the same reader
 * (`selectElementApiPath`, `@object-ui/react`).
 */
const ROW_PATH_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/** A copy string that is not blank: a translation map, or a string with a non-space character. */
const isBlankCopy = (value: unknown): boolean => typeof value === 'string' && value.trim() === '';

/**
 * One part of a `row-table` column's second line (objectstack#41731): a row
 * value, led by an optional word, as text or as an instant. The block's reader
 * (`readRowTable`, `@object-ui/app-shell`) refuses the same keys at render.
 */
export const RowTableSecondaryPartSchema = z
  .strictObject({
    path: z
      .string()
      .regex(ROW_PATH_RE, {
        error: () => 'A second-line part `path` is a dotted path into one row, such as `disabled.byName`.',
      })
      .describe('Dotted path into one row, e.g. `disabled.byName`.'),
    label: label('The word drawn before the value, e.g. `Turned off by`.').optional(),
    format: z
      .enum(['text', 'date', 'datetime'])
      .optional()
      .describe(
        '`text` as written (the default), `date` as a day or `datetime` as an instant, both in the viewer\'s locale '
        + 'and time zone.',
      ),
  })
  .superRefine((part, ctx) => {
    if (isBlankCopy(part.label)) {
      ctx.addIssue({ code: 'custom', path: ['label'], message: 'A second-line part\'s `label` is blank: write the word, or drop `label`.' });
    }
  });

/**
 * One `row-table` column. `path` / `label` / `format` are `resultDialog.fields`'
 * vocabulary (`@objectstack/spec` `ActionSchema`), with `text` shared and
 * `date`, `datetime`, `enum` and `badge` this block's own members.
 */
export const RowTableColumnSchema = z
  .strictObject({
    path: z
      .string()
      .regex(ROW_PATH_RE, {
        error: () =>
          'A `row-table` column `path` is a dotted path into one row, such as `owner.name` or `steps.0.at`: '
          + 'segments of letters, digits, `_` or `-` joined by single dots — no brackets, no `${…}`, no slashes.',
      })
      .describe('Dotted path into one row, e.g. `owner.name`.'),
    label: label('The column heading.'),
    format: z
      .enum(['text', 'date', 'datetime', 'enum', 'badge'])
      .optional()
      .describe(
        'How the column draws its value: `text` as written (the default), `date` as a day and `datetime` as an '
        + 'instant, both in the viewer\'s display locale and time zone (a date with no time is the day it names in '
        + 'every zone), `enum` through the column\'s `enum` label map, `badge` as a '
        + 'status chip coloured by the column\'s `tones`.',
      ),
    enum: z
      .record(z.string(), label('The label drawn for this value.'))
      .optional()
      .describe(
        'For `format: \'enum\'` (required) or `\'badge\'` (optional): the label drawn for each value. A value '
        + 'the map does not name is drawn as written.',
      ),
    tones: z
      .record(z.string(), z.enum(['neutral', 'info', 'success', 'warning', 'danger']))
      .optional()
      .describe(
        'For `format: \'badge\'`: each value\'s chip colour, one of `neutral`, `info`, `success`, `warning` or '
        + '`danger` (ADR-0167 D5). A value the map does not name is drawn `neutral`.',
      ),
    secondary: z
      .array(RowTableSecondaryPartSchema)
      .min(1)
      .max(4)
      .optional()
      .describe(
        'A muted second line under the value: 1 to 4 parts joined by " · ". A part whose value is missing is left '
        + 'out, and the line is drawn only when one part has a value.',
      ),
  })
  .superRefine((column, ctx) => {
    if (column.format === 'enum' && column.enum === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['enum'],
        message: 'A column with `format: \'enum\'` declares its `enum` label map: `{ value: label }`.',
      });
    }
    if (column.format !== 'enum' && column.format !== 'badge' && column.enum !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['enum'],
        message: '`enum` is read only by a column with `format: \'enum\'` or `\'badge\'`: set one, or drop `enum`.',
      });
    }
    if (column.format !== 'badge' && column.tones !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tones'],
        message: '`tones` is read only by a column with `format: \'badge\'`: set that format, or drop `tones`.',
      });
    }
  });

/** A row action's `name`: a snake_case id. */
const ROW_ACTION_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * A row action's `api` target: an API path on this origin (`/…`), an
 * `http(s)://` address; `${ctx.record.FIELD}` tokens may follow. Anything
 * else would reach the console's api handler as a relative name and be sent
 * down its data-source lane, not as a request.
 */
const ROW_ACTION_API_TARGET_RE = /^(?:\/(?![/\\])|https?:\/\/)/i;

/**
 * The request keys (`values`, `bodyExtra`) the action runner keeps for itself: a key opening with `_`
 * (`_rowRecord`, the row stash the block writes last, `_selectedIds`) and
 * `recordId`. A body key spelled so would be overwritten, or read as the
 * runner's own.
 */
const isReservedBodyKey = (key: string): boolean => key.startsWith('_') || key === 'recordId';

/** An input's `name`: the request body key it fills. */
const ROW_ACTION_PARAM_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * One input a `row-table` row action collects (objectstack#41731), drawn by
 * the page's action runner in the action's dialog. A closed set of three
 * kinds: a page whose rows come from an API answer has no object a
 * field-backed or lookup input could resolve against.
 */
export const RowTableRowActionParamSchema = z
  .strictObject({
    name: z
      .string()
      .regex(ROW_ACTION_PARAM_NAME_RE, {
        error: () => 'A row action input `name` is the request key it fills: letters, digits and `_`, starting with a letter.',
      })
      .refine((name) => !isReservedBodyKey(name), {
        error: () => '`recordId` is a key the action runner keeps for itself: name the input otherwise.',
      })
      .describe('The request body key the input fills.'),
    label: label('The input\'s label.'),
    type: z
      .enum(['text', 'textarea', 'tags'])
      .describe('`text` one line, `textarea` several lines, `tags` a list of strings (sent as a list).'),
    required: z.boolean().optional().describe('An empty required input holds the dialog open, naming it.'),
    placeholder: label('Shown in the empty input.').optional(),
    helpText: label('Shown under the input.').optional(),
    defaultFrom: z
      .string()
      .regex(ROW_PATH_RE, { error: () => 'A row action input `defaultFrom` is a dotted path into the row.' })
      .optional()
      .describe('A dotted path into the row whose value the input starts with: a list of strings for `tags`, a string or number for `text` / `textarea`.'),
  })
  .superRefine((param, ctx) => {
    for (const slot of ['label', 'placeholder', 'helpText'] as const) {
      if (isBlankCopy(param[slot])) {
        ctx.addIssue({ code: 'custom', path: [slot], message: `A row action input's \`${slot}\` is blank: write it, or drop it.` });
      }
    }
  });

/**
 * A `row-table` row action that runs an action an object declares
 * (objectstack#41401). The object's metadata is the declaration, so nothing it
 * carries (`confirmText`, `params`, `variant`, …) is taken here: a second copy
 * could only disagree with it. That the object declares the action is a
 * question about the whole stack, asked by `@objectstack/lint`
 * (`action-name-undefined`), not by this shape.
 */
export const RowTableObjectRowActionSchema = z
  .strictObject({
    name: z
      .string()
      .regex(ROW_ACTION_NAME_RE, { error: () => 'A row action `name` is a snake_case id, such as `copy_link`.' })
      .describe('A snake_case id, unique in the block.'),
    type: z.literal('object_action').describe('Runs an action an object declares.'),
    object: z
      .string()
      .regex(ROW_ACTION_NAME_RE, { error: () => 'A row action `object` is an object\'s name, such as `sys_invitation`.' })
      .describe('The object that declares the action.'),
    action: z
      .string()
      .regex(ROW_ACTION_NAME_RE, { error: () => 'A row action `action` is a declared action\'s name, such as `copy_invitation_link`.' })
      .describe(
        'The declared action\'s `name`. The entry is offered to a caller who holds the action\'s `requiredPermissions`; '
        + 'its confirmation, inputs, result dialog and success message are the declaration\'s.',
      ),
    recordId: z
      .string()
      .regex(ROW_PATH_RE, { error: () => 'A row action `recordId` is a dotted path into the row, such as `id` or `invitation.id`.' })
      .describe(
        'A dotted path into the row: the id of the `object` record the action runs on. A row with no id there does not '
        + 'offer the action. The record is read when the action is chosen, and the action\'s own `visible` and '
        + '`disabled` are judged on it then.',
      ),
    label: label('The menu entry\'s text; the declared action\'s own label when omitted.').optional(),
    visible: ExpressionWireSchema.optional().describe(
      'A CEL predicate over the row as `record`, e.g. `record.status == \'pending\'`: a row it rejects does not offer the action.',
    ),
  })
  .superRefine((action, ctx) => {
    if (isBlankCopy(action.label)) {
      ctx.addIssue({
        code: 'custom',
        path: ['label'],
        message: 'A row action\'s `label` is blank: write the menu entry\'s text, or drop it for the declared action\'s own.',
      });
    }
    const visible = action.visible;
    if (visible !== undefined && (typeof visible === 'string' ? visible : visible.source).trim() === '') {
      ctx.addIssue({
        code: 'custom',
        path: ['visible'],
        message: 'A row action\'s `visible` is blank: write a CEL predicate over the row, or drop `visible`.',
      });
    }
  });

/**
 * A `row-table` row action the page writes out itself (objectstack#40180): an entry of the row's
 * trailing "⋮" menu. `type` / `target` / `confirmText` are the page button's
 * (`action:button`) `url` and `api` vocabulary, run through the same action
 * runner; a `url` target is judged by `@objectstack/spec`'s
 * `navigationTargetRefusal`, the grammar a page button's url target is judged
 * by, by reference. `bodyExtra` is the object action's constant body fields
 * (objectstack#41479). `successMessage` is the object action's success toast
 * (objectstack#41403), its `{{ }}` holes filled by that runner, and
 * `resultMessage` the path of a sentence the answer itself carries, shown in
 * its place (objectstack#41478). `visible` is the action family's row predicate, and
 * `variant: 'danger'` the object action's destructive mark (objectstack#41480),
 * the one value of its `variant` a menu entry draws. The
 * block's reader (`readRowTableActions`, `@object-ui/app-shell`) refuses the
 * same keys at render, naming the key.
 */
export const RowTableRequestRowActionSchema = z
  .strictObject({
    name: z
      .string()
      .regex(ROW_ACTION_NAME_RE, { error: () => 'A row action `name` is a snake_case id, such as `uninstall`.' })
      .describe('A snake_case id, unique in the block.'),
    label: label('The menu entry\'s text.'),
    visible: ExpressionWireSchema.optional().describe(
      'A CEL predicate over the row as `record`, e.g. `record.source == \'marketplace\'`: a row it rejects does not '
      + 'offer the action. Every row offers it when omitted.',
    ),
    type: z.enum(['url', 'api']).describe('`url` opens `target`; `api` sends a `POST` to `target`.'),
    target: z
      .string()
      .describe(
        'For `type: \'url\'`: what a page button\'s url action opens (an `http(s)://` URL, a `mailto:` address, or an '
        + 'in-app path starting with `/` or `./`). For `type: \'api\'`: an API path starting with `/`, or an '
        + '`http(s)://` URL. Either may carry `${ctx.record.FIELD}` tokens filled from the row.',
      ),
    values: z
      .record(
        z.string(),
        z.string().regex(ROW_PATH_RE, {
          error: () => 'A row action `values` entry is a dotted path into the row, such as `id` or `owner.id`.',
        }),
      )
      .optional()
      .describe(
        'For `type: \'api\'`: the request body, `{ key: dotted row path }`, each value read from the row. It is not '
        + 'an action\'s `params` (the input list a dialog collects). A key opening with `_` and `recordId` are the '
        + 'runner\'s own and are refused.',
      ),
    bodyExtra: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'For `type: \'api\'`: constant request body fields, `{ key: value }`, sent beside `values`, such as '
        + '`{ status: \'paused\' }`. The object action\'s own key (`@objectstack/spec` `ActionSchema.bodyExtra`). A key that '
        + 'is also a `values` key or an input\'s `name` is refused, since the body would hold only one of them; so are a '
        + 'key opening with `_`, `recordId`, and a `${…}` token, which would be sent as written: a row value goes in '
        + '`values`.',
      ),
    confirmText: label(
      'Asked before the action runs. With `params`, the question heading the dialog the inputs are drawn in.',
    ).optional(),
    successMessage: label(
      'For `type: \'api\'`: the success toast\'s text; a line naming the action\'s `label` when omitted. '
      + '`{{ record.FIELD }}` holes are filled from the row (a dotted path, such as `{{ record.owner.email }}`), '
      + '`{{ result.FIELD }}` from the endpoint\'s answer. A refusal\'s toast is the server\'s sentence either way.',
    ).optional(),
    resultMessage: z
      .string()
      .regex(ROW_PATH_RE, {
        error: () => 'A row action `resultMessage` is a dotted path into the answer, such as `adminAccessNote`.',
      })
      .optional()
      .describe(
        'For `type: \'api\'`: a dotted path into the endpoint\'s answer, such as `adminAccessNote`, rooted where a '
        + '`successMessage` hole\'s `result` is (inside the `data` of a `{ success, data }` answer). When a string is '
        + 'there, it is the success toast\'s text, shown as plain text exactly as the server sent it. When there is none, '
        + 'or it is blank or not a string, the toast says `successMessage`, else the line naming the action\'s `label`.',
      ),
    variant: z
      .enum(['danger'])
      .optional()
      .describe(
        '`danger` marks an action that destroys or revokes something: its menu entry is drawn in the destructive '
        + 'colour and its `confirmText` confirmation asks with a destructive confirm button, as the record delete '
        + 'does. The object action\'s own key and value (`@objectstack/spec` `ActionSchema.variant`); its other '
        + 'values are not taken, because every row action is a menu entry and draws no button they could style.',
      ),
    params: z
      .array(RowTableRowActionParamSchema)
      .min(1)
      .optional()
      .describe(
        'For `type: \'api\'`: inputs the person fills in before the action runs, in one dialog headed by '
        + '`confirmText`; what they type is sent beside `values` and `bodyExtra`.',
      ),
  })
  .superRefine((action, ctx) => {
    const blank = (path: string, what: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message: `A row action's \`${path}\` is blank: write ${what}.` });
    if (isBlankCopy(action.label)) blank('label', 'the menu entry\'s text');
    if (isBlankCopy(action.confirmText)) blank('confirmText', 'the question, or drop `confirmText`');
    if (action.successMessage !== undefined) {
      if (action.type !== 'api') {
        ctx.addIssue({
          code: 'custom',
          path: ['successMessage'],
          message: '`successMessage` is read only by a row action of `type: \'api\'`.',
        });
      }
      const sentences = typeof action.successMessage === 'string'
        ? [action.successMessage]
        : Object.values(action.successMessage);
      if (sentences.some((sentence) => sentence.trim() === '')) {
        blank('successMessage', 'what the success toast says, or drop `successMessage`');
      }
      // `target`'s spelling: the runner shows it as written in this copy.
      if (sentences.some((sentence) => sentence.includes('${'))) {
        ctx.addIssue({
          code: 'custom',
          path: ['successMessage'],
          message: 'A row action\'s `successMessage` fills `{{ }}` holes, and a `${…}` token there is shown as '
            + 'written: write `{{ record.FIELD }}` for a row value, or `{{ result.FIELD }}` for one of the answer.',
        });
      }
    }
    if (action.resultMessage !== undefined && action.type !== 'api') {
      ctx.addIssue({
        code: 'custom',
        path: ['resultMessage'],
        message: '`resultMessage` is read only by a row action of `type: \'api\'`.',
      });
    }
    const visible = action.visible;
    if (visible !== undefined && (typeof visible === 'string' ? visible : visible.source).trim() === '') {
      blank('visible', 'a CEL predicate over the row, or drop `visible`');
    }
    if (action.target.trim() === '') {
      blank('target', action.type === 'url' ? 'the address or in-app path it opens' : 'the API path it calls');
    } else if (action.type === 'url') {
      const refusal = navigationTargetRefusal(action.target, "A `row-table` row action's url `target`");
      if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: ['target'], message: refusal });
    } else if (!ROW_ACTION_API_TARGET_RE.test(action.target)) {
      ctx.addIssue({
        code: 'custom',
        path: ['target'],
        message: "A `row-table` row action's api `target` is an API path that starts with `/` (such as "
          + '`/api/v1/cloud/installations/${ctx.record.id}/uninstall`) or an `http(s)://` URL.',
      });
    }
    if (action.values !== undefined && action.type !== 'api') {
      ctx.addIssue({
        code: 'custom',
        path: ['values'],
        message: '`values` is read only by a row action of `type: \'api\'`.',
      });
    }
    if (action.params !== undefined && action.type !== 'api') {
      ctx.addIssue({
        code: 'custom',
        path: ['params'],
        message: '`params` is read only by a row action of `type: \'api\'`.',
      });
    }
    const paramNames = new Set<string>();
    for (const [index, param] of (action.params ?? []).entries()) {
      if (paramNames.has(param.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['params', index, 'name'],
          message: `Input name "${param.name}" names an earlier input too.`,
        });
      }
      paramNames.add(param.name);
      if (action.values && Object.prototype.hasOwnProperty.call(action.values, param.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['params', index, 'name'],
          message: `Input name "${param.name}" is a \`values\` key too: the request body would hold only one of them.`,
        });
      }
    }
    if (action.bodyExtra !== undefined && action.type !== 'api') {
      ctx.addIssue({
        code: 'custom',
        path: ['bodyExtra'],
        message: '`bodyExtra` is read only by a row action of `type: \'api\'`.',
      });
    }
    for (const [key, value] of Object.entries(action.bodyExtra ?? {})) {
      const refuse = (message: string) => ctx.addIssue({ code: 'custom', path: ['bodyExtra', key], message });
      if (isReservedBodyKey(key)) {
        refuse(
          `\`bodyExtra.${key}\` is a key the action runner keeps for itself (a key opening with \`_\`, or `
            + '`recordId`): name the request key otherwise.',
        );
      } else if (action.values && Object.prototype.hasOwnProperty.call(action.values, key)) {
        refuse(`\`bodyExtra.${key}\` is a \`values\` key too: the request body would hold only one of them.`);
      } else if (paramNames.has(key)) {
        refuse(`\`bodyExtra.${key}\` is an input's \`name\` too: the request body would hold only one of them.`);
      } else if (JSON.stringify(value)?.includes('${')) {
        refuse(
          `\`bodyExtra.${key}\` holds a \`\${…}\` token, which is sent as written there: put a row value in \`values\`, `
            + 'as a dotted path into the row.',
        );
      }
    }
    for (const key of Object.keys(action.values ?? {})) {
      if (isReservedBodyKey(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['values', key],
          message: `\`values.${key}\` is a key the action runner keeps for itself (a key opening with \`_\`, or `
            + '`recordId`): name the request key otherwise.',
        });
      }
    }
  });

/**
 * One `row-table` row action: `url` or `api` written out here, or
 * `object_action`, an action an object declares.
 */
export const RowTableRowActionSchema = z.discriminatedUnion('type', [
  RowTableRequestRowActionSchema,
  RowTableObjectRowActionSchema,
]);

/** `row-table` — the rows a bound list holds, as a table. */
export const RowTableBlockSchema = BaseSchema.extend({
  type: z.literal('row-table'),
  properties: z
    .strictObject({
      rows: z
        .union([z.array(z.record(z.string(), z.unknown())), expressionHole('a list of rows')])
        .describe('The rows, or a hole naming a list of them in the bound `data`. Every row is drawn.'),
      columns: z.array(RowTableColumnSchema).min(1).describe('The columns, in order.'),
      emptyLabel: label('What the table says when there are no rows.').optional(),
      rowActions: z
        .array(RowTableRowActionSchema)
        .min(1)
        .optional()
        .describe('Actions on each row, drawn in a trailing "⋮" menu (objectstack#40180).'),
      rowActionsFallback: label('Drawn in place of the menu on a row that offers no action.').optional(),
    })
    .superRefine((bag, ctx) => {
      if (isBlankCopy(bag.rowActionsFallback)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rowActionsFallback'],
          message: '`rowActionsFallback` is blank: write the text, or drop it.',
        });
      }
      if (bag.rowActionsFallback !== undefined && bag.rowActions === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['rowActionsFallback'],
          message: '`rowActionsFallback` is read only beside `rowActions`.',
        });
      }
      const names = new Set<string>();
      for (const [index, action] of (bag.rowActions ?? []).entries()) {
        if (names.has(action.name)) {
          ctx.addIssue({
            code: 'custom',
            path: ['rowActions', index, 'name'],
            message: `Row action name "${action.name}" names an earlier action too.`,
          });
        }
        names.add(action.name);
      }
    })
    .describe('The `row-table` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('row-table', 'its rows')),
  children: retirementTombstone(neitherChannel('row-table', 'its rows')),
});

/** `avatar-stack` — overlapping avatars, then a count of the rest. */
export const AvatarStackBlockSchema = BaseSchema.extend({
  type: z.literal('avatar-stack'),
  properties: z
    .strictObject({
      items: z
        .union([z.array(ProductBlockAvatarSchema), expressionHole('a list of avatars')])
        .describe('The avatars, in order, or a hole naming a list of them in the bound `data`.'),
      maxVisible: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('How many avatars are drawn before the `+N` count; 5 when omitted.'),
      total: z
        .union([z.number().int().min(0), expressionHole('a whole number')])
        .optional()
        .describe(
          'The whole count, when `items` holds only the first few; the list\'s length when omitted. '
          + '`+N` counts the ones not drawn: `total` minus the avatars drawn.',
        ),
      label: label('The stack\'s accessible name, e.g. "Members".').optional(),
    })
    .describe('The `avatar-stack` props bag.'),
  dataSource: apiBinding(),
  body: retirementTombstone(neitherChannel('avatar-stack', 'its avatars')),
  children: retirementTombstone(neitherChannel('avatar-stack', 'its avatars')),
});

/**
 * Union of the product-block arms — the category member `AnyComponentSchema`
 * lists (objectui#12197).
 */
const ProductBlockComponentSchemaInferred = z.discriminatedUnion('type', [
  HeroBlockSchema,
  StatBlockSchema,
  UsageBarBlockSchema,
  ChecklistBlockSchema,
  TileGridBlockSchema,
  RowTableBlockSchema,
  AvatarStackBlockSchema,
]);

/**
 * The TYPE of {@link ProductBlockComponentSchema}, NAMED so declaration emit
 * prints it by reference (objectui#11573): see "Why every category union's
 * TYPE is named" on `AnyComponentSchema` (`index.zod.ts`). It adds no member.
 */
export interface ProductBlockComponentZodType extends ProductBlockComponentSchemaInferredType {
  options: ProductBlockComponentSchemaInferredType['options'];
}
type ProductBlockComponentSchemaInferredType = typeof ProductBlockComponentSchemaInferred;

/** The union above, typed by its named {@link ProductBlockComponentZodType}. */
export const ProductBlockComponentSchema: ProductBlockComponentZodType = ProductBlockComponentSchemaInferred;
