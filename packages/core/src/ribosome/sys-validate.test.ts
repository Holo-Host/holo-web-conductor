/**
 * Tests for pre-commit system validation checks.
 *
 * Covers the "checked" sys-validation invariants enforced before a record is
 * buffered for commit. See ARCHITECTURE.md "System Validation: Constructed vs.
 * Checked".
 */

import { describe, it, expect } from "vitest";
import {
  HoloHashType,
  hashFrom32AndType,
  ActionType,
  type AgentPubKey,
  type ActionHash,
  type Entry,
  type Signature,
} from "@holochain/client";
import sodium from "libsodium-wrappers";
import {
  MAX_ENTRY_SIZE,
  MAX_TAG_SIZE,
  MAX_WARRANT_REASON_BYTES,
  checkEntrySize,
  checkTagSize,
  checkPrevTimestamp,
  checkEntryVisibility,
  verifyActionSignature,
  checkWarrant,
} from "./sys-validate";
import type { ChainHead } from "../storage/types";
import type { Action } from "../types/holochain-types";
import { serializeAction, type SerializableAction } from "../types/holochain-serialization";
import { ChainOpType, type ChainOp, type OpEntry } from "../dht/dht-op-types";

function chainHead(timestamp: bigint): ChainHead {
  return {
    cellId: "dna:agent",
    actionSeq: 5,
    actionHash: new Uint8Array(39),
    timestamp,
  };
}

// ============================================================================
// Test helpers for the new (Task 16) checks
// ============================================================================

function mockCore32(seed: number): Uint8Array {
  const core = new Uint8Array(32);
  for (let i = 0; i < 32; i++) core[i] = (i * 17 + seed) % 256;
  return core;
}

function mockActionHash(seed: number): ActionHash {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Action) as ActionHash;
}

function mockAgentPubKey(seed: number): AgentPubKey {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Agent) as AgentPubKey;
}

function mockEntryHash(seed: number): Uint8Array {
  return hashFrom32AndType(mockCore32(seed), HoloHashType.Entry);
}

function privateEntry(): Entry {
  return { entry_type: "App", entry: new Uint8Array([1, 2, 3]) } as Entry;
}

/**
 * Build a `CreateEntry` `ChainOp` (per `CHAIN_OP_TYPE_ORDER`, the entry
 * authority's op for a `Create`) with the given entry visibility and
 * `OpEntry` payload.
 */
function makeCreateEntryOp(params: {
  visibility: "Public" | "Private";
  opEntry: OpEntry;
}): ChainOp {
  const action: Action = {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 4,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.Create,
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: params.visibility } },
      entry_hash: mockEntryHash(3),
    } as any,
  };
  return {
    type: ChainOpType.CreateEntry,
    signedAction: { data: action, signature: new Uint8Array(64) as Signature },
    opEntry: params.opEntry,
  };
}

/**
 * Build a `CreateRecord` `ChainOp` (the action authority's op - unlike
 * `CreateEntry`, it's produced for every `Create`, public or private, so
 * `ActionOnly` is a legitimate way to withhold a private entry here).
 */
function makeCreateRecordOp(params: {
  visibility: "Public" | "Private";
  opEntry: OpEntry;
}): ChainOp {
  const action: Action = {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 4,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.Create,
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: params.visibility } },
      entry_hash: mockEntryHash(3),
    } as any,
  };
  return {
    type: ChainOpType.CreateRecord,
    signedAction: { data: action, signature: new Uint8Array(64) as Signature },
    opEntry: params.opEntry,
  };
}

/**
 * Build a `CloseChain` action naming `targetKeys`' pubkey as an agent
 * migration target, plus the keypair that must sign it (per `actionSigner`,
 * the target agent - not the author).
 */
async function makeCloseChainToAgent(): Promise<{
  action: Action;
  targetKeys: { publicKey: Uint8Array; privateKey: Uint8Array };
}> {
  await sodium.ready;
  const authorKeys = sodium.crypto_sign_keypair();
  const targetKeys = sodium.crypto_sign_keypair();
  const author = hashFrom32AndType(authorKeys.publicKey, HoloHashType.Agent) as AgentPubKey;
  const targetAgent = hashFrom32AndType(targetKeys.publicKey, HoloHashType.Agent) as AgentPubKey;

  const action: Action = {
    header: {
      author,
      timestamp: Date.now() * 1000,
      action_seq: 6,
      prev_action: mockActionHash(9),
    },
    data: {
      type: ActionType.CloseChain,
      new_target: { Agent: targetAgent },
    } as any,
  };

  return { action, targetKeys };
}

/** Sign `action`'s canonical bytes with a raw ed25519 keypair. */
async function sign(
  keys: { publicKey: Uint8Array; privateKey: Uint8Array },
  action: Action
): Promise<Signature> {
  await sodium.ready;
  const bytes = serializeAction(action as unknown as SerializableAction);
  return sodium.crypto_sign_detached(bytes, keys.privateKey) as Signature;
}

function makeWarrant(params: { reason: string }): { reason: string } {
  return { reason: params.reason };
}

describe("checkEntrySize", () => {
  it("accepts an entry at the size limit", () => {
    expect(() => checkEntrySize(new Uint8Array(MAX_ENTRY_SIZE))).not.toThrow();
  });

  it("accepts a small entry", () => {
    expect(() => checkEntrySize(new Uint8Array(100))).not.toThrow();
  });

  it("rejects an entry over the size limit", () => {
    expect(() => checkEntrySize(new Uint8Array(MAX_ENTRY_SIZE + 1))).toThrow(
      /EntryTooLarge/
    );
  });
});

describe("checkTagSize", () => {
  it("accepts a tag at the size limit", () => {
    expect(() => checkTagSize(new Uint8Array(MAX_TAG_SIZE))).not.toThrow();
  });

  it("accepts an empty tag", () => {
    expect(() => checkTagSize(new Uint8Array(0))).not.toThrow();
  });

  it("rejects a tag over the size limit", () => {
    expect(() => checkTagSize(new Uint8Array(MAX_TAG_SIZE + 1))).toThrow(
      /TagTooLarge/
    );
  });
});

describe("checkPrevTimestamp", () => {
  it("does nothing for a new chain (no chain head)", () => {
    expect(() => checkPrevTimestamp(1000, null)).not.toThrow();
  });

  it("accepts a timestamp later than the chain head", () => {
    expect(() => checkPrevTimestamp(2000, chainHead(1000n))).not.toThrow();
  });

  it("accepts a timestamp equal to the chain head", () => {
    expect(() => checkPrevTimestamp(1000, chainHead(1000n))).not.toThrow();
  });

  it("rejects a timestamp earlier than the chain head", () => {
    expect(() => checkPrevTimestamp(999, chainHead(1000n))).toThrow(
      /PrevActionError\(Timestamp\)/
    );
  });
});

describe("checkEntryVisibility", () => {
  it("rejects a private entry present under a CreateEntry op (always a leak)", () => {
    const op = makeCreateEntryOp({
      visibility: "Private",
      opEntry: { Present: privateEntry() },
    });
    expect(checkEntryVisibility(op).valid).toBe(false);
  });

  it("rejects ActionOnly under a CreateEntry op too (still the entry authority)", () => {
    const op = makeCreateEntryOp({
      visibility: "Private",
      opEntry: { ActionOnly: null },
    });
    expect(checkEntryVisibility(op).valid).toBe(false);
  });

  // A CreateEntry op is only ever produced for a public entry (it's the
  // entry-authority op), so a Private action under it is always a leak
  // attempt regardless of the OpEntry payload - see the doc comment on
  // checkEntryVisibility. ActionOnly for a private entry is legitimate
  // under a non-CreateEntry entry-bearing op instead (e.g. CreateRecord,
  // the action authority, which is produced for every Create).
  it("accepts ActionOnly for private entries under a non-CreateEntry op", () => {
    const op = makeCreateRecordOp({
      visibility: "Private",
      opEntry: { ActionOnly: null },
    });
    expect(checkEntryVisibility(op).valid).toBe(true);
  });

  it("accepts a public entry present under a CreateEntry op", () => {
    const op = makeCreateEntryOp({
      visibility: "Public",
      opEntry: { Present: privateEntry() },
    });
    expect(checkEntryVisibility(op).valid).toBe(true);
  });

  it("rejects Hidden for a public entry", () => {
    const op = makeCreateEntryOp({
      visibility: "Public",
      opEntry: { Hidden: null },
    });
    expect(checkEntryVisibility(op).valid).toBe(false);
  });

  it("passes ops with no entry slot regardless of visibility", () => {
    const action: Action = {
      header: {
        author: mockAgentPubKey(1),
        timestamp: Date.now() * 1000,
        action_seq: 7,
        prev_action: mockActionHash(2),
      },
      data: { type: ActionType.CreateLink } as any,
    };
    const op: ChainOp = {
      type: ChainOpType.CreateLink,
      signedAction: { data: action, signature: new Uint8Array(64) as Signature },
    };
    expect(checkEntryVisibility(op).valid).toBe(true);
  });
});

describe("verifyActionSignature", () => {
  it("verifies CloseChain-to-agent signature against the target agent, not the author", async () => {
    const { action, targetKeys } = await makeCloseChainToAgent();
    const sig = await sign(targetKeys, action);
    expect(await verifyActionSignature(action, sig)).toBe(true);
  });

  it("rejects a CloseChain-to-agent signature made by the author instead of the target", async () => {
    await sodium.ready;
    const authorKeys = sodium.crypto_sign_keypair();
    const { action } = await makeCloseChainToAgent();
    const sig = await sign(authorKeys, action);
    expect(await verifyActionSignature(action, sig)).toBe(false);
  });
});

describe("checkWarrant", () => {
  it("accepts a warrant reason at the size limit", () => {
    expect(checkWarrant(makeWarrant({ reason: "x".repeat(MAX_WARRANT_REASON_BYTES) })).valid).toBe(
      true
    );
  });

  it("rejects warrant reason over 512 bytes", () => {
    expect(checkWarrant(makeWarrant({ reason: "x".repeat(513) })).valid).toBe(false);
  });
});
