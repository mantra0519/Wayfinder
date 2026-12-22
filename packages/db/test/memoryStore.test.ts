import { InMemoryTripStore } from "../src/memoryStore.ts";
import { storeContract } from "./storeContract.ts";

storeContract("InMemoryTripStore", () => new InMemoryTripStore());
