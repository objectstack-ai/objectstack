import React, { useId } from 'react';
import { Input, Label, EmptyValue } from '@object-ui/components';
import { missingRequiredParts } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import { FieldWidgetComponentProps } from './types.js';
import type { AddressFieldMetadata } from '@object-ui/types';
import { toDomProps } from './toDomProps.js';
import { toHostGroupProps } from './toHostGroupProps.js';
import { useFieldTranslation } from './useFieldTranslation.js';
// The value shape and the single-line formatting rule now live in a pure module
// so the display (read) cell renderer formats a stored address exactly the way
// this widget's readonly branch does — one rule, not two copies that drift
// (objectui#4037). Behaviour here is unchanged; only the definition moved.
import { CountryPicker } from './CountryField.js';
import {
  addressCountry,
  formatAddress,
  isBlankAddress,
  readPostalCode,
  storedCountryName,
  type AddressValue,
  type LegacyAddressValue,
} from './address-format.js';

// Re-exported through its declaring module rather than bare, so the spec-symbol
// guard resolves the name to where it is actually defined: `address-format`
// imports `AddressValue` from `@objectstack/spec/data` (objectui#4167), and a
// bare `export type { AddressValue }` here would read to that guard as a second,
// local declaration of a name the spec owns.
export type { AddressValue } from './address-format.js';

/** The parts this widget has an input for. */
type AddressPart = 'street' | 'city' | 'state' | 'postalCode' | 'country';

const isTrue = (state: unknown) => state === true || state === 'true';

/**
 * Address field widget - provides a structured address input
 * Supports street, city, state, postal code, and country. The country is picked
 * from the country list, or typed where the list does not have it.
 */
export function AddressField({ value, onChange, field, readonly, error, ...props }: FieldWidgetComponentProps<AddressValue | null>) {
  const address = value || {};
  // DOM pass-through (objectui#3318): the whitelist spread goes onto the FIRST
  // sub-input (street) — one carrier for the form renderer's aria-describedby;
  // the composite's validation state goes onto EVERY focusable sub-input via
  // `aria-invalid={!!error}` (a form-level failure means the whole address is
  // missing/invalid, and whichever sub-input the user reaches must announce it),
  // unless the field names its required parts: then the inputs of the parts
  // that are missing carry it (`requiredParts`, below).
  //
  // Two keys are held back from that spread and land on the group CONTAINER
  // instead (objectui#3961), because they address the field as a WHOLE:
  //
  //  - `id` — the host's control id. It never reached the DOM at all: it was
  //    spread here and then overwritten one line later by `id={subId('street')}`
  //    (objectui#3343), which is why the form's "Shipping Address" label pointed
  //    at an id no element carried. The sub-input ids stay exactly as they are;
  //    only the host id moves out to the element it was always meant to name.
  //  - `aria-labelledby` — the host's label, associated by IDREF. On the street
  //    input it would be actively wrong: `aria-labelledby` OVERRIDES a control's
  //    `<label for>`, so the first sub-input would be announced as "Shipping
  //    Address" and its own "Street Address" label would vanish.
  //
  // Everything else (`aria-describedby`, `name`, focus handlers …) deliberately
  // stays on the first sub-input: a description or error must be announced when
  // focus lands on something focusable, and a container is not.
  const {
    id: _hostId,
    'aria-labelledby': _hostLabelledBy,
    ...domProps
  } = toDomProps(props);
  // The keys held back above, in the one spelling every group-labelled widget
  // uses for them — and computed HERE, before the readonly early return below,
  // because that return used to drop them on the floor: a published label id
  // with no consumer in the document (objectui#3990). See `toHostGroupProps`.
  //
  // TWO surfaces, so two answers, and the difference is only the description
  // (objectui#4005). Readonly this widget collapses to ONE formatted line with
  // no sub-input in it, so that line is the only thing that can carry the help
  // text. The editable container below is a different case: its five sub-inputs
  // each take `aria-describedby` in the `domProps` spread, and the container
  // must NOT take it a second time — objectui#3318's split, pinned in
  // `composite-group-label-e2e.test.tsx`.
  const readonlyHostGroupProps = toHostGroupProps(props, 'instead-of-the-inputs');
  const hostGroupProps = toHostGroupProps(props, 'above-the-inputs');
  // Sub-input ids (objectui#3343): `useId()` prefix + sub-field name — the
  // `groupId` paradigm of RadioField / CheckboxesField. Hardcoded literals
  // ("street", "city", …) collide as soon as a form renders two address
  // fields, and every label's htmlFor then resolves to the FIRST match.
  const groupId = useId();
  const subId = (name: keyof AddressValue) => `${groupId}-${name}`;

  // Sub-labels and the readonly line's part order are the two halves of
  // objectui#4028 — the five boxes were English string literals with no key at
  // all, so a fully translated form showed five English words in the middle of
  // it, and an app had nothing to key a translation bundle on (the parts are
  // not fields on the object). Both hooks are called unconditionally, ABOVE the
  // readonly early return: the readonly branch reads the locale, and a hook
  // that ran only on one branch would desync hook order between the two.
  const { t } = useFieldTranslation();
  const displayLocale = useDisplayLocale();

  // Read through the legacy key, write only the canonical one (objectstack#5143).
  const postalCode = readPostalCode(address);

  const writeParts = (parts: Partial<AddressValue>, dropped: readonly (keyof AddressValue)[] = []) => {
    // Normalize while we are here: the object we write back never carries
    // `zipCode`, and a legacy postal code is carried forward under
    // `postalCode`. Without the carry, editing an unrelated part of a
    // legacy-shaped address would write the postal code straight back out of
    // the record — the very data loss this fixes, one build later.
    const canonical: LegacyAddressValue = { ...address };
    delete canonical.zipCode;
    const next: AddressValue = {
      ...canonical,
      ...(postalCode ? { postalCode } : null),
      ...parts,
    };
    for (const key of dropped) delete next[key];
    // An address with no filled part is no address, so it is written as `null`:
    // the one empty value every `required` check knows. An object of blank
    // strings would pass for a value.
    onChange(isBlankAddress(next) ? null : next);
  };
  const handleFieldChange = (part: AddressPart, text: string) => writeParts({ [part]: text });
  // One country input writes both keys, so a code never outlives its country.
  const pickCountry = (code: string) => writeParts({ country: storedCountryName(code), countryCode: code });
  const typeCountry = (text: string) => writeParts({ country: text }, ['countryCode']);
  const clearCountry = () => writeParts({}, ['country', 'countryCode']);

  if (readonly) {
    // Readonly the composite collapses to ONE formatted line — no sub-inputs and
    // no sub-labels — so that line is the surface the host label names, the
    // surface its help text describes (objectui#4005: with the sub-inputs gone,
    // the description's IDREF had no consumer left in the document), and
    // `EmptyValue` is the same surface with nothing in it (objectui#3990). The
    // placeholder's own `aria-label` ("No value") is outranked by
    // `aria-labelledby` per accname, and on its `generic` role an author name was
    // never exposed anyway.
    // Part order follows the reader's display locale (objectui#4028): the line
    // used to be US-ordered for everyone, so a Chinese address on a Chinese
    // console read backwards. `formatAddress` owns the rule and the display
    // cell renderer passes the same locale, so the two surfaces cannot drift
    // (the very thing objectui#4037 unified them for).
    const formatted = formatAddress(address, displayLocale);
    return formatted ? (
      <span {...readonlyHostGroupProps} className="text-sm">{formatted}</span>
    ) : (
      <EmptyValue {...readonlyHostGroupProps} />
    );
  }

  // `requiredParts`: the star says which inputs must be filled as things stand,
  // so an optional address with nothing in it shows none and the first part
  // filled brings them out. An error marks the listed inputs that are blank and
  // says so under each; with none blank it is about the address as a whole, and
  // every input carries it.
  const requiredParts: readonly string[] = (field as AddressFieldMetadata | undefined)?.requiredParts ?? [];
  const listed = { ...address, postalCode };
  const isEmpty = isBlankAddress(address);
  const partsNeeded = !isEmpty || !!field?.required || isTrue(props['aria-required']);
  const missingParts = !error ? [] : isEmpty ? requiredParts : missingRequiredParts(requiredParts, listed);

  const partLabels: Record<AddressPart, string> = {
    street: t('fields.address.street'),
    city: t('fields.address.city'),
    state: t('fields.address.state'),
    postalCode: t('fields.address.postalCode'),
    country: t('fields.address.country'),
  };

  const partInput = (
    part: AddressPart,
    partValue: string | undefined,
    { 'aria-describedby': describedBy, ...inputProps }: React.ComponentProps<typeof Input> = {},
  ) => {
    const id = subId(part);
    const label = partLabels[part];
    const starred = partsNeeded && requiredParts.includes(part);
    const missing = missingParts.includes(part);
    const errorId = `${id}-error`;
    const control = {
      id,
      disabled: readonly || props.disabled,
      'aria-invalid': missingParts.length > 0 ? missing : !!error,
      'aria-describedby': [missing && errorId, describedBy].filter(Boolean).join(' ') || undefined,
      ...(requiredParts.length > 0 ? { 'aria-required': starred || undefined } : null),
    };
    return (
      <div>
        <Label htmlFor={id} className="text-xs">
          {label}
          {starred && (
            // Sighted readers only: `aria-required` on the input is the state
            // assistive tech announces, as on the form's own label.
            <span className="text-destructive ms-1" data-required-marker="true" aria-hidden="true">*</span>
          )}
        </Label>
        {part === 'country' ? (
          <CountryPicker
            {...control}
            {...addressCountry(address, displayLocale)}
            locale={displayLocale}
            onPick={pickCountry}
            onTyped={typeCountry}
            onClear={clearCountry}
            // Enter on the closed button opens the list, whatever else was changed:
            // a panel this address is edited in would end the edit on it. Ctrl or
            // Cmd with Enter is the host's.
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) e.stopPropagation();
            }}
          />
        ) : (
          <Input
            {...inputProps}
            {...control}
            type="text"
            value={partValue || ''}
            onChange={(e) => handleFieldChange(part, e.target.value)}
          />
        )}
        {missing && (
          <p id={errorId} className="mt-1 text-xs font-medium text-destructive" data-address-part-error={part}>
            {t('validation.required', { field: label })}
          </p>
        )}
      </div>
    );
  };

  return (
    // `role="group"` only when a host actually named this container
    // (objectui#3961): an unnamed group adds nothing for assistive tech, and
    // standalone rendering — the inline grid editor, a bare SDUI node — must stay
    // byte-identical to what it was before. That condition now lives in
    // `toHostGroupProps` so this container and the readonly line above cannot
    // answer differently about the NAME (objectui#3990). They answer differently
    // about exactly one key, by declaration rather than by drift: this container
    // asks for `'above-the-inputs'` and gets no `aria-describedby`, because the
    // sub-inputs below already carry it (objectui#3318 / objectui#4005).
    // The sub-inputs carry NO example placeholder any more (objectui#4028). They
    // used to hold `123 Main St` / `San Francisco` / `CA` / `94102` / `United
    // States` — untranslated AND US-specific, so a zh/ja/ar user was shown an
    // American address as the example of what to type.
    //
    // Dropped rather than keyed, measured against the packs' own precedent:
    //
    //  1. Every example-data placeholder the packs DO carry teaches a FORMAT
    //     its label cannot — `name@example.com` (local@domain), `+1 555 000
    //     0000` (dial prefix), `Icon name (e.g. Users)` (which identifier).
    //     Each box here already has a visible label naming exactly what it
    //     wants, so its example added nothing but a country — and a US postal
    //     code's SHAPE actively misinforms anyone whose own is a different one.
    //  2. The right example is a function of the address's COUNTRY, not the
    //     reader's language. A new address has none yet, and keying by UI
    //     language would be wrong for every cross-border address — precisely
    //     the CRM case this was reported from.
    //  3. Keying costs 50 pack entries of invented fictional address fragments,
    //     bound from then on by `check:i18n-drift`, and each Latin-script one
    //     inside zh/ja/ko/ru/ar would need an `untranslated-identity-4376`
    //     allowlist entry — an explicit admission the "translation" is not one.
    <div className="space-y-3" {...hostGroupProps}>
      {partInput('street', address.street, { ...domProps, className: props.className })}

      {/*
        Street keeps its own row; the four short parts share ONE grid, two per
        row in a narrow field and all four side by side once the field is wide
        (derived forms give `address` the whole row). The query measures this
        row, so an address an author pinned to one cell of a wide form stays two
        by two. The containment sits on the row and not on the whole widget: the
        street input still gives the widget its intrinsic width in a host that
        sizes to content, and this row stretches to it. Ids, DOM order and
        labels are unchanged.
      */}
      <div className="@container" data-slot="address-parts">
        <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
          {partInput('city', address.city)}
          {partInput('state', address.state)}
          {partInput('postalCode', postalCode)}
          {partInput('country', address.country)}
        </div>
      </div>
    </div>
  );
}
