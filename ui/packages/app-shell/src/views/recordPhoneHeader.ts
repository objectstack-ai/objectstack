/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record header on a phone (objectstack#27058, Target 4): the name and
 * the object chip, then a subtitle line from the record's first two declared
 * text highlights (「Atlas Construction · Director of Sales」). The default
 * page draws no highlight strip, so `highlightFields` below (the remaining
 * highlights, at most four) has no reader there; the fields are in their
 * groups. An authored page draws its own header. An object that declares no
 * highlights has no subtitle here either, as on any width: nothing is
 * guessed (objectstack#28868).
 */

import * as React from 'react';
import { declaresUnitCode, withObjectUnitCode, type UnitBearingField } from '@object-ui/core';
import { UnitCodeText } from '@object-ui/fields';

/** The highlights after the subtitle's, at most; the default page draws no strip, so nothing reads them there. */
export const PHONE_HIGHLIGHTS_MAX = 4;

/** The declared text highlights the subtitle reads, at most. */
const PHONE_SUBTITLE_FIELDS = 2;

/** A field's definition, from either form of an object's `fields`, a unit code field when a quantity points at it. */
function fieldDefOf(def: unknown, name: string): UnitBearingField | undefined {
  const fields = (def as { fields?: unknown } | null | undefined)?.fields;
  const field = Array.isArray(fields)
    ? fields.find((f) => (f as { name?: unknown } | null)?.name === name)
    : (fields as Record<string, unknown> | undefined)?.[name];
  return withObjectUnitCode((field ?? undefined) as UnitBearingField | undefined, name, fields);
}

export interface PhoneRecordHeader {
  /**
   * The subtitle line, `''` when the declared text highlights hold no value.
   * Text, or a node when one of them is a unit code, which reads by its unit's
   * name.
   */
  subtitle: React.ReactNode;
  /** The strip's fields, after the subtitle's, at most {@link PHONE_HIGHLIGHTS_MAX}. */
  highlightFields: string[];
}

/**
 * The phone header of a default record page.
 *
 * `declared` is the object's declared `highlightFields`, the record's title
 * field already dropped (`undefined` when it declares none: there is then no
 * strip and no subtitle, as on any width). The subtitle reads the
 * values the reader may see (`record` is the row the page reads), so a field
 * the server masked adds nothing; the separator joins only the values that
 * are there.
 */
export function phoneRecordHeader(
  def: unknown,
  declared: readonly string[] | undefined,
  record: Record<string, unknown> | null | undefined,
): PhoneRecordHeader {
  const subtitleFields = (declared ?? [])
    .filter((name) => fieldDefOf(def, name)?.type === 'text')
    .slice(0, PHONE_SUBTITLE_FIELDS);
  const parts = subtitleFields.flatMap((name) => {
    const value = record?.[name];
    if (typeof value !== 'string' || value.trim() === '') return [];
    const field = fieldDefOf(def, name);
    return [declaresUnitCode(field) ? React.createElement(UnitCodeText, { value, field: field as never, record }) : value.trim()];
  });
  const subtitle = parts.every((part) => typeof part === 'string')
    ? parts.join(' · ')
    : React.createElement(React.Fragment, null, ...parts.flatMap((part, i) => (i > 0 ? [' · ', part] : [part])));
  const strip = declared ?? [];
  return {
    subtitle,
    highlightFields: strip.filter((name) => !subtitleFields.includes(name)).slice(0, PHONE_HIGHLIGHTS_MAX),
  };
}
