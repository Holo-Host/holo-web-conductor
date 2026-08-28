/**
 * Tests for get_init_properties host function (__hc__get_init_properties_1)
 *
 * Rust semantics (holochain crates/holochain/src/core/ribosome/host_fn/get_init_properties.rs):
 * returns Some(InitProperties) only while executing the DNA's `init` callback;
 * every other context (including outside init, or init with nothing supplied
 * at install) returns None.
 */

import { describe, it, expect } from "vitest";
import { getInitProperties } from "./get_init_properties";
import { CallContext } from "../call-context";
import { RibosomeRuntime } from "../runtime";
import { allocatorWasmBytes } from "../test/allocator-wasm-bytes";
import { deserializeFromWasm } from "../serialization";
import { HostFunctionContext } from "./base";
import { getHostFunctionRegistry } from "./index";

describe("get_init_properties", () => {
  let instance: WebAssembly.Instance;
  let baseCallContext: CallContext;

  const baseContext = async (): Promise<HostFunctionContext> => {
    const runtime = new RibosomeRuntime();
    const module = await runtime.compileModule(allocatorWasmBytes);
    instance = await runtime.instantiateModule(module, {});
    baseCallContext = {
      cellId: [new Uint8Array(39).fill(100), new Uint8Array(39).fill(101)],
      zome: "test_zome",
      fn: "init",
      payload: null,
      provenance: new Uint8Array(39).fill(101),
    };
    return { instance, callContext: baseCallContext };
  };

  it("returns the init properties bytes during the init callback", async () => {
    const hostContext = await baseContext();
    const initPropertiesBytes = new Uint8Array([1, 2, 3, 4]);
    hostContext.callContext = {
      ...hostContext.callContext,
      isInitCallback: true,
      initProperties: initPropertiesBytes,
    };

    const resultI64 = getInitProperties(hostContext, 0, 0);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toEqual(initPropertiesBytes);
  });

  it("returns null during init when no init properties were supplied at install", async () => {
    const hostContext = await baseContext();
    hostContext.callContext = {
      ...hostContext.callContext,
      isInitCallback: true,
      initProperties: undefined,
    };

    const resultI64 = getInitProperties(hostContext, 0, 0);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeNull();
  });

  it("returns null outside the init callback even when init properties are present", async () => {
    const hostContext = await baseContext();
    hostContext.callContext = {
      ...hostContext.callContext,
      isInitCallback: false,
      initProperties: new Uint8Array([9, 9, 9]),
    };

    const resultI64 = getInitProperties(hostContext, 0, 0);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeNull();
  });

  it("returns null when isInitCallback is unset (default, non-init call)", async () => {
    const hostContext = await baseContext();
    // hostContext.callContext has neither isInitCallback nor initProperties set

    const resultI64 = getInitProperties(hostContext, 0, 0);
    const resultPtr = Number(resultI64 >> 32n);
    const resultLen = Number(resultI64 & 0xffffffffn);
    const result = deserializeFromWasm(instance, resultPtr, resultLen);

    expect(result.Ok).toBeNull();
  });
});

describe("host function registry (0.7 surface)", () => {
  it("registers __hc__get_init_properties_1", () => {
    const registry = getHostFunctionRegistry();
    expect(registry.has("__hc__get_init_properties_1")).toBe(true);
  });

  it("no longer registers block_agent/unblock_agent (removed in 0.7 zome_io)", () => {
    const registry = getHostFunctionRegistry();
    expect(registry.has("__hc__block_agent_1")).toBe(false);
    expect(registry.has("__hc__unblock_agent_1")).toBe(false);
  });
});
