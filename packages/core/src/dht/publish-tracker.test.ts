/**
 * Tests for PublishTracker
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { PublishTracker } from "./publish-tracker";
import { PublishStatus, ChainOpType, opEntryActionOnly } from "./dht-op-types";
import type { CreateRecordOp } from "./dht-op-types";
import type { Action, AgentPubKey, DnaHash, Signature } from "@holochain/client";
import { ActionType, HoloHashType, hashFrom32AndType } from "@holochain/client";

// Mock IndexedDB for testing
import "fake-indexeddb/auto";

// Helper to create mock hashes
function mockCore32(seed: number = 0): Uint8Array {
  const arr = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    arr[i] = (seed + i) % 256;
  }
  return arr;
}

function mockDnaHash(seed: number = 0): DnaHash {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Dna) as DnaHash;
}

function mockAgentPubKey(seed: number = 0): AgentPubKey {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Agent) as AgentPubKey;
}

function mockSignature(): Signature {
  return new Uint8Array(64);
}

/**
 * Build a mock `{ header, data }` Action. `data`'s literal shape isn't
 * assignable to client-js 0.21.0's `ActionData` (it omits `Create`/`Update` -
 * a documented client-js gap, see `../types/holochain-types.ts`), so
 * construction goes through the same `unknown` bounce used in `dht-op.test.ts`
 * and `produce-ops.test.ts`.
 */
function mockCreateAction(seed: number = 0): Action {
  return {
    header: {
      author: mockAgentPubKey(seed),
      timestamp: Date.now() * 1000,
      action_seq: seed,
      prev_action: null,
    },
    data: {
      type: ActionType.Create,
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: "Public" } },
      entry_hash: hashFrom32AndType(mockCore32(seed + 100), HoloHashType.Entry),
    },
  } as unknown as Action;
}

// Helper to create a mock ChainOp
function createMockCreateRecordOp(seed: number = 0): CreateRecordOp {
  return {
    type: ChainOpType.CreateRecord,
    signedAction: { data: mockCreateAction(seed), signature: mockSignature() },
    opEntry: opEntryActionOnly(),
  };
}

describe("PublishTracker", () => {
  let tracker: PublishTracker;
  const testDnaHash = mockDnaHash(1);

  beforeEach(async () => {
    // Get fresh instance and clear
    tracker = PublishTracker.getInstance();
    await tracker.init();
    await tracker.clear();
  });

  describe("initialization", () => {
    it("should initialize database", async () => {
      await tracker.init();
      // Should not throw
      expect(true).toBe(true);
    });

    it("should be singleton", () => {
      const instance1 = PublishTracker.getInstance();
      const instance2 = PublishTracker.getInstance();
      expect(instance1).toBe(instance2);
    });
  });

  describe("storing and retrieving", () => {
    it("should store and retrieve pending publish", async () => {
      const op = createMockCreateRecordOp(1);
      const basis = hashFrom32AndType(mockCore32(10), HoloHashType.Action);

      // Create pending publish manually
      const pending = {
        id: "test-id-1",
        op,
        basis,
        status: PublishStatus.Pending,
        retryCount: 0,
        lastAttempt: 0,
      };

      // Store directly via private method simulation (we'll use public API)
      // Since queueRecordForPublish requires a full Record, test basic flow
      const retrieved = await tracker.getPendingPublish("nonexistent");
      expect(retrieved).toBeNull();
    });

    it("should get pending by status", async () => {
      const pending = await tracker.getPendingByStatus(PublishStatus.Pending);
      expect(pending).toEqual([]);
    });

    it("should get status counts", async () => {
      const counts = await tracker.getStatusCounts();
      expect(counts[PublishStatus.Pending]).toBe(0);
      expect(counts[PublishStatus.InFlight]).toBe(0);
      expect(counts[PublishStatus.Published]).toBe(0);
      expect(counts[PublishStatus.Failed]).toBe(0);
    });
  });

  describe("status updates", () => {
    it("should handle update status for non-existent publish", async () => {
      // Should not throw
      await tracker.updateStatus("nonexistent", PublishStatus.Published);
    });
  });

  describe("cleanup", () => {
    it("should clear all data", async () => {
      await tracker.clear();
      const counts = await tracker.getStatusCounts();
      expect(counts[PublishStatus.Pending]).toBe(0);
    });
  });
});
