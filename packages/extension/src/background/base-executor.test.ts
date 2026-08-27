/**
 * Tests for base-executor.ts's `transportedRecordToRecord`.
 *
 * Focused on the inbound transport parse: `ribosome-worker.ts`'s outbound
 * conversion (`pendingRecordsForTransport`) emits all four `RecordEntry`
 * variants as object-keyed transport form - `{ Present: {...} }`,
 * `{ NA: null }`, `{ Hidden: null }`, `{ NotStored: null }` - but
 * `transportedRecordToRecord` previously only handled `Present`/`NA`,
 * leaving `entry` as `undefined` for `Hidden`/`NotStored`. That landmine
 * only detonates downstream: `produceOpsFromRecord()` does an `in` check on
 * `record.entry` with no `undefined` guard, so an inbound Hidden/NotStored
 * record would throw when published. These tests exercise the full
 * round-trip (transport parse -> produceOpsFromRecord) for all four
 * variants to make sure that landmine stays defused.
 */

import { describe, it, expect } from "vitest";
import { ActionType } from "@holochain/client";
import { produceOpsFromRecord, ChainOpType } from "@hwc/core/dht";
import { transportedRecordToRecord } from "./base-executor";

function transportedActionContent() {
  return {
    header: {
      author: Array.from(new Uint8Array(39).fill(1)),
      timestamp: Date.now() * 1000,
      action_seq: 4,
      prev_action: Array.from(new Uint8Array(39).fill(2)),
    },
    data: {
      type: ActionType.Create,
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: "Public" } },
      entry_hash: Array.from(new Uint8Array(39).fill(3)),
    },
  };
}

/** A transported record as ribosome-worker.ts's outbound conversion emits it. */
function transportedRecord(entry: unknown) {
  return {
    signed_action: {
      hashed: {
        content: transportedActionContent(),
        hash: Array.from(new Uint8Array(39).fill(4)),
      },
      signature: Array.from(new Uint8Array(64).fill(5)),
    },
    entry,
  };
}

describe("transportedRecordToRecord", () => {
  it("round-trips Present entries", () => {
    const record = transportedRecordToRecord(
      transportedRecord({
        Present: { entry_type: "App", entry: Array.from([1, 2, 3]) },
      })
    );

    expect(record.entry).toEqual({
      Present: { entry_type: "App", entry: new Uint8Array([1, 2, 3]) },
    });
    expect(() => produceOpsFromRecord(record)).not.toThrow();
  });

  it("round-trips NA entries", () => {
    const record = transportedRecordToRecord(transportedRecord({ NA: null }));

    expect(record.entry).toEqual({ NA: undefined });
    const ops = produceOpsFromRecord(record);
    expect(ops.some((o) => o.type === ChainOpType.CreateEntry)).toBe(false);
  });

  it("round-trips Hidden entries without leaving `entry` undefined", () => {
    const record = transportedRecordToRecord(transportedRecord({ Hidden: null }));

    expect(record.entry).toEqual({ Hidden: undefined });
    expect(record.entry).not.toBeUndefined();
    // Previously `entry` fell through to `undefined` here, which made
    // produceOpsFromRecord throw on its unguarded `"Present" in record.entry`.
    expect(() => produceOpsFromRecord(record)).not.toThrow();
    const ops = produceOpsFromRecord(record);
    expect(ops.some((o) => o.type === ChainOpType.CreateEntry)).toBe(false);
  });

  it("round-trips NotStored entries without leaving `entry` undefined", () => {
    const record = transportedRecordToRecord(transportedRecord({ NotStored: null }));

    expect(record.entry).toEqual({ NotStored: undefined });
    expect(record.entry).not.toBeUndefined();
    expect(() => produceOpsFromRecord(record)).not.toThrow();
    const ops = produceOpsFromRecord(record);
    expect(ops.some((o) => o.type === ChainOpType.CreateEntry)).toBe(false);
  });
});
