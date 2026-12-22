import { expect, it } from "vitest";
import { forStorage } from "../src/store.ts";
import { sampleIntent, sampleProposal } from "./storeContract.ts";

it("keeps no trace of the exact start position in a stored proposal", () => {
  const stored = forStorage({ proposal: sampleProposal, intent: sampleIntent, origin: { lat: 47.565123, lng: -52.710456 }, expiresAt: new Date() });
  expect(stored.origin).toEqual({ lat: 47.565, lng: -52.71 });
  expect(JSON.stringify(stored)).not.toMatch(/47\.565123|52\.710456/);
});
