// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';

/**
 * Email Template Metadata Protocol
 *
 * Declarative template definition consumed by `IEmailService.sendTemplate()`
 * to render outbound mail. Read from the metadata registry by
 * `(name, locale)` — the environment's item over each code package's
 * declaration, the built-in auth templates included — so administrators can
 * author/edit/translate templates in Studio without shipping code, and a
 * Studio save overrides a built-in default at environment level
 * (`allowEnvironmentOverlay: true` in the metadata registry). No
 * `sys_email_template` row is read or written on the way.
 *
 * Aligned with Salesforce `EmailTemplate` and ServiceNow
 * `sysevent_email_action` conventions: a single named template is
 * resolved by `(name, locale)`; subject/body strings carry simple
 * `{{path.to.value}}` placeholders rendered against a per-send
 * `data` payload.
 */

/**
 * The one locale tag every template loader retries: the schema default for
 * {@link EmailTemplateDefinitionSchema}.`locale` AND the last rung
 * `IEmailService.sendTemplate` tries for a call that NAMED a locale, after the
 * recipient's own tag and the stack's declared fallback locale (#28880).
 *
 * Named because those two roles are the same fact and authors keep reading it
 * as neither. Over the built-in registry template loader the resolver folds a
 * named locale against the bundle's own tags (exact, case-insensitive,
 * platform locale table language, base language, variant expansion) and then
 * tries the stack's declared fallback
 * (`i18n.fallbackLocale`, else `defaultLocale`) folded the same way, so an `en`
 * row is reached, absent a row of their own, from `en-GB`, and from any tag on
 * a stack whose declared fallback is `en`. This literal is the one rung that
 * depends on neither: a replacement `TemplateLoader` matches the named tag
 * exactly and retries only this one, and a recipient tag that folds to no row,
 * on a stack whose declared fallback folds to none either, reaches only this
 * one. A bundle without a row at this tag has no fallback floor for those
 * calls.
 *
 * ⛔ That scope is the sentence, not a hedge on it. A call naming NO locale has
 * a rung BELOW this constant — the bundle's lowest locale tag — so the same
 * floorless bundle still renders for it, silently, in whichever language sorts
 * first. Loud refusal and silent fill are selected by the CALL, not by the
 * bundle. `SendTemplateInput.locale` in
 * `packages/spec/src/contracts/email-service.ts` carries the full
 * ladders and is the one place to read them; this constant is the last rung
 * of the named-locale ladder and the first of the no-locale one.
 *
 * ⚠️ `@objectstack/plugin-email` spells the same value as its own
 * `DEFAULT_TEMPLATE_LOCALE` (that package implements the ladder; this one only
 * declares the contract). The two must stay equal — the ladder's shape is a
 * settled ruling, so this constant tracks it rather than the other way round.
 */
export const EMAIL_TEMPLATE_FLOOR_LOCALE = 'en-US';

/**
 * `category` and `isSystem` — RETIRED (#22876, ADR-0049 enforce-or-remove).
 *
 * Both lost their only consumer when ADR-0131 D6/D10 retired the projection of
 * declared templates into `sys_email_template` rows: `category` fed a Setup
 * column, and `isSystem` fed the built-in seeder's stand-down. Measured before
 * removal: no reader anywhere in this repository (plugin-email,
 * service-messaging, plugin-auth, the metadata protocol, objectql, the
 * runtime, the REST layer), and at the `.objectui-sha` pin objectui read
 * neither — the Studio listing never built the filter facet `category`'s doc
 * promised, and nothing refused deleting a template that set `isSystem`. A
 * built-in template is a code package's declaration, so an environment item
 * over it can only be discarded, whatever the key said. Both keys carried a
 * schema default, so every template carried them and the dead-property
 * advisory fired on every template with no way for an author to clear it.
 *
 * `retiredKey()` tombstones on the `strictObject` below rather than strict
 * deletions, so the refusal carries the prescription instead of a bare
 * unknown-key verdict and a typed authoring site fails `tsc` first. The
 * `category` enum (`EmailTemplateDefinitionCategorySchema`) left with its one
 * key. The ADR-0087 D2 conversion `email-template-category-is-system-removed`
 * strips both keys wherever the chain is replayed (stored rows and built
 * artifacts, which a 17.x parse materialized both defaults into), and the D3
 * entry `email-template-category-is-system-retired` carries what the author
 * still owes.
 */
const EMAIL_TEMPLATE_CATEGORY_REMOVED =
  '`email_template.category` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — '
  + 'nothing read it: the App Studio listing never offered the filter facet it promised, and delivery '
  + 'never depended on it. Delete the key. A template is found by its `name`, so group templates '
  + 'with a dotted namespace prefix instead (`auth.password_reset`, `crm.welcome`). '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` '
  + 'applies the ones it can prove, and you apply the rest by hand.';

const EMAIL_TEMPLATE_IS_SYSTEM_REMOVED =
  '`email_template.isSystem` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — '
  + 'nothing enforced it: no door refused deleting a template that set it. Delete the key. A '
  + "built-in template is a code package's declaration: an App Studio save overrides it for the "
  + "environment, and discarding that save restores the package's copy. "
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` '
  + 'applies the ones it can prove, and you apply the rest by hand.';

/**
 * The hole grammar of the three faces (`subject`, `bodyHtml`, `bodyText`), as
 * their descriptions state it. The `currency` sentence is
 * `CURRENCY_ARGUMENT_RULE` from `@objectstack/formula` word for word, and the
 * `option` sentence is its `OPTION_ARGUMENT_RULE` — the mail renderer and the
 * `email-template-hole-grammar` authoring rule quote the same constants, and
 * the formula package pins this text against them. The spec
 * only states the grammar: the formula package judges it and plugin-email
 * renders it. A formatter name the template engine does not know is refused
 * by the same grammar (`known-formatter`), at authoring and at send.
 */
const MAIL_TEMPLATE_HOLES =
  "Holes are `{{ path }}` or `{{ path | formatter[:arg] }}` over the send's `data`, with at most one formatter "
  + 'per hole (a second, chained formatter is refused). A formatter is one word, optionally followed by `:` and '
  + 'its argument (text that is not, such as `date-long`, is refused), and it is one the template engine knows '
  + '(an unknown name, such as a misspelled `curency`, is refused, naming the known formatters). A `currency` '
  + 'argument is either a literal ISO 4217 code in three capital letters (`currency:EUR`) or, in a mail template '
  + "only, `@` followed by a path into the send's data whose value is such a code (`currency:@currency_code`). "
  + "An `option` hole, in a mail template only, prints the label of the select option whose value it holds, in the "
  + "recipient's language, and its argument names the object and the field the value belongs to, written bare as "
  + '`object.field` (`{{ stage | option:opportunity.stage }}`): the object is one the app has and the field one '
  + 'of its fields that declares options. A multi-select value prints the label of each of its values, joined '
  + "with `, `, and a value outside the field's options prints as stored.";

export const EmailTemplateDefinitionVariableSchema = lazySchema(() => z.object({
  name: z.string().describe(
    'Variable name as referenced in placeholders (snake_case or dotted path). When the template declares any '
    + 'variable, the path of a `currency:@path` argument must be one of them or lie under one.',
  ).meta({ title: 'Name' }),
  type: z.enum(['string', 'number', 'boolean', 'date', 'url', 'user', 'record']).default('string').meta({ title: 'Type' }),
  required: z.boolean().default(false).meta({ title: 'Required' }),
  description: z.string().optional().describe('Author hint shown in App Studio').meta({ title: 'Description' }),
}));
export type EmailTemplateDefinitionVariable = z.input<typeof EmailTemplateDefinitionVariableSchema>;
/** Post-parse shape of {@link EmailTemplateDefinitionVariable} — defaults applied, transforms run (ADR-0122). */
export type EmailTemplateDefinitionVariableParsed = z.infer<typeof EmailTemplateDefinitionVariableSchema>;

export const EmailTemplateDefinitionSchema = lazySchema(() => strictObject({
  surface: 'this email template',
  history:
    'Until this shape was closed these were dropped silently — the item still registered, minus whatever the key was meant to configure.',
  // #5013 — five of these pointed at `body` and `fromAddress`, neither of which
  // this schema declares: every one of them prescribed a second rejection. The
  // real slots are the two bodies and the per-template From override.
  //
  // `content` goes to `bodyHtml` rather than `bodyText` deliberately: `bodyHtml`
  // is the REQUIRED body and accepts any string, and the service derives the
  // plain-text alternative from it when `bodyText` is omitted — so the rename
  // produces a template that actually renders whether the author's content was
  // markup or prose, which is the property a prescription has to have.
  aliases: {
    title: 'subject',
    content: 'bodyHtml', html: 'bodyHtml', text: 'bodyText',
    from: 'fromOverride', sender: 'fromOverride',
  },
}, {
  /**
   * Stable identifier; used as the `template` key in
   * `IEmailService.sendTemplate({ template, ... })`. Convention:
   * dotted namespace prefix (`auth.password_reset`, `crm.welcome`).
   */
  name: z.string()
    .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/, 'name must be dotted snake_case')
    .describe('Template identifier (dotted snake_case)'),

  /** Human-readable label shown in Studio. */
  label: z.string().describe('Display label'),

  // `category` REMOVED (#22876, ADR-0049 enforce-or-remove) — nothing read it.
  // See the note above `EMAIL_TEMPLATE_CATEGORY_REMOVED`.
  category: retiredKey(EMAIL_TEMPLATE_CATEGORY_REMOVED),

  /**
   * IETF BCP-47 locale tag — the second half of the bundle key.
   *
   * Multiple rows sharing one `name` form an i18n bundle, so `en` and `en-US`
   * are two ROWS of one bundle rather than two bundles. The resolver
   * (`IEmailService.sendTemplate`) reads one row at one tag **exactly**, rung
   * by rung; what it folds is the tag it asks for (#28880). For a call that
   * NAMES a locale, over the built-in registry template loader, it folds that
   * locale against the bundle's own tags (exact, case-insensitive, platform
   * locale table language, base language, then variant expansion, the first
   * match in ascending tag order),
   * then folds the stack's declared fallback locale (`i18n.fallbackLocale`,
   * else `defaultLocale`) the same way, then tries the literal
   * {@link EMAIL_TEMPLATE_FLOOR_LOCALE}. So, absent a row of their own, `en-GB`
   * and `en-US` reach an `en` row and `zh-TW` reaches `zh-Hant` (else
   * `zh-CN`), while `fr`
   * reaches an `en` row only through the declared fallback.
   *
   * ⚠️ `en-US` is still the bundle's FLOOR: the one rung that holds whatever
   * the recipient's tag and whatever the stack declares. When neither the
   * recipient's locale nor the declared fallback folds to a row, and the bundle
   * carries no `en-US` row, the call raises `TEMPLATE_NOT_FOUND`, which
   * classifies **permanent** — the delivery dead-letters with no retry. A
   * replacement `TemplateLoader` keeps the exact ladder (the named tag
   * exactly, then `en-US`), so behind one every recipient locale without an
   * exact row of its own reaches only the floor. The reachable locale set is
   * not the set the author enumerated either: `sys_user.locale` is
   * user-editable free-text BCP-47, unconstrained by the stack's
   * `i18n.supportedLocales`, so a recipient can select a legal tag nobody
   * authored.
   *
   * ⛔ A call that names NO locale is the OTHER case and does NOT dead-letter.
   * It folds nothing and reads no declared fallback: it starts at `en-US` by
   * name, and when the bundle carries no `en-US` row it drops to the bundle's
   * lowest locale tag and renders that — a silent fill, in whichever language
   * sorts first, where the paragraph above promises a permanent refusal. The
   * full ladders live on `SendTemplateInput.locale` in
   * `packages/spec/src/contracts/email-service.ts`; do not restate them here.
   *
   * ⛔ The stack's own declared locale is a rung only over the built-in loader,
   * and only when the host's i18n service answers it. An app that declares
   * `defaultLocale: 'en'` and authors `locale: 'en'` reaches that row from
   * every recipient there, but behind a replacement loader only an exact `en`
   * request reaches it, and on a host whose i18n service declares no fallback
   * (or that has none) only `en`-language tags fold to it. Author the English
   * row at the `en-US` default so every loader has the floor, and add the
   * other tags beside it; `defineStack` reports a bundle that carries
   * `supportedLocales` rows without an `en-US` one.
   */
  locale: z.string().default(EMAIL_TEMPLATE_FLOOR_LOCALE).describe(
    'BCP-47 locale (e.g. en-US, zh-CN) — the bundle key. Each rung of the resolver reads one row at '
    + 'one tag exactly, so `en` and `en-US` are different ROWS of one bundle. A call that NAMES a '
    + "locale, over the built-in template loader, folds it against the bundle's tags (exact, "
    + 'case-insensitive, platform locale table language, base language, then variant expansion: '
    + '`en-GB` reaches `en`, `zh-TW` reaches `zh-Hant`, else `zh-CN`), then folds the stack\'s '
    + "declared fallback locale (`i18n.fallbackLocale`, "
    + 'else `defaultLocale`) the same way, then tries the literal `en-US`; a replacement template '
    + 'loader matches the tag exactly and retries only `en-US`. `en-US` is the floor every loader '
    + 'honours: when no rung lands on a row the call raises TEMPLATE_NOT_FOUND, which is permanent — '
    + 'the delivery dead-letters with no retry. A call naming NO locale folds nothing and does not '
    + "dead-letter: it starts at `en-US` and otherwise drops to the bundle's lowest locale tag and "
    + 'renders that silently. Tag the English row `en-US` so every loader has the floor.',
  ),

  /** Subject line; supports `{{var.path}}` placeholders. */
  subject: z.string().describe(`Subject template. ${MAIL_TEMPLATE_HOLES}`),

  /** HTML body; supports `{{var.path}}` placeholders. */
  bodyHtml: z.string().describe(`HTML body template. ${MAIL_TEMPLATE_HOLES}`),

  /**
   * Plain-text body. When omitted the service strips tags from
   * `bodyHtml` to derive a text alternative — recommended for spam
   * scoring but optional.
   */
  bodyText: z.string().optional().describe(
    `Plain-text body template (auto-derived from HTML when omitted). ${MAIL_TEMPLATE_HOLES}`,
  ),

  /**
   * Declared variables; rendered as form hints in the Studio
   * authoring UI and validated by `sendTemplate()` when `required`.
   */
  variables: z.array(EmailTemplateDefinitionVariableSchema).default([]),

  /**
   * Per-template override of the service-level default From. Useful
   * when a specific category (e.g. transactional vs marketing)
   * should appear to come from a different address.
   */
  fromOverride: EmailAddressInlineSchema().optional(),

  /** Reply-To header override. */
  replyTo: z.string().optional(),

  /** When false, `sendTemplate()` returns an error (`TEMPLATE_INACTIVE`). */
  active: z.boolean().default(true),

  // `isSystem` REMOVED (#22876, ADR-0049 enforce-or-remove) — nothing enforced
  // it. See the note above `EMAIL_TEMPLATE_IS_SYSTEM_REMOVED`.
  isSystem: retiredKey(EMAIL_TEMPLATE_IS_SYSTEM_REMOVED),

  /** Free-form description shown in Studio. */
  description: z.string().optional(),
  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this email template.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,

}));

/**
 * Inline From/ReplyTo block. Kept inline (not imported from
 * email-config.zod.ts) to avoid circular lazy-schema dependency.
 */
function EmailAddressInlineSchema() {
  return z.object({
    name: z.string().optional(),
    address: z.string().email(),
  });
}

export type EmailTemplateDefinition = z.input<typeof EmailTemplateDefinitionSchema>;
/** Post-parse shape of {@link EmailTemplateDefinition} — defaults applied, transforms run (ADR-0122). */
export type EmailTemplateDefinitionParsed = z.infer<typeof EmailTemplateDefinitionSchema>;

/**
 * Type-safe factory for an email template. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: EmailTemplateDefinition` literal.
 */
export function defineEmailTemplateDefinition(config: z.input<typeof EmailTemplateDefinitionSchema>): EmailTemplateDefinitionParsed {
  return EmailTemplateDefinitionSchema.parse(config);
}
