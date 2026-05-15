/**
 * Pre-commit system validation
 *
 * HWC authors its own source chain, so most of Holochain's system validation
 * holds *by construction* — host functions build action/entry hashes, sequence
 * numbers, prev_action links and signatures correctly rather than checking
 * received data. See ARCHITECTURE.md "System Validation: Constructed vs. Checked".
 *
 * The checks below are the sys-validation invariants that cannot be satisfied by
 * construction because they depend on guest input or resource limits. They are
 * run inline by the create/update/create_link/delete/delete_link host functions
 * before any record is buffered. A thrown error aborts the zome call and rolls
 * back the transaction.
 *
 * Reference: holochain/crates/holochain/src/core/sys_validate.rs
 */

import type { ChainHead } from "../storage/types";

/**
 * 4 MB limit on App entry size.
 * Reference: sys_validate.rs MAX_ENTRY_SIZE / ENTRY_SIZE_LIMIT (4 * 1000 * 1000).
 */
export const MAX_ENTRY_SIZE = 4 * 1000 * 1000;

/**
 * 1 KB limit on LinkTag size.
 * Reference: sys_validate.rs MAX_TAG_SIZE (1000).
 */
export const MAX_TAG_SIZE = 1000;

/**
 * Check that an App entry is within the size limit.
 *
 * `entryContent` is the serialized App entry payload — the equivalent of
 * Holochain's `AppEntryBytes`, which is what `check_entry_size` measures.
 *
 * Reference: sys_validate.rs check_entry_size -> ValidationOutcome::EntryTooLarge
 *
 * @throws Error if the entry exceeds MAX_ENTRY_SIZE
 */
export function checkEntrySize(entryContent: Uint8Array): void {
  if (entryContent.length > MAX_ENTRY_SIZE) {
    throw new Error(
      `EntryTooLarge: entry is ${entryContent.length} bytes, exceeds MAX_ENTRY_SIZE of ${MAX_ENTRY_SIZE}`
    );
  }
}

/**
 * Check that a link tag is within the size limit.
 *
 * Reference: sys_validate.rs check_tag_size -> ValidationOutcome::TagTooLarge
 *
 * @throws Error if the tag exceeds MAX_TAG_SIZE
 */
export function checkTagSize(tag: Uint8Array): void {
  if (tag.length > MAX_TAG_SIZE) {
    throw new Error(
      `TagTooLarge: link tag is ${tag.length} bytes, exceeds MAX_TAG_SIZE of ${MAX_TAG_SIZE}`
    );
  }
}

/**
 * Check that a new action's timestamp is not earlier than the previous action's.
 *
 * Host functions use `Date.now()`, which is monotonic in practice but unguarded —
 * a backward clock step would otherwise produce an action that real Holochain
 * sys-validation rejects. With no chain head (genesis path) there is nothing to
 * compare against.
 *
 * Reference: sys_validate.rs check_prev_timestamp -> PrevActionErrorKind::Timestamp
 *
 * @param timestampMicros - new action timestamp, microseconds
 * @param chainHead - current chain head, or null for a new chain
 * @throws Error if the new timestamp is earlier than the chain head timestamp
 */
export function checkPrevTimestamp(
  timestampMicros: number,
  chainHead: ChainHead | null
): void {
  if (!chainHead) return;
  const current = BigInt(timestampMicros);
  if (current < chainHead.timestamp) {
    throw new Error(
      `PrevActionError(Timestamp): new action timestamp ${current} is earlier than ` +
        `previous action timestamp ${chainHead.timestamp}`
    );
  }
}
