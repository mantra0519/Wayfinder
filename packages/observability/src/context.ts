import { AsyncLocalStorage } from "node:async_hooks";

export interface UsageRecord {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface RequestContext {
  requestId: string;
  userId?: string;
  startedAt: number;
  usage: UsageRecord[];
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(context: RequestContext, work: () => T): T {
  return storage.run(context, work);
}

export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}

export function recordUsage(record: UsageRecord): void {
  storage.getStore()?.usage.push(record);
}

export function usageSummary(context: RequestContext = storage.getStore()!) {
  const usage = context?.usage ?? [];
  return {
    calls: usage.length,
    inputTokens: usage.reduce((sum, r) => sum + r.inputTokens, 0),
    outputTokens: usage.reduce((sum, r) => sum + r.outputTokens, 0),
    costUsd: Number(usage.reduce((sum, r) => sum + r.costUsd, 0).toFixed(6)),
  };
}
