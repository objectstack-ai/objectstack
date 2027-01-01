/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';

// `TranslateFn` is imported rather than re-declared — `LocationField`,
// `FileField` and `ImageField` already pass `t as TranslateFn` through it, and
// a second spelling of the same one-line type is how two of them drift.
import { type TranslateFn } from './file-size-guard.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/**
 * ONE reading of "this box is showing text the browser cannot read", shared by
 * every `type="number"` widget in this package (objectui#6780).
 *
 * ## The defect this closes
 *
 * A `type="number"` box can DISPLAY one thing and hold another, with nothing
 * said. Measured on Chromium 141.0.7390.37 (Playwright 1.62.1), typing `1e`
 * into an empty number input:
 *
 * ```
 * .value            = ""            <- what every widget here reads
 * validity.badInput = true          <- what the browser actually thinks
 * pixels vs an untouched box: DIFFERENT   <- the box IS still showing `1e`
 * ```
 *
 * So the widget emitted `null`, `aria-invalid` stayed `"false"`, and no
 * diagnostic was drawn: objectui#6716's silent-refusal class, on a money field.
 *
 * ## Why `validity.badInput` and not a regex of our own
 *
 * It is the PLATFORM's own predicate — the browser stating, in its own words,
 * whether it can read the text — rather than a second renderer-side dialect of
 * "what a number is" (AGENTS.md #0.1).
 *
 * ⚠️ objectui#6765 recorded `badInput` as "the ONE signal happy-dom and Chromium
 * agree on". objectui#6780 measured that and NARROWED it, because the
 * difference decides which strings a unit test may drive: in Chromium
 * `badInput` is never true for a programmatic `.value` write (it reports that
 * the UA cannot read the USER's input), so on the only route a happy-dom test
 * has, the two engines agree on nothing. The agreement this guard rests on is
 * between happy-dom's programmatic verdict and Chromium's TYPED verdict, and it
 * holds for a measured subset — four strings agree on "bad", seven agree on
 * "fine", and eight disagree. The full matrix, and the lists the tests are
 * allowed to use, are in `__tests__/numberInputBrowserReadings.ts`.
 *
 * ⭐ And it is NOT objectui#6715's anchored guard wearing a different hat.
 * That one was measured to be a provable no-op here — it rejects only strings
 * this test environment fabricates. This one fires on keyboard-reachable
 * states, MEASURED in Chromium by typing each key by key into an empty box:
 *
 * ```
 * typed "1e"  "1e-"  "1e+"  "-"  "."  "+"  "-."  "e"  "5e"   -> badInput TRUE
 * typed "1."  "1e5"  "1.2.3"  "0x10"  "12abc"                -> badInput false
 * ```
 *
 * and never on anything the browser can actually emit: `12`, `1.23`, `010`,
 * `15`, `1`, `12.345` all read `badInput === false`.
 *
 * ## ⛔ What this deliberately does NOT do: change what is emitted
 *
 * objectui#6716's shape REFUSES (its `onChange` never fires and the prior value
 * stands). Here that would destroy the very text the diagnostic points at, so
 * these widgets keep emitting exactly what they emitted before and only stop
 * being silent about it. MEASURED, in both halves:
 *
 *  - Chromium: after typing `1e`, a script write of `.value` clears the raw
 *    display and flips `badInput` back to `false` — even writing `""`.
 *  - React 19.2.8's own `updateInput` (`react-dom/cjs/react-dom-client.
 *    development.js`) restores a number input with
 *    `if ((0 === value && "" === element.value) || element.value != value)
 *    element.value = "" + getToStringValue(value);`
 *
 * So for a box that already held `5`, refusing leaves `props.value` at `5`,
 * `element.value` at `""`, and React writes `"5"` back — wiping the `5e` the
 * user is looking at and the message is about. Emitting keeps `props.value` at
 * `""`, the write is skipped, and the raw text survives, which is what
 * objectui#6716 requires of a refusal ("keeps the refused text in the box, so
 * the message has something to point at").
 *
 * ⚠️ The text itself is NOT quotable. The browser displays it but never exposes
 * it — `.value` is `""` and there is no other channel — so unlike
 * objectui#6715's residue message this one cannot name what was typed. It
 * points at the box instead.
 */

/**
 * The one sentence, in objectui#6716's `Not saved: …` shape, read from the
 * package's locale channel (objectui#8148).
 *
 * objectui#6755 ruled that a widget's OWN refusal sentence goes through
 * `useFieldTranslation` + `FIELD_DEFAULTS`; `320374d2a` applied it to
 * `LocationField`'s residue arm. This was the FIFTH such sentence and the only
 * SHARED one — the four already keyed are each one widget's, while this literal
 * served `NumberField`, `CurrencyField`, `PercentField` and both of
 * `GeolocationField`'s boxes through {@link useBadInputRefusal}. Its sharpest
 * consequence: `GeolocationField` sits beside `LocationField`, whose refusals
 * are all keyed, so two adjacent coordinate widgets refused bad input in two
 * different languages on one form.
 *
 * ⭐ `example` stays a HOLE rather than being keyed per widget, and that is
 * what keeps the decimal numerals out of every pack. Five different values
 * reach this one sentence — `1234`, `1234.56`, `12.5`, `30.2741`, `120.1551` —
 * so a per-widget key would need five keys times ten packs, and each pack would
 * then hold a decimal numeral it could legitimately re-punctuate. A pack that
 * wrote `1234,56` would read as the `latitude, longitude` PAIR the adjacent
 * widget asks for; the hole is filled by the widget in ASCII and no pack ever
 * spells a digit.
 *
 * The English value is byte-identical to the literal it replaces, so English
 * and provider-less rendering are unchanged.
 */
export function badInputMessage(t: TranslateFn, example: string): string {
  return t('fields.number.badInput', { example });
}

/**
 * The widget's OWN refusal state, and the reader that fills it.
 *
 * Named `refusal`, never `error`: `error` is the published validation slot on
 * the widget contract (objectui#3222) with exactly one author, the form
 * renderer. This is the widget's own reading, which no host can produce — the
 * same two-name split `LocationField` uses (objectui#6716).
 *
 * `readBadInput` is called from BOTH arms, because neither alone sees every
 * route (MEASURED in Chromium):
 *
 *  - TYPED `1e` into an empty box fires 2 `input` events — the `e` keystroke
 *    moves `.value` from `"1"` to `""`, so React does deliver an `onChange`.
 *  - PASTED `1e` into an empty box fires 1 `input` event, but `.value` never
 *    leaves `""`; React's own input-value tracking suppresses the synthetic
 *    `onChange`, so the CHANGE arm never runs. Blur fires, and `badInput` is
 *    still `true` at blur time — which is the whole reason for the blur arm.
 *
 * Neither runs when Enter follows such an edit with the box still focused, so
 * each widget reads the box on `onInput` too, which React never suppresses.
 *
 * `value` is what the box is bound to. `report` is the host's `onInvalidInputChange`: the form refuses the submit
 * and writes the sentence under the field itself, so `notice`, the line and the
 * border the widget draws, is then `null`: every refused field of a form looks
 * the same. `refusal` still answers `aria-invalid`.
 */
export function useBadInputRefusal(
  example: string,
  value: unknown,
  report?: (message: string | null) => void,
) {
  const [refusal, setRefusal] = useState<string | null>(null);
  // objectui#8148 — the sentence is read here, at the ONE place that produces
  // it, and called with the other hooks so every widget of this class keeps
  // unconditional hook order across its readonly branch.
  const { t } = useFieldTranslation();
  const box = useRef<HTMLInputElement | null>(null);
  const readBadInput = useCallback(
    (target: HTMLInputElement | null | undefined): boolean => {
      box.current = target ?? null;
      const bad = target?.validity?.badInput === true;
      // Setting the same value is a React bail-out, so the good path costs no
      // extra render.
      setRefusal(bad ? badInputMessage(t as TranslateFn, example) : null);
      return bad;
    },
    // `t` is a VALUE dependency, not an identity one (AGENTS.md #10): a
    // language switch must change what this reader writes. Nothing keys off
    // `readBadInput`'s identity — the four widgets call it from event
    // handlers — so re-creating it costs nothing.
    [example, t],
  );
  // A number written from outside (a reset, an autofill) replaces the text with
  // no event of its own, and a box no longer drawn (the field turned read-only)
  // refuses nothing. The value that arrives with the refusal is the widget's own.
  const refusedOver = useRef<unknown>(undefined);
  useEffect(() => {
    refusedOver.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusal]);
  useEffect(() => {
    const shown = box.current;
    if (refusal === null || !shown) return;
    const rewritten = !Object.is(value, refusedOver.current) && shown.validity?.badInput !== true;
    if (rewritten || !shown.isConnected) setRefusal(null);
  });
  useReportRefusal(refusal, report);
  return { refusal, notice: report ? null : refusal, readBadInput };
}

/**
 * Tells the host's `onInvalidInputChange` each change of a widget's refusal,
 * and `null` when a refusing widget unmounts. `GeolocationField` calls it once
 * for its two boxes, which share one field of the form.
 */
export function useReportRefusal(refusal: string | null, report?: (message: string | null) => void): void {
  const latestReport = useRef(report);
  useEffect(() => {
    latestReport.current = report;
  });
  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (reported.current === refusal) return;
    reported.current = refusal;
    latestReport.current?.(refusal);
  }, [refusal]);
  useEffect(() => () => {
    if (reported.current === null) return;
    reported.current = null;
    latestReport.current?.(null);
  }, []);
}

/**
 * The drawn diagnostic — objectui#6716's exact markup, in one spelling so the
 * four widgets of this class cannot drift apart.
 */
export function BadInputMessage({ refusal }: { refusal: string | null }) {
  if (!refusal) return null;
  return <p className="text-xs text-red-500">{refusal}</p>;
}

/** The class that marks the refused control, in one spelling. */
export const BAD_INPUT_BORDER = 'border-red-500 focus-visible:ring-red-500';
