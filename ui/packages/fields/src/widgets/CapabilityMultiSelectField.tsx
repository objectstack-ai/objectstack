import React from 'react';
import { Badge, EmptyValue, cn } from '@object-ui/components';
import { MetadataCtx } from '@object-ui/react';
import { useCapabilityWordsNamespace } from '@object-ui/i18n/namespaces/capability-words';
import { FieldWidgetComponentProps } from './types.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/**
 * CapabilityMultiSelectField — structured picker for a permission set's
 * `system_permissions` (ADR-0056 / epic #2398, phase P2).
 *
 * The value is a **JSON-serialized array of capability names** (e.g.
 * `["setup.access","studio.access"]`) — the matrix editor hands the set's
 * `systemPermissions` over in that shape. Editing that as raw JSON is the
 * anti-pattern ADR-0056 removes. This widget renders the same value as a
 * multi-select over the capability registry — grouped by scope, labelled, with
 * the capability description on hover — while round-tripping the stored value
 * **byte-for-byte** as a JSON string of names.
 *
 * ## The options are the registry, and only the registry (objectui#7611)
 *
 * ADR-0131 D3 gives capabilities one home, the environment registry, and D7
 * says a picker LISTS that registry. The registry is `GET /api/v1/meta/capability`:
 * the platform's curated capabilities (objectstack registers
 * `PLATFORM_CAPABILITIES` as `capability` items at boot) beside every
 * package-declared one. It is read through the console's metadata store
 * (`MetadataCtx` `ensureType`), the reader `RecipientPickerField` uses for the
 * `position` registry, so the list is fetched once per session and shared with
 * every other registry consumer.
 *
 * The picker read `sys_capability` rows until then. Nothing writes such a row
 * any more, so on a fresh database it offered only the set's own selections.
 * ⛔ There is no second source merged in: no `sys_capability` read, and no
 * data-source fallback when the store is absent. The one union kept is with
 * the set's own selections (see `byName`), so a granted name the registry
 * does not serve is still shown and never dropped.
 *
 * ## Not a registry field widget (objectui#3308)
 *
 * This is a plain component, imported directly by its host — Studio's
 * `PermissionMatrixEditor` (`packages/app-shell`), which is where ADR-0056 P2
 * put the capability editor. It is deliberately NOT reachable through the field
 * registry, and `widget: 'capability-multiselect'` is a **retired** hint: the
 * key only ever existed on the docs-site-only `registerFields()` path, nothing
 * ever stamped the hint, and it was removed under ADR-0049
 * enforce-or-remove. Do not re-register it without re-deciding ADR-0056 P2 —
 * a field carrying that hint now degrades to its declared `type` renderer,
 * which is the defined behavior for an unregistered widget.
 */

/**
 * The metadata type whose items are the options. A capability declaration
 * carries `name`, `label`, `description` and `scope` (`@objectstack/spec`'s
 * `CapabilityDeclarationSchema`), which is all this picker reads.
 */
const CAPABILITY_REGISTRY_TYPE = 'capability';

interface Capability {
  name: string;
  label?: string;
  description?: string;
  scope?: string;
}

/**
 * Parse the stored value into the selected capability-name list. The canonical
 * storage is a JSON-string array; we also tolerate an already-parsed array (in
 * case a caller hands us the parsed value) and a bare comma-separated string
 * (legacy/hand-authored) so no selection is silently dropped.
 */
export function parseCapabilityNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean);
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return [];
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v)).filter(Boolean);
      // A JSON scalar (unexpected) — treat as a single name.
      return [String(parsed)].filter(Boolean);
    } catch {
      // Not JSON — fall back to comma-splitting so legacy values survive.
      return s.split(',').map((x) => x.trim()).filter(Boolean);
    }
  }
  return [];
}

/**
 * Scope → group header order (platform powers first). The visible header is
 * localized via `capability.group.<scope>` (objectui#2600 B5) — the capability
 * *labels themselves* still come from the capability registry, whose
 * per-locale localization is tracked separately (framework).
 */
const SCOPE_ORDER = ['platform', 'org', 'other'] as const;

/**
 * objectui#2600 B5 — the curated platform capabilities whose labels this picker
 * localizes client-side via `capability.label.<name>`; package- and
 * admin-authored capabilities keep the label their registry declaration carries.
 *
 * ## This IS `@objectstack/spec/security`'s `PLATFORM_CAPABILITIES`, and the
 * ## equality is CHECKED rather than claimed (objectui#6285)
 *
 * The names below are the spec's, with the dot spellings written as underscores
 * (see the transform note under the declaration). It used to say that in prose
 * and nothing held it: the spec grew `manage_sharing`, this list did not follow,
 * and that capability fell through to the English label the capability
 * registry serves — untranslated in all ten packs, beside seven siblings that
 * localize, with every gate green.
 *
 * What holds it now is `CapabilityMultiSelectField.specParity-6285.test.tsx`,
 * which imports `PLATFORM_CAPABILITIES` and fails on ANY difference in either
 * direction — a member the spec added and this list lacks, or one this list
 * keeps after the spec dropped it. A spec bump that moves the vocabulary turns
 * CI red here before it can reach a screen.
 *
 * ## Why a repo-local list rather than a runtime derivation
 *
 * `new Set(PLATFORM_CAPABILITIES.map(…))` was built and measured (objectui#6285,
 * and the branch history carries the numbers). It costs nothing in bundle terms
 * — +0.3 KB gzipped on the console's eager closure, because the console's graph
 * already reaches those modules — so bundle size is NOT the reason, and the
 * `useTenancyPosture.ts` precedent's reason does not apply here.
 *
 * The reason is instrument coverage. `scripts/check-i18n-call-site-keys.mjs`
 * reads this declaration as the `capability.label.` family's vocabulary and
 * expands it into exact `en` key checks; its reader parses source and needs a
 * literal `new Set([…])`, so a computed initialiser is `unreadable-vocabulary`
 * and the family would have to fall back to `enumerable: false`, dropping the
 * gate from 18 vocabularies / 113 exactly-checked members to 17 / 105. The gate
 * documents one bridge for a vocabulary living in a dependency — "a repo-local
 * exhaustive `Record<Union, …>` this reader can read" — and it is unavailable:
 * `PlatformCapability.name` is typed `string`, so the spec publishes no union to
 * key a `Record` by.
 *
 * And the benefit a derivation would have bought is not real. A capability the
 * spec adds cannot "arrive automatically": its `capability.label.*` key still
 * has to be authored by a human in ten packs, or it renders the registry English
 * (this card's exact defect) or a raw key. `manage_sharing` is the proof — it
 * had no key anywhere. Deriving does not remove the human step; it only chooses
 * which instrument reports it. So the shape that keeps BOTH instruments — this
 * list read by the gate, and the parity test read by CI — wins on the only axis
 * that separates them.
 *
 * ⛔ Do not hand-edit this list to match a new spec release without also
 * authoring `capability.label.<name>` in all ten packs and in
 * `useFieldTranslation.ts`; the parity test fails on the first, and
 * `all-locales-key-parity.test.ts` on the second.
 */
const CURATED_CAPABILITY_LABELS = new Set([
  'manage_users',
  'manage_org_users',
  'manage_metadata',
  // `manage_org_presentation` left `PLATFORM_CAPABILITIES` in `@objectstack/spec` 18
  // (objectstack#15206 stage S3), so a grant of it admits nothing (objectui#12030).
  'manage_platform_settings',
  // The spec spells these three with a dot (`setup.access`, `setup.write`,
  // `studio.access`). `labelFor` normalises dots to underscores before building
  // the key, so membership is written in the key's alphabet, not the spec's.
  // The parity test applies the same transform and would fail if either side
  // stopped agreeing.
  'setup_access',
  'setup_write',
  'studio_access',
  'manage_sharing',
  // `@objectstack/spec` 17.7.0 added it to `PLATFORM_CAPABILITIES` (objectui#11717).
  'view_all_audit_log',
  // `@objectstack/spec` 18 added it to `PLATFORM_CAPABILITIES` (objectui#12030).
  'manage_mailboxes',
  // ADR-0143 D5: the organization-scoped connector connection capability.
  'manage_connector_connections',
  // ADR-0161 K4: asked beside `manage_metadata` to author a knowledge source.
  'manage_knowledge_sources',
]);

/** The translate function {@link capabilityLabelOf} asks: `useFieldTranslation`'s `t`. */
export type CapabilityLabelTranslate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The label a capability is shown by, wherever it is shown (objectstack#41608):
 * this picker, the permission-set editor's system-functions tab and the position
 * page's capability list. A
 * curated platform capability reads `capability.label.<name>` from the locale
 * pack; a package- or admin-declared one keeps the label the registry serves,
 * which is the reader's language when its app translates it (objectstack#47663),
 * and a name the registry does not serve reads as itself.
 *
 * One resolver, so the three surfaces cannot disagree on what a capability is
 * called; ⛔ never restate the key-building or the curated set at a call site.
 */
export function capabilityLabelOf(
  t: CapabilityLabelTranslate,
  name: string,
  registryLabel?: string,
): string {
  const fallback = registryLabel || name;
  const norm = name.replace(/\./g, '_');
  if (!CURATED_CAPABILITY_LABELS.has(norm)) return fallback;
  // objectui#6285 — the membership is open-ended: a capability the spec adds
  // joins this set the moment the pin is bumped, which is the point, but its
  // `capability.label.*` key still has to be authored by a human in every pack.
  // `defaultValue` makes that window degrade to the registry's English label
  // instead of rendering a raw i18n key at the user, which would be strictly
  // worse. It is a fallback of last resort, not the mechanism: the spec-parity
  // test fails in CI on the same event, and the per-pack pin (objectstack#41608)
  // on a pack that lacks the translation, so the window should never reach a
  // screen.
  return t(`capability.label.${norm}`, { defaultValue: fallback });
}

/**
 * {@link capabilityLabelOf} bound to the field-widget translation, for a host
 * outside this package (Setup's permission-set and position pages). With no
 * I18nProvider mounted it answers the English defaults, as this picker does.
 */
export function useCapabilityLabel(): (name: string, registryLabel?: string) => string {
  const { t } = useFieldTranslation();
  return React.useCallback(
    (name: string, registryLabel?: string) => capabilityLabelOf(t, name, registryLabel),
    [t],
  );
}

/**
 * What a capability permits, as it is shown under or beside its label
 * (objectstack#41608): the permission-set editor's system-functions tab and this
 * picker's hover text. A curated platform capability reads
 * `capability.description.<name>` from the locale's `capability-words`
 * catalogue; any other keeps the description its registry declaration carries,
 * or none.
 *
 * That catalogue is fetched, not in the page's pack (objectstack#46053): `t`
 * answers the registry's English until it has landed. A component that calls
 * this asks for it with `useCapabilityWordsNamespace()`, whose answer also
 * draws the component again once it has.
 *
 * Same membership and key alphabet as {@link capabilityLabelOf}; ⛔ never
 * restate either at a call site.
 */
export function capabilityDescriptionOf(
  t: CapabilityLabelTranslate,
  name: string,
  registryDescription?: string,
): string | undefined {
  const norm = name.replace(/\./g, '_');
  if (!CURATED_CAPABILITY_LABELS.has(norm)) return registryDescription;
  // Provider-less (no pack mounted), the registry's English stands in, as it does
  // for the label; a curated name the registry did not serve has nothing to show
  // (the translate function answers the bare key then).
  const text = t(`capability.description.${norm}`, { defaultValue: registryDescription });
  return text === `capability.description.${norm}` ? registryDescription : text;
}

/**
 * {@link capabilityDescriptionOf} bound to the field-widget translation, as
 * {@link useCapabilityLabel} is. It asks for the catalogue itself; a host that
 * must not show the registry's English meanwhile waits on the same namespace.
 */
export function useCapabilityDescription(): (name: string, registryDescription?: string) => string | undefined {
  useCapabilityWordsNamespace();
  const { t } = useFieldTranslation();
  return React.useCallback(
    (name: string, registryDescription?: string) => capabilityDescriptionOf(t, name, registryDescription),
    [t],
  );
}

export function CapabilityMultiSelectField({
  value,
  onChange,
  readonly,
  className,
  ...props
}: FieldWidgetComponentProps<string | string[]>) {
  // The hover text's words. Nothing here waits for them.
  useCapabilityWordsNamespace();
  const { t } = useFieldTranslation();
  const disabled = props.disabled;

  const [caps, setCaps] = React.useState<Capability[] | null>(null);

  const selected = React.useMemo(() => parseCapabilityNames(value), [value]);

  // The registry read (objectui#7611): the `capability` items of the console's
  // metadata store. Read raw rather than through `useMetadata()`, whose
  // no-provider fallback answers every type with `[]` — the same reading
  // `RecipientPickerField` takes. Without a store there is no registry reader,
  // so the options are the set's own selections and nothing loads.
  //
  // Keyed on whether a store is mounted, never on the store: its context value
  // is rebuilt whenever any type it caches settles, and AGENTS.md #10 forbids
  // an effect that keys on that identity, so the store is read through a ref.
  const metadataStore = React.useContext(MetadataCtx);
  const metadataStoreRef = React.useRef(metadataStore);
  metadataStoreRef.current = metadataStore;
  const hasMetadataStore = metadataStore !== null;
  React.useEffect(() => {
    const store = metadataStoreRef.current;
    if (!store) {
      setCaps([]);
      return;
    }
    let cancelled = false;
    store
      .ensureType(CAPABILITY_REGISTRY_TYPE)
      .then((items) => {
        if (cancelled) return;
        const list: Capability[] = [];
        for (const it of Array.isArray(items) ? items : []) {
          if (typeof it?.name !== 'string' || !it.name) continue;
          list.push({
            name: it.name,
            label: typeof it.label === 'string' ? it.label : undefined,
            description: typeof it.description === 'string' ? it.description : undefined,
            scope: typeof it.scope === 'string' ? it.scope : undefined,
          });
        }
        setCaps(list);
      })
      .catch(() => {
        if (!cancelled) setCaps([]);
      });
    return () => {
      cancelled = true;
    };
  }, [hasMetadataStore]);

  // Emit as a JSON string so the value round-trips byte-equivalent to the
  // `system_permissions` textarea's `JSON.stringify(string[])` storage.
  const emit = React.useCallback(
    (names: string[]) => onChange(JSON.stringify(names) as any),
    [onChange],
  );

  // Union of the registry and any *selected* names it does not serve (unknown,
  // legacy, or declared by a package no longer installed), so no current grant
  // is hidden or dropped. Unknown names land in the "other" group.
  const byName = React.useMemo(() => {
    const map = new Map<string, Capability>();
    for (const c of caps ?? []) if (c?.name) map.set(c.name, c);
    for (const n of selected) if (!map.has(n)) map.set(n, { name: n, label: n, scope: 'other' });
    return map;
  }, [caps, selected]);

  // Curated platform caps get a localized label (objectui#2600 B5); everything
  // else keeps the registry-served label.
  const labelFor = (name: string) => capabilityLabelOf(t, name, byName.get(name)?.label);
  const descriptionFor = (name: string) => capabilityDescriptionOf(t, name, byName.get(name)?.description);

  // Group options by scope for the editable grid. Computed BEFORE the readonly
  // early-return so the hook order stays stable regardless of `readonly`.
  const groups = React.useMemo(() => {
    const buckets = new Map<string, Capability[]>();
    for (const c of byName.values()) {
      const key = (SCOPE_ORDER as readonly string[]).includes(c.scope as string)
        ? (c.scope as string)
        : 'other';
      const list = buckets.get(key) ?? [];
      list.push(c);
      buckets.set(key, list);
    }
    return SCOPE_ORDER.filter((s) => buckets.has(s)).map((s) => ({
      scope: s,
      label: t(`capability.group.${s}`),
      items: (buckets.get(s) ?? []).sort((a, b) =>
        (a.label || a.name).localeCompare(b.label || b.name),
      ),
    }));
  }, [byName, t]);

  if (readonly) {
    if (selected.length === 0) return <EmptyValue />;
    return (
      <div className="flex flex-wrap gap-1">
        {selected.map((name) => (
          <Badge key={name} variant="outline" title={descriptionFor(name)}>
            {labelFor(name)}
          </Badge>
        ))}
      </div>
    );
  }

  const toggle = (name: string) => {
    const next = selected.includes(name)
      ? selected.filter((x) => x !== name)
      : [...selected, name];
    emit(next);
  };

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {caps === null && groups.length === 0 && (
        <span className="text-sm text-muted-foreground">
          {t('fields.capabilitiesLoading', { defaultValue: 'Loading capabilities…' })}
        </span>
      )}
      {groups.map((group) => (
        <div key={group.scope} className="flex flex-col gap-1.5">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {group.label}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {group.items.map((cap) => {
              const active = selected.includes(cap.name);
              return (
                <button
                  type="button"
                  key={cap.name}
                  onClick={() => toggle(cap.name)}
                  disabled={disabled}
                  aria-pressed={active}
                  title={descriptionFor(cap.name) || undefined}
                  className={cn(
                    'rounded-full border px-3 py-1 text-sm transition-colors disabled:opacity-50',
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input bg-background text-foreground hover:bg-accent',
                  )}
                >
                  {labelFor(cap.name)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export default CapabilityMultiSelectField;
