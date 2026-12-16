// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The standard error codes as a plain array, grouped by the HTTP status family
 * each one answers with.
 *
 * Declared here (#40029, the enum twins) so a browser consumer can read the
 * codes without linking zod: `./errors.zod.ts` builds `StandardErrorCode` from
 * this array (`z.enum(STANDARD_ERROR_CODES, { error })`, one declaration of the
 * values, the retired-spelling error map unchanged) and re-exports it, so
 * `@objectstack/spec/api` serves the SAME array `@objectstack/spec/browser-safe`
 * does, and `StandardErrorCode.options` keeps listing the same codes in the same
 * order. The retired codes and their prescriptions stay in
 * `./retired-error-codes.ts`. This module is in the `./browser-safe` graph,
 * which `check:browser-reachable-entries` holds zod-free across every chunk it
 * reaches — ⛔ no `zod` import here, direct or through a relative hop.
 */

/** The values of `StandardErrorCode` (`./errors.zod.ts`), in its order. */
export const STANDARD_ERROR_CODES = [
  // Validation Errors (400)
  'VALIDATION_ERROR',           // Generic validation failure
  'INVALID_FIELD',              // Invalid field value
  'MISSING_REQUIRED_FIELD',     // Required field missing
  'INVALID_FORMAT',             // Field format invalid (e.g., email, date)
  'VALUE_TOO_LONG',             // Field value exceeds max length
  'VALUE_TOO_SHORT',            // Field value below min length
  'VALUE_OUT_OF_RANGE',         // Numeric value out of range
  'INVALID_REFERENCE',          // Invalid foreign key reference
  'DUPLICATE_VALUE',            // Unique constraint violation
  'INVALID_QUERY',              // Malformed query syntax
  'INVALID_FILTER',             // Invalid filter expression
  'INVALID_SORT',               // Invalid sort specification
  'MAX_RECORDS_EXCEEDED',       // Query would return too many records
  
  // Authentication Errors (401)
  'UNAUTHENTICATED',            // No valid authentication provided
  'INVALID_CREDENTIALS',        // Wrong username/password
  'EXPIRED_TOKEN',              // Authentication token expired
  'INVALID_TOKEN',              // Authentication token invalid
  'SESSION_EXPIRED',            // User session expired
  'MFA_REQUIRED',               // Multi-factor authentication required
  'EMAIL_NOT_VERIFIED',         // Email verification required
  
  // Authorization Errors (403)
  'PERMISSION_DENIED',          // User lacks required permission
  'INSUFFICIENT_PRIVILEGES',    // Operation requires higher privileges
  'FIELD_NOT_ACCESSIBLE',       // Field-level security restriction
  'RECORD_NOT_ACCESSIBLE',      // Sharing rule restriction
  'LICENSE_REQUIRED',           // Feature requires license
  'IP_RESTRICTED',              // IP address not allowed
  'TIME_RESTRICTED',            // Access outside allowed time window
  
  // Not Found Errors (404)
  'RESOURCE_NOT_FOUND',         // Generic resource not found
  'OBJECT_NOT_FOUND',           // Object/table not found
  'RECORD_NOT_FOUND',           // Record with given ID not found
  'FIELD_NOT_FOUND',            // Field not found in object
  'ENDPOINT_NOT_FOUND',         // API endpoint not found
  
  // Conflict Errors (409)
  'RESOURCE_CONFLICT',          // Generic resource conflict
  'CONCURRENT_MODIFICATION',    // Record modified by another user
  'DELETE_RESTRICTED',          // Cannot delete due to dependencies
  'DUPLICATE_RECORD',           // Record already exists
  'LOCK_CONFLICT',              // Record is locked by another process
  
  // Request Errors (405/428)
  'METHOD_NOT_ALLOWED',         // Route exists but the HTTP method is not supported
  'PRECONDITION_REQUIRED',      // Request is missing a required precondition (e.g. environment scope)

  // Rate Limiting (429)
  'RATE_LIMIT_EXCEEDED',        // Too many requests
  'QUOTA_EXCEEDED',             // API quota exceeded

  // Server Errors (500)
  'INTERNAL_ERROR',             // Generic internal server error
  'DATABASE_ERROR',             // Database operation failed
  'TIMEOUT',                    // Operation timed out
  'SERVICE_UNAVAILABLE',        // Service temporarily unavailable
  'NOT_IMPLEMENTED',            // Feature not yet implemented
  
  // External Service Errors (502/503)
  'EXTERNAL_SERVICE_ERROR',     // External API call failed
  'INTEGRATION_ERROR',          // Integration service error
  'WEBHOOK_DELIVERY_FAILED',    // Webhook delivery failed
] as const;
