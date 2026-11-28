# Supplier Security — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Supplier Security Protocol — ISO 27001:2022 (A.5.19–A.5.22)

Defines schemas for supplier information security management including
risk assessment, security requirements, monitoring, and change control.

See also: https://www.iso.org/standard/27001

> **Source:** `packages/spec/src/system/supplier-security.zod.ts`

## TypeScript Usage

```typescript
import { SupplierAssessmentStatusSchema, SupplierRiskLevelSchema, SupplierSecurityAssessmentSchema, SupplierSecurityPolicySchema, SupplierSecurityRequirementSchema } from '@objectstack/spec/system';
import type { SupplierAssessmentStatus, SupplierRiskLevel, SupplierSecurityAssessment, SupplierSecurityPolicy, SupplierSecurityRequirement } from '@objectstack/spec/system';

// Validate data
const result = SupplierAssessmentStatusSchema.parse(data);
```

---

## SupplierAssessmentStatus

### Allowed Values

* `pending`
* `in_progress`
* `completed`
* `expired`
* `failed`


---

## SupplierRiskLevel

### Allowed Values

* `critical`
* `high`
* `medium`
* `low`


---

## SupplierSecurityAssessment

Supplier security assessment record per ISO 27001:2022 A.5.19–A.5.21

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **supplierId** | `string` | ✅ | Unique supplier identifier |
| **supplierName** | `string` | ✅ | Supplier display name |
| **riskLevel** | `Enum<'critical' \| 'high' \| 'medium' \| 'low'>` | ✅ | Supplier risk classification |
| **status** | `Enum<'pending' \| 'in_progress' \| 'completed' \| 'expired' \| 'failed'>` | ✅ | Assessment status |
| **assessedBy** | `string` | ✅ | Assessor user ID or team |
| **assessedAt** | `integer` | ✅ | Assessment timestamp |
| **validUntil** | `integer` | ✅ | Assessment validity expiry timestamp |
| **requirements** | `{ id: string; description: string; controlReference?: string; mandatory?: boolean; … }[]` | ✅ | Security requirements and their compliance status |
| **overallCompliant** | `boolean` | ✅ | Whether supplier meets all mandatory requirements |
| **dataClassificationsShared** | `Enum<'pii' \| 'phi' \| 'pci' \| 'financial' \| 'confidential' \| 'internal' \| 'public'>[]` | optional | Data classifications shared with supplier |
| **servicesProvided** | `string[]` | optional | Services provided by this supplier |
| **certifications** | `string[]` | optional | Supplier certifications (e.g., ISO 27001, SOC 2) |
| **remediationItems** | `{ requirementId: string; action: string; deadline: integer; status?: Enum<'pending' \| 'in_progress' \| 'completed'> }[]` | optional | Remediation items for non-compliant requirements |
| **metadata** | `Record<string, any>` | optional | Custom metadata key-value pairs |

### Nested Shape: `SupplierSecurityAssessment.requirements[number]`

Individual supplier security requirement

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Requirement identifier |
| **description** | `string` | ✅ | Requirement description |
| **controlReference** | `string` | optional | ISO 27001 control reference |
| **mandatory** | `boolean` | optional (default: `true`) | Whether this requirement is mandatory |
| **compliant** | `boolean` | optional | Whether the supplier meets this requirement |
| **evidence** | `string` | optional | Compliance evidence or assessment notes |

### Nested Shape: `SupplierSecurityAssessment.remediationItems[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **requirementId** | `string` | ✅ | Non-compliant requirement ID |
| **action** | `string` | ✅ | Required remediation action |
| **deadline** | `integer` | ✅ | Remediation deadline timestamp (Unix milliseconds) |
| **status** | `Enum<'pending' \| 'in_progress' \| 'completed'>` | optional (default: `"pending"`) | Remediation status |


---

## SupplierSecurityPolicy

Organization-level supplier security management policy per ISO 27001:2022

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable supplier security management |
| **reassessmentIntervalDays** | `number` | optional (default: `365`) | Supplier reassessment interval in days |
| **requirePreOnboardingAssessment** | `boolean` | optional (default: `true`) | Require security assessment before supplier onboarding |
| **formalAssessmentThreshold** | `Enum<'critical' \| 'high' \| 'medium' \| 'low'>` | optional (default: `"medium"`) | Minimum risk level requiring formal assessment |
| **monitorChanges** | `boolean` | optional (default: `true`) | Monitor supplier security posture changes |
| **requiredCertifications** | `string[]` | optional (default: `[]`) | Required certifications for critical-risk suppliers |


---

## SupplierSecurityRequirement

Individual supplier security requirement

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Requirement identifier |
| **description** | `string` | ✅ | Requirement description |
| **controlReference** | `string` | optional | ISO 27001 control reference |
| **mandatory** | `boolean` | optional (default: `true`) | Whether this requirement is mandatory |
| **compliant** | `boolean` | optional | Whether the supplier meets this requirement |
| **evidence** | `string` | optional | Compliance evidence or assessment notes |


---

