/**
 * Tests for DhtOp types (Holochain 0.7)
 *
 * Covers `dht-op-types.ts` only: `ChainOpType`/`CHAIN_OP_TYPE_ORDER`,
 * `OpEntry` builders, `actionToOpTypes`, `opCarriesEntry`, and `opBasis`.
 *
 * Op construction from a `Record` (`produceOpsFromRecord` etc.) lives in
 * `produce-ops.ts` and is covered separately once that module is rewritten
 * against this file's contract.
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
} from "@holochain/client";

import {
  ChainOpType,
  CHAIN_OP_TYPE_ORDER,
  actionToOpTypes,
  opBasis,
  opCarriesEntry,
  opEntryActionOnly,
  opEntryHidden,
  opEntryPresent,
} from "./dht-op-types";

// ============================================================================
// Test Helpers using @holochain/client hash utilities
// ============================================================================

/**
 * Create a mock 32-byte core hash for testing
 */
function mockCore32(seed: number = 0): Uint8Array {
  const core = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    core[i] = (i * 17 + seed) % 256;
  }
  return core;
}

function mockEntryHash(seed: number = 0): EntryHash {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Entry) as EntryHash;
}

function mockActionHash(seed: number = 0): ActionHash {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Action) as ActionHash;
}

function mockAgentPubKey(seed: number = 0): AgentPubKey {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Agent) as AgentPubKey;
}

function mockEntry(): Entry {
  return {
    App: new Uint8Array([1, 2, 3, 4, 5]),
  };
}

/**
 * Build a mock `{ header, data }` Action.
 *
 * `data`'s literal shape isn't assignable to client-js 0.21.0's `ActionData`
 * (it omits `Create`/`Update` - a documented client-js gap, see
 * `../types/holochain-types.ts`), so construction goes through the same
 * `unknown` bounce used elsewhere in the codebase for test fixtures built
 * from plain object literals (e.g. `recovery/store-recovered.test.ts`).
 */
function mockAction(data: Record<string, unknown>, seq: number = 4): Action {
  return {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: seq,
      prev_action: mockActionHash(2),
    },
    data,
  } as unknown as Action;
}

function mockDnaAction(): Action {
  return mockAction({ type: ActionType.Dna, dna_hash: mockActionHash(99) }, 0);
}

function mockCreateAction(): Action {
  return mockAction({
    type: ActionType.Create,
    entry_type: { App: { entry_index: 0, zome_index: 0, visibility: "Public" } },
    entry_hash: mockEntryHash(3),
  });
}

function mockUpdateAction(): Action {
  return mockAction(
    {
      type: ActionType.Update,
      original_action_address: mockActionHash(4),
      original_entry_address: mockEntryHash(5),
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: "Public" } },
      entry_hash: mockEntryHash(6),
    },
    5
  );
}

function mockDeleteAction(): Action {
  return mockAction(
    {
      type: ActionType.Delete,
      deletes_address: mockActionHash(7),
      deletes_entry_address: mockEntryHash(8),
    },
    6
  );
}

function mockCreateLinkAction(): Action {
  return mockAction(
    {
      type: ActionType.CreateLink,
      base_address: mockEntryHash(9),
      target_address: mockEntryHash(10),
      zome_index: 0,
      link_type: 0,
      tag: new Uint8Array([1, 2, 3]),
    },
    7
  );
}

function mockDeleteLinkAction(): Action {
  return mockAction(
    {
      type: ActionType.DeleteLink,
      base_address: mockEntryHash(11),
      link_add_address: mockActionHash(12),
    },
    8
  );
}

// ============================================================================
// Tests: CHAIN_OP_TYPE_ORDER pinned numeric order
// ============================================================================

describe("CHAIN_OP_TYPE_ORDER", () => {
  it("pins ChainOpType numeric order to holochain 0.7 (DeleteEntry=6, DeleteRecord=7)", () => {
    expect(CHAIN_OP_TYPE_ORDER).toEqual({
      [ChainOpType.CreateRecord]: 1,
      [ChainOpType.CreateEntry]: 2,
      [ChainOpType.AgentActivity]: 3,
      [ChainOpType.UpdateEntry]: 4,
      [ChainOpType.UpdateRecord]: 5,
      [ChainOpType.DeleteEntry]: 6,
      [ChainOpType.DeleteRecord]: 7,
      [ChainOpType.CreateLink]: 8,
      [ChainOpType.DeleteLink]: 9,
    });
  });
});

// ============================================================================
// Tests: actionToOpTypes
// ============================================================================

describe("actionToOpTypes", () => {
  it("returns CreateRecord + AgentActivity for a genesis-style action (Dna)", () => {
    const opTypes = actionToOpTypes(mockDnaAction());

    expect(opTypes).toEqual([ChainOpType.CreateRecord, ChainOpType.AgentActivity]);
  });

  it("returns correct ops for Create action", () => {
    const opTypes = actionToOpTypes(mockCreateAction());

    expect(opTypes).toEqual([
      ChainOpType.CreateRecord,
      ChainOpType.AgentActivity,
      ChainOpType.CreateEntry,
    ]);
  });

  it("returns correct ops for Update action", () => {
    const opTypes = actionToOpTypes(mockUpdateAction());

    expect(opTypes).toEqual([
      ChainOpType.CreateRecord,
      ChainOpType.AgentActivity,
      ChainOpType.CreateEntry,
      ChainOpType.UpdateEntry,
      ChainOpType.UpdateRecord,
    ]);
  });

  it("returns correct ops for Delete action", () => {
    const opTypes = actionToOpTypes(mockDeleteAction());

    expect(opTypes).toEqual([
      ChainOpType.CreateRecord,
      ChainOpType.AgentActivity,
      ChainOpType.DeleteRecord,
      ChainOpType.DeleteEntry,
    ]);
  });

  it("returns correct ops for CreateLink action", () => {
    const opTypes = actionToOpTypes(mockCreateLinkAction());

    expect(opTypes).toEqual([
      ChainOpType.CreateRecord,
      ChainOpType.AgentActivity,
      ChainOpType.CreateLink,
    ]);
  });

  it("returns correct ops for DeleteLink action", () => {
    const opTypes = actionToOpTypes(mockDeleteLinkAction());

    expect(opTypes).toEqual([
      ChainOpType.CreateRecord,
      ChainOpType.AgentActivity,
      ChainOpType.DeleteLink,
    ]);
  });
});

// ============================================================================
// Tests: opCarriesEntry
// ============================================================================

describe("opCarriesEntry", () => {
  it("is true for the four entry-bearing op types", () => {
    expect(opCarriesEntry(ChainOpType.CreateRecord)).toBe(true);
    expect(opCarriesEntry(ChainOpType.CreateEntry)).toBe(true);
    expect(opCarriesEntry(ChainOpType.UpdateEntry)).toBe(true);
    expect(opCarriesEntry(ChainOpType.UpdateRecord)).toBe(true);
  });

  it("is false for the remaining op types", () => {
    expect(opCarriesEntry(ChainOpType.AgentActivity)).toBe(false);
    expect(opCarriesEntry(ChainOpType.DeleteEntry)).toBe(false);
    expect(opCarriesEntry(ChainOpType.DeleteRecord)).toBe(false);
    expect(opCarriesEntry(ChainOpType.CreateLink)).toBe(false);
    expect(opCarriesEntry(ChainOpType.DeleteLink)).toBe(false);
  });
});

// ============================================================================
// Tests: opBasis
// ============================================================================

describe("opBasis", () => {
  it("returns the action hash for CreateRecord", () => {
    const action = mockCreateAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.CreateRecord, actionHash, action)).toBe(actionHash);
  });

  it("returns the author for AgentActivity", () => {
    const action = mockCreateAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.AgentActivity, actionHash, action)).toBe(
      action.header.author
    );
  });

  it("returns entry_hash for CreateEntry (Create)", () => {
    const action = mockCreateAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.CreateEntry, actionHash, action)).toBe(
      (action.data as unknown as { entry_hash: EntryHash }).entry_hash
    );
  });

  it("returns entry_hash for CreateEntry (Update)", () => {
    const action = mockUpdateAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.CreateEntry, actionHash, action)).toBe(
      (action.data as unknown as { entry_hash: EntryHash }).entry_hash
    );
  });

  it("returns original_entry_address for UpdateEntry", () => {
    const action = mockUpdateAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.UpdateEntry, actionHash, action)).toBe(
      (action.data as unknown as { original_entry_address: EntryHash })
        .original_entry_address
    );
  });

  it("returns original_action_address for UpdateRecord", () => {
    const action = mockUpdateAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.UpdateRecord, actionHash, action)).toBe(
      (action.data as unknown as { original_action_address: ActionHash })
        .original_action_address
    );
  });

  it("returns deletes_address for DeleteRecord", () => {
    const action = mockDeleteAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.DeleteRecord, actionHash, action)).toBe(
      (action.data as unknown as { deletes_address: ActionHash }).deletes_address
    );
  });

  it("returns deletes_entry_address for DeleteEntry", () => {
    const action = mockDeleteAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.DeleteEntry, actionHash, action)).toBe(
      (action.data as unknown as { deletes_entry_address: EntryHash })
        .deletes_entry_address
    );
  });

  it("returns base_address for CreateLink", () => {
    const action = mockCreateLinkAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.CreateLink, actionHash, action)).toBe(
      (action.data as unknown as { base_address: EntryHash }).base_address
    );
  });

  it("returns base_address for DeleteLink", () => {
    const action = mockDeleteLinkAction();
    const actionHash = mockActionHash(100);

    expect(opBasis(ChainOpType.DeleteLink, actionHash, action)).toBe(
      (action.data as unknown as { base_address: EntryHash }).base_address
    );
  });

  it("throws for mismatched op type and action", () => {
    const action = mockCreateAction(); // Not an Update action
    const actionHash = mockActionHash(100);

    expect(() => {
      opBasis(ChainOpType.UpdateEntry, actionHash, action);
    }).toThrow();
  });
});

// ============================================================================
// Tests: OpEntry builders
// ============================================================================

describe("OpEntry builders", () => {
  it("opEntryPresent creates the Present variant", () => {
    const entry = mockEntry();

    expect(opEntryPresent(entry)).toEqual({ Present: entry });
  });

  it("opEntryHidden creates the Hidden variant", () => {
    expect(opEntryHidden()).toEqual({ Hidden: null });
  });

  it("opEntryActionOnly creates the ActionOnly variant", () => {
    expect(opEntryActionOnly()).toEqual({ ActionOnly: null });
  });
});

// ============================================================================
// Tests: Hash type verification
// ============================================================================

describe("mock hash helpers", () => {
  it("mockEntryHash creates valid 39-byte hash with entry prefix", () => {
    const hash = mockEntryHash();
    expect(hash.length).toBe(39);
    // Entry prefix: [0x84, 0x21, 0x24]
    expect(hash[0]).toBe(0x84);
    expect(hash[1]).toBe(0x21);
    expect(hash[2]).toBe(0x24);
  });

  it("mockActionHash creates valid 39-byte hash with action prefix", () => {
    const hash = mockActionHash();
    expect(hash.length).toBe(39);
    // Action prefix: [0x84, 0x29, 0x24]
    expect(hash[0]).toBe(0x84);
    expect(hash[1]).toBe(0x29);
    expect(hash[2]).toBe(0x24);
  });

  it("mockAgentPubKey creates valid 39-byte hash with agent prefix", () => {
    const hash = mockAgentPubKey();
    expect(hash.length).toBe(39);
    // Agent prefix: [0x84, 0x20, 0x24]
    expect(hash[0]).toBe(0x84);
    expect(hash[1]).toBe(0x20);
    expect(hash[2]).toBe(0x24);
  });

  it("different seeds produce different hashes", () => {
    const hash1 = mockEntryHash(1);
    const hash2 = mockEntryHash(2);
    expect(hash1).not.toEqual(hash2);
  });
});
