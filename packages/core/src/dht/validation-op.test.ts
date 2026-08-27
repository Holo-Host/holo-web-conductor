/**
 * Tests for validation Op construction
 *
 * Tests that pendingRecordToOps, recordToOps, and buildOpFromRecord
 * correctly create the Op types for each action type.
 */

import { describe, it, expect } from "vitest";
import {
  HoloHashType,
  hashFrom32AndType,
  ActionType,
  type Action,
  type ActionHash,
  type AgentPubKey,
  type Entry,
  type EntryHash,
  type Record,
  type Signature,
  type SignedActionHashed,
} from "@holochain/client";

import { ChainOpType } from "./dht-op-types";
import {
  buildOpFromRecord,
  recordToOps,
  pendingRecordToOps,
  getOpVariant,
  type Op,
} from "./validation-op";
import type { PendingRecord } from "../ribosome/call-context";

// ============================================================================
// Test Helpers
// ============================================================================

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
  return hashFrom32AndType(
    mockCore32(seed),
    HoloHashType.Action
  ) as ActionHash;
}

function mockAgentPubKey(seed: number = 0): AgentPubKey {
  return hashFrom32AndType(
    mockCore32(seed),
    HoloHashType.Agent
  ) as AgentPubKey;
}

function mockSignature(): Signature {
  const sig = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    sig[i] = i % 256;
  }
  return sig;
}

// 0.7 splits Action into { header, data } and drops the `weight` field
// entirely - see ../types/holochain-serialization.ts's file header comment.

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
      entry_type: {
        App: { entry_index: 0, zome_index: 0, visibility: "Public" },
      },
      entry_hash: mockEntryHash(3),
    },
  } as unknown as Action;
}

function mockUpdateAction(): Action {
  return {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 5,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.Update,
      original_action_address: mockActionHash(4),
      original_entry_address: mockEntryHash(5),
      entry_type: {
        App: { entry_index: 0, zome_index: 0, visibility: "Public" },
      },
      entry_hash: mockEntryHash(6),
    },
  } as unknown as Action;
}

function mockDeleteAction(): Action {
  return {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 6,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.Delete,
      deletes_address: mockActionHash(7),
      deletes_entry_address: mockEntryHash(8),
    },
  } as unknown as Action;
}

function mockCreateLinkAction(): Action {
  return {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 7,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.CreateLink,
      base_address: mockEntryHash(9),
      target_address: mockEntryHash(10),
      zome_index: 0,
      link_type: 0,
      tag: new Uint8Array([1, 2, 3]),
    },
  } as unknown as Action;
}

function mockDeleteLinkAction(): Action {
  return {
    header: {
      author: mockAgentPubKey(1),
      timestamp: Date.now() * 1000,
      action_seq: 8,
      prev_action: mockActionHash(2),
    },
    data: {
      type: ActionType.DeleteLink,
      base_address: mockEntryHash(11),
      link_add_address: mockActionHash(12),
    },
  } as unknown as Action;
}

function mockEntry(): Entry {
  return {
    entry_type: "App",
    entry: new Uint8Array([1, 2, 3, 4, 5]),
  } as Entry;
}

function mockRecord(action: Action, entry?: Entry): Record {
  const actionHash = mockActionHash(100);
  const signature = mockSignature();

  return {
    signed_action: {
      hashed: {
        hash: actionHash,
        content: action,
      },
      signature,
    } as SignedActionHashed,
    entry: entry ? { Present: entry } : ("NA" as any),
  };
}

// ============================================================================
// Tests: buildOpFromRecord
// ============================================================================

describe("buildOpFromRecord", () => {
  it("builds CreateRecord op for Create action", () => {
    const action = mockCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateRecord);
    expect(op).not.toBeNull();
    expect("CreateRecord" in op!).toBe(true);
    if ("CreateRecord" in op!) {
      expect(op.CreateRecord.record).toBe(record);
    }
  });

  it("builds CreateEntry op for Create action", () => {
    const action = mockCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateEntry);
    expect(op).not.toBeNull();
    expect("CreateEntry" in op!).toBe(true);
    if ("CreateEntry" in op!) {
      // 0.7: the action field is the full Action (no more externally-tagged
      // EntryCreationAction wrapper) - see validation-op.ts's header comment.
      const content = op.CreateEntry.action.hashed.content;
      expect(content.data.type).toBe("Create");
      expect(content.header.author).toEqual(action.header.author);
      expect(op.CreateEntry.entry).toBe(entry);
    }
  });

  it("builds AgentActivity op for Create action", () => {
    const action = mockCreateAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.AgentActivity);
    expect(op).not.toBeNull();
    expect("AgentActivity" in op!).toBe(true);
    if ("AgentActivity" in op!) {
      expect(op.AgentActivity.action).toBe(record.signed_action);
      expect(op.AgentActivity.cached_entry).toBeNull();
    }
  });

  it("builds Update op from UpdateEntry", () => {
    const action = mockUpdateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.UpdateEntry);
    expect(op).not.toBeNull();
    expect("Update" in op!).toBe(true);
    if ("Update" in op!) {
      const update = op.Update.update.hashed.content;
      expect(update.data.type).toBe("Update");
      expect((update.data as any).original_action_address).toEqual(
        (action.data as any).original_action_address
      );
      expect(op.Update.new_entry).toBe(entry);
    }
  });

  it("builds Update op from UpdateRecord", () => {
    const action = mockUpdateAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.UpdateRecord);
    expect(op).not.toBeNull();
    expect("Update" in op!).toBe(true);
  });

  it("builds Delete op from DeleteRecord", () => {
    const action = mockDeleteAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.DeleteRecord);
    expect(op).not.toBeNull();
    expect("Delete" in op!).toBe(true);
    if ("Delete" in op!) {
      const del = op.Delete.delete.hashed.content;
      expect(del.data.type).toBe("Delete");
      expect((del.data as any).deletes_address).toEqual(
        (action.data as any).deletes_address
      );
    }
  });

  it("builds Delete op from DeleteEntry", () => {
    const action = mockDeleteAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.DeleteEntry);
    expect(op).not.toBeNull();
    expect("Delete" in op!).toBe(true);
  });

  it("builds CreateLink op", () => {
    const action = mockCreateLinkAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.CreateLink);
    expect(op).not.toBeNull();
    expect("CreateLink" in op!).toBe(true);
    if ("CreateLink" in op!) {
      const cl = op.CreateLink.create_link.hashed.content;
      expect(cl.data.type).toBe("CreateLink");
      expect((cl.data as any).base_address).toEqual((action.data as any).base_address);
      expect((cl.data as any).target_address).toEqual((action.data as any).target_address);
    }
  });

  it("builds DeleteLink op with resolver", () => {
    const action = mockDeleteLinkAction();
    const record = mockRecord(action);

    const originalCreateLink = mockCreateLinkAction();
    const resolver = () => originalCreateLink;

    const op = buildOpFromRecord(record, ChainOpType.DeleteLink, resolver);
    expect(op).not.toBeNull();
    expect("DeleteLink" in op!).toBe(true);
    if ("DeleteLink" in op!) {
      const dl = op.DeleteLink.delete_link.hashed.content;
      expect(dl.data.type).toBe("DeleteLink");
      // 0.7: create_link carries the full Action, not a stripped struct.
      expect(op.DeleteLink.create_link).toBe(originalCreateLink);
    }
  });

  it("returns null for DeleteLink without resolver", () => {
    const action = mockDeleteLinkAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.DeleteLink);
    expect(op).toBeNull();
  });

  it("returns null for CreateEntry when action is not an entry action", () => {
    const action = mockDeleteAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.CreateEntry);
    expect(op).toBeNull();
  });

  it("returns null for UpdateEntry when action is not Update", () => {
    const action = mockCreateAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.UpdateEntry);
    expect(op).toBeNull();
  });
});

// ============================================================================
// Tests: recordToOps
// ============================================================================

describe("recordToOps", () => {
  it("creates CreateRecord + CreateEntry + AgentActivity for Create", () => {
    const action = mockCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const ops = recordToOps(record);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("CreateEntry");
    expect(variants).toContain("AgentActivity");
    expect(ops).toHaveLength(3);
  });

  it("creates 5 ops for Update (CreateRecord + CreateEntry + AgentActivity + 2x Update)", () => {
    const action = mockUpdateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const ops = recordToOps(record);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("CreateEntry");
    expect(variants).toContain("AgentActivity");
    // Both UpdateEntry and UpdateRecord ChainOpTypes map to Op::Update
    expect(variants.filter((v) => v === "Update")).toHaveLength(2);
    expect(ops).toHaveLength(5);
  });

  it("creates Delete ops for Delete", () => {
    const action = mockDeleteAction();
    const record = mockRecord(action);

    const ops = recordToOps(record);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("AgentActivity");
    // Both DeleteRecord and DeleteEntry ChainOpTypes map to Op::Delete
    expect(variants.filter((v) => v === "Delete")).toHaveLength(2);
    expect(ops).toHaveLength(4);
  });

  it("creates CreateLink for CreateLink", () => {
    const action = mockCreateLinkAction();
    const record = mockRecord(action);

    const ops = recordToOps(record);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("AgentActivity");
    expect(variants).toContain("CreateLink");
    expect(ops).toHaveLength(3);
  });

  it("creates DeleteLink for DeleteLink with resolver", () => {
    const action = mockDeleteLinkAction();
    const record = mockRecord(action);

    const originalCreateLink = mockCreateLinkAction();
    const resolver = () => originalCreateLink;

    const ops = recordToOps(record, resolver);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("AgentActivity");
    expect(variants).toContain("DeleteLink");
    expect(ops).toHaveLength(3);
  });

  it("skips DeleteLink without resolver", () => {
    const action = mockDeleteLinkAction();
    const record = mockRecord(action);

    const ops = recordToOps(record);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("AgentActivity");
    expect(variants).not.toContain("DeleteLink");
    // Only CreateRecord + AgentActivity
    expect(ops).toHaveLength(2);
  });
});

// ============================================================================
// Tests: pendingRecordToOps
// ============================================================================

describe("pendingRecordToOps", () => {
  it("converts PendingRecord with Create to ops", () => {
    const pendingRecord: PendingRecord = {
      action: {
        actionHash: mockActionHash(50),
        actionType: "Create",
        actionSeq: 3,
        author: mockAgentPubKey(1),
        timestamp: BigInt(Date.now()) * 1000n,
        prevActionHash: mockActionHash(2),
        signature: mockSignature(),
        entryHash: mockEntryHash(3),
        entryType: { zome_id: 0, entry_index: 0 },
      },
      entry: {
        entryHash: mockEntryHash(3),
        entryContent: new Uint8Array([10, 20, 30]),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    };

    const ops = pendingRecordToOps(pendingRecord);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("CreateEntry");
    expect(variants).toContain("AgentActivity");
    expect(ops).toHaveLength(3);
  });

  it("converts PendingRecord with Update to ops", () => {
    const pendingRecord: PendingRecord = {
      action: {
        actionHash: mockActionHash(51),
        actionType: "Update",
        actionSeq: 4,
        author: mockAgentPubKey(1),
        timestamp: BigInt(Date.now()) * 1000n,
        prevActionHash: mockActionHash(2),
        signature: mockSignature(),
        entryHash: mockEntryHash(6),
        entryType: { zome_id: 0, entry_index: 0 },
        originalActionHash: mockActionHash(50),
        originalEntryHash: mockEntryHash(3),
      },
      entry: {
        entryHash: mockEntryHash(6),
        entryContent: new Uint8Array([40, 50, 60]),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    };

    const ops = pendingRecordToOps(pendingRecord);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("CreateEntry");
    expect(variants).toContain("AgentActivity");
    expect(variants.filter((v) => v === "Update")).toHaveLength(2);
    expect(ops).toHaveLength(5);
  });

  it("converts PendingRecord with CreateLink to ops", () => {
    const pendingRecord: PendingRecord = {
      action: {
        actionHash: mockActionHash(52),
        actionType: "CreateLink",
        actionSeq: 5,
        author: mockAgentPubKey(1),
        timestamp: BigInt(Date.now()) * 1000n,
        prevActionHash: mockActionHash(2),
        signature: mockSignature(),
        baseAddress: mockEntryHash(9),
        targetAddress: mockEntryHash(10),
        zomeIndex: 0,
        linkType: 0,
        tag: new Uint8Array([1, 2, 3]),
      },
    };

    const ops = pendingRecordToOps(pendingRecord);
    const variants = ops.map(getOpVariant);

    expect(variants).toContain("CreateRecord");
    expect(variants).toContain("AgentActivity");
    expect(variants).toContain("CreateLink");
    expect(ops).toHaveLength(3);
  });
});

// ============================================================================
// Tests: getOpVariant
// ============================================================================

describe("getOpVariant", () => {
  it("returns correct variant name for each Op type", () => {
    const action = mockCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const createRecord = buildOpFromRecord(record, ChainOpType.CreateRecord)!;
    expect(getOpVariant(createRecord)).toBe("CreateRecord");

    const createEntry = buildOpFromRecord(record, ChainOpType.CreateEntry)!;
    expect(getOpVariant(createEntry)).toBe("CreateEntry");

    const agentActivity = buildOpFromRecord(record, ChainOpType.AgentActivity)!;
    expect(getOpVariant(agentActivity)).toBe("AgentActivity");
  });

  it("returns Unknown for unrecognized Op", () => {
    expect(getOpVariant({} as Op)).toBe("Unknown");
  });
});

// ============================================================================
// Tests: Op serialization structure
// ============================================================================

describe("Op structure verification", () => {
  it("CreateEntry action is the full Action, not a wrapped/stripped struct", () => {
    const action = mockCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateEntry)!;
    expect("CreateEntry" in op).toBe(true);

    if ("CreateEntry" in op) {
      const content = op.CreateEntry.action.hashed.content;
      expect(content.data.type).toBe("Create");
      expect(content.header).toBeDefined();
    }
  });

  it("CreateEntry action carries an Update action's data.type when built from Update", () => {
    const action = mockUpdateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateEntry)!;
    expect("CreateEntry" in op).toBe(true);

    if ("CreateEntry" in op) {
      const content = op.CreateEntry.action.hashed.content;
      expect(content.data.type).toBe("Update");
    }
  });

  it("Update inner content is the full Action (header + data)", () => {
    const action = mockUpdateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.UpdateEntry)!;
    if ("Update" in op) {
      const inner = op.Update.update.hashed.content;
      expect(inner.data.type).toBe("Update");
      expect(inner.header.author).toBeDefined();
      expect((inner.data as any).original_action_address).toBeDefined();
    }
  });

  it("Delete inner content is the full Action (header + data)", () => {
    const action = mockDeleteAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.DeleteRecord)!;
    if ("Delete" in op) {
      const inner = op.Delete.delete.hashed.content;
      expect(inner.data.type).toBe("Delete");
      expect((inner.data as any).deletes_address).toBeDefined();
    }
  });

  it("CreateLink inner content is the full Action (header + data)", () => {
    const action = mockCreateLinkAction();
    const record = mockRecord(action);

    const op = buildOpFromRecord(record, ChainOpType.CreateLink)!;
    if ("CreateLink" in op) {
      const inner = op.CreateLink.create_link.hashed.content;
      expect(inner.data.type).toBe("CreateLink");
      expect((inner.data as any).base_address).toBeDefined();
    }
  });

  it("all Op variants include signature and action hash", () => {
    const action = mockCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);
    const signature = record.signed_action.signature;
    const actionHash = record.signed_action.hashed.hash;

    const ops = recordToOps(record);
    for (const op of ops) {
      if ("CreateRecord" in op) {
        expect(op.CreateRecord.record.signed_action.signature).toEqual(
          signature
        );
      } else if ("CreateEntry" in op) {
        expect(op.CreateEntry.action.signature).toEqual(signature);
        expect(op.CreateEntry.action.hashed.hash).toEqual(actionHash);
      } else if ("AgentActivity" in op) {
        expect(op.AgentActivity.action.signature).toEqual(signature);
      }
    }
  });
});

// ============================================================================
// Tests: entry-visibility privatization in Op building (Task 16)
// ============================================================================

describe("entry privatization in buildOpFromRecord", () => {
  function mockPrivateCreateAction(): Action {
    return {
      header: {
        author: mockAgentPubKey(1),
        timestamp: Date.now() * 1000,
        action_seq: 4,
        prev_action: mockActionHash(2),
      },
      data: {
        type: ActionType.Create,
        entry_type: {
          App: { entry_index: 0, zome_index: 0, visibility: "Private" },
        },
        entry_hash: mockEntryHash(3),
      },
    } as unknown as Action;
  }

  it("keeps the entry present in CreateEntry even when private (author's own inline validation)", () => {
    const action = mockPrivateCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateEntry)!;
    expect("CreateEntry" in op).toBe(true);
    if ("CreateEntry" in op) {
      expect(op.CreateEntry.entry).toBe(entry);
    }
  });

  it("hides a private entry from CreateRecord's record (action authority, produced for EVERY action)", () => {
    // Rust's record_to_op privatizes the record for every op type EXCEPT
    // CreateEntry - "including from ourselves if we are authoring private
    // data" (app_validation_workflow.rs). Unlike CreateEntry's
    // author's-own-inline-validation exemption, CreateRecord must hide it.
    const action = mockPrivateCreateAction();
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateRecord)!;
    expect("CreateRecord" in op).toBe(true);
    if ("CreateRecord" in op) {
      const recordEntry = op.CreateRecord.record.entry;
      expect(recordEntry).not.toEqual({ Present: entry });
      expect(recordEntry && typeof recordEntry === "object" && "Present" in recordEntry).toBe(
        false
      );
    }
  });

  it("keeps a public entry present in CreateRecord's record", () => {
    const action = mockCreateAction(); // Public visibility
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.CreateRecord)!;
    expect("CreateRecord" in op).toBe(true);
    if ("CreateRecord" in op) {
      expect(op.CreateRecord.record.entry).toEqual({ Present: entry });
    }
  });

  it("hides a private entry's new_entry from an Update op", () => {
    const action: Action = {
      header: {
        author: mockAgentPubKey(1),
        timestamp: Date.now() * 1000,
        action_seq: 5,
        prev_action: mockActionHash(2),
      },
      data: {
        type: ActionType.Update,
        original_action_address: mockActionHash(4),
        original_entry_address: mockEntryHash(5),
        entry_type: {
          App: { entry_index: 0, zome_index: 0, visibility: "Private" },
        },
        entry_hash: mockEntryHash(6),
      },
    } as unknown as Action;
    const entry = mockEntry();
    const record = mockRecord(action, entry);

    const op = buildOpFromRecord(record, ChainOpType.UpdateEntry)!;
    expect("Update" in op).toBe(true);
    if ("Update" in op) {
      expect(op.Update.new_entry).toBeNull();
    }
  });
});
