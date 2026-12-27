// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app's own objects, as types: which object names there are, what a row
 * read from each holds, and which keys a write to each may name.
 *
 * {@link AppObjects} is empty here. `os generate types` writes a file that
 * extends it with every object the app declares, and `HookContext`,
 * `ActionContext`, `JobContext` and `ctx.api` read it. While it is empty,
 * every object name is accepted and rows are untyped.
 *
 * Type-only: nothing in this module exists at run time.
 */

import type { EngineAggregateOptions } from './data-engine.zod';
import type { NowAnchor } from './filter.zod';
import type { HookCountQuery, HookDeleteOptions, HookQuery, HookUpdateOptions } from './hook-api';
import type { AggregationNode, DateGranularityValue } from './query.zod';
import type { EngineUpdateEachResult, UpdateIncrementOptions, UpdatePreconditionValue } from '../contracts/data-engine';
import type { EngineTransactionInfo, EngineTransactionOptions } from '../contracts/objectql-engine';
import type { PlatformObjectName } from '../system/constants/platform-object-names';

/**
 * The app's map of objects, by object name. Empty until a declaration extends
 * it; `os generate types` writes that declaration:
 *
 * ```ts
 * import type * as Data from '@objectstack/spec/data';
 *
 * declare module '@objectstack/spec/data' {
 *   interface AppObjects {
 *     crm_lead: { read: CrmLeadRow; write: CrmLeadWrite; links: { account: 'crm_account' } };
 *   }
 * }
 * ```
 *
 * `read` is a row as read, `write` the keys a write may name, and `links` the
 * object each reference field points at. An object of another installed app,
 * which the generated file does not know, is added by hand with the same block
 * in a file of your own. The file must import from the module it extends:
 * TypeScript refuses the block otherwise.
 */
export interface AppObjects {}

/**
 * One entry's part, or `Else` for an object the map does not hold. A name of
 * type `any` is one of those, and not every object at once.
 */
type AppObjectPart<O, Part extends 'read' | 'write' | 'links', Else> = unknown extends O
  ? Else
  : O extends keyof AppObjects
    ? AppObjects[O] extends { [P in Part]: infer T }
      ? T
      : Else
    : Else;

/** An object of the app. Any string while {@link AppObjects} is empty. */
export type AppObjectName = [keyof AppObjects] extends [never] ? string : Extract<keyof AppObjects, string>;

/**
 * `T` in a position TypeScript does not infer from. Without it the type a
 * variable already has would decide which references a query expands, and the
 * condition a shared function is given would decide which object it reads.
 */
type NotInferred<T> = [T][T extends unknown ? 0 : never];

/** A name `ctx.api.object(name)` accepts: an object of the app, or one of the platform's own. */
export type BodyObjectName = AppObjectName | PlatformObjectName;

/**
 * A row of object `O` as a read answers it: `id`, the declared fields and the
 * system columns. Untyped for an object {@link AppObjects} does not hold, a
 * platform object included.
 */
export type AppRecord<O extends string = string> = AppObjectPart<O, 'read', any>;

/**
 * What a write to object `O` may name. Every key is optional, because defaults
 * and hooks fill the rest; a computed field (a formula, a roll-up summary) is
 * not among them.
 *
 * TypeScript checks for an unknown key on an object literal only. A row built
 * with a spread (`{ ...source, extra: 1 }`) is not checked for one.
 */
export type AppRecordWrite<O extends string = string> = AppObjectPart<O, 'write', Record<string, unknown>>;

/** The reference fields of `O`, each with the object it points at. */
type AppLinks<O> = AppObjectPart<O, 'links', Record<never, never>>;

/** The object that reference field `K` of `O` points at. */
type AppLinkTarget<O, K> = AppLinks<O> extends infer L ? (K extends keyof L ? Extract<L[K], string> : string) : string;

/** The name of a reference field of `O`. Any string for an untyped object. */
export type AppLinkName<O extends string = string> = unknown extends O
  ? string
  : O extends keyof AppObjects
    ? Extract<keyof AppLinks<O>, string>
    : string;

/** The name of a field of `O`. Any string for an untyped object. */
export type AppFieldName<O extends string = string> = Extract<keyof AppRecord<O>, string>;

/**
 * What a comparison orders by: a number against a number, a text or a date
 * against a text or a `Date`. A field whose type is not known takes any value.
 */
type Ordered<V> = unknown extends V ? any : [V] extends [number] ? number : [V] extends [string] ? string | Date : never;

/** Another column of the same row, in place of a value. */
interface AppFieldReference<F extends string> {
  $field: F;
  addDays?: number | { $field: F };
}

/** The operators a condition on a field of type `V` takes. `F` names the fields of the same object. */
export interface AppFieldOperators<V, F extends string = string> {
  $eq?: V | null | AppFieldReference<F>;
  $ne?: V | null | AppFieldReference<F>;
  $gt?: Ordered<V> | AppFieldReference<F> | NowAnchor;
  $gte?: Ordered<V> | AppFieldReference<F> | NowAnchor;
  $lt?: Ordered<V> | AppFieldReference<F> | NowAnchor;
  $lte?: Ordered<V> | AppFieldReference<F> | NowAnchor;
  $in?: readonly (V | null)[];
  $nin?: readonly (V | null)[];
  $between?: readonly [Ordered<V>, Ordered<V>];
  $contains?: string;
  $notContains?: string;
  $startsWith?: string;
  $endsWith?: string;
  $icontains?: string;
  $like?: string;
  $ilike?: string;
  $null?: boolean;
  $exists?: boolean;
  $empty?: boolean;
}

/** One element of a multi-value field, which is what its conditions compare; any other field as it is. */
type Comparable<V> = [V] extends [readonly (infer E)[]] ? E : V;

/** The relationships a `where` may still cross: three, the engine's own bound. */
type OneHopFewer = [never, 0, 1, 2];

/** {@link AppWhere} once `O` is known; `Hops` is how many relationships it may still cross. */
type ConditionTree<O, Hops extends 0 | 1 | 2 | 3> = unknown extends O
  ? Record<string, unknown>
  : O extends keyof AppObjects & string
    ? {
        [K in AppFieldName<O>]?:
          | Comparable<NonNullable<AppRecord<O>[K]>>
          | null
          | AppFieldOperators<Comparable<NonNullable<AppRecord<O>[K]>>, AppFieldName<O>>
          | (Hops extends 0 ? never : K extends AppLinkName<O> ? ConditionTree<AppLinkTarget<O, K>, OneHopFewer[Hops]> : never);
      } & {
        $and?: readonly ConditionTree<O, Hops>[];
        $or?: readonly ConditionTree<O, Hops>[];
        $not?: ConditionTree<O, Hops>;
      }
    : Record<string, unknown>;

/**
 * The condition tree of `O`: a condition per field, `$and` / `$or` / `$not`,
 * and, under a reference field, a condition tree of the object it points at
 * (up to three relationships deep).
 */
export type AppWhere<O extends string = string> = ConditionTree<NotInferred<O>, 3>;

/** One sort key. */
export interface AppSort<O extends string = string> {
  field: AppFieldName<O>;
  order?: 'asc' | 'desc';
}

/** The nested query of one `expand` entry. */
export interface AppExpandQuery<O extends string = string> {
  object?: O;
  fields?: readonly AppFieldName<O>[];
  where?: AppWhere<O>;
  orderBy?: readonly AppSort<O>[];
  expand?: { [K in AppLinkName<O>]?: AppExpandQuery<AppLinkTarget<O, K>> };
}

/** The query `find` and `findOne` take. `E` is the reference fields the query expands. */
export type AppQuery<O extends string = string, E extends AppLinkName<O> = never> = Omit<
  HookQuery,
  'where' | 'fields' | 'orderBy' | 'expand' | 'searchFields'
> & {
  where?: AppWhere<O>;
  /** The columns to read. The row type is not narrowed to them. */
  fields?: readonly AppFieldName<O>[];
  orderBy?: readonly AppSort<O>[];
  searchFields?: readonly AppFieldName<O>[];
  /** Answers the related record in place of its id. Name the field in `fields` too, when `fields` is given. */
  expand?: { [K in E]?: AppExpandQuery<AppLinkTarget<O, K>> };
};

/** The query `count` takes. */
export type AppCountQuery<O extends string = string> = Omit<HookCountQuery, 'where' | 'searchFields'> & {
  where?: AppWhere<O>;
  searchFields?: readonly AppFieldName<O>[];
};

/** The query `aggregate` takes. */
export type AppAggregateQuery<O extends string = string> = Omit<
  EngineAggregateOptions,
  'context' | 'where' | 'groupBy' | 'aggregations' | 'searchFields'
> & {
  where?: AppWhere<O>;
  groupBy?: readonly (AppFieldName<O> | { field: AppFieldName<O>; dateGranularity?: DateGranularityValue; alias?: string })[];
  aggregations?: readonly (Omit<AggregationNode, 'field' | 'filter' | 'distinct'> & {
    field?: AppFieldName<O>;
    filter?: AppWhere<O>;
  })[];
  searchFields?: readonly AppFieldName<O>[];
};

/** A field an expanded read answers: the related record, or the bare id where the caller may not read it. */
type Expanded<V, Target extends string> = [NonNullable<V>] extends [readonly unknown[]]
  ? (AppRecord<Target> | string)[] | Extract<V, null>
  : AppRecord<Target> | string | Extract<V, null>;

/** A row of `O` whose reference fields `E` were expanded. */
export type AppRecordExpanded<O extends string, E extends string> = [E] extends [never]
  ? AppRecord<O>
  : Omit<AppRecord<O>, E> & { [K in E]: Expanded<K extends keyof AppRecord<O> ? AppRecord<O>[K] : unknown, AppLinkTarget<O, K>> };

/** The callbacks of an in-process write. A function does not cross into the sandbox's host, so none would be called. */
type WriteCallbacks = 'onFieldsDropped' | 'onValidationAdvisory' | 'onMentionsWithheld' | 'onNotice';

type UpdateOptions<O extends string> = Omit<HookUpdateOptions, 'where' | 'multi' | WriteCallbacks> & { where?: AppWhere<O> };

/** The stored values a write of one record is conditional on: `409 CONCURRENT_UPDATE` when one has changed. */
type AppExpected<O extends string> = { readonly [K in AppFieldName<O>]?: UpdatePreconditionValue };

/** The fields of `O` that hold a number, which an update can change by an amount. */
type AppNumberField<O> = unknown extends O
  ? string
  : O extends keyof AppObjects & string
    ? { [K in AppFieldName<O>]: NonNullable<AppRecord<O>[K]> extends number ? K : never }[AppFieldName<O>]
    : string;

/** What an update of ONE record takes beside the condition. */
type UpdateOneOptions<O extends string> = UpdateOptions<O> & {
  multi?: false;
  /** Write only if the stored record still holds these values. */
  expect?: AppExpected<O>;
  /** Add an amount to a stored number, with an optional bound: `{ quantity: { by: -3, min: 0 } }`. */
  increment?: { readonly [K in AppNumberField<O>]?: NonNullable<UpdateIncrementOptions['increment']>[string] };
};

/** One entry of an `updateEach`: the record, the condition it is changed on, and its new values. */
interface UpdateEachEntry<O extends string> {
  where: { id: string | number } & AppWhere<O>;
  /** No `id`: `where` names the record, and the call refuses an entry that names one here too. */
  data: AppRecordWrite<O> & { id?: never };
}

type DeleteOptions<O extends string> = Omit<HookDeleteOptions, 'where' | 'multi'> & { where?: AppWhere<O> } & (
    | { multi: true }
    | {
        multi?: false;
        /** Delete only if the stored record still holds these values. */
        expect?: AppExpected<O>;
      }
  );

/**
 * `ctx.api.object(name)` inside a hook, action or job body: the data calls the
 * sandbox installs. `updateMany`, `deleteMany` and `upsert` are not here: the
 * sandbox answers each with the form that works.
 */
export interface BodyObjectApi<O extends string = string> {
  /** Read every record the query selects. */
  find<E extends AppLinkName<O> = never>(query?: AppQuery<O, E>): Promise<AppRecordExpanded<O, NotInferred<E>>[]>;
  /** Read the one record the query selects, or `null`. */
  findOne<E extends AppLinkName<O> = never>(query?: AppQuery<O, E>): Promise<AppRecordExpanded<O, NotInferred<E>> | null>;
  /** Count the records the query selects. */
  count(query?: AppCountQuery<O>): Promise<number>;
  /** Group and aggregate. The rows carry the group keys and the aliases, and are untyped. */
  aggregate(query: AppAggregateQuery<O>): Promise<Record<string, any>[]>;
  /** Insert one record and answer the stored row. */
  insert(data: AppRecordWrite<O>): Promise<AppRecord<O>>;
  /** Insert several records and answer the stored rows. */
  insert(data: readonly AppRecordWrite<O>[]): Promise<AppRecord<O>[]>;
  /**
   * Update every record `where` selects and answer how many there were. A call
   * that names one record by id alone (`id` in `data`, or `where: { id }`) is a
   * write of that record even with `multi: true`, and answers its row.
   */
  update(data: AppRecordWrite<O>, options: UpdateOptions<O> & { multi: true }): Promise<number | AppRecord<O> | null>;
  /** Update one record, named by `id` in `data` or by `where: { id }`, and answer the stored row. */
  update(data: AppRecordWrite<O>, options?: UpdateOneOptions<O>): Promise<AppRecord<O> | null>;
  /** Update one record by id and answer the stored row. */
  updateById(id: string | number, data: AppRecordWrite<O>): Promise<AppRecord<O> | null>;
  /**
   * Update many records in one call, each with its own values and its own
   * condition. `where` names one record by `id` and may add conditions beside
   * it. Answers how many were changed, and the positions of the entries that
   * changed nothing.
   */
  updateEach(entries: readonly UpdateEachEntry<O>[]): Promise<EngineUpdateEachResult>;
  /** Delete one record by id, or every record `where` selects with `multi: true`. */
  delete(options?: DeleteOptions<O>): Promise<boolean | number>;
}

/** `ctx.api` inside a hook, action or job body. */
export interface BodyApi {
  /** The records of one object: an object of the app, or one of the platform's own. */
  object<O extends BodyObjectName>(name: O): BodyObjectApi<O>;
  /**
   * Run `callback` in one transaction. A throw rolls it back. With
   * `{ require: true }` the call refuses a data source that has none.
   */
  transaction<T>(
    callback: (tx: BodyApi, info: EngineTransactionInfo) => Promise<T>,
    options?: EngineTransactionOptions,
  ): Promise<T>;
}
