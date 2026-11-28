# Metrics schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Metrics Protocol - Performance and Operational Metrics

Comprehensive metrics collection and monitoring:
- Counter, Gauge, Histogram, Summary metric types
- Time-series data collection
- SLI/SLO definitions
- Metric aggregation and export
- Integration with monitoring systems (Prometheus, etc.)

> **Source:** `packages/spec/src/system/metrics.zod.ts`

## TypeScript Usage

```typescript
import { HistogramBucketConfigSchema, MetricAggregationConfigSchema, MetricAggregationType, MetricDataPointSchema, MetricDefinitionSchema, MetricExportConfigSchema, MetricLabelsSchema, MetricType, MetricUnit, MetricsConfigSchema, ServiceLevelIndicatorSchema, ServiceLevelObjectiveSchema, TimeSeriesSchema, TimeSeriesDataPointSchema } from '@objectstack/spec/system';
import type { HistogramBucketConfig, MetricAggregationConfig, MetricAggregationType, MetricDataPoint, MetricDefinition, MetricExportConfig, MetricLabels, MetricType, MetricUnit, MetricsConfig, ServiceLevelIndicator, ServiceLevelObjective, TimeSeries, TimeSeriesDataPoint } from '@objectstack/spec/system';

// Validate data
const result = HistogramBucketConfigSchema.parse(data);
```

---

## HistogramBucketConfig

Histogram bucket configuration

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'linear' \| 'exponential' \| 'explicit'>` | ✅ | Bucket type |
| **linear** | `{ start: number; width: number; count: integer }` | optional |  |
| **exponential** | `{ start: number; factor: number; count: integer }` | optional |  |
| **explicit** | `{ boundaries: number[] }` | optional |  |

### Nested Shape: `HistogramBucketConfig.linear`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **start** | `number` | ✅ | Start value |
| **width** | `number` | ✅ | Bucket width |
| **count** | `integer` | ✅ | Number of buckets |

### Nested Shape: `HistogramBucketConfig.exponential`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **start** | `number` | ✅ | Start value |
| **factor** | `number` | ✅ | Growth factor |
| **count** | `integer` | ✅ | Number of buckets |

### Nested Shape: `HistogramBucketConfig.explicit`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **boundaries** | `number[]` | ✅ | Bucket boundaries |


---

## MetricAggregationConfig

Metric aggregation configuration

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'sum' \| 'avg' \| 'min' \| 'max' \| 'count' \| 'p50' \| 'p75' \| 'p90' \| 'p95' \| 'p99' \| 'p999' \| 'rate' \| 'stddev'>` | ✅ | Aggregation type |
| **window** | `{ durationSeconds: integer; sliding?: boolean; slideInterval?: integer }` | optional |  |
| **groupBy** | `string[]` | optional | Group by label names |
| **filters** | `Record<string, any>` | optional | Filter criteria |

### Nested Shape: `MetricAggregationConfig.window`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **durationSeconds** | `integer` | ✅ | Window duration in seconds |
| **size** | `never` | optional | [REMOVED] The aggregation/SLI window key `size` was renamed to `durationSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. The new name is not `sizeSeconds`: `size` means a byte or row count everywhere else in this spec, so the rename drops it rather than bolting a unit onto it. Rename `window.size` to `window.durationSeconds` on both MetricAggregationConfig and ServiceLevelIndicator; the value (seconds) is unchanged. |
| **sliding** | `boolean` | optional (default: `false`) |  |
| **slideInterval** | `integer` | optional | Slide interval for sliding windows, in seconds |


---

## MetricAggregationType

Metric aggregation type

### Allowed Values

* `sum`
* `avg`
* `min`
* `max`
* `count`
* `p50`
* `p75`
* `p90`
* `p95`
* `p99`
* `p999`
* `rate`
* `stddev`


---

## MetricDataPoint

Metric data point

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Metric name |
| **type** | `Enum<'counter' \| 'gauge' \| 'histogram' \| 'summary'>` | ✅ | Metric type |
| **timestamp** | `string` | ✅ | Observation timestamp |
| **value** | `number` | optional | Metric value |
| **labels** | `Record<string, string>` | optional | Metric labels |
| **histogram** | `{ count: integer; sum: number; buckets: object[] }` | optional |  |
| **summary** | `{ count: integer; sum: number; quantiles: object[] }` | optional |  |

### Nested Shape: `MetricDataPoint.histogram`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **count** | `integer` | ✅ | Total count |
| **sum** | `number` | ✅ | Sum of all values |
| **buckets** | `{ upperBound: number; count: integer }[]` | ✅ | Histogram buckets |

### Nested Shape: `MetricDataPoint.summary`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **count** | `integer` | ✅ | Total count |
| **sum** | `number` | ✅ | Sum of all values |
| **quantiles** | `{ quantile: number; value: number }[]` | ✅ | Summary quantiles |


---

## MetricDefinition

Metric definition

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Metric name (snake_case) |
| **label** | `string` | optional | Display label |
| **type** | `Enum<'counter' \| 'gauge' \| 'histogram' \| 'summary'>` | ✅ | Metric type |
| **unit** | `Enum<'nanoseconds' \| 'microseconds' \| 'milliseconds' \| 'seconds' \| 'minutes' \| 'hours' \| 'days' \| 'bytes' \| 'kilobytes' \| 'megabytes' \| 'gigabytes' \| 'terabytes' \| … +8 more>` | optional | Metric unit |
| **description** | `string` | optional | Metric description |
| **labelNames** | `string[]` | optional (default: `[]`) | Label names |
| **histogram** | `{ type: Enum<'linear' \| 'exponential' \| 'explicit'>; linear?: object; exponential?: object; explicit?: object }` | optional | Histogram bucket configuration |
| **summary** | `{ quantiles?: number[]; maxAgeSeconds?: integer; ageBuckets?: integer }` | optional |  |
| **enabled** | `boolean` | optional (default: `true`) |  |

### Allowed Values: `MetricDefinition.unit`

* `nanoseconds`
* `microseconds`
* `milliseconds`
* `seconds`
* `minutes`
* `hours`
* `days`
* `bytes`
* `kilobytes`
* `megabytes`
* `gigabytes`
* `terabytes`
* `requests_per_second`
* `events_per_second`
* `bytes_per_second`
* `percent`
* `ratio`
* `count`
* `operations`
* `custom`

### Nested Shape: `MetricDefinition.histogram`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'linear' \| 'exponential' \| 'explicit'>` | ✅ | Bucket type |
| **linear** | `{ start: number; width: number; count: integer }` | optional |  |
| **exponential** | `{ start: number; factor: number; count: integer }` | optional |  |
| **explicit** | `{ boundaries: number[] }` | optional |  |

### Nested Shape: `MetricDefinition.summary`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **quantiles** | `number[]` | optional (default: `[0.5,0.9,0.99]`) |  |
| **maxAgeSeconds** | `integer` | optional (default: `600`) | Max age of observations in seconds |
| **maxAge** | `never` | optional | [REMOVED] `MetricDefinition.summary.maxAge` was renamed to `maxAgeSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source JSDoc only and the published description named none, so a reader of the reference page could not tell 600 seconds from 600 milliseconds. The new name keeps the `age` stem instead of becoming `durationSeconds`, because the sibling key `ageBuckets` counts buckets of that same age. Rename the key to `maxAgeSeconds`; the value (seconds) is unchanged. |
| **ageBuckets** | `integer` | optional (default: `5`) |  |


---

## MetricExportConfig

Metric export configuration

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'prometheus' \| 'openmetrics' \| 'graphite' \| 'statsd' \| 'influxdb' \| 'datadog' \| 'cloudwatch' \| 'stackdriver' \| 'azure_monitor' \| 'http' \| 'custom'>` | ✅ | Export type |
| **endpoint** | `string` | optional | Export endpoint |
| **intervalSeconds** | `integer` | optional (default: `60`) | Export interval in seconds |
| **interval** | `never` | optional | [REMOVED] `MetricExportConfig.interval` was renamed to `intervalSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source JSDoc only and the key carried no describe at all, so a reader of the reference page could not tell 60 seconds from 60 milliseconds. Rename the key to `intervalSeconds`; the value (seconds) is unchanged. |
| **batch** | `{ enabled?: boolean; size?: integer }` | optional |  |
| **auth** | `{ type: Enum<'none' \| 'basic' \| 'bearer' \| 'api_key'>; username?: string; password?: string; token?: string; … }` | optional |  |
| **config** | `Record<string, any>` | optional | Additional configuration |

### Nested Shape: `MetricExportConfig.auth`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'none' \| 'basic' \| 'bearer' \| 'api_key'>` | ✅ | Auth type |
| **username** | `string` | optional |  |
| **password** | `string` | optional |  |
| **token** | `string` | optional |  |
| **apiKey** | `string` | optional |  |


---

## MetricLabels

Metric labels

**Type:** `Record<string, string>`


---

## MetricType

Metric type

### Allowed Values

* `counter`
* `gauge`
* `histogram`
* `summary`


---

## MetricUnit

Metric unit

### Allowed Values

* `nanoseconds`
* `microseconds`
* `milliseconds`
* `seconds`
* `minutes`
* `hours`
* `days`
* `bytes`
* `kilobytes`
* `megabytes`
* `gigabytes`
* `terabytes`
* `requests_per_second`
* `events_per_second`
* `bytes_per_second`
* `percent`
* `ratio`
* `count`
* `operations`
* `custom`


---

## MetricsConfig

Metrics configuration

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Configuration name (snake_case, max 64 chars) |
| **label** | `string` | ✅ | Display label |
| **enabled** | `boolean` | optional (default: `true`) |  |
| **metrics** | `{ name: string; label?: string; type: Enum<'counter' \| 'gauge' \| 'histogram' \| 'summary'>; unit?: Enum<'nanoseconds' \| 'microseconds' \| 'milliseconds' \| 'seconds' \| 'minutes' \| …>; … }[]` | optional (default: `[]`) |  |
| **defaultLabels** | `Record<string, string>` | optional (default: `{}`) | Metric labels |
| **aggregations** | `{ type: Enum<'sum' \| 'avg' \| 'min' \| 'max' \| 'count' \| 'p50' \| 'p75' \| 'p90' \| 'p95' \| 'p99' \| …>; window?: object; groupBy?: string[]; filters?: Record<string, any> }[]` | optional (default: `[]`) |  |
| **slis** | `{ name: string; label: string; description?: string; metric: string; … }[]` | optional (default: `[]`) |  |
| **slos** | `{ name: string; label: string; description?: string; sli: string; … }[]` | optional (default: `[]`) |  |
| **exports** | `{ type: Enum<'prometheus' \| 'openmetrics' \| 'graphite' \| 'statsd' \| 'influxdb' \| 'datadog' \| …>; endpoint?: string; intervalSeconds?: integer; batch?: object; … }[]` | optional (default: `[]`) |  |
| **collectionIntervalSeconds** | `integer` | optional (default: `15`) | Collection interval in seconds |
| **collectionInterval** | `never` | optional | [REMOVED] `MetricsConfig.collectionInterval` was renamed to `collectionIntervalSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source JSDoc only and the key carried no describe at all, so a reader of the reference page could not tell 15 seconds from 15 milliseconds. The qualifier is kept — `collectionIntervalSeconds`, not `intervalSeconds` — because `MetricExportConfig.intervalSeconds` is a different cadence one def over. Rename the key to `collectionIntervalSeconds`; the value (seconds) is unchanged. |
| **retention** | `{ durationSeconds?: integer; downsampling?: object[] }` | optional |  |
| **cardinalityLimits** | `{ maxLabelCombinations?: integer; onLimitExceeded?: Enum<'drop' \| 'sample' \| 'alert'> }` | optional |  |

### Nested Shape: `MetricsConfig.metrics[number]`

Metric definition

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Metric name (snake_case) |
| **label** | `string` | optional | Display label |
| **type** | `Enum<'counter' \| 'gauge' \| 'histogram' \| 'summary'>` | ✅ | Metric type |
| **unit** | `Enum<'nanoseconds' \| 'microseconds' \| 'milliseconds' \| 'seconds' \| 'minutes' \| …>` | optional | Metric unit |
| **description** | `string` | optional | Metric description |
| **labelNames** | `string[]` | optional (default: `[]`) | Label names |
| **histogram** | `{ type: Enum<'linear' \| 'exponential' \| 'explicit'>; linear?: object; exponential?: object; explicit?: object }` | optional | Histogram bucket configuration |
| **summary** | `{ quantiles?: number[]; maxAgeSeconds?: integer; ageBuckets?: integer }` | optional |  |
| **enabled** | `boolean` | optional (default: `true`) |  |

### Nested Shape: `MetricsConfig.aggregations[number]`

Metric aggregation configuration

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'sum' \| 'avg' \| 'min' \| 'max' \| 'count' \| 'p50' \| 'p75' \| 'p90' \| 'p95' \| 'p99' \| …>` | ✅ | Aggregation type |
| **window** | `{ durationSeconds: integer; sliding?: boolean; slideInterval?: integer }` | optional |  |
| **groupBy** | `string[]` | optional | Group by label names |
| **filters** | `Record<string, any>` | optional | Filter criteria |

### Nested Shape: `MetricsConfig.slis[number]`

Service Level Indicator

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | SLI name (snake_case) |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | SLI description |
| **metric** | `string` | ✅ | Base metric name |
| **type** | `Enum<'availability' \| 'latency' \| 'throughput' \| 'error_rate' \| 'saturation' \| 'custom'>` | ✅ | SLI type |
| **successCriteria** | `{ threshold: number; operator: Enum<'lt' \| 'lte' \| 'gt' \| 'gte' \| 'eq'>; percentile?: number }` | ✅ | Success criteria — a structured threshold rule. A CEL predicate is NOT accepted here: that arm was removed in 17.5.0 because nothing evaluated it. |
| **window** | `{ durationSeconds: integer; rolling?: boolean }` | ✅ | Measurement window |
| **enabled** | `boolean` | optional (default: `true`) |  |

### Nested Shape: `MetricsConfig.slos[number]`

Service Level Objective

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | SLO name (snake_case) |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | SLO description |
| **sli** | `string` | ✅ | SLI name |
| **target** | `number` | ✅ | Target percentage |
| **period** | `{ type: Enum<'rolling' \| 'calendar'>; durationSeconds?: integer; calendar?: Enum<'daily' \| 'weekly' \| 'monthly' \| 'quarterly' \| 'yearly'> }` | ✅ | Time period |
| **errorBudget** | `{ enabled?: boolean; alertThreshold?: number; burnRateWindows?: object[] }` | optional |  |
| **alerts** | `{ name: string; severity: Enum<'info' \| 'warning' \| 'critical'>; condition: object }[]` | optional (default: `[]`) |  |
| **enabled** | `boolean` | optional (default: `true`) |  |

### Nested Shape: `MetricsConfig.exports[number]`

Metric export configuration

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'prometheus' \| 'openmetrics' \| 'graphite' \| 'statsd' \| 'influxdb' \| 'datadog' \| …>` | ✅ | Export type |
| **endpoint** | `string` | optional | Export endpoint |
| **intervalSeconds** | `integer` | optional (default: `60`) | Export interval in seconds |
| **interval** | `never` | optional | [REMOVED] `MetricExportConfig.interval` was renamed to `intervalSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source JSDoc only and the key carried no describe at all, so a reader of the reference page could not tell 60 seconds from 60 milliseconds. Rename the key to `intervalSeconds`; the value (seconds) is unchanged. |
| **batch** | `{ enabled?: boolean; size?: integer }` | optional |  |
| **auth** | `{ type: Enum<'none' \| 'basic' \| 'bearer' \| 'api_key'>; username?: string; password?: string; token?: string; … }` | optional |  |
| **config** | `Record<string, any>` | optional | Additional configuration |

### Nested Shape: `MetricsConfig.retention`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **durationSeconds** | `integer` | optional (default: `604800`) | Retention duration in seconds |
| **period** | `never` | optional | [REMOVED] `MetricsConfig.retention.period` was renamed to `durationSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source JSDoc only and the key carried no describe at all, so a reader of the reference page could not tell 604800 seconds from 604800 milliseconds. The new name is not `periodSeconds`: `period` is calendar vocabulary elsewhere in this spec (`ServiceLevelObjective.period.type` selects rolling or calendar, `PluginRegistryEntry.pricing.billingPeriod` is monthly or yearly), so it would have kept the ambiguous half of the name, and `durationSeconds` is what this file already calls a length of time. Rename the key to `durationSeconds`; the value (seconds) is unchanged. |
| **downsampling** | `{ afterSeconds: integer; resolution: integer }[]` | optional |  |


---

## ServiceLevelIndicator

Service Level Indicator

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | SLI name (snake_case) |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | SLI description |
| **metric** | `string` | ✅ | Base metric name |
| **type** | `Enum<'availability' \| 'latency' \| 'throughput' \| 'error_rate' \| 'saturation' \| 'custom'>` | ✅ | SLI type |
| **successCriteria** | `{ threshold: number; operator: Enum<'lt' \| 'lte' \| 'gt' \| 'gte' \| 'eq'>; percentile?: number }` | ✅ | Success criteria — a structured threshold rule. A CEL predicate is NOT accepted here: that arm was removed in 17.5.0 because nothing evaluated it. |
| **window** | `{ durationSeconds: integer; rolling?: boolean }` | ✅ | Measurement window |
| **enabled** | `boolean` | optional (default: `true`) |  |

### Nested Shape: `ServiceLevelIndicator.successCriteria`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **threshold** | `number` | ✅ | Threshold value |
| **operator** | `Enum<'lt' \| 'lte' \| 'gt' \| 'gte' \| 'eq'>` | ✅ | Comparison operator |
| **percentile** | `number` | optional | Percentile (0-1) |

### Nested Shape: `ServiceLevelIndicator.window`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **durationSeconds** | `integer` | ✅ | Window duration in seconds |
| **size** | `never` | optional | [REMOVED] The aggregation/SLI window key `size` was renamed to `durationSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. The new name is not `sizeSeconds`: `size` means a byte or row count everywhere else in this spec, so the rename drops it rather than bolting a unit onto it. Rename `window.size` to `window.durationSeconds` on both MetricAggregationConfig and ServiceLevelIndicator; the value (seconds) is unchanged. |
| **rolling** | `boolean` | optional (default: `true`) |  |


---

## ServiceLevelObjective

Service Level Objective

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | SLO name (snake_case) |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | SLO description |
| **sli** | `string` | ✅ | SLI name |
| **target** | `number` | ✅ | Target percentage |
| **period** | `{ type: Enum<'rolling' \| 'calendar'>; durationSeconds?: integer; calendar?: Enum<'daily' \| 'weekly' \| 'monthly' \| 'quarterly' \| 'yearly'> }` | ✅ | Time period |
| **errorBudget** | `{ enabled?: boolean; alertThreshold?: number; burnRateWindows?: object[] }` | optional |  |
| **alerts** | `{ name: string; severity: Enum<'info' \| 'warning' \| 'critical'>; condition: object }[]` | optional (default: `[]`) |  |
| **enabled** | `boolean` | optional (default: `true`) |  |

### Nested Shape: `ServiceLevelObjective.period`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'rolling' \| 'calendar'>` | ✅ | Period type |
| **durationSeconds** | `integer` | optional | Duration in seconds |
| **duration** | `never` | optional | [REMOVED] `ServiceLevelObjective.period.duration` was renamed to `durationSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `durationSeconds`; the value (seconds) is unchanged. |
| **calendar** | `Enum<'daily' \| 'weekly' \| 'monthly' \| 'quarterly' \| 'yearly'>` | optional |  |

### Nested Shape: `ServiceLevelObjective.alerts[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Alert name |
| **severity** | `Enum<'info' \| 'warning' \| 'critical'>` | ✅ | Alert severity |
| **condition** | `{ type: Enum<'slo_breach' \| 'error_budget' \| 'burn_rate'>; threshold?: number }` | ✅ | Alert condition |


---

## TimeSeries

Time series

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Series name |
| **labels** | `Record<string, string>` | optional | Series labels |
| **dataPoints** | `{ timestamp: string; value: number; labels?: Record<string, string> }[]` | ✅ | Data points |
| **startTime** | `string` | optional | Start time |
| **endTime** | `string` | optional | End time |

### Nested Shape: `TimeSeries.dataPoints[number]`

Time series data point

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ | Timestamp |
| **value** | `number` | ✅ | Value |
| **labels** | `Record<string, string>` | optional | Labels |


---

## TimeSeriesDataPoint

Time series data point

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ | Timestamp |
| **value** | `number` | ✅ | Value |
| **labels** | `Record<string, string>` | optional | Labels |


---

