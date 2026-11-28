/** Plain words for a typed records/profile storage failure (a code only; never error text or data). */
import type { RecordsErrorCode } from '@sd/records';

export const RECORDS_ERROR_TEXT: Readonly<Record<RecordsErrorCode, string>> = {
  crypto_unavailable: 'this browser did not offer the encryption Square Deal needs',
  idb_unavailable: 'this browser did not offer on-device storage',
  open_failed: 'on-device storage could not be opened',
  key_unavailable: 'the encryption key could not be created or read',
  schema: 'stored data was not readable', integrity: 'stored data was not readable', decrypt_failed: 'stored data was not readable',
  unsupported_version: 'stored data is from a newer version', exists: 'a record already exists', not_found: 'a record was not found',
  simulated_rejected: 'simulated data was refused', id_conflict: 'a record conflicted', write_failed: 'writing failed',
  conflict_retry_exhausted: 'writing failed', store_closed: 'storage was closed', delete_blocked: 'deleting was blocked',
};
