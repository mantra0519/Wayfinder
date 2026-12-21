import { z } from "zod";

type Json = Record<string, unknown>;

/**
 * Converts the JSON Schema Zod generates for a contract into the form strict structured output
 * needs: every object closed (`additionalProperties: false`) and every property required, with
 * optional ones allowed to be null. `oneOf` becomes `anyOf`; defaults and regex patterns are
 * dropped. The contract stays the single source of truth; this only changes how it is sent.
 */
export function toStrictJsonSchema(schema: z.ZodType): Json {
  const { $schema: _ignored, ...generated } = z.toJSONSchema(schema, { io: "input" }) as Json;
  return strictify(generated);
}

function strictify(node: unknown): Json {
  if (!node || typeof node !== "object") return node as Json;
  const { default: _default, pattern: _pattern, oneOf, ...rest } = node as Json;
  const out: Json = { ...rest };
  if (Array.isArray(oneOf)) out.anyOf = oneOf.map(strictify);
  if (Array.isArray(out.anyOf) && !oneOf) out.anyOf = (out.anyOf as unknown[]).map(strictify);
  if (out.items) out.items = strictify(out.items);
  if (out.type === "object" && out.properties) {
    const properties = out.properties as Json;
    const required = new Set((out.required as string[] | undefined) ?? []);
    out.properties = Object.fromEntries(
      Object.entries(properties).map(([key, value]) => {
        const strict = strictify(value);
        return [key, required.has(key) ? strict : { anyOf: [strict, { type: "null" }] }];
      }),
    );
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  return out;
}

/** Strict mode sends `null` for absent optional fields; our contracts expect them left out. */
export function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, dropNulls(v)]),
    );
  }
  return value;
}
