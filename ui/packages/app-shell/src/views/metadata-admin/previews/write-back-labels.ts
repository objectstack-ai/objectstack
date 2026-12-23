// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The display labels of an agent's write-back object and fields, and how the
 * Background and Test run tabs name them in a sentence (#43142, #43295).
 *
 * One read of the one object gives both. It is the draft-overlaid read every
 * Studio picker makes (`useObjectFields`), so an object that has never been
 * published still reads by its label. Which label the reader sees is decided by
 * `@object-ui/i18n`'s resolver, the one the grids and forms use: a translation
 * for the reader's language wins over the label the definition carries, and the
 * API name is used when neither exists or the read failed.
 */

import * as React from 'react';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { t as tr } from '../i18n.js';
import { isZhLocale } from '../schema-field-label.js';
import { useMetadataClient } from '../useMetadata.js';
import { quotedFieldList, writeBackFieldNames, type AgentWriteBack } from './agent-write-back-fields.js';
import { readFields } from './object-fields-io.js';

/** Labels to show; each one falls back to the API name. */
export interface WriteBackLabels {
  /** The object is still being read: what is here now may be an API name. */
  loading: boolean;
  /** `''` when the page knows no write-back target. */
  object: string;
  /** In the definition's order; empty when the page knows no write-back target. */
  fields: readonly string[];
  /**
   * The label of one field of `object`, by its API name. A run record names the
   * object and fields it wrote, which the form may name no longer: the label is
   * the one the object that was read carries, so a field that object does not
   * hold, or a field of another object, falls back to its API name.
   */
  fieldLabel(object: string, field: string): string;
}

/** The labels the object's definition carries. */
interface DefinedLabels {
  /** The object that was asked for: an answer for another one is not used. */
  name: string;
  object?: string;
  fields: ReadonlyMap<string, string>;
}

const NO_FIELDS: ReadonlyMap<string, string> = new Map();

const labelOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

/** Read the labels off a served object definition; anything unreadable has none. */
function definedLabels(name: string, served: unknown): DefinedLabels {
  if (!served || typeof served !== 'object') return { name, fields: NO_FIELDS };
  const { label, fields } = served as { label?: unknown; fields?: unknown };
  const byName = new Map<string, string>();
  for (const { name: field, def } of readFields(fields).entries) {
    const own = labelOf(def.label);
    if (own) byName.set(field, own);
  }
  return { name, object: labelOf(label), fields: byName };
}

/** The labels of `writeBack`'s object and fields, in the reader's language. */
export function useWriteBackLabels(writeBack: AgentWriteBack | undefined): WriteBackLabels {
  const { objectLabel, fieldLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  const client = useMetadataClient();
  // The read follows the object and the language, never the client's identity.
  const clientRef = React.useRef(client);
  React.useEffect(() => {
    clientRef.current = client;
  });
  const objectName = writeBack?.object ?? '';
  const [defined, setDefined] = React.useState<DefinedLabels | null>(null);

  React.useEffect(() => {
    if (!objectName) return;
    let alive = true;
    // The host may answer the labels already translated, so a language switch reads again; the last answer
    // stays on screen until then.
    clientRef.current
      .withPreviewDrafts(true)
      .get<unknown>('object', objectName)
      .then(
        (served) => alive && setDefined(definedLabels(objectName, served)),
        () => alive && setDefined({ name: objectName, fields: NO_FIELDS }),
      );
    return () => {
      alive = false;
    };
  }, [objectName, language]);

  const own = defined?.name === objectName ? defined : null;
  const labelOfField = (object: string, field: string) =>
    fieldLabel(object, field, (object === objectName ? own?.fields.get(field) : undefined) ?? field);
  if (!writeBack || !objectName) return { loading: false, object: '', fields: [], fieldLabel: labelOfField };
  return {
    loading: !own,
    object: objectLabel({ name: objectName, label: own?.object ?? objectName }),
    fields: writeBackFieldNames(writeBack)
      .filter(Boolean)
      .map((field) => labelOfField(objectName, field)),
    fieldLabel: labelOfField,
  };
}

/** The write-back target as a sentence names it. */
export interface WriteBackNames {
  /** The object: 「工单」 in a Chinese UI, the bare label elsewhere. */
  object: string;
  /** Every field, quoted: “AI Summary”, “Category” (「AI 摘要」「分类」 in a Chinese UI). */
  fields: string;
  /** Whether `fields` names more than one. */
  several: boolean;
}

/**
 * How the two tabs' and the bind dialog's sentences name the target. The quote
 * marks come with the names, so the copy never wraps an empty one: a target the
 * page does not know is named by a plain noun.
 */
export function writeBackNames({ object, fields }: Pick<WriteBackLabels, 'object' | 'fields'>, locale?: string): WriteBackNames {
  return {
    object: !object
      ? tr('engine.agentBackground.unknownObject', locale)
      : isZhLocale(locale)
        ? `「${object}」`
        : object,
    fields: fields.length > 0 ? quotedFieldList(fields, locale) : tr('engine.agentBackground.unknownField', locale),
    several: fields.length > 1,
  };
}
