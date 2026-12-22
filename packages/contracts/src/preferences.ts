import { z } from "zod";

/**
 * Preferences the user saves on purpose and can see and delete. Nothing is learned or inferred
 * from trips. A saved usual destination is not offered: it would be a stored home or work
 * location, which the app keeps out by design.
 */
export const Preference = z.discriminatedUnion("key", [
  z.strictObject({ key: z.literal("avoid_tolls"), value: z.boolean() }),
  z.strictObject({ key: z.literal("avoid_highways"), value: z.boolean() }),
  z.strictObject({ key: z.literal("max_detour_minutes"), value: z.number().int().min(1).max(60) }),
  z.strictObject({
    key: z.literal("accessibility"),
    value: z.strictObject({ accessibleParking: z.boolean(), wheelchairEntrance: z.boolean() }),
  }),
]);
export type Preference = z.infer<typeof Preference>;

export const PreferenceKey = z.enum(["avoid_tolls", "avoid_highways", "max_detour_minutes", "accessibility"]);
export type PreferenceKey = z.infer<typeof PreferenceKey>;

/** What the API returns: the saved value and when it was last changed. */
export const SavedPreference = z.object({ preference: Preference, updatedAt: z.iso.datetime() });
export type SavedPreference = z.infer<typeof SavedPreference>;

/** Body of PUT /preferences/:key. The key comes from the path. */
export const SetPreferenceRequest = z.strictObject({ value: z.unknown() });
