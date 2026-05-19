# Plan: Pre-commit System Validation

## Background

HWC runs **app validation** (the integrity zome `validate` callback) inline before
committing records, but runs **none of Holochain's system validation**
(`holochain/crates/holochain/src/core/sys_validate.rs`).

Most sys-validation invariants hold in HWC *by construction* — HWC authors its own
chain, so it builds the fields correctly rather than checking received data. But a
few sys-validation checks guard against bad *guest input* or *resource limits* and
therefore cannot be satisfied by construction. Those are currently unenforced: an
oversized entry or link tag commits locally and is only rejected later by peers.

## Constructed vs. Checked

| Sys-validation concern | HWC status | Action |
|---|---|---|
| Action/entry/prev hashes, signature, seq, prev_action, author, DNA action | Correct **by construction** in host fns / genesis | Document only |
| Update/Delete/DeleteLink reference exists + correct kind | Already **checked** inline in `update.ts`/`delete.ts`/`delete_link.ts` | Document only |
| Entry size <= `MAX_ENTRY_SIZE` (4 MB) | **Not checked** | Add check |
| Link tag size <= `MAX_TAG_SIZE` (1 KB) | **Not checked** | Add check |
| Timestamp monotonic (>= prev action) | **Not checked** (unguarded `Date.now()`) | Add check |
| No action after `CloseChain` | N/A — HWC has no `close_chain` host fn | Document as N/A |
| Update entry-type matches original (`UpdateTypeMismatch`) | Out of scope — HWC update derives type from manifest | Note as known gap |

## Implementation

1. **New module** `packages/core/src/ribosome/sys-validate.ts`
   - `MAX_ENTRY_SIZE = 4_000_000`, `MAX_TAG_SIZE = 1000` (mirrors `sys_validate.rs`)
   - `checkEntrySize(entryContent: Uint8Array)` — throws `EntryTooLarge` style error
   - `checkTagSize(tag: Uint8Array)` — throws `TagTooLarge` style error
   - `checkPrevTimestamp(timestampMicros, chainHead)` — throws if current < prev
   - Each function mirrors a `sys_validate.rs` function and cites it.

2. **Wire into host functions** (fail fast, before `putAction`/`putEntry`):
   - `create.ts` — `checkEntrySize`, `checkPrevTimestamp`
   - `update.ts` — `checkEntrySize`, `checkPrevTimestamp`
   - `create_link.ts` — `checkTagSize`, `checkPrevTimestamp`
   - `delete.ts` — `checkPrevTimestamp`
   - `delete_link.ts` — `checkPrevTimestamp`
   A thrown error aborts the zome call and rolls back the transaction (existing
   pattern — `update.ts`/`delete.ts` already throw on missing references).

3. **Documentation** — new ARCHITECTURE.md section
   "System Validation: Constructed vs. Checked" with the table above.

4. **Tests** — `sys-validate.test.ts` unit tests for each check (boundary + reject).

## Out of scope

- Counterfeit/signature verification (HWC signs; never receives foreign actions
  on the author path).
- DHT-dependent sys validation (dependency resolution, warrants, countersigning).
- `UpdateTypeMismatch` — addressed in a separate commit: `update.ts` now derives
  the new entry type from the original action, making the types equal by
  construction (no runtime check needed).
