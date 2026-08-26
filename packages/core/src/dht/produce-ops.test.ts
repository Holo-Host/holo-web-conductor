/**
 * Tests for produce-ops.ts (Holochain 0.7)
 *
 * Focused on `produceOpsFromRecord`'s `RecordEntry` -> `OpEntry` mapping
 * (`opEntryFromRecordEntry`, a port of Rust's `record_entry_to_op_entry` in
 * `holochain/crates/holochain/src/core/sys_validate.rs`), since that mapping
 * determines the exact wire bytes `op-serialization.ts` produces and is easy
 * to get subtly wrong (see `dht-op.test.ts` for `dht-op-types.ts` coverage).
 */

import { describe, it, expect } from "vitest";
import {
  ActionType,
  HoloHashType,
  hashFrom32AndType,
  type Action,
  type ActionHash,
  type AgentPubKey,
  type Entry,
  type EntryHash,
  type Record as HolochainRecord,
  type RecordEntry,
  type Signature,
} from "@holochain/client";

import {
  ChainOpType,
  opEntryActionOnly,
  opEntryHidden,
  opEntryPresent,
  type ChainOp,
} from "./dht-op-types";
import { produceOpsFromRecord } from "./produce-ops";

// ============================================================================
// Test Helpers
// ============================================================================

function mockCore32(seed: number): Uint8Array {
  const core = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    core[i] = (i * 17 + seed) % 256;
  }
  return core;
}

function mockEntryHash(seed: number): EntryHash {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Entry) as EntryHash;
}

function mockActionHash(seed: number): ActionHash {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Action) as ActionHash;
}

function mockAgentPubKey(seed: number): AgentPubKey {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Agent) as AgentPubKey;
}

function mockEntry(): Entry {
  return { entry_type: "App", entry: new Uint8Array([1, 2, 3, 4, 5]) } as unknown as Entry;
}

/** A `Create` action - entry-bearing, so `CreateRecord`'s `OpEntry` tracks `opEntryFromRecordEntry`. */
function mockCreateAction(): Action {
  return {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 4,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.Create,
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: "Public" } },
      entry_hash: mockEntryHash(3),
    },
  } as unknown as Action;
}

function mockRecord(action: Action, recordEntry: RecordEntry): HolochainRecord {
  return {
    signed_action: {
      hashed: {
        hash: mockActionHash(100),
        content: action,
      },
      signature: new Uint8Array(64).fill(0xaa) as unknown as Signature,
    },
    entry: recordEntry,
  };
}

function findOp(ops: ChainOp[], type: ChainOpType): ChainOp {
  const op = ops.find((o) => o.type === type);
  if (!op) throw new Error(`no ${type} op produced`);
  return op;
}

// ============================================================================
// Tests: RecordEntry -> OpEntry mapping (record_entry_to_op_entry port)
// ============================================================================

describe("produceOpsFromRecord: RecordEntry -> OpEntry mapping", () => {
  it("Present -> OpEntry::Present", () => {
    const entry = mockEntry();
    const record = mockRecord(mockCreateAction(), { Present: entry });

    const ops = produceOpsFromRecord(record);
    const createRecord = findOp(ops, ChainOpType.CreateRecord);
    expect("opEntry" in createRecord && createRecord.opEntry).toEqual(opEntryPresent(entry));
  });

  it("Hidden -> OpEntry::Hidden", () => {
    const record = mockRecord(mockCreateAction(), { Hidden: undefined } as unknown as RecordEntry);

    const ops = produceOpsFromRecord(record);
    const createRecord = findOp(ops, ChainOpType.CreateRecord);
    expect("opEntry" in createRecord && createRecord.opEntry).toEqual(opEntryHidden());
  });

  it("NotApplicable -> OpEntry::ActionOnly (not Hidden)", () => {
    const record = mockRecord(mockCreateAction(), {
      NotApplicable: undefined,
    } as unknown as RecordEntry);

    const ops = produceOpsFromRecord(record);
    const createRecord = findOp(ops, ChainOpType.CreateRecord);
    expect("opEntry" in createRecord && createRecord.opEntry).toEqual(opEntryActionOnly());
  });

  it("NotStored -> OpEntry::ActionOnly (not Hidden)", () => {
    const record = mockRecord(mockCreateAction(), {
      NotStored: undefined,
    } as unknown as RecordEntry);

    const ops = produceOpsFromRecord(record);
    const createRecord = findOp(ops, ChainOpType.CreateRecord);
    expect("opEntry" in createRecord && createRecord.opEntry).toEqual(opEntryActionOnly());
  });

  it("CreateEntry op is still skipped when the entry isn't Present, regardless of which non-Present state", () => {
    for (const recordEntry of [
      { Hidden: undefined },
      { NotApplicable: undefined },
      { NotStored: undefined },
    ] as unknown as RecordEntry[]) {
      const ops = produceOpsFromRecord(mockRecord(mockCreateAction(), recordEntry));
      expect(ops.some((o) => o.type === ChainOpType.CreateEntry)).toBe(false);
    }
  });
});
