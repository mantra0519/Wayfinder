import { InMemoryTripStore } from "../src/memoryStore.ts";
import { storeContract } from "./storeContract.ts";

storeContract("InMemoryTripStore", () => new InMemoryTripStore(() => new Date("2026-12-21T15:00:00Z")));
