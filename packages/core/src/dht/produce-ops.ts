/**
 * Produce ChainOps from Records (Holochain 0.7)
 *
 * This module implements the logic for generating `ChainOp`s from a source
 * chain `Record`, ported faithfully from Rust's `produce_ops_from_record`:
 * `holochain/crates/holochain_types/src/op.rs` (tag `holochain-0.7.0-rc.5`).
 */

import type { Action, Entry, Record, Signature, SignedAction } from "@holochain/client";

import {
  type ChainOp,
  ChainOpType,
  type OpEntry,
  actionToOpTypes,
  opEntryActionOnly,
  opEntryHidden,
  opEntryPresent,
} from "./dht-op-types";

import { isNewEntryAction } from "../types/holochain-types";

// ============================================================================
// Record accessors
// ============================================================================

/**
 * Extract the entry from a Record, if disclosed.
 *
 * `Record.entry` (client-js `RecordEntry`) is `{ Present: Entry }` when the
 * entry is included, or one of `{ Hidden }` / `{ NotApplicable }` /
 * `{ NotStored }` otherwise - all three of which this treats as "no entry",
 * mirroring Rust's `RecordEntry::as_option()`.
 */
function extractEntryFromRecord(record: Record): Entry | undefined {
  const recordEntry = record.entry;
  if (recordEntry && typeof recordEntry === "object" && "Present" in recordEntry) {
    return (recordEntry as { Present: Entry }).Present;
  }
  return undefined;
}

function getActionFromRecord(record: Record): Action {
  return record.signed_action.hashed.content;
}

function getSignatureFromRecord(record: Record): Signature {
  return record.signed_action.signature;
}

// ============================================================================
// Op Production
// ============================================================================

/**
 * Build the `OpEntry` payload for an entry-carrying op type
 * (`CreateRecord`/`CreateEntry`/`UpdateEntry`/`UpdateRecord`).
 *
 * Ported from Rust's `produce_ops_from_record`: an action whose data has no
 * associated entry at all (anything but `Create`/`Update`) always yields
 * `ActionOnly` - this only actually arises for `CreateRecord`, since the
 * other three entry-carrying op types are only ever produced for
 * `Create`/`Update` actions (see `actionToOpTypes`). An entry-bearing action
 * yields `Present` when the entry is available on the record, or `Hidden`
 * when it isn't (private entry, or simply not disclosed on this `Record`).
 */
function buildOpEntry(action: Action, entry: Entry | undefined): OpEntry {
  if (!isNewEntryAction(action)) {
    return opEntryActionOnly();
  }
  return entry !== undefined ? opEntryPresent(entry) : opEntryHidden();
}

/**
 * Build a single `ChainOp` for `opType` from a record's signed action and
 * entry. Mirrors Rust's `ChainOp::from_type`.
 */
function buildChainOp(
  opType: ChainOpType,
  signedAction: SignedAction,
  action: Action,
  entry: Entry | undefined
): ChainOp {
  switch (opType) {
    case ChainOpType.CreateRecord:
      return { type: ChainOpType.CreateRecord, signedAction, opEntry: buildOpEntry(action, entry) };
    case ChainOpType.CreateEntry:
      return { type: ChainOpType.CreateEntry, signedAction, opEntry: buildOpEntry(action, entry) };
    case ChainOpType.AgentActivity:
      return { type: ChainOpType.AgentActivity, signedAction };
    case ChainOpType.UpdateEntry:
      return { type: ChainOpType.UpdateEntry, signedAction, opEntry: buildOpEntry(action, entry) };
    case ChainOpType.UpdateRecord:
      return { type: ChainOpType.UpdateRecord, signedAction, opEntry: buildOpEntry(action, entry) };
    case ChainOpType.DeleteEntry:
      return { type: ChainOpType.DeleteEntry, signedAction };
    case ChainOpType.DeleteRecord:
      return { type: ChainOpType.DeleteRecord, signedAction };
    case ChainOpType.CreateLink:
      return { type: ChainOpType.CreateLink, signedAction };
    case ChainOpType.DeleteLink:
      return { type: ChainOpType.DeleteLink, signedAction };
  }
}

/**
 * Produce all `ChainOp`s for a `Record`.
 *
 * Ported faithfully from Rust's `produce_ops_from_record`
 * (`holochain_types::op`, tag `holochain-0.7.0-rc.5`):
 *
 * ```rust
 * for op_type in action_to_op_types(action) {
 *     if op_type == ChainOpType::CreateEntry && entry.is_none() {
 *         continue;
 *     }
 *     ...
 * }
 * ```
 *
 * `CreateEntry` is the *only* op type skipped outright when the entry isn't
 * available - `UpdateEntry` and `UpdateRecord` are still produced (carrying
 * a `Hidden` `OpEntry`) even when the record's entry is absent.
 */
export function produceOpsFromRecord(record: Record): ChainOp[] {
  const action = getActionFromRecord(record);
  const signature = getSignatureFromRecord(record);
  const entry = extractEntryFromRecord(record);
  const signedAction: SignedAction = { data: action, signature };

  const ops: ChainOp[] = [];
  for (const opType of actionToOpTypes(action)) {
    if (opType === ChainOpType.CreateEntry && entry === undefined) {
      continue;
    }
    ops.push(buildChainOp(opType, signedAction, action, entry));
  }
  return ops;
}
