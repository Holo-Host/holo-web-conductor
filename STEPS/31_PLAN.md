# Step 31: Holochain 0.7 Upgrade (HWC 0.2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move holo-web-conductor, h2hc-linker, and the test hApps from Holochain 0.6 to Holochain 0.7.0, releasing as HWC 0.2.0.

**Architecture:** Fixture-driven, layered migration. The linker (Rust) is bumped first so its fixture-generator test emits 0.7-shaped known-good bytes; those bytes then drive the TypeScript core rewrite (types → ops/hashing → host functions → sys validation); client/extension/e2e come last. All breakage is structural (type shapes) — the msgpack codec, wasmer guest ABI, zome-call signing, and websocket framing are verified unchanged.

**Tech Stack:** TypeScript (npm workspaces, vitest), Rust (hdk 0.7, holochain crates 0.7.0), nix (holonix main-0.7), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-08-26-holochain-0.7-upgrade-design.md` — read it first; every shape referenced below is defined there, and its §"Structural changes" is the authority when this plan and the code disagree.

## Global Constraints

- All npm/cargo commands in holo-web-conductor run under `nix develop -c` (e.g. `nix develop -c npm test`). h2hc-linker uses plain `cargo` (check its README; use nix there too if that's its convention).
- Run tests per-workspace (`nix develop -c npm test` in the package dir), never `npx vitest run` from the repo root.
- No backward compatibility with 0.6: no storage migration, no dual-shape support, delete 0.6 code paths outright.
- Versions: holochain crates `0.7.0`, `holochain_client 0.9`, kitsune2 `0.5.0`, `holochain_serialized_bytes =0.0.57`, hdk `=0.7.0`, `@holochain/client 0.21.0`, holonix `main-0.7`. HWC packages and linker → `0.2.0`.
- HWC branch: `feat/holochain-0.7` (exists, contains the spec commit). Linker branch: `feat/holochain-0.7` off its main. Commit messages: no Claude co-author footers.
- Reference checkouts (no web searches): `../holochain` (tag `holochain-0.7.0-rc.5` ≈ 0.7.0; the stable tag may be absent locally), `../holochain-client-js` (tag `v0.21.0`), `../ziptest`.
- The pinned `ChainOpType` i64 order is: CreateRecord=1, CreateEntry=2, AgentActivity=3, UpdateEntry=4, UpdateRecord=5, DeleteEntry=6, DeleteRecord=7, CreateLink=8, DeleteLink=9. DeleteEntry/DeleteRecord do NOT follow enum declaration order.
- `ActionType` i64 order: Dna=1, AgentValidationPkg=2, InitZomesComplete=3, Create=4, Update=5, Delete=6, CreateLink=7, DeleteLink=8, CloseChain=9, OpenChain=10.

---

## Phase 1 — Linker to 0.7 + fixture regeneration

All Phase 1 work is in `/home/eric/code/metacurrency/holochain/h2hc-linker`.

### Task 1: Linker crate bump and compile

**Files:**
- Modify: `Cargo.toml` (dependency versions)
- Modify: `src/*.rs` as the compiler directs (expect heavy churn in `dht_query.rs`, `temp_op_store.rs`, `gateway_kitsune.rs`, `wire_preflight.rs` — the files that touch `Action`/`ChainOp`/`DhtOp`)

**Interfaces:**
- Consumes: spec §"Structural changes" items 1, 2, 7.
- Produces: a compiling linker on 0.7 crates; later tasks run its tests and fixture generator.

- [ ] **Step 1: Branch**

```bash
cd /home/eric/code/metacurrency/holochain/h2hc-linker
git checkout main && git pull && git checkout -b feat/holochain-0.7
```

- [ ] **Step 2: Bump Cargo.toml**

Current lines 25–31 read:

```toml
holochain_client = "0.8.1"
holochain_conductor_api = "0.6.1"
holochain_serialized_bytes = "=0.0.57"
holochain_types = "0.6.1"
holochain_zome_types = "0.6.1"
holochain_websocket = "0.6.1"
holochain_p2p = { version = "0.6.1", default-features = false, features = ["transport-iroh"] }
```

Replace with:

```toml
holochain_client = "0.9.0"
holochain_conductor_api = "0.7.0"
holochain_serialized_bytes = "=0.0.57"
holochain_types = "0.7.0"
holochain_zome_types = "0.7.0"
holochain_websocket = "0.7.0"
holochain_p2p = "0.7.0"
```

`transport-iroh` and `default-features = false` MUST be dropped — the feature no longer exists in 0.7 (iroh is unconditional). Also bump any `kitsune2*` deps to `0.5.0` and `lair_keystore_api` to `0.7.1` if present in the file. If cargo resolution fights over `quinn`/`quinn-proto`/`socket2`, holochain_p2p pins them exactly (`=0.11.9` / `=0.11.14` / `=0.6.3`) — mirror holochain's `Cargo.lock` choices rather than overriding.

- [ ] **Step 3: Compile and fix, guided by the spec's mapping tables**

```bash
cargo check 2>&1 | head -50
```

Fix errors iteratively. The mechanical mappings (all from the spec):

| 0.6 code | 0.7 replacement |
|---|---|
| `Action::Create(c)` match arms, `c.author` | match `action.data` for the variant, read header fields via `action.header.author` etc. |
| `ChainOp::StoreRecord(sig, action, entry)` | `ChainOp::CreateRecord(signed_action, op_entry)` where `signed_action: SignedAction = Signed { data, signature }` |
| `ChainOp::StoreEntry`, `RegisterAgentActivity`, `RegisterUpdatedContent`, `RegisterUpdatedRecord`, `RegisterDeletedEntryAction`, `RegisterDeletedBy`, `RegisterAddLink`, `RegisterRemoveLink` | `CreateEntry`, `AgentActivity`, `UpdateEntry`, `UpdateRecord`, `DeleteEntry`, `DeleteRecord`, `CreateLink`, `DeleteLink` |
| `RecordEntry` inside ops | `OpEntry` (`Present`/`Hidden`/`ActionOnly`) |
| `build_chain_dht_op_v2` / `build_warrant_dht_op_v2` | `build_chain_dht_op` / `build_warrant_dht_op` |
| `wire_rows_to_v2_ops` | `wire_rows_to_ops` |
| `NewEntryAction` / `EntryCreationAction` | gone; use `Action` + `ActionData::Create`/`Update` matching |
| `weight` field on Create/Update/CreateLink | delete |
| config `signal_url` | `network.relay_url` |
| config `webrtc_config` | delete |

Expected: `cargo check` exits 0.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat: bump to holochain 0.7.0 crates, fix compilation"
```

### Task 2: Linker tests green

**Files:**
- Modify: linker unit/integration tests and any config fixtures (YAML) they load — 0.7 config has `deny_unknown_fields`, so stale keys now fail parsing.

- [ ] **Step 1: Run the test suite**

```bash
cargo test 2>&1 | tail -30
```

- [ ] **Step 2: Fix failures**

Expected failure classes: config YAML with removed keys (`signal_url`, `webrtc_config`, `db_sync_strategy`, top-level `request_timeout_s`); test builders constructing 0.6-shaped actions/ops; `DumpFullState`'s `dht_ops_cursor` now a struct `{when_received: i64, hash: DhtOpHash}` not `u64`, if used. Ignore `tests/validation_op_fixtures.rs` failures here — Task 3 rewrites it.

- [ ] **Step 3: Verify and commit**

```bash
cargo test 2>&1 | tail -5   # expect: all pass except validation_op_fixtures
git add -A && git commit -m "test: fix linker tests for holochain 0.7"
```

### Task 3: Regenerate serialization fixtures

**Files:**
- Modify: `tests/validation_op_fixtures.rs`

**Interfaces:**
- Consumes: 0.7 `Action`/`ChainOp` types from `holochain_zome_types::prelude`.
- Produces: base64 msgpack fixture strings printed to stdout, one per op variant, consumed verbatim by Task 12's `RUST_FIXTURES` map. Keep the same deterministic inputs (seeds 0x11/0x22/0x33/0x44/0x55, signature 0xbb×64, timestamp 1704067200000000) so TS builders don't change.

- [ ] **Step 1: Rewrite the action builders to 0.7 shapes**

The file's builders currently construct fat variants. Rewrite in the new form, e.g.:

```rust
fn make_create_action() -> Action {
    Action {
        header: ActionHeader {
            author: make_agent_pubkey(0x11),
            timestamp: fixed_timestamp(),
            action_seq: 5,
            prev_action: Some(make_action_hash(0x22)),
        },
        data: ActionData::Create(CreateData {
            entry_type: EntryType::App(AppEntryDef {
                entry_index: 0.into(),
                zome_index: 0.into(),
                visibility: EntryVisibility::Public,
            }),
            entry_hash: make_entry_hash(0x33),
        }),
    }
}
```

(Field/struct names: confirm against `../holochain/crates/holochain_integrity_types/src/action.rs` at the 0.7 tag — the spec's shapes are the guide, the Rust source is the authority.)

- [ ] **Step 2: Rewrite the op fixtures for the renamed variants**

For each of the 9 `ChainOp` variants build the op with `SignedAction`/`OpEntry` payloads, serialize with `holochain_serialized_bytes::encode(&DhtOp::ChainOp(op))`, print `STANDARD.encode(bytes)` labeled by variant name. Also print, for the Create fixture: the expected **action hash** and **op hash** (`DhtOpHash`) as base64 of the full 39-byte hash, so Task 13 can assert hashing end-to-end. Add a `Dna` action fixture (exercises `prev_action: None` → msgpack nil).

- [ ] **Step 3: Run and capture output**

```bash
cargo test --test validation_op_fixtures -- --nocapture 2>&1 | tee /tmp/fixtures-0.7.txt
```

Expected: PASS, with base64 lines for all 9 variants + Dna + hashes. Save the output — Phase 3 needs it.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "test: regenerate serialization fixtures for holochain 0.7"
```

### Task 4: Linker version + live smoke test

- [ ] **Step 1: Bump `Cargo.toml` version to `0.2.0`, commit**

```bash
git add Cargo.toml Cargo.lock && git commit -m "chore: version 0.2.0"
```

- [ ] **Step 2: Smoke-run against a 0.7 conductor** (after HWC Task 5 lands holonix main-0.7): start the linker per its README against `hc sandbox` from the 0.7 toolchain; verify startup and websocket auth handshake complete without error. This is the Phase 1 gate; record the result in the task notes.

---

## Phase 2 — HWC toolchain and test artifacts

Back in `/home/eric/code/metacurrency/holochain/holo-web-conductor` on `feat/holochain-0.7`.

### Task 5: holonix main-0.7

**Files:**
- Modify: `flake.nix:5` — `holonix.url = "github:holochain/holonix?ref=main-0.6"` → `?ref=main-0.7`
- Modify: `flake.lock` (regenerated)

- [ ] **Step 1: Update ref and lock**

```bash
sed -i 's/ref=main-0.6/ref=main-0.7/' flake.nix
nix flake update
```

- [ ] **Step 2: Verify toolchain**

```bash
nix develop -c holochain --version   # expect 0.7.0
nix develop -c hc --version
```

- [ ] **Step 3: Commit**

```bash
git add flake.nix flake.lock && git commit -m "chore: holonix main-0.7"
```

### Task 6: test-zome on hdk 0.7 + rebuilt bundles

**Files:**
- Modify: `packages/test-zome/Cargo.toml` — `hdk = "0.6"` → `hdk = "=0.7.0"`, `holochain_serialized_bytes = "=0.0.56"` → `"=0.0.57"`
- Modify: `packages/test-zome/src/lib.rs` (HDK API adaptations)
- Regenerate: `packages/test-zome/bundle/`, `packages/test-zome/bundle-memproof/`, `packages/extension/test/test.happ`, `packages/extension/test/test.dna`, `packages/extension/test/test-memproof.happ`

- [ ] **Step 1: Bump Cargo.toml, attempt build**

```bash
cd packages/test-zome && nix develop -c ./build.sh 2>&1 | tail -20
```

- [ ] **Step 2: Fix compile errors per spec §9**

Zomes using only `hdk::prelude` mostly survive. Watch for: `GetOptions` struct literals → builder methods (`GetOptions::default().with_strategy(...)`); `ChainFilter` chained builders → constructors (`ChainFilter::take(top, n)` etc.); `get_agent_activity(agent, query, request)` → 4-arg with `GetOptions`, return type `AgentActivityStatus`; validation callbacks receiving `TypedAction<D>` — fields like `base_address` move to `action.data.base_address`.

- [ ] **Step 3: Repack bundles**

```bash
nix develop -c ./pack.sh && nix develop -c ./pack-memproof.sh
```

Expected: new `.dna`/`.happ` files; `pack.sh` copies `test.dna`/`test.happ` into `packages/extension/test/`. Verify `pack-memproof.sh` updates `test-memproof.happ` there too (read the script; copy manually if not).

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat: test-zome on hdk 0.7, rebuild test bundles"
```

### Task 7: ziptest-0.7-hwc and fixture hApps

**Files:**
- ziptest repo: new branch `ziptest-0.7-hwc`
- Regenerate: `fixtures/ziptest.happ`, `packages/core/test/fixtures/profiles-test.happ`

- [ ] **Step 1: Rebase the HWC commits**

```bash
cd /home/eric/code/metacurrency/holochain/ziptest
git checkout -b ziptest-0.7-hwc holo-web-conductor
git rebase main-0.7
```

7 commits (`1e95ea8..7f1577d`: client integration, zome_index link filtering, messaging fixes). Resolve conflicts favoring main-0.7's hdk-0.7 code; the HWC commits mostly touch UI/client code, not zomes.

- [ ] **Step 2: Build ziptest.happ and copy**

Build per ziptest's README (its own build scripts), then:

```bash
cp <built>.happ /home/eric/code/metacurrency/holochain/holo-web-conductor/fixtures/ziptest.happ
```

- [ ] **Step 3: Rebuild profiles-test.happ**

First verify its source: `packages/core/test/profiles-integration.test.ts` loads it; the profiles integrity zome lives in ziptest (`dnas/ziptest/zomes/integrity/profiles`). Confirm by comparing zome names in the bundle manifest (`nix develop -c hc dna unpack` on the old file) against candidate sources. Rebuild from the confirmed 0.7 source and copy to `packages/core/test/fixtures/profiles-test.happ`. If the source turns out to be elsewhere (e.g. holochain's profiles example), stop and flag it rather than guessing.

- [ ] **Step 4: Commit (HWC repo)**

```bash
git add fixtures/ziptest.happ packages/core/test/fixtures/profiles-test.happ
git commit -m "chore: rebuild ziptest and profiles fixtures for holochain 0.7"
```

`fixtures/mewsfeed.happ` is NOT rebuilt here — it waits on the parallel mewsfeed port (Task 19).

### Task 8: Bump @holochain/client to 0.21.0

**Files:**
- Modify: `packages/core/package.json`, `packages/extension/package.json` — `"@holochain/client": "^0.20.1"` → `"0.21.0"`
- Modify: `packages/client/package.json` — devDep → `"0.21.0"`; peer range `"^0.18.0 || ^0.19.0 || ^0.20.0"` → `"^0.21.0"`

- [ ] **Step 1: Edit the three package.json files, install**

```bash
nix develop -c npm install
```

- [ ] **Step 2: Snapshot the breakage**

```bash
nix develop -c npm run typecheck 2>&1 | tee /tmp/typecheck-0.21.txt | tail -5
```

Expected: FAIL with many errors — this is the work list for Phase 3, not a defect. Commit anyway (the branch is not green until Phase 3 completes; that is accepted for this migration):

```bash
git add package*.json packages/*/package.json
git commit -m "feat: @holochain/client 0.21.0 (types now 0.7-shaped; core rewrite follows)"
```

---

## Phase 3 — Core TypeScript rewrite

Work through the typecheck error list bottom-up in dependency order. After each task, `nix develop -c npm run typecheck` should show a shrinking error count; record it in the commit message.

### Task 9: Core action types

**Files:**
- Modify: `packages/core/src/types/holochain-types.ts` (596 lines — type guards, re-exports)
- Modify: `packages/core/src/types/holochain-serialization.ts` (597 lines — `ActionTypeName` and serialization shapes)
- Test: existing type-guard tests in `packages/core/src` (vitest picks them up)

**Interfaces:**
- Consumes: `Action`, `ActionHeader`, `ActionData`, `MigrationTarget` types from `@holochain/client@0.21.0` (`../holochain-client-js` at tag `v0.21.0`, `src/hdk/action.ts` is the reference).
- Produces: type guards consumed across core with NEW signatures — `isCreateAction(a: Action): boolean` now tests `a.data.type === "Create"` (guards can no longer narrow to a fat `Create` type; downstream reads go through `a.header.*` / `a.data.*`).

- [ ] **Step 1: Rewrite the guards**

Pattern (repeat for Update, Delete, CreateLink, DeleteLink, Dna, AgentValidationPkg, InitZomesComplete):

```typescript
import type { Action } from "@holochain/client";

export function isCreateAction(action: Action): boolean {
  return action.data.type === ActionType.Create;
}

export function isNewEntryAction(action: Action): boolean {
  return action.data.type === ActionType.Create || action.data.type === ActionType.Update;
}

/** Entry hash for Create/Update actions, else null */
export function newEntryHash(action: Action): EntryHash | null {
  return isNewEntryAction(action) ? (action.data as CreateData | UpdateData).entry_hash : null;
}
```

Delete `NewEntryAction` usages; delete any `weight`-touching code. Check the exact discriminant client-js 0.21 uses (string `"Create"` vs `ActionType` enum) in `../holochain-client-js` `src/hdk/action.ts` and match it.

- [ ] **Step 2: Update `ActionTypeName` / serialization shape helpers in holochain-serialization.ts** to the `{header, data}` split. Any code that assembled the internally-tagged action map for msgpack must now emit `{header: {...}, data: {type: "...", ...}}` with `prev_action: null` (msgpack nil) for Dna.

- [ ] **Step 3: Typecheck core types dir compiles; commit**

```bash
nix develop -c npm run typecheck 2>&1 | grep -c error   # record count
git add packages/core/src/types && git commit -m "feat: flat Action types for holochain 0.7"
```

### Task 10: DhtOp types

**Files:**
- Modify: `packages/core/src/dht/dht-op-types.ts` (455 lines)
- Test: `packages/core/src/dht/dht-op.test.ts`

**Interfaces:**
- Produces (consumed by Tasks 11–13, 16): `ChainOpType` enum with 0.7 names; `CHAIN_OP_TYPE_ORDER: Record<ChainOpType, number>` (the pinned 1..=9 map); `OpEntry` type + builders `opEntryPresent(entry)`, `opEntryHidden()`, `opEntryActionOnly()`; per-variant op interfaces `CreateRecordOp {type, signedAction, opEntry}` etc.; `actionToOpTypes(action: Action): ChainOpType[]`; `opCarriesEntry(t: ChainOpType): boolean`; `opBasis(t: ChainOpType, actionHash: ActionHash, action: Action): OpBasis`.

- [ ] **Step 1: Write the failing regression test for the pinned order** (add to `dht-op.test.ts`):

```typescript
import { ChainOpType, CHAIN_OP_TYPE_ORDER } from "./dht-op-types";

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
```

- [ ] **Step 2: Run it to see it fail** (`cd packages/core && nix develop -c npm test -- dht-op` — expect FAIL: names/order don't exist).

- [ ] **Step 3: Rewrite dht-op-types.ts**

Rename the enum members (`StoreRecord`→`CreateRecord` etc. per the Global Constraints table), add `CHAIN_OP_TYPE_ORDER`, replace `RecordEntry` with:

```typescript
export type OpEntry =
  | { Present: Entry }
  | { Hidden: null }
  | { ActionOnly: null };
```

Reshape the 9 op interfaces to `{ type, signedAction: SignedAction, opEntry?: OpEntry }` (opEntry only on CreateRecord/CreateEntry/UpdateEntry/UpdateRecord). Update `actionToOpTypes` to match on `action.data.type` and emit the new names. Delete `ChainOpLite`, `RecordEntry` builders, `isNewEntryAction` duplicates (use Task 9's).

- [ ] **Step 4: Update `dht-op.test.ts` shapes, run, expect PASS. Commit**

```bash
git add packages/core/src/dht && git commit -m "feat: 0.7 ChainOp types with pinned numeric order"
```

### Task 11: Op production and serialization

**Files:**
- Modify: `packages/core/src/dht/produce-ops.ts` (551 lines), `packages/core/src/dht/op-serialization.ts` (107 lines), `packages/core/src/dht/record-converter.ts` (306 lines)
- Test: `packages/core/src/dht/dht-op.test.ts`, existing produce-ops coverage

**Interfaces:**
- Consumes: Task 10's types.
- Produces: `produceOpsFromRecord(record): ChainOp[]` (same name, new shapes); `serializeOpForLinker(op: ChainOp): Uint8Array` emitting the 0.7 wire form.

- [ ] **Step 1: Rewrite `convertOpToRustFormat`**

0.7 wire form is `{ ChainOp: { <VariantName>: [signedAction] | [signedAction, opEntry] } }` where `signedAction = { data: Action, signature: Signature }` (`Signed<T>` shape — verify field order against the Task 3 fixture bytes; msgpack map order must match Rust's serialization order exactly). The 0.6-era `stripTypeField`/`convertToExternallyTagged` helpers (external tagging of per-variant action structs) are dead — delete them. The action inside `SignedAction` serializes internally-tagged within `data`: `{header: {...}, data: {type: ..., ...}}`.

- [ ] **Step 2: Rewrite `produceOpsFromRecord`** to build the new tuples, mirroring Rust's `produce_ops_from_record`: every action yields `AgentActivity` + `CreateRecord`; Create/Update also yield `CreateEntry` (unless entry hidden → op still produced with `opEntry` per visibility rules) / `UpdateEntry` / `UpdateRecord`; Delete yields `DeleteEntry` + `DeleteRecord`; CreateLink/DeleteLink yield their ops. Basis addresses via `opBasis`.

- [ ] **Step 3: Run dht tests, fix, commit**

```bash
cd packages/core && nix develop -c npm test -- dht 2>&1 | tail -5
git add packages/core/src/dht && git commit -m "feat: 0.7 op production and linker serialization"
```

### Task 12: Byte-exact fixture verification

**Files:**
- Modify: `packages/core/test/serialization-fixtures.test.ts`

**Interfaces:**
- Consumes: Task 3's `/tmp/fixtures-0.7.txt` base64 strings; `produceOpsFromRecord` + `serializeOpForLinker` from Task 11.

- [ ] **Step 1: Replace `RUST_FIXTURES`** with the new base64 values, renaming keys to the 0.7 variant names (all 9 + the Dna-action fixture). Update the header comment: the generator is `h2hc-linker/tests/validation_op_fixtures.rs` (the old comment names a file that doesn't exist).

- [ ] **Step 2: Update the test builders** to construct 0.7-shaped actions with the same deterministic values (seeds, signature, timestamp unchanged from Task 3).

- [ ] **Step 3: Run**

```bash
cd packages/core && nix develop -c npm test -- serialization-fixtures 2>&1 | tail -10
```

Expected: PASS, byte-for-byte. A mismatch here means a serialization-order or shape bug in Tasks 9–11 — debug against the fixture bytes with a msgpack decoder before touching anything else (see LESSONS_LEARNED.md for prior serialization debugging traps).

- [ ] **Step 4: Commit**

```bash
git add packages/core/test && git commit -m "test: 0.7 serialization fixtures pass byte-exact"
```

### Task 13: Hashing

**Files:**
- Modify: `packages/core/src/hash/index.ts` and wherever `ChainOpUniqueForm`-equivalent op-hash input is built (search: `grep -rn "UniqueForm\|opHash\|hashOp" packages/core/src`)
- Test: `packages/core/src/hash/hash.test.ts`

- [ ] **Step 1: Write failing tests** using the action-hash and op-hash values Task 3 printed for the Create fixture:

```typescript
it("action hash matches Rust for the 0.7 Create fixture", async () => {
  const action = makeCreateFixtureAction();       // same builder as serialization-fixtures.test.ts
  expect(base64(await hashAction(action))).toBe(RUST_CREATE_ACTION_HASH_B64);
});
```

- [ ] **Step 2: Update the op unique-form**: every variant now serializes the borrowed flat `Action` (externally-tagged 9-variant enum over `&Action` payloads); blake2b-256 + prefix + loc unchanged. Action hashing input is the flat `Action` encoding from Task 9.

- [ ] **Step 3: Run hash tests + full core suite section, commit**

```bash
cd packages/core && nix develop -c npm test -- hash 2>&1 | tail -5
git add packages/core/src/hash && git commit -m "feat: 0.7 action and op hashing, verified against Rust"
```

### Task 14: Action building and signing

**Files:**
- Modify: `packages/core/src/storage/genesis.ts`, `packages/core/src/storage/source-chain-storage.ts`, `packages/core/src/signing/signing-provider.ts`, `packages/core/src/ribosome/host-fn/action-serialization.ts`, host-fns that build actions: `create.ts`, `update.ts`, `delete.ts`, `create_link.ts`, `delete_link.ts`
- Test: existing storage/host-fn tests

- [ ] **Step 1: Convert all action construction** to `{header, data}` (genesis chain: Dna with `prev_action: null`, AgentValidationPkg, InitZomesComplete; entry ops from host-fns). No weight fields anywhere.

- [ ] **Step 2: Signature verification follows `signer()`**

Add to the verification path (wherever action signatures are checked — search `verify_signature` usages outside the host-fn of that name):

```typescript
/** 0.7: CloseChain migrating to a new agent is signed by that agent. */
export function actionSigner(action: Action): AgentPubKey {
  if (action.data.type === ActionType.CloseChain && action.data.new_target?.Agent) {
    return action.data.new_target.Agent;
  }
  return action.header.author;
}
```

(Exact `MigrationTarget` field shape: check client-js 0.21 `src/hdk/action.ts`.)

- [ ] **Step 3: Run storage + signing tests, commit**

```bash
cd packages/core && nix develop -c npm test -- storage 2>&1 | tail -5
git add packages/core/src && git commit -m "feat: flat action building; signer()-based verification"
```

### Task 15: Host function surface

**Files:**
- Modify: `packages/core/src/ribosome/host-fn/index.ts` (registry), `stubs.ts`, `get_agent_activity.ts`, `must_get_agent_activity.ts`
- Create: `packages/core/src/ribosome/host-fn/get_init_properties.ts`
- Test: `packages/core/src/ribosome/host-fn/must_get.test.ts` + new test file content below

- [ ] **Step 1: Remove `block_agent`/`unblock_agent`** — delete the `registry.registerHostFunction("__hc__block_agent_1", ...)` / `__hc__unblock_agent_1` lines in `index.ts` (~line 228) and the stubs. 0.7-built zomes don't import them; a WASM that does should fail instantiation, which is correct behavior.

- [ ] **Step 2: Add `get_init_properties`**

```typescript
// get_init_properties.ts
import type { CallContext } from "../call-context";

/**
 * __hc__get_init_properties_1: returns Option<InitProperties> (opaque bytes
 * from RoleSettings at install), Some only while executing the init callback.
 */
export function getInitProperties(ctx: CallContext): Uint8Array | null {
  return ctx.isInitCallback ? (ctx.initProperties ?? null) : null;
}
```

Register as `__hc__get_init_properties_1`. Plumb `initProperties` from the install payload (`RoleSettings.Provisioned.init_properties`) through `HappContextManager`/install flow into `CallContext`, and clear the stored value after successful init — mirror how memproofs already flow install→runtime (follow that existing pattern; `grep -rn "membrane_proof" packages/core/src` to find it). Serialize the return as msgpack `Option` exactly as other host fns do (see `zome_info.ts` for the response-encoding pattern).

- [ ] **Step 3: `get_agent_activity` 4th arg + rename**: accept `GetAgentActivityInput` with the new `options: GetOptions` member (ignore fields zero-arc can't honor); rename the response type to `AgentActivityStatus` per client-js 0.21. `must_get_agent_activity` return becomes `Vec<AgentActivity>`-shaped (rename only; item shape per client-js 0.21).

- [ ] **Step 4: Write/adjust tests, run ribosome suite, commit**

```bash
cd packages/core && nix develop -c npm test -- host-fn 2>&1 | tail -5
git add packages/core/src/ribosome && git commit -m "feat: 0.7 host function surface"
```

### Task 16: Sys validation rework

**Files:**
- Modify: `packages/core/src/ribosome/sys-validate.ts`, `packages/core/src/ribosome/validate.ts`, `packages/core/src/ribosome/genesis-self-check.ts`, `packages/core/src/dht/validation-op.ts`, `packages/core/src/dht/validate-types.ts`
- Test: `sys-validate.test.ts`, `validate.test.ts`, `validation-op.test.ts`

**Interfaces:**
- Consumes: Tasks 9–10 types, Task 14's `actionSigner`.
- Reference: `../holochain/crates/holochain/src/core/sys_validate.rs` at the 0.7 tag — port its predicates, don't invent.

- [ ] **Step 1: Write failing tests for the NEW rules** (add to `sys-validate.test.ts`):

```typescript
it("rejects a private entry present under a CreateEntry op (always a leak)", () => {
  const op = makeCreateEntryOp({ visibility: "Private", opEntry: { Present: privateEntry } });
  expect(checkEntryVisibility(op).valid).toBe(false);
});

it("accepts ActionOnly for private entries", () => {
  const op = makeCreateEntryOp({ visibility: "Private", opEntry: { ActionOnly: null } });
  expect(checkEntryVisibility(op).valid).toBe(true);
});

it("verifies CloseChain-to-agent signature against the target agent, not the author", async () => {
  const { action, targetKeys } = await makeCloseChainToAgent();
  const sig = await sign(targetKeys, action);
  expect(await verifyActionSignature(action, sig)).toBe(true);
});

it("rejects warrant reason over 512 bytes", () => {
  expect(checkWarrant(makeWarrant({ reason: "x".repeat(513) })).valid).toBe(false);
});
```

(Adapt builder names to what the test file already uses.)

- [ ] **Step 2: Port the predicate changes**: all matches on `action.data`; entry-visibility per the spec table (no-entry-slot ops always pass; `ActionOnly` accepted for private, and for public only `AgentPubKey` entry types); signature checks via `actionSigner`; warrant reason cap 512 bytes; warrant equality/dedup MUST ignore `reason` (if core dedups warrants, compare a copy with `reason` stripped).

- [ ] **Step 3: `must_get_agent_activity` response semantics** in `must_get_agent_activity.ts` (kept here because validation consumes it): implement the new response variants — `UntilHashMissing`, `UntilHashAfterChainHead`, `UntilTimestampIndeterminate`, `UntilTimestampGreaterThanChainHead`, `IncompleteChain` (including short `Take(n)` without reaching genesis), reject `Take(0)` as invalid input. Match variant names/shapes to client-js 0.21 / the Rust cascade at the 0.7 tag.

- [ ] **Step 4: Run the full core suite; expect green typecheck too**

```bash
cd packages/core && nix develop -c npm test 2>&1 | tail -5
nix develop -c npm run typecheck 2>&1 | tail -3   # expect 0 errors in core
git add packages/core && git commit -m "feat: sys validation on 0.7 shapes"
```

---

## Phase 4 — Client, extension, e2e, release

### Task 17: Client and shared packages green

**Files:**
- Modify: `packages/client/src/**` and `packages/shared/src/**` as typecheck directs (client wraps `window.holochain`; expect small shape fixes where it names action/op types)

- [ ] **Step 1: Typecheck + tests per workspace**

```bash
nix develop -c npm run typecheck 2>&1 | tail -3      # expect 0 errors repo-wide
cd packages/client && nix develop -c npm test 2>&1 | tail -3
cd ../shared && nix develop -c npm test 2>&1 | tail -3
```

- [ ] **Step 2: Commit fixes** (`git commit -m "fix: client/shared on 0.7 types"`)

### Task 18: Extension builds and unit tests

- [ ] **Step 1: Full build + per-workspace tests**

```bash
nix develop -c npm run build 2>&1 | tail -5           # chrome + firefox dists
cd packages/extension && nix develop -c npm test 2>&1 | tail -3
```

- [ ] **Step 2: Integration (WASM ribosome) tests** against the Task 6 test-zome:

```bash
nix develop -c npm run test:integration 2>&1 | tail -5
```

Expected: PASS. Failures here are real 0.7 bugs — apply superpowers:systematic-debugging, and check the fixture tests first (byte-level truth).

- [ ] **Step 3: Commit**

### Task 19: E2E against the 0.7 stack

- [ ] **Step 1: ziptest e2e** (linker from Task 4 running, per TESTING.md):

```bash
nix develop -c npm run e2e:test 2>&1 | tail -10
```

Expected: all ziptest-based projects PASS. Mewsfeed/cross-browser projects stay skipped until the mewsfeed 0.7 port lands — then rebuild `fixtures/mewsfeed.happ` from it and run `nix develop -c npm run e2e:test:mewsfeed` and `e2e:test:cross-browser`.

- [ ] **Step 2: Commit any e2e infra fixes** (`scripts/e2e-test-setup.sh` may need conductor-config updates for 0.7's `deny_unknown_fields` — check its generated YAML for removed keys: `signal_url`, `webrtc_config`, `db_sync_strategy`; note `scripts/webrtc-config.json` is likely dead now — delete it if nothing references it).

### Task 20: Version 0.2.0 and step close-out

- [ ] **Step 1: Bump all workspace package.json versions to `0.2.0`** (root + `packages/*/package.json`), `nix develop -c npm install` to sync the lockfile.

- [ ] **Step 2: Update docs**: `STEPS/index.md` — flip Step 31's row to ✅; write `STEPS/31_COMPLETION.md` with test results and issues found; update version references in `README.md`/`CONTRIBUTING.md`/`ARCHITECTURE.md` that name 0.6 or client 0.20 (`grep -rn "0\.6\|0\.20" *.md | grep -i holochain`).

- [ ] **Step 3: Final verification** (superpowers:verification-before-completion): run full unit + integration + e2e matrix, paste tails into 31_COMPLETION.md.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "chore: version 0.2.0; docs: Step 31 complete"
```

---

## Coordination notes

- **Task order:** 1→2→3→4 strictly sequential (same repo); 5–7 can run in parallel with Phase 1 after Task 4's smoke test is deferred to post-Task-5; 8 requires nothing but blocks 9–17; 9→10→11→12→13 sequential (each consumes the previous); 14–15 parallel after 13; 16 after 14+15; 17→18→19→20 sequential.
- **Mewsfeed** is an external dependency (user's port). Only Task 19's mewsfeed projects and the `fixtures/mewsfeed.happ` rebuild wait on it; everything else proceeds.
- **When the plan and reality disagree** (a struct field, a helper name), the authority chain is: Rust source at the 0.7 tag in `../holochain` → client-js `v0.21.0` tag → the spec → this plan. Update the plan file when you learn something material.
