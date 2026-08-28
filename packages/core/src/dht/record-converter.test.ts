/**
 * Regression test for the RecordEntry "no entry" wire name (Task 19d).
 *
 * Bug: `storedEntryToRecordEntry` used to return `{ NotApplicable: undefined }`
 * for the no-stored-entry case. Rust's `RecordEntry` enum
 * (`holochain_integrity_types::record`, no `#[serde]` attributes) has no
 * `NotApplicable` variant - it's `Present(Entry) | Hidden | NA | NotStored`.
 * Serde's default externally-tagged representation serializes a unit
 * variant as a bare string (`"NA"`), not a `{ NA: null }` map. Sending the
 * wrong tag broke every `validate()` call for an action with no entry (e.g.
 * `CreateLink`, `Dna`): WASM's serde deserializer rejected the unrecognized
 * `"NotApplicable"` tag with an opaque `Deserialize` error.
 *
 * This test exercises the REAL production path - `buildRecord()` /
 * `storedEntryToRecordEntry()` from `record-converter.ts`, msgpack-encoded
 * with `@msgpack/msgpack` exactly as `ribosome/validate.ts` encodes the `Op`
 * sent to WASM's `validate()` export - and pins the actual wire bytes.
 */

import { describe, it, expect } from "vitest";
import { encode } from "@msgpack/msgpack";

import { buildRecord, storedEntryToRecordEntry } from "./record-converter";
import type { CreateLinkAction } from "../storage/types";

function mockCreateLinkAction(): CreateLinkAction {
  return {
    actionHash: new Uint8Array(39).fill(0x11),
    actionSeq: 1,
    author: new Uint8Array(39).fill(0x22),
    timestamp: 1704067200000000n,
    prevActionHash: new Uint8Array(39).fill(0x33),
    actionType: "CreateLink",
    signature: new Uint8Array(64).fill(0x44),
    baseAddress: new Uint8Array(39).fill(0x55),
    targetAddress: new Uint8Array(39).fill(0x66),
    zomeIndex: 0,
    linkType: 0,
    tag: new Uint8Array([1, 2, 3]),
  };
}

describe("storedEntryToRecordEntry - no-entry wire name", () => {
  it("returns the bare string \"NA\" (Rust's real variant), not an object and not \"NotApplicable\"", () => {
    const recordEntry = storedEntryToRecordEntry(undefined);
    expect(recordEntry).toBe("NA");
  });
});

describe("buildRecord - no-entry record, real msgpack wire bytes (Task 19d regression)", () => {
  it("msgpack-encodes a no-entry record's `entry` field as the bare string \"NA\" - the exact bytes validate.ts sends to WASM", () => {
    // A CreateLink action has no associated entry, so `buildRecord` is
    // called with `storedEntry: undefined` here (same as `validate.ts`'s
    // `buildRecord(pendingRecord.action, pendingRecord.entry)` for any
    // action whose pending record carries no entry).
    const record = buildRecord(mockCreateLinkAction(), undefined);

    // `ribosome/validate.ts` msgpack-encodes the assembled `Op` (which
    // embeds this `Record`) directly via `encode(op)` before handing it to
    // WASM - encoding `record.entry` alone in isolation produces the exact
    // same bytes for this field since msgpack has no external framing.
    const bytes = new Uint8Array(encode(record.entry));

    // Rust's RecordEntry::NA is a unit variant of a plain enum with no
    // `#[serde]` attributes, so it serializes to the bare msgpack string
    // "NA": a fixstr(2) header (0xa2) followed by the ASCII bytes for "NA".
    // (Confirmed against real Rust-generated fixtures for the sibling
    // EntryVisibility enum's Public/Private unit variants in
    // test/serialization-fixtures.test.ts, which decode to bare strings the
    // same way.)
    expect(Array.from(bytes)).toEqual([0xa2, 0x4e, 0x41]);

    // Decode loosely (the leading 0xa2 fixstr-length byte isn't valid UTF-8
    // on its own and decodes to U+FFFD) just to confirm the payload text.
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("NA");
    expect(text).not.toContain("NotApplicable");
  });
});
