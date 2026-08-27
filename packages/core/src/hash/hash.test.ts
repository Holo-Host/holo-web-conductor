/**
 * Hash Module Tests
 *
 * Tests for our hash functions that wrap @holochain/client utilities.
 * We don't test the library itself (blakejs, @holochain/client) - only our code.
 */

import { describe, it, expect } from 'vitest';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import { ActionType, ChainOpType, encodeHashToBase64, type Action } from '@holochain/client';
import { encode as msgpackEncode } from '@msgpack/msgpack';

import {
  blake2b256,
  computeAppEntryHash,
  computeAgentEntryHash,
  computeActionHashV2,
  computeWasmHash,
  computeDnaHash,
  hashAction,
  hashOp,
  hashFrom32AndType,
  dhtLocationFrom32,
  HASH_TYPE_PREFIX,
  HoloHashType,
  type IntegrityZomeForHash,
} from './index';

import { buildCreateAction } from '../types/holochain-serialization';
import { HASH_FIXTURES_FOR_TASK_13 } from '../../test/serialization-fixtures.test';
import { unpackDnaBundle, unpackHappBundle } from '../bundle/unpacker';
import type { DnaBundle } from '../types/bundle-types';

describe('blake2b256', () => {
  it('produces 32 bytes output', () => {
    const input = new Uint8Array([1, 2, 3, 4, 5]);
    const hash = blake2b256(input);
    expect(hash).toBeInstanceOf(Uint8Array);
    expect(hash.length).toBe(32);
  });

  it('is deterministic', () => {
    const input = new Uint8Array([1, 2, 3, 4, 5]);
    const hash1 = blake2b256(input);
    const hash2 = blake2b256(input);
    expect(hash1).toEqual(hash2);
  });

  it('produces different hashes for different inputs', () => {
    const hash1 = blake2b256(new Uint8Array([1, 2, 3]));
    const hash2 = blake2b256(new Uint8Array([3, 2, 1]));
    expect(hash1).not.toEqual(hash2);
  });
});

describe('dhtLocationFrom32 (re-exported from @holochain/client)', () => {
  it('produces 4 bytes from 32-byte input', () => {
    const hash32 = new Uint8Array(32).fill(0);
    const location = dhtLocationFrom32(hash32);
    expect(location).toBeInstanceOf(Uint8Array);
    expect(location.length).toBe(4);
  });

  it('is deterministic', () => {
    const hash32 = blake2b256(new Uint8Array([1, 2, 3]));
    const loc1 = dhtLocationFrom32(hash32);
    const loc2 = dhtLocationFrom32(hash32);
    expect(loc1).toEqual(loc2);
  });

  it('different inputs produce different locations', () => {
    const zeros = new Uint8Array(32);
    const ones = new Uint8Array(32).fill(0xFF);
    const locZeros = dhtLocationFrom32(zeros);
    const locOnes = dhtLocationFrom32(ones);
    expect(locZeros).not.toEqual(locOnes);
  });
});

describe('hashFrom32AndType (re-exported from @holochain/client)', () => {
  it('produces 39 bytes total', () => {
    const hash32 = new Uint8Array(32).fill(0xAB);
    const holoHash = hashFrom32AndType(hash32, HoloHashType.Entry);
    expect(holoHash).toBeInstanceOf(Uint8Array);
    expect(holoHash.length).toBe(39);
  });

  it('uses correct prefix for each hash type', () => {
    const hash32 = new Uint8Array(32).fill(0xAB);

    // EntryHash
    const entryHash = hashFrom32AndType(hash32, HoloHashType.Entry);
    expect(entryHash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Entry]);

    // ActionHash
    const actionHash = hashFrom32AndType(hash32, HoloHashType.Action);
    expect(actionHash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Action]);

    // AgentPubKey
    const agentHash = hashFrom32AndType(hash32, HoloHashType.Agent);
    expect(agentHash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Agent]);

    // DnaHash
    const dnaHash = hashFrom32AndType(hash32, HoloHashType.Dna);
    expect(dnaHash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Dna]);
  });

  it('contains the 32-byte hash in bytes 3-34', () => {
    const hash32 = new Uint8Array(32);
    for (let i = 0; i < 32; i++) hash32[i] = i;
    const holoHash = hashFrom32AndType(hash32, HoloHashType.Entry);
    expect(holoHash.slice(3, 35)).toEqual(hash32);
  });

  it('ends with 4-byte DHT location', () => {
    const hash32 = new Uint8Array(32).fill(0xAB);
    const holoHash = hashFrom32AndType(hash32, HoloHashType.Entry);
    const location = holoHash.slice(35, 39);
    expect(location.length).toBe(4);
    // Location should match what dhtLocationFrom32 produces
    expect(location).toEqual(dhtLocationFrom32(hash32));
  });
});

describe('computeAppEntryHash', () => {
  it('produces 39-byte EntryHash with correct prefix', () => {
    const entryContent = new Uint8Array([1, 2, 3, 4, 5]);
    const hash = computeAppEntryHash(entryContent);
    expect(hash).toBeInstanceOf(Uint8Array);
    expect(hash.length).toBe(39);
    expect(hash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Entry]);
  });

  it('is deterministic', () => {
    const entryContent = new Uint8Array([1, 2, 3, 4, 5]);
    const hash1 = computeAppEntryHash(entryContent);
    const hash2 = computeAppEntryHash(entryContent);
    expect(hash1).toEqual(hash2);
  });

  it('different content produces different hash', () => {
    const content1 = new Uint8Array([1, 2, 3, 4, 5]);
    const content2 = new Uint8Array([5, 4, 3, 2, 1]);
    const hash1 = computeAppEntryHash(content1);
    const hash2 = computeAppEntryHash(content2);
    expect(hash1).not.toEqual(hash2);
  });
});

describe('computeAgentEntryHash', () => {
  it('produces 39-byte EntryHash with Entry prefix', () => {
    // Create a valid 39-byte AgentPubKey
    const agentPubKey = new Uint8Array(39);
    agentPubKey.set(HASH_TYPE_PREFIX[HoloHashType.Agent], 0);
    agentPubKey.fill(0xAA, 3, 35); // 32-byte core
    agentPubKey.set(dhtLocationFrom32(agentPubKey.slice(3, 35)), 35);

    const hash = computeAgentEntryHash(agentPubKey);
    expect(hash).toBeInstanceOf(Uint8Array);
    expect(hash.length).toBe(39);
    expect(hash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Entry]);
  });

  it('preserves the 32-byte core from AgentPubKey', () => {
    const agentPubKey = new Uint8Array(39);
    agentPubKey.set(HASH_TYPE_PREFIX[HoloHashType.Agent], 0);
    for (let i = 0; i < 32; i++) agentPubKey[3 + i] = i; // Unique core bytes
    agentPubKey.set(dhtLocationFrom32(agentPubKey.slice(3, 35)), 35);

    const hash = computeAgentEntryHash(agentPubKey);
    // The 32-byte core should be the same
    expect(hash.slice(3, 35)).toEqual(agentPubKey.slice(3, 35));
  });

  it('throws for invalid input length', () => {
    expect(() => computeAgentEntryHash(new Uint8Array(32))).toThrow();
    expect(() => computeAgentEntryHash(new Uint8Array(40))).toThrow();
  });
});

describe('computeActionHashV2', () => {
  const makeTestAgentPubKey = () => {
    const key = new Uint8Array(39);
    key.set(HASH_TYPE_PREFIX[HoloHashType.Agent], 0);
    key.fill(0xAA, 3, 35);
    key.set(dhtLocationFrom32(key.slice(3, 35)), 35);
    return key;
  };

  const makeTestEntryHash = () => {
    const hash = new Uint8Array(39);
    hash.set(HASH_TYPE_PREFIX[HoloHashType.Entry], 0);
    hash.fill(0xCC, 3, 35);
    hash.set(dhtLocationFrom32(hash.slice(3, 35)), 35);
    return hash;
  };

  const makeTestActionHash = () => {
    const hash = new Uint8Array(39);
    hash.set(HASH_TYPE_PREFIX[HoloHashType.Action], 0);
    hash.fill(0xBB, 3, 35);
    hash.set(dhtLocationFrom32(hash.slice(3, 35)), 35);
    return hash;
  };

  it('produces 39-byte ActionHash with correct prefix', () => {
    const action = buildCreateAction({
      author: makeTestAgentPubKey(),
      timestamp: 1704067200000000,
      action_seq: 3,
      prev_action: makeTestActionHash(),
      entry_type: { App: { zome_index: 0, entry_index: 0, visibility: 'Public' } },
      entry_hash: makeTestEntryHash(),
      weight: { bucket_id: 0, units: 0, rate_bytes: 0 },
    });

    const hash = computeActionHashV2(action);
    expect(hash).toBeInstanceOf(Uint8Array);
    expect(hash.length).toBe(39);
    expect(hash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Action]);
  });

  it('is deterministic', () => {
    const action = buildCreateAction({
      author: makeTestAgentPubKey(),
      timestamp: 1704067200000000,
      action_seq: 3,
      prev_action: makeTestActionHash(),
      entry_type: { App: { zome_index: 0, entry_index: 0, visibility: 'Public' } },
      entry_hash: makeTestEntryHash(),
      weight: { bucket_id: 0, units: 0, rate_bytes: 0 },
    });

    const hash1 = computeActionHashV2(action);
    const hash2 = computeActionHashV2(action);
    expect(hash1).toEqual(hash2);
  });

  it('different action_seq produces different hash', () => {
    const action1 = buildCreateAction({
      author: makeTestAgentPubKey(),
      timestamp: 1704067200000000,
      action_seq: 3,
      prev_action: makeTestActionHash(),
      entry_type: { App: { zome_index: 0, entry_index: 0, visibility: 'Public' } },
      entry_hash: makeTestEntryHash(),
      weight: { bucket_id: 0, units: 0, rate_bytes: 0 },
    });
    const action2 = buildCreateAction({
      author: makeTestAgentPubKey(),
      timestamp: 1704067200000000,
      action_seq: 4,
      prev_action: makeTestActionHash(),
      entry_type: { App: { zome_index: 0, entry_index: 0, visibility: 'Public' } },
      entry_hash: makeTestEntryHash(),
      weight: { bucket_id: 0, units: 0, rate_bytes: 0 },
    });

    expect(computeActionHashV2(action1)).not.toEqual(computeActionHashV2(action2));
  });

  it('different timestamp produces different hash', () => {
    const action1 = buildCreateAction({
      author: makeTestAgentPubKey(),
      timestamp: 1704067200000000,
      action_seq: 3,
      prev_action: makeTestActionHash(),
      entry_type: { App: { zome_index: 0, entry_index: 0, visibility: 'Public' } },
      entry_hash: makeTestEntryHash(),
      weight: { bucket_id: 0, units: 0, rate_bytes: 0 },
    });
    const action2 = buildCreateAction({
      author: makeTestAgentPubKey(),
      timestamp: 1704067200000001,
      action_seq: 3,
      prev_action: makeTestActionHash(),
      entry_type: { App: { zome_index: 0, entry_index: 0, visibility: 'Public' } },
      entry_hash: makeTestEntryHash(),
      weight: { bucket_id: 0, units: 0, rate_bytes: 0 },
    });

    expect(computeActionHashV2(action1)).not.toEqual(computeActionHashV2(action2));
  });
});

describe('computeWasmHash', () => {
  it('produces 39-byte WasmHash with correct prefix', () => {
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d]); // WASM magic
    const hash = computeWasmHash(wasmBytes);
    expect(hash).toBeInstanceOf(Uint8Array);
    expect(hash.length).toBe(39);
    expect(hash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Wasm]);
  });

  it('is deterministic', () => {
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d]);
    const hash1 = computeWasmHash(wasmBytes);
    const hash2 = computeWasmHash(wasmBytes);
    expect(hash1).toEqual(hash2);
  });

  it('different content produces different hash', () => {
    const wasm1 = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01]);
    const wasm2 = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x02]);
    expect(computeWasmHash(wasm1)).not.toEqual(computeWasmHash(wasm2));
  });
});

// ============================================================================
// computeDnaHash (0.7 tagged ZomeDef, hc-CLI fixture-anchored) (Task 19c)
// ============================================================================
//
// Ground truth for both expected hashes below was produced by the real 0.7
// `hc` CLI (`holochain-0.7.0-rc.5`-era `hc dna hash <path>`), run from the
// repo root via `nix develop -c hc dna hash <path>`:
//
//   nix develop -c hc dna hash packages/test-zome/bundle/test-dna.dna
//     -> uhC0kwMEhLce5d1vs9c2wT36rQzEW9sMtLvbc_uxWtTZliE8nom6X
//
//   (ziptest.dna extracted from fixtures/ziptest.happ's `resources['ziptest.dna']`)
//   nix develop -c hc dna hash <extracted ziptest.dna>
//     -> uhC0kuNzEKWLP3k_uX1auW4cINa1hst7sBQtF2Z9_BbdQz2R6pPTd
//
// `computeDnaHash` is exercised the same way `HappContextManager` calls it in
// production (`packages/extension/src/lib/happ-context-manager.ts`,
// `computeDnaHashFromBundle`): unpack the DNA bundle, hash each integrity
// zome's WASM, msgpack-encode `properties`, and pass modifiers + integrity
// zomes to `computeDnaHash`. Coordinator zomes are deliberately excluded.

/** Build the `IntegrityZomeForHash[]` + modifiers computeDnaHash expects, from an unpacked DnaBundle. */
function buildDnaHashInputs(dnaBundle: DnaBundle) {
  const integrityZomes: IntegrityZomeForHash[] = dnaBundle.manifest.integrity.zomes.map(zomeManifest => {
    const wasmBytes = dnaBundle.resources.get(zomeManifest.path);
    if (!wasmBytes) throw new Error(`Missing WASM for integrity zome: ${zomeManifest.name}`);
    return {
      name: zomeManifest.name,
      wasmHash: computeWasmHash(wasmBytes),
      dependencies: zomeManifest.dependencies?.map(d => d.name) || [],
    };
  });

  const properties = dnaBundle.manifest.integrity.properties;
  const propertiesBytes = new Uint8Array(
    msgpackEncode(properties === undefined || properties === null ? null : properties)
  );

  const modifiers = {
    network_seed: dnaBundle.manifest.integrity.network_seed || '',
    properties: propertiesBytes,
  };

  return { modifiers, integrityZomes };
}

describe('computeDnaHash (0.7 tagged ZomeDef, hc-CLI fixture-anchored)', () => {
  it('matches `hc dna hash` for the single-zome test-dna.dna fixture', async () => {
    const dnaPath = resolve(__dirname, '../../../test-zome/bundle/test-dna.dna');
    const dnaBytes = await readFile(dnaPath);
    const dnaBundle = unpackDnaBundle(new Uint8Array(dnaBytes));

    const { modifiers, integrityZomes } = buildDnaHashInputs(dnaBundle);
    const dnaHash = computeDnaHash(modifiers, integrityZomes);

    expect(encodeHashToBase64(dnaHash)).toBe('uhC0kwMEhLce5d1vs9c2wT36rQzEW9sMtLvbc_uxWtTZliE8nom6X');
  });

  it('matches `hc dna hash` for the multi-zome ziptest.happ DNA fixture', async () => {
    const happPath = resolve(__dirname, '../../../../fixtures/ziptest.happ');
    const happBytes = await readFile(happPath);
    const happBundle = unpackHappBundle(new Uint8Array(happBytes));

    const role = happBundle.manifest.roles[0];
    const dnaPath = role.dna.path;
    if (!dnaPath) throw new Error('No DNA path in role');
    const dnaBytes = happBundle.resources.get(dnaPath);
    if (!dnaBytes) throw new Error(`Missing DNA at ${dnaPath}`);

    const dnaBundle = unpackDnaBundle(dnaBytes);
    // Sanity check this fixture actually exercises the multi-integrity-zome path.
    expect(dnaBundle.manifest.integrity.zomes.length).toBeGreaterThan(1);

    const { modifiers, integrityZomes } = buildDnaHashInputs(dnaBundle);
    const dnaHash = computeDnaHash(modifiers, integrityZomes);

    expect(encodeHashToBase64(dnaHash)).toBe('uhC0kuNzEKWLP3k_uX1auW4cINa1hst7sBQtF2Z9_BbdQz2R6pPTd');
  });
});

// ============================================================================
// 0.7 Fixture-Anchored Hashing (Task 13)
// ============================================================================
//
// `hashAction`/`hashOp` hash the flat 0.7 `Action` shape (`{ header, data }`,
// `@holochain/client`'s `Action` type) directly - unlike `computeActionHashV2`
// above, which takes the pre-0.7 `SerializableAction` shape built by
// `buildCreateAction` et al. Verified byte-exact against Rust's
// `ActionHash::with_data_sync(&action)` / `ChainOpUniqueForm::op_hash(op_type,
// &action)` (`holochain_types::op`, tag `holochain-0.7.0-rc.5`) via
// `HASH_FIXTURES_FOR_TASK_13`, exported by `../../test/serialization-fixtures.test.ts`
// alongside the byte-exact `ChainOp` wire fixtures Tasks 11-12 verify.
//
// The fixture action is reproduced locally (seeds documented in that file:
// 0x11 author, 0x22 prev_action, 0x33 entry_hash, action_seq=5,
// timestamp=1704067200000000) rather than imported, since that file only
// exports `HASH_FIXTURES_FOR_TASK_13` - its action builders are private.

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** 32-byte hash core filled with `seed`, matching the Rust generator. */
function makeFixtureHash32(seed: number): Uint8Array {
  return new Uint8Array(32).fill(seed);
}

function makeFixtureAgentPubKey(seed: number) {
  return hashFrom32AndType(makeFixtureHash32(seed), HoloHashType.Agent);
}

function makeFixtureActionHash(seed: number) {
  return hashFrom32AndType(makeFixtureHash32(seed), HoloHashType.Action);
}

function makeFixtureEntryHash(seed: number) {
  return hashFrom32AndType(makeFixtureHash32(seed), HoloHashType.Entry);
}

/** 2024-01-01 00:00:00 UTC in microseconds - matches the Rust generator. */
const FIXTURE_TIMESTAMP = 1704067200000000;

/**
 * The `Create` fixture action underlying `createActionHash`,
 * `createRecordDhtOpHash`, and `agentActivityDhtOpHash` in
 * `HASH_FIXTURES_FOR_TASK_13` - structurally identical to
 * `makeCreateAction()` in `../../test/serialization-fixtures.test.ts`.
 */
function makeCreateFixtureAction(): Action {
  return {
    header: {
      author: makeFixtureAgentPubKey(0x11),
      timestamp: FIXTURE_TIMESTAMP,
      action_seq: 5,
      prev_action: makeFixtureActionHash(0x22),
    },
    data: {
      type: ActionType.Create,
      entry_type: { App: { entry_index: 0, zome_index: 0, visibility: 'Public' } },
      entry_hash: makeFixtureEntryHash(0x33),
    },
  } as unknown as Action;
}

describe('hashAction (0.7 flat Action, fixture-anchored)', () => {
  it('action hash matches Rust for the 0.7 Create fixture', () => {
    const action = makeCreateFixtureAction();
    const hash = hashAction(action);
    expect(bytesToBase64(hash)).toBe(HASH_FIXTURES_FOR_TASK_13.createActionHash);
  });

  it('produces a 39-byte ActionHash with the correct prefix', () => {
    const hash = hashAction(makeCreateFixtureAction());
    expect(hash.length).toBe(39);
    expect(hash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.Action]);
  });
});

describe('hashOp (0.7 ChainOpUniqueForm, fixture-anchored)', () => {
  it('CreateRecord op hash matches Rust for the 0.7 Create fixture', () => {
    const action = makeCreateFixtureAction();
    const hash = hashOp(ChainOpType.CreateRecord, action);
    expect(bytesToBase64(hash)).toBe(HASH_FIXTURES_FOR_TASK_13.createRecordDhtOpHash);
  });

  it('AgentActivity op hash matches Rust for the 0.7 Create fixture', () => {
    const action = makeCreateFixtureAction();
    const hash = hashOp(ChainOpType.AgentActivity, action);
    expect(bytesToBase64(hash)).toBe(HASH_FIXTURES_FOR_TASK_13.agentActivityDhtOpHash);
  });

  it('CreateRecord and AgentActivity op hashes differ for the same action', () => {
    const action = makeCreateFixtureAction();
    const createRecordHash = hashOp(ChainOpType.CreateRecord, action);
    const agentActivityHash = hashOp(ChainOpType.AgentActivity, action);
    expect(createRecordHash).not.toEqual(agentActivityHash);
  });

  it('produces a 39-byte DhtOpHash with the correct prefix', () => {
    const hash = hashOp(ChainOpType.CreateRecord, makeCreateFixtureAction());
    expect(hash.length).toBe(39);
    expect(hash.slice(0, 3)).toEqual(HASH_TYPE_PREFIX[HoloHashType.DhtOp]);
  });
});

describe('HASH_TYPE_PREFIX (from @holochain/client)', () => {
  it('contains expected hash types', () => {
    expect(HASH_TYPE_PREFIX[HoloHashType.Entry]).toBeDefined();
    expect(HASH_TYPE_PREFIX[HoloHashType.Action]).toBeDefined();
    expect(HASH_TYPE_PREFIX[HoloHashType.Agent]).toBeDefined();
    expect(HASH_TYPE_PREFIX[HoloHashType.Dna]).toBeDefined();
    expect(HASH_TYPE_PREFIX[HoloHashType.Wasm]).toBeDefined();
  });

  it('each prefix is 3 bytes', () => {
    expect(HASH_TYPE_PREFIX[HoloHashType.Entry].length).toBe(3);
    expect(HASH_TYPE_PREFIX[HoloHashType.Action].length).toBe(3);
    expect(HASH_TYPE_PREFIX[HoloHashType.Agent].length).toBe(3);
    expect(HASH_TYPE_PREFIX[HoloHashType.Dna].length).toBe(3);
    expect(HASH_TYPE_PREFIX[HoloHashType.Wasm].length).toBe(3);
  });
});
