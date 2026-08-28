/**
 * Tests for offscreen document helper functions
 *
 * These tests verify the logic that doesn't require Chrome APIs
 */

import { describe, it, expect } from "vitest";
import { ActionType } from "@holochain/client";
import type { Record as HolochainRecord } from "@holochain/client";
import { produceOpsFromRecord, ChainOpType } from "@hwc/core/dht";

// Helper function extracted from offscreen/index.ts for testing
function httpToWsUrl(httpUrl: string): string {
  return httpUrl
    .replace(/^http:/, "ws:")
    .replace(/^https:/, "wss:")
    .replace(/\/$/, "") + "/ws";
}

// `transportedRecordToRecord` extracted from offscreen/index.ts for testing
// (kept in sync with the real, non-exported implementation there and with
// base-executor.ts's exported twin, both fixed for the same Hidden/NotStored
// gap - see base-executor.test.ts for the round-trip-through-produceOpsFromRecord
// coverage of that copy).
function transportedRecordToRecord(transported: any): HolochainRecord {
  let entry: any = undefined;
  if (transported.entry) {
    if (transported.entry.Present) {
      const presentEntry = transported.entry.Present;
      entry = {
        Present: {
          entry_type: presentEntry.entry_type,
          entry: new Uint8Array(presentEntry.entry),
        }
      };
    } else if (transported.entry.NA !== undefined) {
      entry = { NA: undefined };
    } else if (transported.entry.Hidden !== undefined) {
      entry = { Hidden: undefined };
    } else if (transported.entry.NotStored !== undefined) {
      entry = { NotStored: undefined };
    }
  }

  return {
    signed_action: {
      hashed: {
        content: transported.signed_action.hashed.content,
        hash: new Uint8Array(transported.signed_action.hashed.hash),
      },
      signature: new Uint8Array(transported.signed_action.signature),
    },
    entry,
  } as HolochainRecord;
}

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

describe("Offscreen Document Helpers", () => {
  describe("httpToWsUrl", () => {
    it("should convert http URL to ws URL", () => {
      expect(httpToWsUrl("http://localhost:8090")).toBe(
        "ws://localhost:8090/ws"
      );
    });

    it("should convert https URL to wss URL", () => {
      expect(httpToWsUrl("https://linker.example.com")).toBe(
        "wss://linker.example.com/ws"
      );
    });

    it("should remove trailing slash before adding /ws", () => {
      expect(httpToWsUrl("http://localhost:8090/")).toBe(
        "ws://localhost:8090/ws"
      );
    });

    it("should handle URL with port", () => {
      expect(httpToWsUrl("http://192.168.1.100:3000")).toBe(
        "ws://192.168.1.100:3000/ws"
      );
    });

    it("should handle URL with path", () => {
      expect(httpToWsUrl("http://localhost:8090/api/v1")).toBe(
        "ws://localhost:8090/api/v1/ws"
      );
    });
  });

  describe("Signal byte preservation", () => {
    it("should preserve signal bytes through array conversion round-trip", () => {
      // This is the actual conversion that happens during Chrome message passing
      const originalSignal = new Uint8Array([0xff, 0x00, 0xab, 0xcd, 0x12, 0x34]);
      const arraySignal = Array.from(originalSignal);
      const restoredSignal = new Uint8Array(arraySignal);

      expect(restoredSignal).toEqual(originalSignal);
    });

    it("should handle empty signal bytes", () => {
      const originalSignal = new Uint8Array([]);
      const arraySignal = Array.from(originalSignal);
      const restoredSignal = new Uint8Array(arraySignal);

      expect(restoredSignal).toEqual(originalSignal);
      expect(restoredSignal.length).toBe(0);
    });

    it("should handle large signal bytes", () => {
      // Signals can be substantial in size
      const originalSignal = new Uint8Array(1000);
      for (let i = 0; i < 1000; i++) {
        originalSignal[i] = i % 256;
      }
      const arraySignal = Array.from(originalSignal);
      const restoredSignal = new Uint8Array(arraySignal);

      expect(restoredSignal).toEqual(originalSignal);
    });
  });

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
});
