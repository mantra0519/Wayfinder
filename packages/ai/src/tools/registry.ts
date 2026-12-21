import { DependencyError, realSleeper, type Sleeper } from "@wayfinder/resilience";
import type { z } from "zod";

/** The orchestrator's phases. Each one may only call the tools on its allow-list. */
export type PlanStep = "resolve_places" | "route";

export interface ToolDefinition<Args, Result> {
  name: string;
  description: string;
  args: z.ZodType<Args>;
  run(args: Args, signal: AbortSignal): Promise<Result>;
}

export type ToolCallStatus = "ok" | "failed" | "rejected";

/** One entry per tool call, kept for the trace the user and the evals can inspect. */
export interface ToolTrace {
  step: PlanStep;
  tool: string;
  status: ToolCallStatus;
  attempts: number;
  latencyMs: number;
  error?: string;
}

export class ToolNotAllowedError extends Error {
  override readonly name = "ToolNotAllowedError";
}

export class ToolArgumentError extends Error {
  override readonly name = "ToolArgumentError";
}

export interface ToolRegistryOptions {
  allowList: Record<PlanStep, readonly string[]>;
  /** Attempts per call for retryable failures. 2 means at most one retry. */
  maxAttempts?: number;
  retryDelayMs?: number;
  sleeper?: Sleeper;
  clock?: () => number;
}

// Definitions with different argument types live in one map; each call re-parses its own arguments.
export type AnyTool = ToolDefinition<any, any>;

/**
 * The only way the orchestrator runs a tool. Every call is checked against the step's allow-list
 * and its arguments are parsed by the tool's Zod schema before anything runs; a failure is
 * retried only if it is transient, and every call is traced.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, AnyTool>();
  readonly trace: ToolTrace[] = [];
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  private readonly sleeper: Sleeper;
  private readonly clock: () => number;

  constructor(private readonly options: ToolRegistryOptions) {
    this.maxAttempts = Math.min(3, Math.max(1, options.maxAttempts ?? 2));
    this.retryDelayMs = options.retryDelayMs ?? 200;
    this.sleeper = options.sleeper ?? realSleeper;
    this.clock = options.clock ?? Date.now;
  }

  register<Args, Result>(tool: ToolDefinition<Args, Result>): this {
    if (this.tools.has(tool.name)) throw new Error(`tool ${tool.name} is already registered`);
    this.tools.set(tool.name, tool);
    return this;
  }

  registerAll(tools: readonly AnyTool[]): this {
    for (const tool of tools) this.register(tool);
    return this;
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  async call<Result>(step: PlanStep, name: string, rawArgs: unknown, signal?: AbortSignal): Promise<Result> {
    const started = this.clock();
    const tool = this.tools.get(name);
    if (!tool || !this.options.allowList[step].includes(name)) {
      this.record(step, name, "rejected", 0, started, "not allowed in this step");
      throw new ToolNotAllowedError(`tool ${name} is not allowed in step ${step}`);
    }
    const parsed = tool.args.safeParse(rawArgs);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
      this.record(step, name, "rejected", 0, started, `invalid arguments: ${detail}`);
      throw new ToolArgumentError(`invalid arguments for ${name}: ${detail}`);
    }

    for (let attempt = 1; ; attempt++) {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const result = (await tool.run(parsed.data, controller.signal)) as Result;
        this.record(step, name, "ok", attempt, started);
        return result;
      } catch (error) {
        const retry = error instanceof DependencyError && error.retryable && attempt < this.maxAttempts && !signal?.aborted;
        if (!retry) {
          this.record(step, name, "failed", attempt, started, describe(error));
          throw error;
        }
        await this.sleeper.sleep(this.retryDelayMs * attempt);
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    }
  }

  private record(step: PlanStep, tool: string, status: ToolCallStatus, attempts: number, started: number, error?: string) {
    this.trace.push({
      step,
      tool,
      status,
      attempts,
      latencyMs: Math.max(0, this.clock() - started),
      ...(error ? { error } : {}),
    });
  }
}

function describe(error: unknown): string {
  if (error instanceof DependencyError) return `${error.dependency} ${error.kind}`;
  return error instanceof Error ? error.name : "unknown error";
}
