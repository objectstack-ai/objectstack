/**
 * The record forms' upload-in-flight gate (objectui#10166). It lives in
 * `@object-ui/fields`, beside the signal it reads, because the record page
 * holds its Save on the same gate (objectstack#44729).
 */
export { useUploadGate, UploadGateProvider, UploadInFlightNotice, type UploadGate } from '@object-ui/fields';
