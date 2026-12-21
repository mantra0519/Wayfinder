import { z } from "zod";

type Json = Record<string, unknown>;

/**
 * Converts the JSON Schema Zod generates for a contract into the form strict structured output
 * needs: every object closed (`additionalProperties: false`) and every property required, with
 * optional ones allowed to be null. Unions of objects are merged into one object (see
 * `mergeObjectUnion`); defaults and regex patterns are dropped. The contract stays the single source
 * of truth and validates the reply; this only changes what the provider is asked to follow.
 */
export function toStrictJsonSchema(schema: z.ZodType): Json {
  const { $schema: _ignored, ...generated } = z.toJSONSchema(schema, { io: "input" }) as Json;
  return strictify(generated);
}

function strictify(node: unknown): Json {
  if (!node || typeof node !== "object") return node as Json;
  const { default: _default, pattern: _pattern, ...rest } = node as Json;
  const union = (rest.oneOf ?? rest.anyOf) as Json[] | undefined;
  if (Array.isArray(union) && union.length > 1 && union.every(isObjectSchema)) {
    return strictify(mergeObjectUnion(union));
  }
  const out: Json = { ...rest };
  if (Array.isArray(out.oneOf)) {
    out.anyOf = (out.oneOf as unknown[]).map(strictify);
    delete out.oneOf;
  } else if (Array.isArray(out.anyOf)) {
    out.anyOf = (out.anyOf as unknown[]).map(strictify);
  }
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

const isObjectSchema = (node: unknown): node is Json =>
  !!node && typeof node === "object" && (node as Json).type === "object" && !!(node as Json).properties;

const fixedValues = (node: Json): unknown[] | undefined =>
  node.const !== undefined ? [node.const] : Array.isArray(node.enum) ? node.enum : undefined;

/**
 * Groq's strict mode could not tell our constraint variants apart (live API, 2026-12-21: "anyOf
 * disambiguation failed ... multiple candidate properties kind, strength"), because every variant
 * has two fixed-choice fields. So a union of objects is sent as one object: fields that only some
 * variants have become optional (nullable), and fixed-choice fields allow the union of their values.
 * The reply is still parsed by the real discriminated union in Zod, which rejects a wrong mix
 * (for example `kind: "avoid"` with no `feature`).
 */
function mergeObjectUnion(members: Json[]): Json {
  const keys = [...new Set(members.flatMap((m) => Object.keys(m.properties as Json)))];
  const properties = Object.fromEntries(
    keys.map((key) => {
      const variants = members.map((m) => (m.properties as Json)[key] as Json | undefined).filter((v): v is Json => !!v);
      const fixed = variants.map(fixedValues);
      if (fixed.every((values) => values !== undefined)) {
        return [key, { type: variants[0]!.type ?? "string", enum: [...new Set(fixed.flat())] }];
      }
      return [key, variants[0]!];
    }),
  );
  const requiredEverywhere = keys.filter((key) =>
    members.every((m) => ((m.required as string[] | undefined) ?? []).includes(key)),
  );
  return { type: "object", properties, required: requiredEverywhere };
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
