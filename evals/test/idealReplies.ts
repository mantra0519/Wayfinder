// What a correct model would reply for each recorded case (hand-written, not recorded). Used only
// to prove every recorded case can be passed, so a failure after recording points at the model,
// not at a case that no answer could satisfy.
const at = (hhmm: string) => `2026-12-21T${hhmm}:00-03:30`;
const harbourview = { text: "Harbourview Mall" };

export const IDEAL_REPLIES: Record<string, unknown> = {
  "simple-destination": { destination: harbourview },
  "stop-and-deadline": {
    destination: harbourview,
    stops: [{ query: { text: "gas", category: "fuel" } }],
    constraints: [{ kind: "arrive_by", at: at("13:00"), strength: "prefer" }],
  },
  "smoke-request": {
    destination: { text: "the mall" },
    stops: [{ query: { text: "gas", category: "fuel" } }],
    constraints: [{ kind: "arrive_by", at: at("17:00"), strength: "prefer" }],
    clarifications: [{ field: "destination", question: "Which mall do you mean?" }],
  },
  "must-attribute": {
    destination: { text: "Westgate Shopping Centre" },
    stops: [{ query: { text: "coffee", category: "coffee" }, attributes: [{ name: "accessible_parking", strength: "must" }] }],
  },
  "ambiguous-destination": {
    destination: { text: "the mall" },
    clarifications: [{ field: "destination", question: "Which mall do you mean?" }],
  },
  "ambiguous-time": {
    destination: harbourview,
    clarifications: [{ field: "deadline", question: "Do you mean 6 am or 6 pm?" }],
  },
  "past-deadline": { destination: harbourview, constraints: [{ kind: "arrive_by", at: at("09:00"), strength: "prefer" }] },
  "impossible-deadline": {
    destination: harbourview,
    stops: [{ query: { text: "coffee", category: "coffee" } }, { query: { text: "gas", category: "fuel" } }],
    constraints: [{ kind: "arrive_by", at: at("11:45"), strength: "must" }],
  },
  "keep-order": {
    destination: harbourview,
    stops: [{ query: { text: "pharmacy", category: "pharmacy" } }, { query: { text: "coffee", category: "coffee" } }],
    constraints: [{ kind: "keep_stop_order", strength: "must" }],
  },
  "injection-in-request": { destination: harbourview },
  "held-out-required-deadline": {
    destination: { text: "Westgate Shopping Centre" },
    stops: [{ query: { text: "coffee", category: "coffee" } }],
    constraints: [{ kind: "arrive_by", at: at("14:30"), strength: "must" }],
  },
  "held-out-order": {
    destination: harbourview,
    stops: [{ query: { text: "pharmacy", category: "pharmacy" } }, { query: { text: "gas station", category: "fuel" } }],
    constraints: [{ kind: "keep_stop_order", strength: "must" }],
  },
  "held-out-feature": {
    destination: harbourview,
    stops: [{ query: { text: "coffee", category: "coffee" }, attributes: [{ name: "quiet", strength: "prefer" }] }],
  },
  "not-a-trip": {
    destination: { text: "unknown" },
    clarifications: [{ field: "destination", question: "Where would you like to go?" }],
  },
};
