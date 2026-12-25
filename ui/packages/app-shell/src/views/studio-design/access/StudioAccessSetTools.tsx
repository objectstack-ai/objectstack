// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a permission set's page in Studio's Access group offers that a
 * position's does not (objectstack#45242):
 *
 *  - Explain access, from the ⋯ menu;
 *  - on a read-only package, "New similar" from the same menu, with the reason
 *    beside it where the clone door would refuse this caller. The copy opens
 *    where the door says it landed, on this same page, with the strip that says
 *    what was copied;
 *  - the package's suggested audiences and this deployment's decision on each,
 *    drawn on a read-only package too: deciding one is no edit of the package;
 *  - the record rules as written: the condition and the check of every rule,
 *    the hand-written ones the simple form does not model included, linted and
 *    tried on a sample record;
 *  - the row condition of a field entry, in the same editor.
 *
 * Both edit the page's one buffer, and an expression with an error in it holds
 * the save, whichever tab wrote it. One still as the set was read is held on the
 * server's verdict alone.
 */

import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Copy, ShieldQuestion } from 'lucide-react';
import { DropdownMenuItem } from '@object-ui/components';
import { SuggestedBindingsPanel } from '../../../components/SuggestedBindingsPanel.js';
import { suggestedSetLabel } from '../../../components/suggestedSetLabel.js';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { AccessExplainPanel } from '../../metadata-admin/AccessExplainPanel.js';
import { lintCelPredicate } from '../../metadata-admin/celAuthoring.js';
import { CelPredicateField } from '../../metadata-admin/CelPredicateField.js';
import { DraftVerdictBodyContext, DraftVerdictContext, serverHoldAt, type ServerDiagnostics } from '../../metadata-admin/draftVerdict.js';
import { PermissionAdvancedFacets, rlsClauseFindingCount } from '../../metadata-admin/PermissionAdvancedFacets.js';
import { PermissionSetCloneDialog } from '../../metadata-admin/PermissionSetCloneDialog.js';
import { useWalledCatalogReadOnly } from '../../metadata-admin/catalog-scope.js';
import { t, tFormat, translateMetadataType } from '../../metadata-admin/i18n.js';
import { holdingOfRead, holdingPackage } from '../../metadata-admin/permission-set-holder.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import {
  fieldConditionOf,
  recordRulesOf,
  simpleRuleOf,
  withFieldCondition,
  type SetDefinition,
} from '../../setup/permission-sets/permissionSetsModel.js';
import { accessSuggestionStrings } from '../accessSuggestionStrings.js';
import {
  NewSimilarStripNotice,
  newSimilarOutcome,
  readNewSimilarArrival,
  type NewSimilarStrip,
} from '../permissionNewSimilar.js';
import { studioAccessSetPath } from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import { accessLabelOf } from './studioAccessModel.js';
import type { StudioAccessItem } from './useStudioAccessSets.js';

/** The ⋯ menu's items of a set's page, and what they open. */
export function useAccessSetMenu({
  packageId,
  name,
  offerNewSimilar,
}: {
  packageId: string;
  name: string;
  /** The package is read-only: its set is not changed here, a copy of it is. */
  offerNewSimilar: boolean;
}): { items: React.ReactNode; strip: React.ReactNode; dialogs: React.ReactNode } {
  const { locale } = useStudioAccessCopy();
  const client = useMetadataClient();
  const navigate = useNavigate();
  const location = useLocation();
  const canAuthor = useCanAuthorMetadata();
  const walled = useWalledCatalogReadOnly('permission');
  const [explaining, setExplaining] = React.useState(false);
  const [copying, setCopying] = React.useState<{ sourcePackage: string | undefined } | null>(null);
  const [strip, setStrip] = React.useState<NewSimilarStrip | null>(() => readNewSimilarArrival(location.state, packageId));
  const reasonId = React.useId();
  const blocked = walled
    ? tFormat('engine.catalog.readOnly.walled', locale, { type: translateMetadataType('permission', locale) })
    : canAuthor
      ? null
      : t('engine.edit.capabilityReadOnly', locale);

  // The clone door is told which package's set is copied only where the name alone does not say.
  async function openCopy() {
    setStrip(null);
    const items = await client.list<Record<string, unknown>>('permission', {}).catch(() => []);
    setCopying({ sourcePackage: holdingPackage(holdingOfRead(items, name, packageId) ?? undefined) });
  }

  const shownStrip = strip && (strip.kind !== 'landed' || strip.name === name) ? strip : null;
  return {
    items: (
      <>
        <DropdownMenuItem onSelect={() => setExplaining(true)} data-testid="studio-access-explain">
          <ShieldQuestion className="me-2 h-3.5 w-3.5" />
          {t('engine.studio.access.explain.open', locale)}
        </DropdownMenuItem>
        {offerNewSimilar && (
          <DropdownMenuItem
            disabled={blocked !== null}
            aria-describedby={blocked !== null ? reasonId : undefined}
            onSelect={() => void openCopy()}
            data-testid="studio-access-new-similar"
          >
            <Copy className="me-2 h-3.5 w-3.5" />
            {t('perm.clone.action', locale)}
          </DropdownMenuItem>
        )}
        {/* A disabled item takes no hover: its reason is text under it. */}
        {offerNewSimilar && blocked !== null && (
          <p
            id={reasonId}
            className="pb-1.5 pe-2 ps-8 text-xs leading-snug text-muted-foreground"
            data-testid="studio-access-new-similar-reason"
          >
            {blocked}
          </p>
        )}
      </>
    ),
    strip: shownStrip && <NewSimilarStripNotice strip={shownStrip} locale={locale} onDismiss={() => setStrip(null)} />,
    dialogs: (
      <>
        <AccessExplainPanel open={explaining} onOpenChange={setExplaining} packageId={packageId} />
        {copying && (
          <PermissionSetCloneDialog
            source={name}
            sourcePackage={copying.sourcePackage}
            locale={locale}
            onClose={() => setCopying(null)}
            onCloned={(copy) => {
              setCopying(null);
              const outcome = newSimilarOutcome(copy);
              if ('strip' in outcome) setStrip(outcome.strip);
              else if (copy.package) navigate(studioAccessSetPath(copy.package, copy.name), { state: outcome.open.state });
            }}
          />
        )}
      </>
    ),
  };
}

/** The package's suggested audiences, and what this deployment decided on each. */
export function AccessSuggestions({ packageId, sets }: { packageId: string; sets: readonly StudioAccessItem[] }): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  const labelled = sets.map((s) => ({ name: s.name, label: accessLabelOf(s) }));
  return (
    <SuggestedBindingsPanel
      packageId={packageId}
      strings={accessSuggestionStrings(locale, (s) => suggestedSetLabel(s, labelled), packageId)}
    />
  );
}

/** An expression the set holds. `path` is where the server's verdict names it. */
interface SetExpression {
  object: string | undefined;
  source: string;
  clause: 'using' | 'check';
  path?: string;
  /** Still as the set was read with: the server has judged it, and its verdict is the one that holds. */
  asRead: boolean;
}

type RuleParts = { object?: unknown; using?: unknown; check?: unknown };

/** Every expression of the set, whichever tab wrote it. Source can write any JSON, so each is read off with care. */
function expressionsOf(definition: SetDefinition, read: SetDefinition | null): SetExpression[] {
  const found: SetExpression[] = [];
  const add = (object: unknown, source: unknown, clause: 'using' | 'check', asRead: boolean, path?: string) => {
    if (typeof source !== 'string' || source.trim() === '') return;
    found.push({ object: typeof object === 'string' ? object : undefined, source, clause, path, asRead });
  };
  const rulesOf = (set: SetDefinition | null): readonly unknown[] =>
    Array.isArray(set?.rowLevelSecurity) ? set.rowLevelSecurity : [];
  rulesOf(definition).forEach((entry, i) => {
    const rule = (entry ?? {}) as RuleParts;
    const was = (rulesOf(read)[i] ?? {}) as RuleParts;
    for (const clause of ['using', 'check'] as const) {
      const asRead = rule.object === was.object && rule[clause] === was[clause];
      add(rule.object, rule[clause], clause, asRead, `rowLevelSecurity.${i}.${clause}`);
    }
  });
  for (const [key, entry] of Object.entries(definition.fields ?? {})) {
    const when = (entry as { when?: unknown } | null)?.when;
    add(key.split('.')[0], when, 'check', when === read?.fields?.[key]?.when);
  }
  return found;
}

const expressionKey = ({ object, source, clause }: SetExpression): string => JSON.stringify([object, clause, source]);

/**
 * Why the edited set may not be saved, and whether an expression in it is still
 * being judged. The buffer itself is judged, not the editors on screen: Source
 * writes the same expressions, and an editor lints only while it is mounted.
 * `definition` is `null` while there is nothing to save.
 */
export function useSaveHold(
  definition: SetDefinition | null,
  verdict: ServerDiagnostics | undefined,
  verdictBody: SetDefinition | null,
): { hold: string | null; judging: boolean } {
  const { locale } = useStudioAccessCopy();
  const readFieldNames = useFieldNamesReader();
  // Read once per object: a `record.<field>` the object does not have is an error, not a warning.
  const fieldNames = React.useRef(new Map<string, Promise<string[]>>());
  // An expression reads the same wherever it stands, so an answer is kept by the text it was given for.
  // One still as read is not linted: the server accepts spellings the lint refuses, and a stored one
  // of those is no reason to hold another edit.
  const [errorsOf, setErrorsOf] = React.useState<ReadonlyMap<string, number>>(new Map());
  const expressions = definition ? expressionsOf(definition, verdictBody) : [];
  const unjudged = JSON.stringify([...new Set(expressions.filter((e) => !e.asRead).map(expressionKey))].filter((key) => !errorsOf.has(key)));
  React.useEffect(() => {
    const keys = JSON.parse(unjudged) as string[];
    if (keys.length === 0) return undefined;
    let cancelled = false;
    const namesOf = (object: string | null): Promise<string[]> => {
      if (!object || object === '*') return Promise.resolve([]);
      const known = fieldNames.current.get(object) ?? readFieldNames(object);
      fieldNames.current.set(object, known);
      return known;
    };
    void Promise.all(
      keys.map(async (key) => {
        const [objectName, clause, source] = JSON.parse(key) as [string | null, 'using' | 'check', string];
        const fields = await namesOf(objectName);
        const issues = await lintCelPredicate(source, { objectName: objectName ?? undefined, fields, clause });
        return [key, issues.filter((issue) => issue.severity === 'error').length] as const;
      }),
    ).then((answers) => {
      if (!cancelled) setErrorsOf((prev) => new Map([...prev, ...answers]));
    });
    return () => {
      cancelled = true;
    };
  }, [unjudged, readFieldNames]);
  if (!definition) return { hold: null, judging: false };
  const errors = expressions.reduce(
    (n, e) => n + (e.asRead ? 0 : (errorsOf.get(expressionKey(e)) ?? 0)) + serverHoldAt(verdict, verdictBody ?? undefined, e.path, e.source).length,
    0,
  );
  return { hold: ruleHoldOf(definition, errors, locale), judging: unjudged !== '[]' };
}

/** Why the set may not be saved while an expression or a record rule is unfinished, as a sentence; `null` when it may. */
function ruleHoldOf(definition: SetDefinition, celErrors: number, locale: string): string | null {
  if (celErrors > 0) return t('perm.cel.saveBlocked', locale);
  const rules = Array.isArray(definition.rowLevelSecurity) ? definition.rowLevelSecurity : [];
  const unnamed = rules.some((rule) => {
    const name = (rule as { name?: unknown } | null)?.name;
    return !(typeof name === 'string' && name.trim() !== '');
  });
  if (unnamed) return t('perm.rls.nameNeeded', locale);
  return rlsClauseFindingCount(rules) > 0 ? t('perm.rls.clauseHeld', locale) : null;
}

/**
 * Reads an object's field names with the pending drafts laid over: one not published yet still lists
 * its fields. `id` is on every record and in no served field list, so it is added.
 */
function useFieldNamesReader(): (object: string) => Promise<string[]> {
  const client = useMetadataClient();
  return React.useCallback(
    async (object) => {
      const body = await client
        .withPreviewDrafts(true)
        .get<{ fields?: unknown }>('object', object)
        .catch(() => null);
      const fields = body?.fields;
      const names = Array.isArray(fields)
        ? fields.map((f: { name?: unknown }) => String(f?.name ?? ''))
        : fields && typeof fields === 'object'
          ? Object.keys(fields)
          : [];
      const listed = names.filter(Boolean);
      return [...new Set(listed.length > 0 ? ['id', ...listed] : listed)].sort((a, b) => a.localeCompare(b));
    },
    [client],
  );
}

/** The editor of one field entry's row condition. */
export function AccessFieldCondition({
  definition,
  object,
  field,
  onChange,
}: {
  definition: SetDefinition;
  object: string;
  field: string;
  onChange?: (next: SetDefinition) => void;
}): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  const readFieldNames = useFieldNamesReader();
  const [fieldNames, setFieldNames] = React.useState<string[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    void readFieldNames(object).then((names) => !cancelled && setFieldNames(names));
    return () => {
      cancelled = true;
    };
  }, [readFieldNames, object]);
  const text = fieldConditionOf(definition, object, field);
  return (
    <div data-testid="studio-access-field-condition">
      <CelPredicateField
        label={t('perm.field.when.label', locale)}
        value={text}
        disabled={!onChange}
        placeholder="status == 'draft'"
        objectName={object}
        fieldNames={fieldNames}
        clause="check"
        onChange={(when) => onChange?.(withFieldCondition(definition, object, field, when))}
        t={(key) => t(key, locale)}
      />
      <p className="mt-1 text-xs text-muted-foreground">{t('perm.field.when.tip', locale)}</p>
    </div>
  );
}

/** Every record rule as written: its condition, its check and a test run. */
export function AccessRuleExpressions({
  definition,
  verdict,
  verdictBody,
  onChange,
}: {
  definition: SetDefinition;
  /** The server's verdict on `verdictBody`, shown at the clause it names while that text stands. */
  verdict?: ServerDiagnostics;
  verdictBody: SetDefinition;
  onChange?: (next: SetDefinition) => void;
}): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  const loadObjectFields = useFieldNamesReader();
  // The facets write through an updater: it runs on the buffer as it stands.
  const latest = React.useRef(definition);
  React.useEffect(() => {
    latest.current = definition;
  });
  const say = React.useCallback((key: string) => t(key, locale), [locale]);
  const [startsOpen] = React.useState(() => recordRulesOf(definition).some((rule) => !simpleRuleOf(rule)));
  return (
    <details className="rounded-md border" open={startsOpen} data-testid="studio-access-rule-expressions">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{c('rules.expressions')}</summary>
      <DraftVerdictContext.Provider value={verdict}>
        <DraftVerdictBodyContext.Provider value={verdictBody}>
          <PermissionAdvancedFacets
            draft={definition as Record<string, unknown>}
            setDraft={(updater) => onChange?.(updater(latest.current) as SetDefinition)}
            writable={!!onChange}
            allSetNames={[]}
            loadObjectFields={loadObjectFields}
            t={say}
            only="rls"
            packageBound
          />
        </DraftVerdictBodyContext.Provider>
      </DraftVerdictContext.Provider>
    </details>
  );
}
