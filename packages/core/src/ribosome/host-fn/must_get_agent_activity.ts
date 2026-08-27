/**
 * must_get_agent_activity host function
 *
 * Gets agent activity (chain actions) for a given agent. MUST succeed.
 *
 * Input: MustGetAgentActivityInput { author: AgentPubKey, chain_filter: ChainFilter }
 * Output: Vec<AgentActivity> (array of { action: SignedActionHashed, cached_entry: null })
 *   (0.7 rename of the 0.6 `RegisterAgentActivity` item struct — same shape,
 *   see holochain_integrity_types::op::AgentActivity. Note this is unrelated
 *   to the `ChainOp::AgentActivity` DHT-op variant name in
 *   dht/validation-op.ts, renamed by Task 16 too.)
 *
 * For self: reads from local source chain storage.
 * For other agents: queries the network via linker (zero-arc node pattern).
 *
 * Response-variant decision table, ported from
 * `holochain/crates/holochain/src/core/ribosome/host_fn/must_get_agent_activity.rs`
 * (tag `holochain-0.7.0-rc.5`), which matches on `MustGetAgentActivityResponse`
 * (`holochain_types::chain`):
 * - `Activity` → the activity, always (any context)
 * - `IncompleteChain` | `ChainTopNotFound` | `UntilHashMissing` |
 *   `UntilTimestampIndeterminate`, in Init/Validate context →
 *   UnresolvedDependencies (short-circuit; HWC only has a Validate-shaped
 *   context, no separate Init context)
 * - same four variants, other (coordinator) context → WasmError::Host (hard
 *   error), with a variant-specific message
 * - `UntilHashAfterChainHead` | `UntilTimestampGreaterThanChainHead` →
 *   WasmError::Host (hard error) in EVERY context - these are impossible
 *   filter conditions (the referenced hash/timestamp is after chain_top),
 *   not missing-data conditions, so they never short-circuit
 * - `ChainFilter`'s `limit_conditions: Take(0)` is rejected as invalid input
 *   before any local/network dispatch, matching
 *   `holochain_cascade::Cascade::must_get_agent_activity`'s upfront
 *   `filter.get_take() == Some(0)` check (surfaces as a Host error
 *   uniformly, not context-dependent, since it runs before the cascade
 *   even reaches a local-vs-network branch)
 *
 * KNOWN GAP (documented per Task 16's brief): `@hwc/core` ships no default
 * `NetworkService` implementation of its own - the prior
 * `SyncXHRNetworkService` was deleted (see `git log --
 * packages/core/src/network/sync-xhr-service.ts`). The production path is
 * `packages/extension/src/offscreen/ribosome-worker.ts`'s
 * `ProxyNetworkService`, registered via `setNetworkService()`; it proxies
 * `mustGetAgentActivitySync` to the linker's `/dht/:dna/must_get_agent_activity`
 * REST endpoint, which relays whatever `MustGetAgentActivityResponse` the
 * remote peer's conductor returns (see h2hc-linker's `routes/dht.rs` /
 * `dht_query.rs`), so a real response can in principle carry any of the six
 * variants below. The switch is exercised end-to-end against mocks in
 * `must_get.test.ts`, not against every variant from a live linker response.
 * See the `limit_conditions` divergence noted next for the specific way
 * today's remote response doesn't yet match what was actually requested.
 *
 * REMOTE `limit_conditions` DIVERGENCE (tracked as a follow-up - see
 * STEPS/31_COMPLETION.md "Tracked follow-ups"): the decision table above
 * reads as full self/network parity, but only the SELF path
 * (`applyLimitConditions` below) actually applies `chain_filter
 * .limit_conditions` (`Take`/`UntilHash`/`UntilTimestamp`) with 0.7
 * semantics. The network path below sends the linker only `agent`,
 * `chain_top`, and `include_cached_entries` (see
 * `ProxyNetworkService.mustGetAgentActivitySync` in
 * `packages/extension/src/offscreen/ribosome-worker.ts`) - it does not
 * thread `limit_conditions` over the wire at all. The linker's handler
 * hardcodes `limit_conditions: LimitConditions::ToGenesis` on every request
 * regardless of what was asked for (see h2hc-linker's `routes/dht.rs`), so a
 * remote `must_get_agent_activity` call with a non-`ToGenesis` filter
 * (`Take(n)`, `UntilHash`, or `UntilTimestamp`) gets back the other agent's
 * `ToGenesis` chain unfiltered, not the requested slice. This file does not
 * implement client-side post-filtering to paper over that gap; it is left
 * for the linker/REST threading follow-up.
 *
 * The SELF path is different: HWC always holds an agent's own complete
 * chain locally, so `limit_conditions` can be evaluated deterministically
 * without a network round-trip - see `applyLimitConditions` below. Some
 * variants (`IncompleteChain`, `UntilTimestampIndeterminate`) can only ever
 * arise from an INCOMPLETE view of a chain, which is a network-path concern
 * only: the self path can always compute an exact answer, so those two
 * never occur for self by construction (documented on `applyLimitConditions`).
 */

import { HostFunctionImpl } from "./base";
import { deserializeTypedFromWasm, serializeResult } from "../serialization";
import { getNetworkService } from "../../network";
import { getStorageProvider } from "../../storage/storage-provider";
import { HostFnError, UnresolvedDependenciesError } from "../error";
import { toHolochainAction } from "./action-serialization";
import { bytesEqual } from "./bytes-equal";
import type { StoredAction } from "../../storage/types";
import { validateWasmMustGetAgentActivityInput } from "../wasm-io-types";
import type { ActionHash, AgentPubKey } from "../../types/holochain-types";
import type { ChainFilter, LimitConditions } from "../../dht/validate-types";

export const mustGetAgentActivity: HostFunctionImpl = (
  context,
  inputPtr,
  inputLen
) => {
  const { callContext, instance } = context;
  const [dnaHash, selfAgent] = callContext.cellId;

  // Deserialize input
  const input = deserializeTypedFromWasm(
    instance,
    inputPtr,
    inputLen,
    validateWasmMustGetAgentActivityInput,
    "MustGetAgentActivityInput"
  );

  const authorHash = input.author;
  const chainFilter =
    input.chain_filter && typeof input.chain_filter === "object"
      ? (input.chain_filter as Record<string, unknown>)
      : null;

  // Extract chain_top from the chain_filter
  const chainTop: ActionHash | null =
    chainFilter && chainFilter.chain_top instanceof Uint8Array
      ? (chainFilter.chain_top as ActionHash)
      : null;

  const limitConditions = parseLimitConditions(chainFilter?.limit_conditions);

  // Cascade-level input validation: Take(0) is always invalid, regardless of
  // self/network path or call context - see the file header comment.
  if (typeof limitConditions === "object" && "Take" in limitConditions && limitConditions.Take === 0) {
    throw new HostFnError(
      "must_get_agent_activity: ChainFilter take must be greater than 0"
    );
  }

  // The real `ChainFilter` this call is answering, for embedding in
  // `UnresolvedDependencies::AgentActivity(author, chain_filter)` - Rust's
  // actual short-circuit payload (`holochain_integrity_types::chain::
  // UnresolvedDependencies`), rather than a `Hashes`-only approximation.
  // `chain_top` falls back to an empty hash only for the self path's
  // malformed-input edge case (chain_top isn't required to reach local
  // storage, unlike the other-agent path below, which errors first).
  const requestFilter: ChainFilter = {
    chain_top: chainTop ?? (new Uint8Array(0) as ActionHash),
    limit_conditions: limitConditions,
  };

  // Self short-circuit: own chain activity is in local storage
  if (bytesEqual(authorHash, selfAgent)) {
    const storage = getStorageProvider();
    const allActions = storage.queryActions(dnaHash, authorHash, {});
    return buildLocalResult(
      instance,
      callContext,
      allActions,
      authorHash,
      chainTop,
      limitConditions,
      requestFilter
    );
  }

  // chain_top is a required field on ChainFilter per the Rust type.
  // If missing, the WASM guest sent malformed input.
  if (!chainTop) {
    throw new HostFnError("must_get_agent_activity: chain_filter missing required chain_top field");
  }

  // Try network (zero-arc node pattern) for other agents
  const networkService = getNetworkService();
  if (!networkService) {
    throw new HostFnError("Network service not available for must_get_agent_activity");
  }

  const response = networkService.mustGetAgentActivitySync(
    dnaHash,
    authorHash,
    chainTop,
    false, // include_cached_entries
  );

  if (!response) {
    throw new HostFnError("Network request for must_get_agent_activity failed");
  }

  // MustGetAgentActivityResponse is an enum - see network/types.ts for the
  // full 0.7 variant list (Activity | IncompleteChain | ChainTopNotFound |
  // UntilHashMissing | UntilTimestampIndeterminate | UntilHashAfterChainHead
  // | UntilTimestampGreaterThanChainHead).
  //
  // Rust's host fn discards `warrants` and returns only `activity` as
  // Vec<AgentActivity> (see holochain crates/holochain/src/core/ribosome/
  // host_fn/must_get_agent_activity.rs: `Activity {activity, warrants: _} => Ok(activity)`).
  if (typeof response === "object" && "Activity" in response) {
    const { activity } = response.Activity;
    return serializeResult(instance, activity);
  }

  // Non-success responses: match Holochain's error handling per context
  const errorType =
    typeof response === "string"
      ? response
      : Object.keys(response)[0];

  // These four variants indicate an INCOMPLETE view of the chain (missing
  // data), so they short-circuit to UnresolvedDependencies in a validation
  // context (HWC can't retry synchronously, but a later validation pass
  // might have the data).
  const isMissingDataVariant =
    errorType === "IncompleteChain" ||
    errorType === "ChainTopNotFound" ||
    errorType === "UntilHashMissing" ||
    errorType === "UntilTimestampIndeterminate";

  if (callContext.isValidationContext && isMissingDataVariant) {
    // Pre-existing call site (predates Task 16's rework) - fixed alongside
    // the new self-path UntilHash call site below (I3) since it's the same
    // one-line correction and `requestFilter` is already in scope: Rust's
    // short-circuit payload is `UnresolvedDependencies::AgentActivity(author,
    // chain_filter)`, not a `Hashes`-only approximation.
    throw new UnresolvedDependenciesError({
      AgentActivity: [authorHash as AgentPubKey, requestFilter],
    });
  }

  switch (errorType) {
    case "IncompleteChain":
      throw new HostFnError(
        `must_get_agent_activity chain is incomplete for author`
      );
    case "ChainTopNotFound":
      throw new HostFnError(
        `must_get_agent_activity is missing action for author`
      );
    case "UntilHashMissing":
      throw new HostFnError(
        `must_get_agent_activity is missing until hash for author`
      );
    case "UntilTimestampIndeterminate":
      throw new HostFnError(
        `must_get_agent_activity until timestamp is indeterminate for author`
      );
    case "UntilHashAfterChainHead":
      // Impossible filter condition - always a hard error, any context.
      throw new HostFnError(
        `must_get_agent_activity until_hash has action sequence after chain_top for author`
      );
    case "UntilTimestampGreaterThanChainHead":
      // Impossible filter condition - always a hard error, any context.
      throw new HostFnError(
        `must_get_agent_activity until_timestamp is greater than chain_top timestamp for author`
      );
    default:
      throw new HostFnError(
        `must_get_agent_activity chain has produced an invalid range`
      );
  }
};

/**
 * Parse the wire `limit_conditions` field (untyped at the WASM-input
 * validation layer - see `validateWasmMustGetAgentActivityInput`) into
 * {@link LimitConditions}. Anything unrecognized (including a missing
 * field, for callers still on the pre-0.7 `filters` shape) defaults to
 * `"ToGenesis"`, matching Rust's `#[default]` on `LimitConditions::ToGenesis`.
 */
function parseLimitConditions(raw: unknown): LimitConditions {
  if (raw === "ToGenesis") return "ToGenesis";
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    if (typeof r.Take === "number") return { Take: r.Take };
    if (typeof r.UntilTimestamp === "number") return { UntilTimestamp: r.UntilTimestamp };
    if (r.UntilHash instanceof Uint8Array) return { UntilHash: r.UntilHash };
  }
  return "ToGenesis";
}

/**
 * Build AgentActivity[] result from local storage actions.
 * Used only for the self-agent path (own chain data).
 *
 * Rust serde contract (holochain_integrity_types::op::AgentActivity,
 * renamed in 0.7 from RegisterAgentActivity — same shape):
 *   { action: SignedActionHashed, cached_entry: Option<Entry> }
 *   SignedActionHashed = { hashed: { content: Action, hash: ActionHash }, signature: Bytes }
 */
function buildLocalResult(
  instance: WebAssembly.Instance,
  callContext: { isValidationContext?: boolean },
  allActions: StoredAction[],
  authorHash: Uint8Array,
  chainTop: ActionHash | null,
  limitConditions: LimitConditions,
  requestFilter: ChainFilter,
): bigint {
  // Apply chain_top: only actions up to and including chain_top. Without
  // this, the current action being validated would be included, causing
  // false positives in duplicate-detection validation rules.
  const upToChainTop = applyChainTop(allActions, chainTop);

  const actions = applyLimitConditions(
    allActions,
    upToChainTop,
    limitConditions,
    callContext,
    authorHash,
    requestFilter
  );

  if (!actions || actions.length === 0) {
    if (callContext.isValidationContext) {
      // Pre-existing call site (predates Task 16) - fixed alongside I3, see
      // the note on the network-path branch above.
      throw new UnresolvedDependenciesError({
        AgentActivity: [authorHash as AgentPubKey, requestFilter],
      });
    }
    return serializeResult(instance, []);
  }

  const results = actions.map((storedAction: StoredAction) => {
    const wireAction = toHolochainAction(storedAction);
    return {
      action: {
        hashed: {
          content: wireAction,
          hash: storedAction.actionHash,
        },
        signature: storedAction.signature || new Uint8Array(64),
      },
      cached_entry: null,
    };
  });

  return serializeResult(instance, results);
}

/**
 * Apply the ChainFilter's `chain_top`: only return actions from genesis up
 * to and including the action with this hash.
 *
 * The actions are assumed to be sorted by actionSeq ascending.
 */
function applyChainTop(
  actions: StoredAction[],
  chainTop: ActionHash | null
): StoredAction[] {
  if (!chainTop || actions.length === 0) {
    return actions;
  }

  // Find the chain_top action by hash
  const chainTopIdx = actions.findIndex((a) =>
    bytesEqual(a.actionHash, chainTop)
  );

  if (chainTopIdx === -1) {
    // chain_top not found - return all actions as fallback
    // (this matches Holochain behavior where missing chain_top
    // is handled by the caller)
    return actions;
  }

  // Return actions from genesis up to and including chain_top
  return actions.slice(0, chainTopIdx + 1);
}

/**
 * Apply `LimitConditions` to the self-agent's chain (already sliced to
 * `chain_top` by {@link applyChainTop}).
 *
 * Ported from the semantics documented on
 * `holochain_integrity_types::chain::LimitConditions` (tag
 * `holochain-0.7.0-rc.5`), specialized to the case HWC's self path always
 * has: the COMPLETE chain, reaching genesis, available locally. Two
 * consequences that don't hold for the (unimplemented) network path:
 * - `Take(n)` can never be "short" the way the network's `IncompleteChain`
 *   describes (missing data before genesis) - self storage always has
 *   everything back to genesis, so a `Take(n)` bigger than the chain simply
 *   returns the whole chain.
 * - `UntilTimestamp` can never be `UntilTimestampIndeterminate` (that
 *   variant means "no witness of a timestamp below the threshold was found
 *   AND genesis wasn't reached") - for self, genesis is always reachable,
 *   so the answer is always determinate.
 *
 * What DOES still apply for self: `UntilHash`/`UntilTimestamp` naming a
 * point after `chain_top` is an invalid, impossible-to-satisfy filter
 * (`UntilHashAfterChainHead`/`UntilTimestampGreaterThanChainHead` - a hard
 * error in every context), and `UntilHash` naming a hash that doesn't
 * appear anywhere on this chain at all maps to `UntilHashMissing`
 * (short-circuits to UnresolvedDependencies in a validation context, since
 * from this agent's own database that really does look like "not on my
 * chain" rather than a definite bad-input error).
 */
function applyLimitConditions(
  allActions: StoredAction[],
  upToChainTop: StoredAction[],
  limitConditions: LimitConditions,
  callContext: { isValidationContext?: boolean },
  authorHash: Uint8Array,
  requestFilter: ChainFilter,
): StoredAction[] {
  if (limitConditions === "ToGenesis") {
    return upToChainTop;
  }

  if ("Take" in limitConditions) {
    const n = limitConditions.Take;
    // Take(0) is rejected upstream before this function is ever called.
    return n >= upToChainTop.length ? upToChainTop : upToChainTop.slice(upToChainTop.length - n);
  }

  if ("UntilHash" in limitConditions) {
    const targetHash = limitConditions.UntilHash;
    const idxInSlice = upToChainTop.findIndex((a) => bytesEqual(a.actionHash, targetHash));
    if (idxInSlice !== -1) {
      return upToChainTop.slice(idxInSlice);
    }
    // Not within [genesis, chain_top] - check if it's on the chain at all,
    // just after chain_top (an invalid/impossible filter) vs genuinely
    // absent (UntilHashMissing).
    const existsElsewhere = allActions.some((a) => bytesEqual(a.actionHash, targetHash));
    if (existsElsewhere) {
      throw new HostFnError(
        "must_get_agent_activity until_hash has action sequence after chain_top for author"
      );
    }
    if (callContext.isValidationContext) {
      // Rust's short-circuit payload is UnresolvedDependencies::AgentActivity
      // (author, chain_filter) - holochain_integrity_types::chain -
      // not a bare Hashes list (validate-types.ts already defines both
      // variants; this is the "missing from my own chain entirely" case,
      // which reads as an agent-activity dependency, not an arbitrary hash).
      throw new UnresolvedDependenciesError({
        AgentActivity: [authorHash as AgentPubKey, requestFilter],
      });
    }
    throw new HostFnError("must_get_agent_activity is missing until hash for author");
  }

  if ("UntilTimestamp" in limitConditions) {
    const untilMicros = BigInt(limitConditions.UntilTimestamp);
    const chainHeadAction = upToChainTop[upToChainTop.length - 1];
    if (chainHeadAction && untilMicros > chainHeadAction.timestamp) {
      throw new HostFnError(
        "must_get_agent_activity until_timestamp is greater than chain_top timestamp for author"
      );
    }
    // Ported from Rust's `apply_timestamp_filter`
    // (`holochain_state/src/dht_store/reads.rs`, tag `holochain-0.7.0-rc.5`):
    // `activity.retain(|a| a.timestamp() >= until_ts)`. The action(s) with
    // timestamp BELOW the threshold serve only as a determinism witness
    // (proving the chain doesn't just stop exactly at the boundary) and are
    // EXCLUDED from the result - only actions with timestamp >= untilMicros
    // are kept. Since `upToChainTop` is ascending and `chainHeadAction`
    // (checked above) always satisfies `timestamp >= untilMicros`, this
    // always finds a cut index.
    const cutIdx = upToChainTop.findIndex((a) => a.timestamp >= untilMicros);
    return upToChainTop.slice(cutIdx);
  }

  return upToChainTop;
}
