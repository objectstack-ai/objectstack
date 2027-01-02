/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { CURRENCY_CODE_VALUE_DOMAIN, currencyCodeLabel } from '@object-ui/components';
import { countryFieldText } from '@object-ui/fields';

/**
 * The text that heads a lane taken from the data whose stored value is a code
 * its field's `valueDomain` names: a country's name, or a currency's code and
 * name as the form's own picker writes it. `undefined` for any other field, and
 * for an empty lane key. Drawn text only: the lane stays keyed by the code.
 */
export function laneCodeText(field: unknown, key: string, locale: string): string | undefined {
  if (key === '') return undefined;
  if ((field as { valueDomain?: unknown } | null | undefined)?.valueDomain === CURRENCY_CODE_VALUE_DOMAIN) {
    return currencyCodeLabel(key, locale);
  }
  return countryFieldText(field, key, locale);
}
