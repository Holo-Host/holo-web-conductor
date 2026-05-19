/**
 * Tests for pre-commit system validation checks.
 *
 * Covers the "checked" sys-validation invariants enforced before a record is
 * buffered for commit. See ARCHITECTURE.md "System Validation: Constructed vs.
 * Checked".
 */

import { describe, it, expect } from "vitest";
import {
  MAX_ENTRY_SIZE,
  MAX_TAG_SIZE,
  checkEntrySize,
  checkTagSize,
  checkPrevTimestamp,
} from "./sys-validate";
import type { ChainHead } from "../storage/types";

function chainHead(timestamp: bigint): ChainHead {
  return {
    cellId: "dna:agent",
    actionSeq: 5,
    actionHash: new Uint8Array(39),
    timestamp,
  };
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
