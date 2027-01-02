/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the browser itself refuses in a drawn control, said by the form.
 *
 * The record form is `noValidate`: the browser's own bubble names one control
 * at a time and stops the submit before any rule of the form has run. The
 * constraint attributes stay on the controls (a number box's spinner and
 * keyboard read them), so the verdict is still the browser's, read here and
 * written under the field with every other message.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;

type NativeControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface NativeRefusalContext {
  t: Translate;
  /** The field's label, for the messages that name it. */
  field: string;
  /**
   * The decimal places the field declares and the server refuses past, or
   * `undefined`. The browser alone cannot judge them: it counts steps from the
   * `value` attribute, which React moves to the typed text on blur.
   */
  scale?: number;
  /** The field still holds its stored value, which the save leaves out. */
  unchanged: boolean;
}

/** Decimal places of a number, from its canonical text (`1e-7` has seven). */
function decimalPlaces(n: number): number {
  const [mantissa, exponent = '0'] = String(n).split('e');
  return Math.max(0, (mantissa.split('.')[1]?.length ?? 0) - Number(exponent));
}

/**
 * The decimal places a widget writes on its box as `data-decimal-places`: an
 * amount's are its currency's, which the widget resolves and the field does not
 * declare (objectstack#47742).
 */
function placesOfBox(control: HTMLInputElement): number | undefined {
  const places = control.dataset.decimalPlaces;
  return places === undefined ? undefined : Number(places);
}

/** `n` at the precision a double holds, without its binary residue. */
const tidy = (n: number): number => Number(n.toPrecision(12));

function decimalsMessage(places: number, { t, field }: NativeRefusalContext): string {
  return places === 0
    ? t('validation.wholeNumber', { field })
    : t('validation.decimalPlaces', { field, places });
}

function numberRefusal(control: HTMLInputElement, context: NativeRefusalContext): string | null {
  const value = Number(control.value);
  if (control.value === '' || !Number.isFinite(value)) return null;
  const { t, field } = context;
  const scale = placesOfBox(control) ?? context.scale;
  if (scale !== undefined && decimalPlaces(value) > scale) return decimalsMessage(scale, context);

  const step = Number(control.step);
  if (!control.validity.stepMismatch || !(step > 0)) return null;
  // Counted from `min`, never from the `value` attribute: a box that opened on
  // 1.5 at step 1 takes 2.
  const base = control.min === '' ? 0 : Number(control.min);
  const nearest = tidy(base + Math.round((value - base) / step) * step);
  if (nearest === tidy(value)) return null;
  const places = decimalPlaces(step);
  return step === Number(`1e-${places}`) && decimalPlaces(base) <= places
    ? decimalsMessage(places, context)
    : t('validation.step', { field, value: control.value, nearest });
}

function controlRefusal(control: NativeControl, context: NativeRefusalContext): string | null {
  const { validity } = control;
  const { t, field } = context;
  const input = control instanceof HTMLInputElement ? control : null;
  if (validity.badInput) {
    return input?.type === 'number'
      ? t('fields.number.badInput', { example: input.step === '1' ? '12' : '12.5' })
      : t('validation.pattern', { field });
  }
  // Before `unchanged`: a widget sets it for text it refused and never wrote.
  if (validity.customError) return control.validationMessage;
  if (context.unchanged) return null;
  if (input?.type === 'number') {
    const refusal = numberRefusal(input, context);
    if (refusal) return refusal;
  } else if (validity.stepMismatch) {
    return t('validation.pattern', { field });
  }
  if (validity.typeMismatch) return t(input?.type === 'url' ? 'validation.url' : 'validation.email');
  if (validity.patternMismatch) return t('validation.pattern', { field });
  if (validity.rangeUnderflow) return t('validation.min', { field, min: input?.min });
  if (validity.rangeOverflow) return t('validation.max', { field, max: input?.max });
  if (validity.tooShort) return t('validation.minLength', { field, min: input?.minLength });
  if (validity.tooLong) return t('validation.maxLength', { field, max: input?.maxLength });
  // `valueMissing` is not read: the form's own `required` rule is the one judge
  // of an empty field, and it accepts an unticked checkbox.
  return null;
}

/** The controls in `wrapper` this form submits, not those of a form nested in it. */
function ownControls(wrapper: HTMLElement, form: HTMLFormElement | null): NativeControl[] {
  return [...wrapper.querySelectorAll<NativeControl>('input, select, textarea')].filter(
    (control) => control.form === form && control.willValidate,
  );
}

/** What a drawn field is refused for: the sentence, the box it is about, and who says it. */
export interface ControlRefusal {
  message: string;
  control: HTMLElement;
  /** The widget draws `message` beside the box itself, so the host must not repeat it. */
  saidByWidget: boolean;
}

/**
 * The first refusal among the controls drawn in `wrapper`, or `null` when they
 * all pass. For a form that draws its rows without the form renderer; `form`
 * is the `noValidate` element they belong to.
 */
export function readControlRefusal(
  wrapper: HTMLElement | null,
  form: HTMLFormElement | null,
  context: NativeRefusalContext,
): ControlRefusal | null {
  if (!wrapper) return null;
  for (const control of ownControls(wrapper, form)) {
    const message = controlRefusal(control, context);
    if (message) {
      return { message, control, saidByWidget: control.validity.customError && control.validationMessage === message };
    }
  }
  return null;
}

/** The sentence of {@link readControlRefusal} alone. */
export function nativeRefusal(
  wrapper: HTMLElement | null,
  form: HTMLFormElement | null,
  context: NativeRefusalContext,
): string | null {
  return readControlRefusal(wrapper, form, context)?.message ?? null;
}

/** The box a refusal is about, in a field drawn as several. */
export function refusedControl(wrapper: HTMLElement, form: HTMLFormElement | null): HTMLElement | undefined {
  return ownControls(wrapper, form).find(({ validity }) => validity.badInput || validity.customError);
}

/**
 * Whether the widget says `message` itself: one that marks its control with
 * `setCustomValidity` draws that same sentence beside it.
 */
export function drawnByWidget(wrapper: HTMLElement | null, form: HTMLFormElement | null, message: string | undefined): boolean {
  return Boolean(message) && wrapper !== null
    && ownControls(wrapper, form).some((control) => control.validity.customError && control.validationMessage === message);
}
