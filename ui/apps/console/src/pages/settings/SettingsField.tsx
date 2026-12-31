/**
 * <SettingsField> — one row of a settings page. Translates a single
 * Specifier into the matching shadcn primitive.
 *
 * Pure UI: receives `value`, `onChange`, `locked`, and `resolved`
 * (which carries provenance and lock state).
 */

import { cloneElement, isValidElement, lazy, Suspense, useId, useRef, useState, type ReactElement } from 'react';
import {
  Input,
  Textarea,
  Switch,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  RadioGroup,
  RadioGroupItem,
  Checkbox,
  Alert,
  AlertTitle,
  AlertDescription,
  Badge,
  Button,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  cn,
  getLazyIcon,
} from '@object-ui/components';
import { TimeZonePicker } from '@object-ui/fields';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { AlertTriangle, ChevronRight, Info, RotateCcw } from 'lucide-react';
import { pickedColorOver, pickerColorOf } from './colorSettingValue';
import { EnvLockBadge, InUseLockBadge } from './EnvLockBadge';
import { SettingsMapField, type MapRefusalAt, type SettingsMapFacts } from './SettingsMapField';
import {
  resolveLabel,
  type Specifier,
  type SpecifierScope,
  type ResolvedSettingValue,
} from './types';
import type { SettingsLabelHelpers } from './useSettingsLabel';

/**
 * An `info_banner`'s body is a Markdown body: the spec declares `bannerText`
 * with `.describe('Markdown body (info_banner)')` in `settings-manifest.zod.ts`
 * (objectui#12671). It is drawn by the docs portal's renderer, the
 * `MarkdownRenderer` that `DocPage` renders a package doc with: the same kind
 * of text (an installed package's own words) through the same unconditional
 * `rehype-sanitize` pass, used as it is.
 *
 * Lazy on purpose. This module is in the EAGER closure (`App` imports
 * `FirstRunChecklist`, which imports it), and a static import would put
 * `plugin-markdown`'s whole chunk, its syntax highlighter included, on every
 * console page load. Until the chunk arrives the body shows as its own plain
 * text.
 */
const BannerMarkdown = lazy(() =>
  import('@object-ui/plugin-markdown').then((m) => ({ default: m.MarkdownRenderer })),
);

/**
 * `bannerSeverity: 'warning'` draws the amber callout (objectui#12610 target 2,
 * objectui#12671). The `Alert` primitive declares only `default` and
 * `destructive`, and `packages/components/src/ui/` is not edited here, so the
 * warning is the shell's existing amber callout spelling laid over `default`
 * (the colours `PermissionMatrixEditor`'s and `SuggestedBindingsPanel`'s
 * notices use), with the icon in the amber of the shell's warning glyphs.
 */
const WARNING_BANNER_CLASSES =
  'border-amber-300/60 bg-amber-50 text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200 [&>svg]:text-amber-600 dark:[&>svg]:text-amber-400';

/**
 * An emptied text-like box means UNSET (objectui#13145): the key goes into the
 * draft as `null`, never `""`. The settings door reads `null` as "clear this
 * layer's value", so the row falls back to what the layer above carries, while
 * `""` is a stored value like any other — which a required key refuses as
 * incomplete, leaving a saved value with no way back to unset. The `number`
 * control has mapped an empty box to `null` all along; this is the same rule
 * for the controls that hold a string.
 */
function textOrUnset(raw: string): string | null {
  return raw === '' ? null : raw;
}

/**
 * How far a slider moves at a time when its row declares no `step`: 1, or for
 * a window too narrow for five whole steps, the largest power of ten that
 * gives five (0 to 2 moves by 0.1). It is the feel of the control only: a
 * declared `step` binds the save as well, so a row that means whole numbers,
 * or a grid of its own, declares one.
 */
export function sliderMovement(min: number, max: number): number {
  const span = max - min;
  return span > 0 && span < 5 ? 10 ** Math.floor(Math.log10(span / 5)) : 1;
}

export interface SettingsFieldProps {
  spec: Specifier;
  resolved?: ResolvedSettingValue;
  value: unknown;
  onChange: (next: unknown) => void;
  onAction?: () => void;
  /** Whether the whole page is in a saving state. */
  saving?: boolean;
  /** True when the specifier should appear disabled (env-locked or saving). */
  locked?: boolean;
  /**
   * The server refuses a change to this row because its value is in use
   * (objectstack#41037, the default currency). The page reads it; the row is
   * disabled, carries the in-use lock chip and offers no Reset, which is a
   * change the server refuses too. It is told apart from `resolved.locked`:
   * the server may serve the same value locked or not, and neither case is a
   * pin, so the row names its source as any stored value does.
   */
  inUseLocked?: boolean;
  /** i18n helpers bound to the parent settings namespace. */
  labels?: SettingsLabelHelpers;
  /**
   * Server-side rejection for THIS field, from the last failed save
   * (objectstack#4224). Rendered verbatim, not re-worded here: the host passes
   * the server's sentence, or the console's own for a format miss
   * (`settingsFieldRefusals`, objectstack#30206).
   *
   * Replaces the help text while present, rather than stacking below it: the
   * two occupy the same slot and say the same kind of thing, and a description
   * sitting under a red error reads as if the field has two states at once.
   */
  error?: string;
  /**
   * Where the last refusal points inside a `map` value (objectstack#31391):
   * the save door's `constraint.entry` and `constraint.column`. The row and
   * cell named are marked; `error` stays the sentence. Read by `map` only.
   */
  errorAt?: MapRefusalAt;
  /** What the page knows about the keys of a `map` (objectstack#47390). Read by `map` only. */
  mapFacts?: SettingsMapFacts;
  /**
   * A fact the PAGE knows about this row that the manifest cannot carry
   * (objectstack#30313: the address the server judges beside Allowed IP
   * ranges). Drawn under the control after the help text or the error, never
   * in place of either: a refusal does not make the fact any less true.
   * Already translated by the page.
   */
  note?: string;
  /**
   * The scope this row's Save writes. The page passes it; a host that does
   * not (the first-run checklist) keeps the badges a lower scope would see.
   */
  writeScope?: SpecifierScope;
  /**
   * Clears the value stored beneath an env pin (objectstack#30665): the page
   * writes `null` for this key, the one write the server lets through a pin
   * (ADR-0007 D6). Offered only where {@link storedBeneathPin} holds, so a
   * host that does not pass it, or a row with nothing stored, shows nothing.
   */
  onClearSaved?: () => void;
}

/**
 * Whether a value is stored beneath the env pin at the scope this row writes,
 * the one a clear would null (objectstack#30665). Read off the server's
 * `cascadeChain` alone: the namespace read lists the stored cascade beneath an
 * in-force `env` entry, a secret's entries as the read mask or `null`. Nothing
 * stored, or stored only at another scope, is no control: a clear here could
 * not remove it.
 */
export function storedBeneathPin(
  resolved: ResolvedSettingValue | undefined,
  writeScope: SpecifierScope | undefined,
): boolean {
  if (!resolved?.locked || resolved.source !== 'env' || !writeScope) return false;
  return (resolved.cascadeChain ?? []).some(
    (entry) => entry.scope === writeScope && entry.value !== null && entry.value !== undefined,
  );
}

/**
 * The line and control under a pinned row that has a value stored beneath the
 * pin (objectstack#30665). The wording clears the saved value, never deletes
 * it, and says the environment value stays in force; the clear asks first,
 * because it writes at once rather than through the page's draft.
 */
function ClearSavedBeneathPin({ onClear, disabled }: { onClear: () => void; disabled?: boolean }) {
  const { t } = useObjectTranslation();
  return (
    <div className="flex items-center justify-between gap-3 mt-1" data-testid="settings-saved-beneath-pin">
      <p className="text-xs text-muted-foreground">{t('console.settingsView.savedBeneathPin')}</p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" disabled={disabled}>
            {t('console.settingsView.clearSaved')}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('console.settingsView.clearSaved')}</AlertDialogTitle>
            <AlertDialogDescription>{t('console.settingsView.clearSavedConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('actionConfirm.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={onClear}>{t('console.settingsView.clearSaved')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type SourceBadge =
  | { kind: 'inherited'; scope: ResolvedSettingValue['source'] }
  | { kind: 'overrides'; scope: ResolvedSettingValue['source'] }
  /** The value is the one this page writes; `defaultValue` is the default layer's. */
  | { kind: 'modified'; defaultValue: unknown };

/**
 * Which source badge a row carries, read off the server's `cascadeChain` alone:
 * the console never invents a source state.
 */
function sourceBadgeOf(
  resolved: ResolvedSettingValue,
  writeScope: SpecifierScope | undefined,
): SourceBadge | null {
  const chain = resolved.cascadeChain;
  if (!chain || chain.length === 0) return null;

  const effective = chain.find((e) => e.effective) ?? chain[chain.length - 1];
  const upperWithValue = chain.find(
    (e) => e !== effective && e.value !== null && e.value !== undefined,
  );

  // "Inherited from <upper>" — effective value came from an upper scope.
  if (
    effective.scope !== 'default' &&
    effective.scope !== 'user' &&
    effective.scope !== 'tenant'
  ) {
    // global/env: inherited for downstream scopes, but a global value on the
    // page that writes the global scope was set here.
    if (effective.scope === writeScope) {
      const defaultEntry = chain.find((e) => e.scope === 'default');
      return { kind: 'modified', defaultValue: defaultEntry?.value };
    }
    return { kind: 'inherited', scope: effective.scope };
  }

  // "Overrides <upper>" — local value shadows an upper-scope value.
  if (upperWithValue) return { kind: 'overrides', scope: upperWithValue.scope };

  return null;
}

function InheritanceBadge({
  badge,
  labels,
}: {
  badge: SourceBadge;
  labels?: SettingsLabelHelpers;
}) {
  const { t } = useObjectTranslation();
  if (badge.kind === 'modified') {
    return (
      <Badge variant="outline" className="text-amber-700 border-amber-300 text-[10px]">
        {t('console.settingsView.sourceBadgeModified')}
      </Badge>
    );
  }
  const source = labels?.sourceLabel?.(badge.scope) ?? badge.scope;

  // Each badge is ONE sentence with the layer's label interpolated as
  // `{{source}}` (objectui#12694): a pack puts the layer where its grammar
  // wants it, never a translated verb beside a translated noun.
  if (badge.kind === 'inherited') {
    return (
      <Badge variant="outline" className="text-blue-700 border-blue-300 text-[10px]">
        {t('console.settingsView.sourceBadgeInherited', { source })}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-amber-700 border-amber-300 text-[10px]">
      {t('console.settingsView.sourceBadgeOverrides', { source })}
    </Badge>
  );
}

/**
 * The row's label, bound to its control (objectui#11690): `htmlFor` names a
 * control that carries the row's `id`, and `labelId` lets a control with no
 * single labelable element (a radio group, a checkbox group, the colour row's
 * hex input) point back with `aria-labelledby`. Unbound, the label was text
 * beside an input that every screen reader announced as nameless.
 */
function FieldHeader({
  spec,
  resolved,
  labelText,
  labels,
  labelId,
  htmlFor,
  onReset,
  resetDisabled,
  writeScope,
  describeDefault,
  inUseLocked,
}: {
  spec: Specifier;
  resolved?: ResolvedSettingValue;
  labelText: string;
  labels?: SettingsLabelHelpers;
  labelId?: string;
  htmlFor?: string;
  /**
   * Clears this layer's value (objectui#13145). Offered beside an `Overrides`
   * badge and a `Modified` one, the states where clearing hands the row back
   * to a value the layer above, or the default, carries.
   */
  onReset?: () => void;
  resetDisabled?: boolean;
  writeScope?: SpecifierScope;
  /** The default value in words, or `null` when it has none worth showing. */
  describeDefault?: (value: unknown) => string | null;
  inUseLocked?: boolean;
}) {
  const { t } = useObjectTranslation();
  // A lock other than the in-use one: the chip then stands for the source.
  const pinned = Boolean(resolved?.locked) && !inUseLocked;
  const badge = resolved && !pinned ? sourceBadgeOf(resolved, writeScope) : null;
  const defaultText =
    badge?.kind === 'modified' && describeDefault ? describeDefault(badge.defaultValue) : null;
  // Wraps (objectstack#40969): the label and its badges — Modified, the
  // default hint, Reset — are one nowrap line otherwise, wider than a phone,
  // and the row's control is pushed off-screen beside it.
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Label id={labelId} htmlFor={htmlFor} className="text-sm font-medium">
        {labelText}
        {spec.required ? <span className="ms-0.5 text-destructive">*</span> : null}
      </Label>
      {spec.deprecated ? (
        <Badge variant="outline" className="text-amber-700 border-amber-300">
          {spec.replacedBy
            ? t('console.settingsView.deprecatedBadgeReplacedBy', { replacedBy: spec.replacedBy })
            : t('console.settingsView.deprecatedBadge')}
        </Badge>
      ) : null}
      {resolved && pinned ? <EnvLockBadge reason={resolved.lockedReason} source={resolved.source} /> : null}
      {inUseLocked ? <InUseLockBadge /> : null}
      {badge ? <InheritanceBadge badge={badge} labels={labels} /> : null}
      {defaultText !== null ? (
        <span className="text-[11px] text-muted-foreground">
          {t('console.settingsView.defaultValueHint', { value: defaultText })}
        </span>
      ) : null}
      {(badge?.kind === 'overrides' || badge?.kind === 'modified') && onReset ? (
        // Sets the key to `null` in the draft; the page's Save sends it, and
        // the badge then follows the server's answer for the row.
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-5 px-1.5 text-[11px] text-muted-foreground"
          onClick={onReset}
          disabled={resetDisabled}
        >
          <RotateCcw className="h-3 w-3 me-1" aria-hidden="true" />
          {t('console.settingsView.resetToDefault')}
        </Button>
      ) : null}
      {resolved?.source && resolved.source !== 'default' && !pinned ? (
        <span className="text-[11px] text-muted-foreground">
          {labels?.sourceLabel?.(resolved.source) ?? resolved.source}
        </span>
      ) : null}
    </div>
  );
}

function FieldDescription({ description }: { description?: string }) {
  if (!description) return null;
  return <p className="text-xs text-muted-foreground mt-1">{description}</p>;
}

/**
 * The server's rejection for this field, in the slot the help text normally
 * occupies (objectstack#4224).
 *
 * `role="alert"` so a screen reader announces it when it appears after a save
 * attempt — the sighted cue is colour, which is not a cue at all for everyone.
 * The `id` is what the input points `aria-describedby` at, so the association
 * survives for assistive tech rather than being purely visual adjacency.
 */
function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} role="alert" className="text-xs text-destructive mt-1">
      {message}
    </p>
  );
}

/**
 * An option's name: its label without the option's own code beside it.
 * The country picker labels read `Name (CODE)` (`中国 (CN)`, `Germany (DE)`),
 * the currency suggestions `CODE — Name` (`CNY — Chinese Yuan`); either way the
 * code is the option's `value`, so only that code is taken off, with the
 * brackets or the dash that join it. A label that carries no such code is its
 * own name.
 */
function optionName(option: { value: string; label: string }): string {
  const label = option.label.trim();
  const code = option.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const suffixed = new RegExp(`^(.*?)\\s*[(（]\\s*${code}\\s*[)）]$`, 'i').exec(label);
  if (suffixed && suffixed[1].trim() !== '') return suffixed[1].trim();
  const prefixed = new RegExp(`^${code}\\s*[—–-]\\s*(.+)$`, 'i').exec(label);
  if (prefixed && prefixed[1].trim() !== '') return prefixed[1].trim();
  return label;
}

/**
 * The one option whose name is `text`, compared trimmed and case-insensitively,
 * or `undefined` when no option, or more than one, carries that name.
 */
function optionByName<T extends { value: string; label: string }>(options: readonly T[], text: string): T | undefined {
  const wanted = text.trim().toLocaleLowerCase();
  if (wanted === '') return undefined;
  const matches = options.filter((option) => optionName(option).toLocaleLowerCase() === wanted);
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * <DomainCombobox> — the control a `select` gets when its specifier declares a
 * `valueDomain` (objectstack#5712 / PR objectstack#6581), except a time zone,
 * which gets `TimeZonePicker`.
 *
 * Such a key is judged against a STANDARD, not against the manifest's table:
 * `PUT /api/settings/localization` takes any ISO 4217 code, so the curated
 * currencies are a convenience list, not the domain.
 * A closed dropdown therefore advertises a narrower contract than the server
 * enforces, and leaves every legal value outside the table reachable only by
 * API or env.
 *
 * Native `<datalist>` gives exactly suggest-but-allow-anything, with zero extra
 * dependencies and built-in accessibility — the same reason the flow designer's
 * `FlowReferenceField` uses it. The curated `options` stay visible as
 * suggestions; free text is committed verbatim, and an out-of-domain value is
 * refused by the server with `invalid_value` + `constraint: { valueDomain }`,
 * which lands in the field-error slot the wrapper already owns.
 *
 * The box shows NAMES, the draft holds CODES (objectstack#28068). A stored
 * value that equals an option's `value` is shown as that option's label, and
 * the suggestions are the labels, so picking "Germany (DE)" leaves the name in
 * the box while `DE` is what is committed. A datalist commits its option's
 * `value` attribute into the box verbatim, which is why the suggestions carry
 * the label there and `committedValue` maps it back. Typed text that equals an
 * option's `value` is a code and is committed as typed.
 *
 * Typed text that is an option's NAME is committed as that option's code
 * (objectstack#30206): 「中国」 typed into 默认国家, whose option reads
 * 「中国 (CN)」, commits `CN`. The name is the label without the option's own
 * code beside it (`optionByName`), compared trimmed and case-insensitively, and
 * only a name exactly one option carries counts. Any other text is committed
 * verbatim, as before, and the server judges it.
 *
 * Props beyond its own are forwarded to the `<input>` so `wrapper`'s
 * `aria-invalid` / `aria-describedby` reach the focusable control rather than a
 * wrapping node (same seam as Combobox's trigger pass-through, objectui#3318).
 */
function DomainCombobox({
  id,
  value,
  options,
  disabled,
  onChange,
  onBlur,
  ...inputProps
}: {
  id: string;
  value: unknown;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
  onChange: (next: unknown) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'id'>) {
  const listId = `${id}-domain`;
  const stored = value == null ? null : String(value);
  const displayOf = (code: string | null): string =>
    code === null ? '' : options.find((opt) => opt.value === code)?.label ?? code;
  const committedValue = (text: string): string | null => {
    if (text === '' || options.some((opt) => opt.value === text)) return textOrUnset(text);
    return options.find((opt) => opt.label === text)?.value ?? optionByName(options, text)?.value ?? text;
  };
  // What the admin typed, kept while it still stands for the stored value; a
  // value changed from outside (a reset, a re-read after save) shows as its name.
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed !== null && committedValue(typed) === stored ? typed : displayOf(stored);
  return (
    <>
      <Input
        id={id}
        type="text"
        // `list` only when there is something to suggest: an empty <datalist>
        // renders a dead dropdown affordance on some browsers.
        list={options.length > 0 ? listId : undefined}
        value={shown}
        disabled={disabled}
        onChange={(e) => {
          setTyped(e.target.value);
          onChange(committedValue(e.target.value));
        }}
        onBlur={(e) => {
          // A code typed by hand reads as its name once the admin moves on.
          setTyped(null);
          onBlur?.(e);
        }}
        {...inputProps}
      />
      {options.length > 0 ? (
        <datalist id={listId}>
          {options.map((opt) => (
            <option key={opt.value} value={opt.label} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}

/**
 * <ToggleSwitch> — a `toggle` row's control.
 *
 * A specifier that declares `confirmOffText` (`SpecifierSchema`: "Confirm
 * dialog text shown before a toggle's value changes to off (omit = no
 * confirm)") asks before the switch goes from on to off. Cancel leaves the
 * switch on and hands nothing to `onChange`, so the page's draft never holds
 * the off and no Save can send it; Continue hands `false` to `onChange`, and
 * the page's Save sends it like any other edit. Turning the switch on asks
 * nothing, and a toggle without the key changes at once, as before.
 *
 * Judged on the DECLARATION (`confirmText != null`), as the `action_button`
 * arm judges a handler's `confirmText`. The dialog is opened by state, never by
 * an `AlertDialogTrigger`, since only one of the switch's two directions asks;
 * so focus is handed back to the switch by hand when it closes.
 *
 * Props beyond its own reach the `<Switch>`, so the row's `aria-invalid` /
 * `aria-describedby` land on the focusable control.
 */
function ToggleSwitch({
  id,
  checked,
  disabled,
  confirmOffText,
  onChange,
  ...switchProps
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  /** The resolved question, or `undefined` when the specifier declares none. */
  confirmOffText?: string;
  onChange: (next: boolean) => void;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const { t } = useObjectTranslation();
  const [asking, setAsking] = useState(false);
  const switchRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Switch
        ref={switchRef}
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => {
          if (checked && !next && confirmOffText !== undefined) {
            setAsking(true);
            return;
          }
          onChange(next);
        }}
        {...switchProps}
      />
      {confirmOffText !== undefined ? (
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              switchRef.current?.focus();
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{t('actionConfirm.title')}</AlertDialogTitle>
              <AlertDialogDescription>{confirmOffText}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('actionConfirm.cancel')}</AlertDialogCancel>
              <AlertDialogAction onClick={() => onChange(false)}>
                {t('actionConfirm.confirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  );
}

export function SettingsField(props: SettingsFieldProps) {
  const {
    spec,
    resolved,
    value,
    onChange,
    onAction,
    locked,
    inUseLocked,
    saving,
    labels,
    error,
    errorAt,
    note,
    writeScope,
    onClearSaved,
  } = props;
  const id = useId();
  const { t, language } = useObjectTranslation();
  const disabled = Boolean(locked || inUseLocked || saving);
  const literalLabel = resolveLabel(spec.label);
  // Field-scoped label/help/placeholder/option resolution. Falls back to the
  // manifest literal when no translation is registered, so a host that did not
  // ship a TranslationBundle still renders correctly.
  const fieldLabel = spec.key && labels
    ? labels.fieldLabel(spec.key, literalLabel)
    : literalLabel;
  const fieldHelp = spec.key && labels
    ? labels.fieldHelp(spec.key, spec.description)
    : spec.description;

  // -------- Layout-only --------

  if (spec.type === 'group') {
    const groupTitle = spec.id && labels ? labels.groupTitle(spec.id, literalLabel) : literalLabel;
    const groupDesc = spec.id && labels
      ? labels.groupDescription(spec.id, spec.description)
      : spec.description;
    // objectstack#42031 — no rule of its own under the title: the field
    // list's `divide-y` (SettingsView) already draws the one line between
    // this header and the next row, and draws none above a group that opens
    // the page. `pb-3` keeps the gap the old `Separator mt-3` left.
    return (
      <div className="pt-6 pb-3">
        <h3 className="text-sm font-semibold tracking-tight text-foreground/90">
          {groupTitle}
        </h3>
        {groupDesc ? (
          <p className="text-xs text-muted-foreground mt-1">{groupDesc}</p>
        ) : null}
      </div>
    );
  }

  if (spec.type === 'info_banner') {
    // objectui#12671 — the title and body read the platform's
    // `settings.<namespace>.banners.<id>` slot, keyed by `id` exactly as the
    // `group` arm above keys `groups.<id>`; a miss is the manifest literal.
    const bannerTitle = spec.id && labels ? labels.bannerTitle(spec.id, literalLabel) : literalLabel;
    const bannerText = spec.id && labels
      ? labels.bannerText(spec.id, spec.bannerText)
      : spec.bannerText;
    const warning = spec.bannerSeverity === 'warning';
    const BannerIcon = warning ? AlertTriangle : Info;
    return (
      <Alert
        variant={spec.bannerSeverity === 'error' ? 'destructive' : 'default'}
        className={cn('my-2', warning && WARNING_BANNER_CLASSES)}
      >
        <BannerIcon className="h-4 w-4" />
        <AlertTitle>{bannerTitle}</AlertTitle>
        {bannerText ? (
          <AlertDescription>
            <Suspense fallback={bannerText}>
              <BannerMarkdown schema={{ type: 'markdown', content: bannerText }} />
            </Suspense>
          </AlertDescription>
        ) : null}
      </Alert>
    );
  }

  if (spec.type === 'child_pane') {
    return (
      <a
        href={`#/settings/${spec.childNamespace}`}
        className="flex items-center justify-between rounded-md border border-border bg-card px-4 py-3 hover:bg-accent transition-colors"
      >
        <div>
          <div className="text-sm font-medium">{literalLabel}</div>
          {spec.description ? (
            <div className="text-xs text-muted-foreground">{spec.description}</div>
          ) : null}
        </div>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </a>
    );
  }

  if (spec.type === 'title_value') {
    return (
      <div className="flex items-center justify-between gap-4 py-2">
        <div className="min-w-0 flex-1">
          <FieldHeader spec={spec} resolved={resolved} labelText={fieldLabel} labels={labels} />
        </div>
        <span className="text-sm text-muted-foreground">{String(value ?? '—')}</span>
      </div>
    );
  }

  if (spec.type === 'action_button') {
    const Icon = spec.icon ? getLazyIcon(spec.icon) : null;
    const actionId = spec.id ?? spec.key ?? 'test';
    const actionLabel = labels
      ? labels.actionLabel(actionId, literalLabel)
      : literalLabel;
    // One label per action row (objectui#12610): the button carries it. The
    // row's left side holds the manifest's one-line `description` when it
    // declares one, and nothing otherwise — the label is never drawn twice.
    //
    // A handler that declares `confirmText` (the spec's `SpecifierHandlerSchema`
    // `http` / `action` arms: "omit = no confirm") asks before it invokes:
    // cancel invokes nothing. Judged on the DECLARATION, as the spec's action
    // resolver judges `confirmText != null`; the text resolves through the
    // `actions.<id>.confirmText` slot with the manifest literal as fallback.
    const declaredConfirm =
      spec.handler && spec.handler.kind !== 'navigate' ? spec.handler.confirmText : undefined;
    const confirmText = declaredConfirm != null
      ? (labels
          ? labels.actionConfirm(actionId, resolveLabel(declaredConfirm))
          : resolveLabel(declaredConfirm))
      : undefined;
    const actionButton = (
      <Button
        size="sm"
        variant="secondary"
        onClick={declaredConfirm != null ? undefined : onAction}
        disabled={saving}
      >
        {Icon ? (
          // eslint-disable-next-line react-hooks/static-components -- getLazyIcon returns a module-cached stable component per name, not one created during render
          <Icon className="h-4 w-4 me-1.5" />
        ) : null}
        {actionLabel}
      </Button>
    );
    return (
      <div
        className={`flex items-center gap-4 py-3 ${spec.description ? 'justify-between' : 'justify-end'}`}
      >
        {spec.description ? (
          <p className="text-sm text-muted-foreground">{spec.description}</p>
        ) : null}
        {declaredConfirm != null ? (
          <AlertDialog>
            <AlertDialogTrigger asChild>{actionButton}</AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('actionConfirm.title')}</AlertDialogTitle>
                <AlertDialogDescription>{confirmText}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('actionConfirm.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={onAction}>{t('actionConfirm.confirm')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          actionButton
        )}
      </div>
    );
  }

  // -------- Inputs --------

  // Wired onto the control itself, not just rendered beside it: `aria-invalid`
  // is what announces "this one was rejected", and `aria-describedby` is what
  // ties the message to the input for a screen reader. Every input type goes
  // through `wrapper`, so marking it here covers all of them at once instead of
  // per-case (objectstack#4224).
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const labelId = `${id}-label`;
  // The note describes the control too, so a screen reader reads it with the
  // field, after the error when there is one.
  const describedBy = [error ? errorId : null, note ? noteId : null].filter(Boolean).join(' ');
  // `labelFor` is the id of the labelable control the row renders — `id`, the
  // one every single-control case puts on it — or `undefined` for a case whose
  // control is a group that names itself from `labelId` instead.
  // A value already cleared in the draft has nothing left to reset, and one
  // locked while in use cannot be cleared.
  const onReset = value === null || inUseLocked ? undefined : () => onChange(null);
  // The clear beneath an env pin, where a value is stored at this row's scope.
  const clearSaved =
    onClearSaved && storedBeneathPin(resolved, writeScope) ? (
      <ClearSavedBeneathPin onClear={onClearSaved} disabled={saving} />
    ) : null;
  // `data-settings-key` lets the page find this row to focus it when a save is
  // blocked on it (objectui#13239).
  const wrapper = (children: React.ReactNode, labelFor: string | undefined = id) => (
    <div className="space-y-1.5 py-2" data-settings-key={spec.key}>
      <FieldHeader
        spec={spec}
        resolved={resolved}
        labelText={fieldLabel}
        labels={labels}
        labelId={labelId}
        htmlFor={labelFor}
        onReset={onReset}
        resetDisabled={disabled}
        writeScope={writeScope}
        describeDefault={describeDefault}
        inUseLocked={inUseLocked}
      />
      {describedBy && isValidElement(children)
        ? cloneElement(children as ReactElement<Record<string, unknown>>, {
            ...(error ? { 'aria-invalid': true } : {}),
            'aria-describedby': describedBy,
          })
        : children}
      {error ? (
        <FieldError id={errorId} message={error} />
      ) : (
        <FieldDescription description={fieldHelp} />
      )}
      {note ? (
        <p id={noteId} className="text-xs text-muted-foreground mt-1" data-testid="settings-field-note">
          {note}
        </p>
      ) : null}
      {clearSaved}
    </div>
  );

  const renderOptionLabel = (opt: { value: string | number | boolean; label: any }): string => {
    const literal = typeof opt.label === 'string' ? opt.label : opt.label?.defaultValue ?? String(opt.value);
    if (!spec.key || !labels) return literal;
    return labels.optionLabel(spec.key, String(opt.value), literal);
  };

  // A `map` header's shown text: the setting's `keyColumn` slot for the key
  // column, its `columns.<name>` slot for a value column (objectstack#31453).
  const renderMapHeader = (
    column: string | undefined,
    leaf: 'label' | 'help',
    literal: string | undefined,
  ): string | undefined => {
    if (!spec.key || !labels) return literal;
    if (column === undefined) {
      return leaf === 'label'
        ? labels.mapKeyColumnLabel(spec.key, literal ?? '')
        : labels.mapKeyColumnHelp(spec.key, literal);
    }
    return leaf === 'label'
      ? labels.mapColumnLabel(spec.key, column, literal ?? '')
      : labels.mapColumnHelp(spec.key, column, literal);
  };

  // The default a `Modified` row names. A secret's default is never shown,
  // and a value with no plain spelling (an object) is left unnamed.
  const describeDefault = (raw: unknown): string | null => {
    if (raw === null || raw === undefined || spec.type === 'password' || spec.encrypted) return null;
    if (typeof raw === 'boolean') return t(raw ? 'common.yes' : 'common.no');
    const optionText = (v: unknown): string => {
      const opt = spec.options?.find((o) => o.value === v);
      return opt ? renderOptionLabel(opt) : String(v);
    };
    if (Array.isArray(raw)) return raw.length > 0 ? raw.map(optionText).join(', ') : null;
    if (typeof raw === 'object') return null;
    return optionText(raw);
  };

  switch (spec.type) {
    case 'text':
    case 'email':
    case 'url':
    case 'phone':
      return wrapper(
        <Input
          id={id}
          type={spec.type === 'email' ? 'email' : spec.type === 'url' ? 'url' : 'text'}
          value={(value as string | undefined) ?? ''}
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          pattern={spec.pattern}
          disabled={disabled}
          onChange={(e) => onChange(textOrUnset(e.target.value))}
        />,
      );
    case 'password':
      return wrapper(
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          placeholder={value ? '••••••••' : ''}
          disabled={disabled}
          onChange={(e) => onChange(textOrUnset(e.target.value))}
        />,
      );
    case 'textarea':
      return wrapper(
        <Textarea
          id={id}
          rows={spec.rows ?? 4}
          value={(value as string | undefined) ?? ''}
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          disabled={disabled}
          onChange={(e) => onChange(textOrUnset(e.target.value))}
        />,
      );
    case 'number':
      return wrapper(
        <Input
          id={id}
          type="number"
          // An unset value (a reset in the draft) is an empty box: React leaves
          // the last number on screen when `value` is `null`.
          value={value === null || value === undefined ? '' : (value as number | string)}
          min={spec.min}
          max={spec.max}
          step={spec.step}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />,
      );
    case 'toggle': {
      // The question a declared `confirmOffText` asks, through the
      // `keys.<key>.confirmOffText` slot beside the row's label; a miss is the
      // manifest literal, an inline locale map picked for the page's language.
      const declaredConfirmOff = spec.confirmOffText;
      const literalConfirmOff =
        declaredConfirmOff != null ? pickLocalized(declaredConfirmOff, language) : undefined;
      const confirmOffText =
        literalConfirmOff !== undefined && spec.key && labels
          ? labels.fieldConfirmOff(spec.key, literalConfirmOff)
          : literalConfirmOff;
      return (
        // The text column takes the width that is left and the switch keeps its
        // own, with a gap between them (objectstack#40969): on a phone the
        // header wraps instead of pushing the switch past the edge.
        <div className="flex items-center justify-between gap-4 py-3" data-settings-key={spec.key}>
          <div className="min-w-0 flex-1" data-testid="settings-toggle-text">
            <FieldHeader
              spec={spec}
              resolved={resolved}
              labelText={fieldLabel}
              labels={labels}
              labelId={labelId}
              htmlFor={id}
              onReset={onReset}
              resetDisabled={disabled}
              writeScope={writeScope}
              describeDefault={describeDefault}
            />
            {error ? (
              <FieldError id={errorId} message={error} />
            ) : (
              <FieldDescription description={fieldHelp} />
            )}
            {clearSaved}
          </div>
          <div className="shrink-0" data-testid="settings-toggle-control">
            <ToggleSwitch
              id={id}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              checked={Boolean(value)}
              disabled={disabled}
              confirmOffText={confirmOffText}
              onChange={(checked) => onChange(checked)}
            />
          </div>
        </div>
      );
    }
    case 'select': {
      // Keyed off the DECLARATION, never off the key: a key that gains a
      // domain server-side gets the right control here with no edit.
      //
      // Declared → the standard is the enforcement boundary, so an editable
      // combobox (objectstack#5712). ABSENT → ⛔ the closed dropdown stays
      // exactly as it was: those `options` are still exhaustive (objectstack
      // #5131 semantics — the sms/mail provider selects), and
      // `localization.locale` had its domain declaration deliberately REJECTED
      // in objectstack#6515 because its options ARE the shipped catalogs.
      // Widening those to free input would be a regression wearing this fix's
      // clothes, so the two branches are pinned against each other in
      // `__tests__/SettingsField.valueDomain.test.tsx`.
      if (spec.valueDomain) {
        const domainOptions = (spec.options ?? []).map((opt) => ({
          value: String(opt.value),
          label: renderOptionLabel(opt),
        }));
        // The browser can list this whole domain, so nothing has to be typed:
        // every zone is offered, the curated ones first, and found by its
        // city's name (objectstack#47383).
        if (spec.valueDomain === 'iana_time_zone') {
          return wrapper(
            <TimeZonePicker
              id={id}
              value={value == null ? null : String(value)}
              disabled={disabled}
              onChange={onChange}
              commonZones={domainOptions}
            />,
          );
        }
        return wrapper(
          <DomainCombobox id={id} value={value} disabled={disabled} onChange={onChange} options={domainOptions} />,
        );
      }
      // A stored value the manifest no longer offers (an option removed in a
      // later release) has no item to name it, so the trigger would read
      // blank. It gets one disabled item of its own, named with the stored
      // code and a "no longer available" mark; picking a current option is
      // an ordinary write, and the retired item cannot be picked back.
      const stored = value == null ? '' : String(value);
      const retired =
        stored !== '' && !(spec.options ?? []).some((opt) => String(opt.value) === stored);
      // Always CONTROLLED: an unset value is `''`, never `undefined`. Radix's
      // `Select` handed `undefined` after a value turns uncontrolled and keeps
      // drawing its last item, so a discard that returns the row to unset left
      // the trigger on SMTP while the rows that follow `provider` disappeared.
      // `''` names no item, and the trigger draws the placeholder.
      return wrapper(
        <Select
          value={stored}
          onValueChange={(v) => onChange(v)}
          disabled={disabled}
        >
          <SelectTrigger id={id}>
            {/* No value yet ⇒ the locale's `common.select`, with its en word as
                the inline default so a provider-less mount never shows the
                raw key (objectui#11252). */}
            <SelectValue placeholder={t('common.select', { defaultValue: 'Select…' })} />
          </SelectTrigger>
          <SelectContent>
            {retired ? (
              <SelectItem value={stored} disabled data-testid="settings-select-retired">
                {t('console.settingsView.selectValueRetired', {
                  value: stored,
                  defaultValue: '{{value}} (no longer available)',
                })}
              </SelectItem>
            ) : null}
            {spec.options?.map((opt) => (
              <SelectItem key={String(opt.value)} value={String(opt.value)}>
                {renderOptionLabel(opt)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>,
      );
    }
    case 'radio': {
      // Same named state as the closed select above: a stored value the
      // manifest no longer offers gets one disabled, checked item of its own,
      // so the group does not read as nothing chosen.
      const stored = value == null ? '' : String(value);
      const retired =
        stored !== '' && !(spec.options ?? []).some((opt) => String(opt.value) === stored);
      return wrapper(
        <RadioGroup
          // Controlled for the same reason as the select above: `''` checks
          // no item, where `undefined` would keep the last one checked.
          value={stored}
          onValueChange={(v) => onChange(v)}
          disabled={disabled}
          aria-labelledby={labelId}
        >
          {retired ? (
            <div className="flex items-center space-x-2" data-testid="settings-radio-retired">
              <RadioGroupItem value={stored} id={`${id}-retired`} disabled />
              <Label htmlFor={`${id}-retired`} className="text-sm font-normal text-muted-foreground">
                {t('console.settingsView.selectValueRetired', {
                  value: stored,
                  defaultValue: '{{value}} (no longer available)',
                })}
              </Label>
            </div>
          ) : null}
          {spec.options?.map((opt) => (
            <div key={String(opt.value)} className="flex items-center space-x-2">
              <RadioGroupItem value={String(opt.value)} id={`${id}-${opt.value}`} />
              <Label htmlFor={`${id}-${opt.value}`} className="text-sm font-normal">
                {renderOptionLabel(opt)}
              </Label>
            </div>
          ))}
        </RadioGroup>,
        undefined,
      );
    }
    case 'multiselect': {
      const arr = Array.isArray(value) ? (value as (string | number)[]) : [];
      // Stored members the manifest no longer offers are named, checked, in
      // the same "no longer available" words as the select and radio arms.
      // Ticking a current option keeps them in the array (the next set is
      // built from the whole stored array, as before), and the server refuses
      // a write of this key while one is in it (`invalid_option`), so each
      // stays UNTICKABLE: unticking drops it, and once dropped it is gone
      // from the list, so it cannot be ticked back.
      const offered = new Set((spec.options ?? []).map((opt) => String(opt.value)));
      const retiredMembers = Array.from(new Set(arr.map(String))).filter(
        (v) => v !== '' && !offered.has(v),
      );
      return wrapper(
        <div role="group" aria-labelledby={labelId} className="grid grid-cols-2 gap-2">
          {retiredMembers.map((v) => (
            <label
              key={`retired-${v}`}
              className="flex items-center gap-2 text-sm text-muted-foreground"
              data-testid="settings-multiselect-retired"
            >
              <Checkbox
                checked
                disabled={disabled}
                onCheckedChange={(c) => {
                  if (c) return;
                  onChange(arr.map(String).filter((m) => m !== v));
                }}
              />
              {t('console.settingsView.selectValueRetired', {
                value: v,
                defaultValue: '{{value}} (no longer available)',
              })}
            </label>
          ))}
          {spec.options?.map((opt) => {
            const v = String(opt.value);
            const checked = arr.map(String).includes(v);
            return (
              <label key={v} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={(c) => {
                    const next = new Set(arr.map(String));
                    if (c) next.add(v); else next.delete(v);
                    onChange(Array.from(next));
                  }}
                />
                {renderOptionLabel(opt)}
              </label>
            );
          })}
        </div>,
        undefined,
      );
    }
    case 'slider':
      return wrapper(
        <div className="flex items-center gap-3">
          <Slider
            value={[Number(value ?? spec.min ?? 0)]}
            min={spec.min ?? 0}
            max={spec.max ?? 100}
            step={spec.step ?? sliderMovement(spec.min ?? 0, spec.max ?? 100)}
            disabled={disabled}
            onValueChange={(v) => onChange(v[0])}
            className="flex-1"
          />
          <span className="text-sm tabular-nums w-12 text-right">{String(value ?? spec.min ?? 0)}</span>
        </div>,
        undefined,
      );
    case 'color': {
      // objectstack#40330 — an unset colour draws an EMPTY swatch. A native
      // colour input cannot hold "no value", so it used to show `#000000`,
      // which read as "the colour is black" on a setting nobody saved. The
      // input still carries a value for its picker to open on; only its swatch
      // is hidden while the setting is unset (`data-unset`).
      const colour = typeof value === 'string' && value.trim() ? value : undefined;
      return wrapper(
        <div className="flex items-center gap-2">
          <Input
            id={id}
            type="color"
            value={pickerColorOf(colour)}
            disabled={disabled}
            onChange={(e) => onChange(pickedColorOver(colour, e.target.value))}
            data-unset={colour ? undefined : ''}
            className={cn(
              'w-16 h-9 p-1',
              !colour && '[&::-webkit-color-swatch]:invisible [&::-moz-color-swatch]:invisible',
            )}
          />
          <Input
            value={(value as string | undefined) ?? ''}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            aria-labelledby={labelId}
            className="flex-1 font-mono text-sm"
          />
        </div>,
      );
    }
    case 'json':
      return wrapper(
        <Textarea
          id={id}
          rows={spec.rows ?? 6}
          className="font-mono text-xs"
          value={typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />,
      );
    case 'map':
      // objectstack#31391 — keyed rows over the served `options`, one cell per
      // declared column. A group named by the row's label, so no `htmlFor`.
      return wrapper(
        <SettingsMapField
          spec={spec}
          value={value}
          onChange={onChange}
          disabled={disabled}
          labelId={labelId}
          optionLabel={renderOptionLabel}
          headerText={renderMapHeader}
          facts={props.mapFacts}
          errorAt={error ? errorAt : undefined}
        />,
        undefined,
      );
    default:
      return wrapper(
        <div className="text-sm text-muted-foreground">
          {t('console.settingsView.unsupportedSpecifierType', { type: spec.type })}
        </div>,
        undefined,
      );
  }
}
