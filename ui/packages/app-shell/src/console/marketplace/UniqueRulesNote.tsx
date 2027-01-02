// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useContext } from 'react';
import { AlertTriangle } from 'lucide-react';
import { metadataText } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { readObjectsByName } from '../../hooks/useObjectPresence.js';
import { servedObjectLabel } from '../../hooks/servedObjectLabel.js';
import type { InstallAdvisories } from './FlowAddressesNote.js';

/** The door's rule id (`marketplace-install-unique-rules.ts`, `@objectstack/cloud-connection`). */
const RULE = 'unique-rule-not-in-force';

/** The rule's `path`, as the door writes it: a field, or the object's declared indexes. */
const PATH = /^objects\.([^.]+)\.(?:fields\.(.+)|indexes)$/;

/**
 * What puts the rule in force once the records are corrected, which depends on
 * how the package came in: a managed install is installed again and an imported
 * file is imported again, both of which build the index; a copy refuses a second
 * install, and its object is saved in App Studio instead.
 */
export type UniqueRuleRemedy = 'reinstall' | 'importAgain' | 'saveCopy';

interface UnenforcedRule {
  object: string;
  /** Absent for a rule over several fields together. */
  field?: string;
}

function unenforcedRulesOf(advisories: InstallAdvisories | undefined): UnenforcedRule[] {
  return (Array.isArray(advisories) ? advisories : []).flatMap((a) => {
    const at = a?.rule === RULE && typeof a.path === 'string' ? PATH.exec(a.path) : null;
    return at ? [{ object: at[1], ...(at[2] ? { field: at[2] } : {}) }] : [];
  });
}

/**
 * The unique rules an install left off because the records here already repeat
 * a value (objectstack#47640): each by its object and field, that repeated
 * values are still accepted, and what to do. Read from the install answer's
 * `advisories`; every other rule is another reader's. The server's own sentence
 * is English and names a command, so it is not drawn. A caution inside the
 * install result, because the install succeeded. Nothing when there is none.
 *
 * Its strings are the lazy `marketplace` namespace's: a page outside the
 * marketplace route draws it only once that namespace is ready.
 */
export function UniqueRulesNote({ advisories, remedy }: { advisories: InstallAdvisories | undefined; remedy: UniqueRuleRemedy }) {
  const rules = unenforcedRulesOf(advisories);
  return rules.length > 0 ? <UnenforcedRules rules={rules} remedy={remedy} /> : null;
}

/** Whether {@link UniqueRulesNote} draws anything for `advisories`. */
export function hasUnenforcedUniqueRules(advisories: InstallAdvisories | undefined): boolean {
  return unenforcedRulesOf(advisories).length > 0;
}

function UnenforcedRules({ rules, remedy }: { rules: readonly UnenforcedRule[]; remedy: UniqueRuleRemedy }) {
  const { t, language } = useObjectTranslation();
  const { objectLabel, fieldLabel } = useObjectLabel();
  const metadata = useContext(MetadataCtx);
  const served = metadata ? readObjectsByName(metadata, rules.map((rule) => rule.object)) : [];
  const k = 'marketplace.install.uniqueRules';
  // Labels as the server serves them; a machine name only where nothing names it.
  const lines = rules.map(({ object, field }) => {
    const def = served.find((o) => (o as { name?: unknown } | null)?.name === object) as { label?: unknown; fields?: Record<string, { label?: unknown }> } | undefined;
    const name = servedObjectLabel({ name: object, label: def?.label }, language, objectLabel) || object;
    if (field === undefined) return t(`${k}.together`, { object: name });
    return `${name} › ${metadataText(def?.fields?.[field]?.label, language) ?? fieldLabel(object, field, field)}`;
  });
  return (
    <div
      role="alert"
      data-testid="unique-rules-not-in-force"
      className="mt-2 flex items-start gap-2 whitespace-normal rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-subtle-foreground"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p>{t(`${k}.title`)}</p>
        <ul className="list-disc space-y-1 ps-5">
          {[...new Set(lines)].map((line) => <li key={line} className="break-words">{line}</li>)}
        </ul>
        <p>{t(`${k}.${remedy}`)}</p>
      </div>
    </div>
  );
}
