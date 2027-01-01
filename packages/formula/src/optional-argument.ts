// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48015] No function of the standard library takes an optional value.
 *
 * `record.?city` does not answer the city. It answers an OPTIONAL: a box that
 * holds the city, or nothing. cel-js refuses one wherever a parameter has a
 * type, `isoDate(record.?due)`, and no operator takes one (#46194). Most of
 * this library declares its parameters `dyn`, and `dyn` let the box through:
 * `upper(record.?city)` answered `[OBJECT OPTIONAL]` on every record,
 * `isBlank(record.?city)` was false on every record, and nothing said so.
 *
 * So `dyn` is held to the same rule here, at both doors: the compile check
 * ({@link optionalArgumentFault}) for an author, and the call itself
 * ({@link refusingOptionals}) for what was stored before, or what the check
 * has no type for. Taking the value out instead would hide that it can be
 * missing, and would make a call read what every operator refuses.
 */

import { Optional } from '@marcbachmann/cel-js';
import type { Environment } from '@marcbachmann/cel-js';
import type { CelAstNode } from './cel-engine';

/** The one function that turns the ITEMS of a list into text. Every other one leaves them as they are. */
const READS_ITEMS = 'joinNonEmpty';

/** Not calls that take a value: `dyn` hands an optional on as it is, and the two macros judge their own argument. */
const TAKE_NO_VALUE: ReadonlySet<string> = new Set(['dyn', 'has', 'label']);
/** The library's methods with untyped parameters. cel-js's own, `orValue` among them, judge their arguments themselves. */
const LIBRARY_METHODS: ReadonlySet<string> = new Set(['can', 'hasCapability']);

const WAY_OUT = 'an optional value needs a default before a function takes it, `.orValue(<default>)`';

type Registration = Pick<Environment, 'registerFunction'>;

/**
 * `env`, with every function registered through it refusing an optional
 * argument when it is called. It takes a signature and a handler, the one form
 * the library registers with; cel-js's object form is not wrapped.
 */
export function refusingOptionals(env: Environment): Environment {
  const registration: Registration = {
    registerFunction: ((signature: string, handler: (...args: unknown[]) => unknown, ...options: unknown[]) => {
      const name = /(\w+)\(/.exec(signature)?.[1] ?? signature;
      (env.registerFunction as (...args: unknown[]) => unknown).call(env, signature, (...args: unknown[]) => {
        for (const arg of args) {
          if (arg instanceof Optional || (name === READS_ITEMS && Array.isArray(arg) && arg.some((item) => item instanceof Optional))) {
            throw new Error(`${name}() was given an optional value: ${WAY_OUT}.`);
          }
        }
        return handler(...args);
      }, ...options);
      return registration;
    }) as unknown as Environment['registerFunction'],
  };
  return registration as Environment;
}

type CheckedNode = CelAstNode & { readonly start?: number; readonly end?: number; readonly checkedType?: { readonly name: string } };
const isNode = (v: unknown): v is CheckedNode => v !== null && typeof v === 'object' && typeof (v as { op?: unknown }).op === 'string';

/** What a call hands a function: its name and its arguments, or `null` for a node that is no such call. */
export function functionCallOf(node: CelAstNode): { name: string; args: readonly unknown[] } | null {
  const args = node.args as unknown;
  if (!Array.isArray(args) || typeof args[0] !== 'string') return null;
  if (node.op === 'call' && Array.isArray(args[1]) && !TAKE_NO_VALUE.has(args[0])) return { name: args[0], args: args[1] };
  if (node.op === 'rcall' && Array.isArray(args[2]) && LIBRARY_METHODS.has(args[0])) return { name: args[0], args: args[2] };
  return null;
}

/** The items of a list written out as an argument of {@link READS_ITEMS}, which it reads as it reads an argument. */
export function readItemsOf(name: string, args: readonly unknown[]): readonly unknown[] {
  return name !== READS_ITEMS ? [] : args.flatMap((arg) => (isNode(arg) && arg.op === 'list' ? (arg.args as unknown[]) : []));
}

/** Whether `message` is one of {@link optionalArgumentFault}'s: the call it quotes exists, so nothing is wrong with the name. */
export function isOptionalArgumentFault(message: string): boolean {
  return message.endsWith(WAY_OUT);
}

/**
 * The first call in a CHECKED source that hands a function an optional value,
 * in the words cel-js has for a typed parameter, or `null`.
 */
export function optionalArgumentFault(ast: unknown): { message: string; pos?: { start: number; end: number } } | null {
  if (Array.isArray(ast)) {
    for (const child of ast) {
      const fault = optionalArgumentFault(child);
      if (fault) return fault;
    }
    return null;
  }
  if (!isNode(ast)) return null;
  const call = functionCallOf(ast);
  if (call) {
    const types = call.args.map((arg) => (isNode(arg) ? arg.checkedType?.name : undefined) ?? 'dyn');
    const refused = types.some((type) => type.startsWith('optional') || (call.name === READS_ITEMS && type.startsWith('list<optional')));
    if (refused) {
      const { start, end } = ast;
      return {
        message: `found no matching overload for '${call.name}(${types.join(', ')})': ${WAY_OUT}`,
        ...(typeof start === 'number' && typeof end === 'number' ? { pos: { start, end } } : {}),
      };
    }
  }
  return optionalArgumentFault(ast.args);
}
