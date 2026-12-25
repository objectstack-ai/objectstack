// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D5, ADR-0158 U7 R2] Why a result that an object extension names and
 * does not add is refused, for the two declarations whose results the engine
 * stores: `currencyConfig.homeAmount` and `unitConfig.baseQuantity`. The rule is
 * one for both: a result is a field the extension adds itself, for one column
 * has one writer. The half only the registry sees (the object has a field of
 * that name already) is `packages/objectql/src/extension-results.ts`.
 *
 * `declaring` is the field that carries the declaration, `what` it is
 * ("a quantity", "an amount"), and `example` a field to add, under a name
 * derived from it and never the refused `target`. Follows "`… names `x`, ".
 */
export function resultNotAdded(objectName: string, declaring: string, target: string, what: string, example: string): string {
  return `which this extension of \`${objectName}\` does not add. The engine writes that column for \`${declaring}\` alone, so `
    + `the extension declares it too. If \`${declaring}\` is ${what} of the object, declare both result fields of the object again `
    + `in \`fields\`, as the object does. If the extension adds \`${declaring}\`, add a field under a name the object does not have, `
    + `e.g. \`${example.startsWith(`${target}:`) ? `ext_${example}` : example}\`, and point at it.`;
}
