/**
 * Tests for must_get_* host functions
 *
 * Tests must_get_entry, must_get_action, must_get_valid_record behavior
 * in both normal and validation contexts.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { mustGetEntry } from "./must_get_entry";
import { mustGetAction } from "./must_get_action";
import { mustGetValidRecord } from "./must_get_valid_record";
import { mustGetAgentActivity } from "./must_get_agent_activity";
import { getAgentActivity } from "./get_agent_activity";
import { CallContext } from "../call-context";
import { RibosomeRuntime } from "../runtime";
import { allocatorWasmBytes } from "../test/allocator-wasm-bytes";
import { serializeToWasm, deserializeFromWasm } from "../serialization";
import { HostFunctionContext } from "./base";
import {
  setStorageProvider,
  type StorageProvider,
} from "../../storage/storage-provider";
import {
  setNetworkService,
  resetNetworkCache,
} from "../../network";
import { fakeEntryHash, fakeActionHash, fakeAgentPubKey } from "@holochain/client";

describe("must_get_entry", () => {
  let runtime: RibosomeRuntime;
  let instance: WebAssembly.Instance;
  let callContext: CallContext;
  let hostContext: HostFunctionContext;

  const mockGetAction = vi.fn();
  const mockGetActionByEntryHash = vi.fn();
  const mockGetEntry = vi.fn();

  const mockStorage: Partial<StorageProvider> = {
    getAction: mockGetAction,
    getActionByEntryHash: mockGetActionByEntryHash,
    getEntry: mockGetEntry,
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    setStorageProvider(mockStorage as StorageProvider);
    setNetworkService(null);
    resetNetworkCache();

    runtime = new RibosomeRuntime();
    const module = await runtime.compileModule(allocatorWasmBytes);
    instance = await runtime.instantiateModule(module, {});

    callContext = {
      cellId: [
        new Uint8Array(39).fill(100),
        new Uint8Array(39).fill(101),
      ],
      zome: "test_zome",
      fn: "test_fn",
      payload: null,
      provenance: new Uint8Array(39).fill(101),
    };

    hostContext = { instance, callContext };
  });

  it("should return EntryHashed when entry is found", async () => {
    const entryHash = await fakeEntryHash();
    const actionHash = await fakeActionHash();
    const entryContent = new Uint8Array([1, 2, 3, 4]);

    // Cascade fetches by entry hash - needs getActionByEntryHash and getEntry
    mockGetActionByEntryHash.mockReturnValue({
      actionHash,
      actionType: "Create",
      entryHash,
      signature: new Uint8Array(64).fill(1),
      author: new Uint8Array(39).fill(101),
      actionSeq: 1,
      timestamp: 1000n,
      prevActionHash: null,
      entryType: { zome_id: 0, entry_index: 0 },
    });
    mockGetEntry.mockReturnValue({
      entryHash,
      entryContent,
      entryType: { zome_id: 0, entry_index: 0 },
    });

    const { ptr, len } = serializeToWasm(instance, entryHash);
    const resultI64 = mustGetEntry(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(result.Ok.hash).toEqual(entryHash);
    expect(result.Ok.content).toBeDefined();
  });

  it("should throw Error in normal context when not found", async () => {
    const entryHash = await fakeEntryHash();

    mockGetActionByEntryHash.mockReturnValue(null);
    mockGetEntry.mockReturnValue(null);
    mockGetAction.mockReturnValue(null);

    const { ptr, len } = serializeToWasm(instance, entryHash);

    expect(() => {
      mustGetEntry(hostContext, ptr, len);
    }).toThrow("must_get_entry: Entry not found");
  });

  it("should throw UnresolvedDependenciesError in validation context when not found", async () => {
    const entryHash = await fakeEntryHash();

    mockGetActionByEntryHash.mockReturnValue(null);
    mockGetEntry.mockReturnValue(null);
    mockGetAction.mockReturnValue(null);

    const validationContext: CallContext = {
      ...callContext,
      isValidationContext: true,
    };
    const validationHostContext: HostFunctionContext = {
      instance,
      callContext: validationContext,
    };

    const { ptr, len } = serializeToWasm(instance, entryHash);

    try {
      mustGetEntry(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
      expect(error.dependencies).toBeDefined();
      expect(error.dependencies.Hashes).toHaveLength(1);
    }
  });
});

describe("must_get_action", () => {
  let runtime: RibosomeRuntime;
  let instance: WebAssembly.Instance;
  let callContext: CallContext;
  let hostContext: HostFunctionContext;

  const mockGetAction = vi.fn();
  const mockGetEntry = vi.fn();

  const mockStorage: Partial<StorageProvider> = {
    getAction: mockGetAction,
    getEntry: mockGetEntry,
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    setStorageProvider(mockStorage as StorageProvider);
    setNetworkService(null);
    resetNetworkCache();

    runtime = new RibosomeRuntime();
    const module = await runtime.compileModule(allocatorWasmBytes);
    instance = await runtime.instantiateModule(module, {});

    callContext = {
      cellId: [
        new Uint8Array(39).fill(100),
        new Uint8Array(39).fill(101),
      ],
      zome: "test_zome",
      fn: "test_fn",
      payload: null,
      provenance: new Uint8Array(39).fill(101),
    };

    hostContext = { instance, callContext };
  });

  it("should return SignedActionHashed when action is found", async () => {
    const actionHash = await fakeActionHash();
    const entryHash = await fakeEntryHash();

    mockGetAction.mockReturnValue({
      actionHash,
      actionType: "Create",
      actionSeq: 1,
      author: new Uint8Array(39).fill(101),
      timestamp: 1000n,
      prevActionHash: null,
      signature: new Uint8Array(64).fill(2),
      entryHash,
      entryType: { zome_id: 0, entry_index: 0 },
    });
    mockGetEntry.mockReturnValue({
      entryHash,
      entryContent: new Uint8Array([1, 2, 3]),
      entryType: { zome_id: 0, entry_index: 0 },
    });

    const { ptr, len } = serializeToWasm(instance, actionHash);
    const resultI64 = mustGetAction(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(result.Ok.hashed).toBeDefined();
    expect(result.Ok.hashed.hash).toEqual(actionHash);
    expect(result.Ok.signature).toBeDefined();
  });

  it("should throw Error in normal context when not found", async () => {
    const actionHash = await fakeActionHash();

    mockGetAction.mockReturnValue(null);

    const { ptr, len } = serializeToWasm(instance, actionHash);

    expect(() => {
      mustGetAction(hostContext, ptr, len);
    }).toThrow("must_get_action: Action not found");
  });

  it("should throw UnresolvedDependenciesError in validation context when not found", async () => {
    const actionHash = await fakeActionHash();

    mockGetAction.mockReturnValue(null);

    const validationContext: CallContext = {
      ...callContext,
      isValidationContext: true,
    };
    const validationHostContext: HostFunctionContext = {
      instance,
      callContext: validationContext,
    };

    const { ptr, len } = serializeToWasm(instance, actionHash);

    try {
      mustGetAction(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
      expect(error.dependencies.Hashes).toHaveLength(1);
    }
  });
});

describe("must_get_valid_record", () => {
  let runtime: RibosomeRuntime;
  let instance: WebAssembly.Instance;
  let callContext: CallContext;
  let hostContext: HostFunctionContext;

  const mockGetAction = vi.fn();
  const mockGetEntry = vi.fn();

  const mockStorage: Partial<StorageProvider> = {
    getAction: mockGetAction,
    getEntry: mockGetEntry,
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    setStorageProvider(mockStorage as StorageProvider);
    setNetworkService(null);
    resetNetworkCache();

    runtime = new RibosomeRuntime();
    const module = await runtime.compileModule(allocatorWasmBytes);
    instance = await runtime.instantiateModule(module, {});

    callContext = {
      cellId: [
        new Uint8Array(39).fill(100),
        new Uint8Array(39).fill(101),
      ],
      zome: "test_zome",
      fn: "test_fn",
      payload: null,
      provenance: new Uint8Array(39).fill(101),
    };

    hostContext = { instance, callContext };
  });

  it("should return Record when found", async () => {
    const actionHash = await fakeActionHash();
    const entryHash = await fakeEntryHash();
    const entryContent = new Uint8Array([5, 6, 7, 8]);

    mockGetAction.mockReturnValue({
      actionHash,
      actionType: "Create",
      actionSeq: 1,
      author: new Uint8Array(39).fill(101),
      timestamp: 1000n,
      prevActionHash: null,
      signature: new Uint8Array(64).fill(3),
      entryHash,
      entryType: { zome_id: 0, entry_index: 0 },
    });
    mockGetEntry.mockReturnValue({
      entryHash,
      entryContent,
      entryType: { zome_id: 0, entry_index: 0 },
    });

    const { ptr, len } = serializeToWasm(instance, actionHash);
    const resultI64 = mustGetValidRecord(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(result.Ok.signed_action).toBeDefined();
    expect(result.Ok.signed_action.hashed.hash).toEqual(actionHash);
  });

  it("should throw Error in normal context when not found", async () => {
    const actionHash = await fakeActionHash();

    mockGetAction.mockReturnValue(null);

    const { ptr, len } = serializeToWasm(instance, actionHash);

    expect(() => {
      mustGetValidRecord(hostContext, ptr, len);
    }).toThrow("must_get_valid_record: Record not found");
  });

  it("should throw UnresolvedDependenciesError in validation context when not found", async () => {
    const actionHash = await fakeActionHash();

    mockGetAction.mockReturnValue(null);

    const validationContext: CallContext = {
      ...callContext,
      isValidationContext: true,
    };
    const validationHostContext: HostFunctionContext = {
      instance,
      callContext: validationContext,
    };

    const { ptr, len } = serializeToWasm(instance, actionHash);

    try {
      mustGetValidRecord(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
      expect(error.dependencies.Hashes).toHaveLength(1);
    }
  });
});

describe("must_get_agent_activity", () => {
  let runtime: RibosomeRuntime;
  let instance: WebAssembly.Instance;
  let callContext: CallContext;
  let hostContext: HostFunctionContext;

  const mockQueryActions = vi.fn();

  const mockStorage: Partial<StorageProvider> = {
    queryActions: mockQueryActions,
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    setStorageProvider(mockStorage as StorageProvider);
    setNetworkService(null);
    resetNetworkCache();

    runtime = new RibosomeRuntime();
    const module = await runtime.compileModule(allocatorWasmBytes);
    instance = await runtime.instantiateModule(module, {});

    callContext = {
      cellId: [
        new Uint8Array(39).fill(100),
        new Uint8Array(39).fill(101),
      ],
      zome: "test_zome",
      fn: "test_fn",
      payload: null,
      provenance: new Uint8Array(39).fill(101),
    };

    hostContext = { instance, callContext };
  });

  it("should return self agent activity from local storage", async () => {
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(4),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: actionHash,
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(Array.isArray(result.Ok)).toBe(true);
    expect(result.Ok).toHaveLength(1);
    expect(result.Ok[0].action).toBeDefined();
    expect(result.Ok[0].cached_entry).toBeNull();
  });

  it("should return empty array for self with no chain data in coordinator context", async () => {
    const selfAgent = callContext.cellId[1];

    mockQueryActions.mockReturnValue([]);

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toEqual([]);
  });

  it("should throw UnresolvedDependenciesError for self with no data in validation context", async () => {
    const selfAgent = callContext.cellId[1];

    mockQueryActions.mockReturnValue([]);

    const validationContext: CallContext = {
      ...callContext,
      isValidationContext: true,
    };
    const validationHostContext: HostFunctionContext = {
      instance,
      callContext: validationContext,
    };

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);

    try {
      mustGetAgentActivity(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
      // must_get_agent_activity's short-circuit payload is
      // UnresolvedDependencies::AgentActivity(author, chain_filter), not a
      // bare Hashes list - see must_get_agent_activity.ts.
      expect(error.dependencies.AgentActivity).toBeDefined();
      expect(error.dependencies.AgentActivity[0]).toEqual(selfAgent);
    }
  });

  it("should throw HostFnError when network service is null for non-self agent", async () => {
    const otherAgent = await fakeAgentPubKey();
    setNetworkService(null);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "Network service not available for must_get_agent_activity"
    );
  });

  it("should throw HostFnError when network returns null for non-self agent", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue(null),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "Network request for must_get_agent_activity failed"
    );
  });

  it("should throw HostFnError for IncompleteChain in coordinator context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue("IncompleteChain"),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "must_get_agent_activity chain is incomplete for author"
    );
  });

  it("should throw UnresolvedDependenciesError for IncompleteChain in validation context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue("IncompleteChain"),
    };
    setNetworkService(mockNetworkService as any);

    const validationContext: CallContext = {
      ...callContext,
      isValidationContext: true,
    };
    const validationHostContext: HostFunctionContext = {
      instance,
      callContext: validationContext,
    };

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    try {
      mustGetAgentActivity(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
    }
  });

  it("should use local storage (not network) when author is self", async () => {
    // Use the same agent as cellId[1] (self)
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn(),
    };
    setNetworkService(mockNetworkService as any);

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(4),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: actionHash,
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(result.Ok).toHaveLength(1);
    // Network should NOT have been called
    expect(mockNetworkService.mustGetAgentActivitySync).not.toHaveBeenCalled();
  });

  it("returns Vec<AgentActivity> (unwrapped) for non-self agent, discarding warrants", async () => {
    // Rust's must_get_agent_activity host fn discards warrants and returns
    // only `activity` for the Activity variant: `Activity {activity, warrants: _} => Ok(activity)`
    const otherAgent = await fakeAgentPubKey();
    const actionHash = await fakeActionHash();

    // A single-action chain: this action IS genesis (action_seq 0), which
    // is what makes the remote path's "did this ToGenesis response reach
    // genesis" check (see filterRemoteAgentActivity) accept it.
    const agentActivityItem = {
      action: {
        hashed: {
          content: {
            header: { author: otherAgent, timestamp: 1000, action_seq: 0 },
            data: { type: "Dna" },
          },
          hash: actionHash,
        },
        signature: new Uint8Array(64).fill(5),
      },
      cached_entry: null,
    };

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: {
          activity: [agentActivityItem],
          warrants: [{ some: "warrant" }],
        },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: actionHash,
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // Result must be the bare Vec<AgentActivity>, not {activity, warrants}
    expect(Array.isArray(result.Ok)).toBe(true);
    expect(result.Ok).toHaveLength(1);
    expect(result.Ok[0].cached_entry).toBeNull();
    expect(result.Ok[0].action).toBeDefined();
  });

  // ==========================================================================
  // Task 16: 0.7 LimitConditions / response-variant semantics
  // ==========================================================================

  it("rejects Take(0) for self (input validation runs before local dispatch)", async () => {
    const selfAgent = callContext.cellId[1];

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 0 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "ChainFilter take must be greater than 0"
    );
    // Never reaches local storage.
    expect(mockQueryActions).not.toHaveBeenCalled();
  });

  it("rejects Take(0) for a non-self agent too, before hitting the network", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn(),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 0 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "ChainFilter take must be greater than 0"
    );
    expect(mockNetworkService.mustGetAgentActivitySync).not.toHaveBeenCalled();
  });

  it("Take(n) truncates self's chain to the last n actions ending at chain_top", async () => {
    const selfAgent = callContext.cellId[1];
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];

    mockQueryActions.mockReturnValue(
      hashes.map((actionHash, i) => ({
        actionHash,
        actionType: "Create",
        actionSeq: i + 1,
        author: selfAgent,
        timestamp: BigInt(1000 + i),
        prevActionHash: i === 0 ? null : hashes[i - 1],
        signature: new Uint8Array(64).fill(i),
        entryHash: hashes[i],
        entryType: { zome_id: 0, entry_index: 0 },
      }))
    );

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { Take: 2 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // Local storage always has the full chain to genesis, so Take(2) just
    // returns the last 2 of the 3 actions (never "short"/incomplete).
    expect(result.Ok).toHaveLength(2);
    expect(result.Ok[1].action.hashed.hash).toEqual(hashes[2]);
  });

  it("Take(n) larger than the chain returns the whole chain (never IncompleteChain for self)", async () => {
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(1),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: actionHash,
        limit_conditions: { Take: 1000 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toHaveLength(1);
  });

  it("UntilHash on self walks back to the named action", async () => {
    const selfAgent = callContext.cellId[1];
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];

    mockQueryActions.mockReturnValue(
      hashes.map((actionHash, i) => ({
        actionHash,
        actionType: "Create",
        actionSeq: i + 1,
        author: selfAgent,
        timestamp: BigInt(1000 + i),
        prevActionHash: i === 0 ? null : hashes[i - 1],
        signature: new Uint8Array(64).fill(i),
        entryHash: actionHash,
        entryType: { zome_id: 0, entry_index: 0 },
      }))
    );

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { UntilHash: hashes[1] },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // Includes hashes[1] and hashes[2], excludes hashes[0].
    expect(result.Ok).toHaveLength(2);
  });

  it("UntilHash naming a hash after chain_top is a hard error in every context", async () => {
    const selfAgent = callContext.cellId[1];
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];

    mockQueryActions.mockReturnValue(
      hashes.map((actionHash, i) => ({
        actionHash,
        actionType: "Create",
        actionSeq: i + 1,
        author: selfAgent,
        timestamp: BigInt(1000 + i),
        prevActionHash: i === 0 ? null : hashes[i - 1],
        signature: new Uint8Array(64).fill(i),
        entryHash: actionHash,
        entryType: { zome_id: 0, entry_index: 0 },
      }))
    );

    const input = {
      author: selfAgent,
      // chain_top is the middle action; until_hash names the LAST action,
      // which has a sequence number after chain_top.
      chain_filter: {
        chain_top: hashes[1],
        limit_conditions: { UntilHash: hashes[2] },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "until_hash has action sequence after chain_top"
    );
  });

  it("UntilHash naming a hash absent from the chain entirely short-circuits in validation context", async () => {
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();
    const missingHash = await fakeActionHash();

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(1),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const validationContext: CallContext = { ...callContext, isValidationContext: true };
    const validationHostContext: HostFunctionContext = { instance, callContext: validationContext };

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: actionHash,
        limit_conditions: { UntilHash: missingHash },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    try {
      mustGetAgentActivity(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
    }
  });

  it("UntilTimestamp greater than chain_top's timestamp is a hard error in every context", async () => {
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(1),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: actionHash,
        limit_conditions: { UntilTimestamp: 2000 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "until_timestamp is greater than chain_top timestamp"
    );
  });

  it("UntilTimestamp excludes the below-threshold witness and retains only timestamp >= until_ts", async () => {
    // Pins Rust's apply_timestamp_filter (holochain_state/src/dht_store/
    // reads.rs): activity.retain(|a| timestamp >= until_ts). The action
    // just below the threshold is a determinism witness only, NOT included
    // in the result. Chain [100, 200, 300], until=250 -> only [300].
    const selfAgent = callContext.cellId[1];
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const timestamps = [100n, 200n, 300n];

    mockQueryActions.mockReturnValue(
      hashes.map((actionHash, i) => ({
        actionHash,
        actionType: "Create",
        actionSeq: i + 1,
        author: selfAgent,
        timestamp: timestamps[i],
        prevActionHash: i === 0 ? null : hashes[i - 1],
        signature: new Uint8Array(64).fill(i),
        entryHash: actionHash,
        entryType: { zome_id: 0, entry_index: 0 },
      }))
    );

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { UntilTimestamp: 250 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // Only the action at timestamp 300 (>= 250) is retained; the witness at
    // 200 (< 250, proving the chain doesn't stop exactly at the boundary)
    // and the one at 100 are both excluded.
    expect(result.Ok).toHaveLength(1);
    expect(result.Ok[0].action.hashed.hash).toEqual(hashes[2]);
  });

  it("UntilTimestamp exactly at an action's timestamp retains that action (>= is inclusive)", async () => {
    const selfAgent = callContext.cellId[1];
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const timestamps = [100n, 200n, 300n];

    mockQueryActions.mockReturnValue(
      hashes.map((actionHash, i) => ({
        actionHash,
        actionType: "Create",
        actionSeq: i + 1,
        author: selfAgent,
        timestamp: timestamps[i],
        prevActionHash: i === 0 ? null : hashes[i - 1],
        signature: new Uint8Array(64).fill(i),
        entryHash: actionHash,
        entryType: { zome_id: 0, entry_index: 0 },
      }))
    );

    const input = {
      author: selfAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { UntilTimestamp: 200 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // 200 == until_ts is kept (>=), 100 < until_ts is excluded.
    expect(result.Ok).toHaveLength(2);
  });

  it("throws UnresolvedDependenciesError for UntilHashMissing from the network in validation context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        UntilHashMissing: await fakeActionHash(),
      }),
    };
    setNetworkService(mockNetworkService as any);

    const validationContext: CallContext = { ...callContext, isValidationContext: true };
    const validationHostContext: HostFunctionContext = { instance, callContext: validationContext };

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    try {
      mustGetAgentActivity(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
    }
  });

  it("throws HostFnError for UntilTimestampIndeterminate from the network in coordinator context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        UntilTimestampIndeterminate: 1234,
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "until timestamp is indeterminate"
    );
  });

  it("throws HostFnError for UntilHashAfterChainHead from the network regardless of context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        UntilHashAfterChainHead: await fakeActionHash(),
      }),
    };
    setNetworkService(mockNetworkService as any);

    const validationContext: CallContext = { ...callContext, isValidationContext: true };
    const validationHostContext: HostFunctionContext = { instance, callContext: validationContext };

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    // Even in validation context, this is a hard error - not UnresolvedDependencies.
    expect(() => mustGetAgentActivity(validationHostContext, ptr, len)).toThrow(
      "until_hash has action sequence after chain_top"
    );
  });

  it("throws HostFnError for UntilTimestampGreaterThanChainHead from the network regardless of context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        UntilTimestampGreaterThanChainHead: 9999,
      }),
    };
    setNetworkService(mockNetworkService as any);

    const validationContext: CallContext = { ...callContext, isValidationContext: true };
    const validationHostContext: HostFunctionContext = { instance, callContext: validationContext };

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: await fakeActionHash(),
        limit_conditions: { Take: 50 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(validationHostContext, ptr, len)).toThrow(
      "until_timestamp is greater than chain_top timestamp"
    );
  });

  // ==========================================================================
  // Finding 1: client-side post-filter of the remote ToGenesis response.
  //
  // The linker always requests LimitConditions::ToGenesis over the wire
  // regardless of what the WASM guest actually asked for, so these tests
  // build a full genesis-to-chain_top `RegisterAgentActivity[]` (in Rust's
  // real chain-head-first / descending action_seq wire order - see
  // `merge_agent_activity` in holochain_state::dht_store::reads) and assert
  // must_get_agent_activity.ts narrows it down to what the self path would
  // have produced for the same filter+chain.
  // ==========================================================================

  /** Build a wire RegisterAgentActivity entry with a real header (action_seq/timestamp). */
  function remoteActivityEntry(
    author: Uint8Array,
    hash: Uint8Array,
    actionSeq: number,
    timestamp: number,
  ) {
    return {
      action: {
        hashed: {
          content: {
            header: { author, timestamp, action_seq: actionSeq },
            data: actionSeq === 0 ? { type: "Dna" } : { type: "Create" },
          },
          hash,
        },
        signature: new Uint8Array(64).fill(actionSeq),
      },
      cached_entry: null,
    };
  }

  /** Descending (chain-head-first) wire order, matching a real conductor's response. */
  function toWireOrder<T>(ascendingItems: T[]): T[] {
    return [...ascendingItems].reverse();
  }

  it("Take(n) truncates the remote ToGenesis response to match the self path", async () => {
    const otherAgent = await fakeAgentPubKey();
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const ascending = hashes.map((h, i) => remoteActivityEntry(otherAgent, h, i, 1000 + i));

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: { activity: toWireOrder(ascending), warrants: [] },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { Take: 2 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // Matches what the self path's "Take(n) truncates self's chain" test
    // produces for the equivalent chain/filter: the last 2 of 3 actions.
    expect(result.Ok).toHaveLength(2);
    const returnedHashes = result.Ok.map((a: any) => a.action.hashed.hash);
    expect(returnedHashes).toContainEqual(hashes[1]);
    expect(returnedHashes).toContainEqual(hashes[2]);
    expect(returnedHashes).not.toContainEqual(hashes[0]);

    // Positional pin: the wire's descending (chain-head-first) order must be
    // restored after the ascending-order filtering pass, so the first
    // returned element is the newest action in the taken window (hashes[2],
    // action_seq 2, also the chain_top) and the last is the oldest of that
    // window (hashes[1], action_seq 1). This guards the final `.reverse()`
    // in `filterRemoteAgentActivity` - the `toContainEqual`/length
    // assertions above pass even with that `.reverse()` removed.
    expect(returnedHashes[0]).toEqual(hashes[2]);
    expect(returnedHashes[1]).toEqual(hashes[1]);
  });

  it("UntilHash found on the remote path narrows to the named action, matching the self path", async () => {
    const otherAgent = await fakeAgentPubKey();
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const ascending = hashes.map((h, i) => remoteActivityEntry(otherAgent, h, i, 1000 + i));

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: { activity: toWireOrder(ascending), warrants: [] },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { UntilHash: hashes[1] },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = mustGetAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    // Includes hashes[1] and hashes[2], excludes hashes[0] - same as the
    // self path's "UntilHash on self walks back to the named action" test.
    expect(result.Ok).toHaveLength(2);
    const returnedHashes = result.Ok.map((a: any) => a.action.hashed.hash);
    expect(returnedHashes).toContainEqual(hashes[1]);
    expect(returnedHashes).toContainEqual(hashes[2]);
    expect(returnedHashes).not.toContainEqual(hashes[0]);
  });

  it("UntilHash missing from the remote ToGenesis window short-circuits in validation context", async () => {
    // Structural gap (documented in must_get_agent_activity.ts's header
    // comment): the remote path cannot distinguish "genuinely missing"
    // from "after chain_top" the way self can (no data past chain_top is
    // ever fetched), so this always resolves as UntilHashMissing /
    // UnresolvedDependencies rather than the hard AfterChainHead error.
    const otherAgent = await fakeAgentPubKey();
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const missingHash = await fakeActionHash();
    const ascending = hashes.map((h, i) => remoteActivityEntry(otherAgent, h, i, 1000 + i));

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: { activity: toWireOrder(ascending), warrants: [] },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const validationContext: CallContext = { ...callContext, isValidationContext: true };
    const validationHostContext: HostFunctionContext = { instance, callContext: validationContext };

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { UntilHash: missingHash },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    try {
      mustGetAgentActivity(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
      expect(error.dependencies.AgentActivity).toBeDefined();
      expect(error.dependencies.AgentActivity[0]).toEqual(otherAgent);
    }
  });

  it("UntilHash missing from the remote ToGenesis window is a HostFnError in coordinator context", async () => {
    const otherAgent = await fakeAgentPubKey();
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const missingHash = await fakeActionHash();
    const ascending = hashes.map((h, i) => remoteActivityEntry(otherAgent, h, i, 1000 + i));

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: { activity: toWireOrder(ascending), warrants: [] },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { UntilHash: missingHash },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "must_get_agent_activity is missing until hash for author"
    );
  });

  it("treats a remote ToGenesis response that doesn't actually reach genesis as IncompleteChain (validation context)", async () => {
    const otherAgent = await fakeAgentPubKey();
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    // action_seq starts at 5, not 0 - the response never reaches genesis,
    // even though it was returned as a success `{ Activity }` variant.
    const ascending = hashes.map((h, i) => remoteActivityEntry(otherAgent, h, 5 + i, 1000 + i));

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: { activity: toWireOrder(ascending), warrants: [] },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const validationContext: CallContext = { ...callContext, isValidationContext: true };
    const validationHostContext: HostFunctionContext = { instance, callContext: validationContext };

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { Take: 2 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    try {
      mustGetAgentActivity(validationHostContext, ptr, len);
      expect.fail("Should have thrown");
    } catch (error: any) {
      expect(error.name).toBe("UnresolvedDependenciesError");
      expect(error.dependencies.AgentActivity).toBeDefined();
    }
  });

  it("treats a remote ToGenesis response that doesn't actually reach genesis as IncompleteChain (coordinator context)", async () => {
    const otherAgent = await fakeAgentPubKey();
    const hashes = [await fakeActionHash(), await fakeActionHash(), await fakeActionHash()];
    const ascending = hashes.map((h, i) => remoteActivityEntry(otherAgent, h, 5 + i, 1000 + i));

    const mockNetworkService = {
      mustGetAgentActivitySync: vi.fn().mockReturnValue({
        Activity: { activity: toWireOrder(ascending), warrants: [] },
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      author: otherAgent,
      chain_filter: {
        chain_top: hashes[2],
        limit_conditions: { Take: 2 },
      },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => mustGetAgentActivity(hostContext, ptr, len)).toThrow(
      "must_get_agent_activity chain is incomplete for author"
    );
  });
});

describe("get_agent_activity", () => {
  let runtime: RibosomeRuntime;
  let instance: WebAssembly.Instance;
  let callContext: CallContext;
  let hostContext: HostFunctionContext;

  const mockQueryActions = vi.fn();

  const mockStorage: Partial<StorageProvider> = {
    queryActions: mockQueryActions,
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    setStorageProvider(mockStorage as StorageProvider);
    setNetworkService(null);

    runtime = new RibosomeRuntime();
    const module = await runtime.compileModule(allocatorWasmBytes);
    instance = await runtime.instantiateModule(module, {});

    callContext = {
      cellId: [
        new Uint8Array(39).fill(100),
        new Uint8Array(39).fill(101),
      ],
      zome: "test_zome",
      fn: "test_fn",
      payload: null,
      provenance: new Uint8Array(39).fill(101),
    };

    hostContext = { instance, callContext };
  });

  it("should use local storage when agent is self", async () => {
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();

    const mockNetworkService = {
      getAgentActivitySync: vi.fn(),
    };
    setNetworkService(mockNetworkService as any);

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(1),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const input = {
      agent_pubkey: selfAgent,
      chain_query_filter: {},
      activity_request: "Full",
      get_options: {},
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = getAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(result.Ok.valid_activity).toHaveLength(1);
    // ChainStatus::Valid wraps ChainHead
    expect(result.Ok.status).toEqual({ Valid: { action_seq: 1, hash: actionHash } });
    // HighestObserved.hash is Vec<ActionHash>
    expect(result.Ok.highest_observed).toEqual({ action_seq: 1, hash: [actionHash] });
    // Network should NOT have been called
    expect(mockNetworkService.getAgentActivitySync).not.toHaveBeenCalled();
  });

  it("should return empty activity for self with no chain data", async () => {
    const selfAgent = callContext.cellId[1];

    mockQueryActions.mockReturnValue([]);

    const input = {
      agent_pubkey: selfAgent,
      chain_query_filter: {},
      activity_request: "Full",
      get_options: {},
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = getAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeDefined();
    expect(result.Ok.valid_activity).toEqual([]);
    expect(result.Ok.status).toBe("Empty");
  });

  it("should use network for non-self agent", async () => {
    const otherAgent = await fakeAgentPubKey();

    const mockNetworkService = {
      getAgentActivitySync: vi.fn().mockReturnValue({
        valid_activity: "NotRequested",
        rejected_activity: "NotRequested",
        status: "Valid",
        highest_observed: null,
        warrants: [],
      }),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      agent_pubkey: otherAgent,
      chain_query_filter: {},
      activity_request: "Status",
      get_options: {},
    };

    const { ptr, len } = serializeToWasm(instance, input);
    getAgentActivity(hostContext, ptr, len);

    // Network SHOULD have been called for non-self agent
    expect(mockNetworkService.getAgentActivitySync).toHaveBeenCalled();
    // Local storage should NOT have been queried
    expect(mockQueryActions).not.toHaveBeenCalled();
  });

  it("should throw HostFnError when network service is null for non-self agent", async () => {
    const otherAgent = await fakeAgentPubKey();
    setNetworkService(null);

    const input = {
      agent_pubkey: otherAgent,
      chain_query_filter: {},
      activity_request: "Full",
      get_options: {},
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => getAgentActivity(hostContext, ptr, len)).toThrow(
      "Network service not available for get_agent_activity"
    );
  });

  it("should throw HostFnError when network returns null for non-self agent", async () => {
    const otherAgent = await fakeAgentPubKey();

    const mockNetworkService = {
      getAgentActivitySync: vi.fn().mockReturnValue(null),
    };
    setNetworkService(mockNetworkService as any);

    const input = {
      agent_pubkey: otherAgent,
      chain_query_filter: {},
      activity_request: "Full",
      get_options: {},
    };

    const { ptr, len } = serializeToWasm(instance, input);
    expect(() => getAgentActivity(hostContext, ptr, len)).toThrow(
      "Network request for agent activity failed"
    );
  });

  it("accepts a populated GetOptions (0.7 4th input field) without altering self-path behavior", async () => {
    // GetOptions { strategy, remote_agent_count, timeout_ms, as_race } is part of the
    // 0.7 GetAgentActivityInput but zero-arc can't honor its network-tuning knobs
    // here: self is always local, others always require the network regardless
    // of what get_options says. This just documents/verifies non-empty
    // get_options doesn't break deserialization or change the local result.
    const selfAgent = callContext.cellId[1];
    const actionHash = await fakeActionHash();

    mockQueryActions.mockReturnValue([
      {
        actionHash,
        actionType: "Create",
        actionSeq: 1,
        author: selfAgent,
        timestamp: 1000n,
        prevActionHash: null,
        signature: new Uint8Array(64).fill(1),
        entryHash: await fakeEntryHash(),
        entryType: { zome_id: 0, entry_index: 0 },
      },
    ]);

    const input = {
      agent_pubkey: selfAgent,
      chain_query_filter: {},
      activity_request: "Full",
      get_options: { strategy: "Network", remote_agent_count: 3, timeout_ms: 5000, as_race: true },
    };

    const { ptr, len } = serializeToWasm(instance, input);
    const resultI64 = getAgentActivity(hostContext, ptr, len);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok.valid_activity).toHaveLength(1);
  });
});
