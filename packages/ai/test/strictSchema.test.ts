import { describe, expect, it } from "vitest";
import { TripIntent } from "@wayfinder/contracts";
import { dropNulls, localIsoWithOffset, toStrictJsonSchema } from "../src/index.ts";

function walk(node: unknown, visit: (n: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (node && typeof node === "object") {
    visit(node as Record<string, unknown>);
    Object.values(node).forEach((n) => walk(n, visit));
  }
}

describe("toStrictJsonSchema", () => {
  const schema = toStrictJsonSchema(TripIntent);

  it("closes every object and requires every property, as strict mode needs", () => {
    let objects = 0;
    walk(schema, (n) => {
      if (n.type !== "object" || !n.properties) return;
      objects += 1;
      expect(n.additionalProperties).toBe(false);
      expect(n.required).toEqual(Object.keys(n.properties as object));
    });
    expect(objects).toBeGreaterThan(5);
  });

  it("drops what strict decoders reject or do not need", () => {
    walk(schema, (n) => {
      expect(n).not.toHaveProperty("oneOf");
      expect(n).not.toHaveProperty("pattern");
      expect(n).not.toHaveProperty("default");
      expect(n).not.toHaveProperty("$schema");
    });
  });

  it("lets optional fields be null", () => {
    const destination = (schema.properties as any).destination;
    expect(destination.properties.category.anyOf).toContainEqual({ type: "null" });
    expect(destination.properties.text.anyOf).toBeUndefined();
  });
});

describe("dropNulls", () => {
  it("removes null fields at any depth, keeping everything else", () => {
    expect(dropNulls({ a: null, b: [{ c: null, d: 0 }], e: "" })).toEqual({ b: [{ d: 0 }], e: "" });
  });
});

describe("localIsoWithOffset", () => {
  it("handles half-hour offsets", () => {
    expect(localIsoWithOffset(new Date("2026-12-21T15:00:00Z"), "America/St_Johns")).toBe("2026-12-21T11:30:00-03:30");
  });

  it("writes UTC as +00:00", () => {
    expect(localIsoWithOffset(new Date("2026-12-21T15:00:00Z"), "UTC")).toBe("2026-12-21T15:00:00+00:00");
  });
});
