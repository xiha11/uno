import { describe, expect, it } from "vitest";

describe("@uno/client-core smoke", () => {
  it("imports the entry module", async () => {
    const mod = await import("./index.js");
    expect(mod).toBeTypeOf("object");
  });
});
