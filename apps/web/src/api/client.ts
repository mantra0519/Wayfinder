import { z } from "zod";
import {
  PlanResponse,
  SavedPreference,
  SavedTrip,
  type LatLng,
  type Preference,
  type PreferenceKey,
  type RelaxationChoice,
  type TripChange,
  type TripIntent,
} from "@wayfinder/contracts";

export class ApiFailure extends Error {
  constructor(
    message: string,
    /** 0 when the server could not be reached. */
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiFailure";
  }
}

export interface TokenStore {
  get(): string | null;
  set(token: string | null): void;
}

const Health = z.object({
  providers: z.object({ maps: z.string(), model: z.string(), store: z.string().optional() }),
});
export type Health = z.infer<typeof Health>;
const Session = z.object({ token: z.string().min(1) });
const ErrorBody = z.object({ error: z.object({ message: z.string() }) });

export interface Where {
  origin: LatLng;
  timeZone: string;
}

/** The one place that talks to the API. It signs in when needed and checks every response's shape. */
export class WayfinderClient {
  private signingIn: Promise<string> | null = null;

  constructor(
    private readonly tokens: TokenStore,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
  ) {}

  health(): Promise<Health> {
    return this.call("GET", "/health", Health, { open: true });
  }

  plan(text: string, where: Where, signal?: AbortSignal): Promise<PlanResponse> {
    return this.call("POST", "/plans", PlanResponse, { body: { text, ...where }, signal });
  }

  replan(intent: TripIntent, where: Where, pick: { destinationPlaceId?: string; option?: RelaxationChoice[] } = {}, signal?: AbortSignal): Promise<PlanResponse> {
    return this.call("POST", "/plans/replan", PlanResponse, { body: { intent, ...where, ...pick }, signal });
  }

  changeTrip(
    tripId: string,
    change: { baseVersion: number; visitedStops: number; change: TripChange; option?: RelaxationChoice[] },
    where: Where,
    signal?: AbortSignal,
  ): Promise<PlanResponse> {
    return this.call("POST", `/trips/${encodeURIComponent(tripId)}/replan`, PlanResponse, { body: { ...change, ...where }, signal });
  }

  /** The key is the proposal's own id, so a double click or a retry saves one trip, not two. */
  async confirm(proposalId: string): Promise<SavedTrip> {
    const answer = await this.call("POST", `/proposals/${encodeURIComponent(proposalId)}/confirm`, z.object({ trip: SavedTrip }), {
      body: {},
      headers: { "idempotency-key": `confirm-${proposalId}` },
    });
    return answer.trip;
  }

  async trips(): Promise<SavedTrip[]> {
    return (await this.call("GET", "/trips", z.object({ trips: z.array(SavedTrip) }))).trips;
  }

  async deleteTrip(id: string): Promise<void> {
    await this.call("DELETE", `/trips/${encodeURIComponent(id)}`, z.null());
  }

  async preferences(): Promise<SavedPreference[]> {
    return (await this.call("GET", "/preferences", z.object({ preferences: z.array(SavedPreference) }))).preferences;
  }

  async setPreference(preference: Preference): Promise<void> {
    await this.call("PUT", `/preferences/${preference.key}`, z.object({ preference: SavedPreference }), { body: { value: preference.value } });
  }

  async deletePreference(key: PreferenceKey): Promise<void> {
    await this.call("DELETE", `/preferences/${key}`, z.null());
  }

  async deleteAllPreferences(): Promise<void> {
    await this.call("DELETE", "/preferences", z.null());
  }

  /** Deletes this user. It never signs in first: that would make a new user and delete the wrong one. */
  async deleteAccount(): Promise<void> {
    if (this.tokens.get() === null) return; // nothing was ever saved from this browser
    try {
      await this.call("DELETE", "/me", z.null(), {}, true);
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) {
        throw new ApiFailure("Your demo session has ended, so this account can't be deleted from here.", 401);
      }
      throw error;
    }
    this.tokens.set(null);
  }

  private async call<T>(
    method: string,
    path: string,
    shape: z.ZodType<T>,
    options: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal | undefined; open?: boolean } = {},
    retried = false,
  ): Promise<T> {
    const token = options.open ? null : (this.tokens.get() ?? (await this.signIn()));
    let response: Response;
    try {
      response = await this.fetcher(`/api/v1${path}`, {
        method,
        headers: {
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new ApiFailure("Can't reach the server. Check that the API is running, then try again.", 0);
    }
    if (response.status === 401 && !options.open && !retried) {
      // The demo session ended (seven days, or an in-memory server restarted): sign in once more.
      if (this.tokens.get() === token) this.tokens.set(null);
      return this.call(method, path, shape, options, true);
    }
    const payload: unknown = response.status === 204 ? null : await response.json().catch(() => undefined);
    if (!response.ok && !(path === "/health" && response.status === 503)) {
      const known = ErrorBody.safeParse(payload);
      // A 502 or 504 with no body of ours comes from the proxy: the API itself is not there.
      throw new ApiFailure(known.success ? known.data.error.message : "Can't reach the server. Check that the API is running, then try again.", response.status);
    }
    const parsed = shape.safeParse(payload);
    if (!parsed.success) throw new ApiFailure("The server sent an answer this version of the app does not understand.", response.status);
    return parsed.data;
  }

  private signIn(): Promise<string> {
    // Two requests at once must not make two users.
    this.signingIn ??= this.call("POST", "/sessions", Session, { body: { displayName: "Demo driver" }, open: true })
      .then(({ token }) => {
        this.tokens.set(token);
        return token;
      })
      .finally(() => {
        this.signingIn = null;
      });
    return this.signingIn;
  }
}
