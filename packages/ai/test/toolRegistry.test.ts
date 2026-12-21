import { describe, expect, it } from "vitest";
import { DependencyError } from "@wayfinder/resilience";
import { z } from "zod";
import { ToolArgumentError, ToolNotAllowedError, ToolRegistry, type ToolDefinition } from "../src/tools/registry.ts";

const noWait = { sleep: async () => undefined };

function echoTool(failures: Error[] = []): ToolDefinition<{ text: string }, string> & { calls: number } {
  const tool = {
    name: "echo",
    description: "test tool",
    args: z.strictObject({ text: z.string().min(1) }),
    calls: 0,
    async run(args: { text: string }) {
      tool.calls++;
      const next = failures.shift();
      if (next) throw next;
      return args.text;
    },
  };
  return tool;
}

function registry(tool = echoTool(), maxAttempts = 2) {
  return new ToolRegistry({
    allowList: { resolve_places: ["echo"], route: [] },
    maxAttempts,
    sleeper: noWait,
  }).register(tool);
}

describe("ToolRegistry", () => {
  it("runs an allowed tool with valid arguments and traces it", async () => {
    const r = registry();
    await expect(r.call("resolve_places", "echo", { text: "hi" })).resolves.toBe("hi");
    expect(r.trace).toEqual([expect.objectContaining({ step: "resolve_places", tool: "echo", status: "ok", attempts: 1 })]);
  });

  it("refuses a tool that is not on the step's allow-list, without running it", async () => {
    const tool = echoTool();
    const r = registry(tool);
    await expect(r.call("route", "echo", { text: "hi" })).rejects.toBeInstanceOf(ToolNotAllowedError);
    await expect(r.call("resolve_places", "save_trip", {})).rejects.toBeInstanceOf(ToolNotAllowedError);
    expect(tool.calls).toBe(0);
    expect(r.trace.map((t) => t.status)).toEqual(["rejected", "rejected"]);
  });

  it("refuses bad or extra arguments before the tool runs", async () => {
    const tool = echoTool();
    const r = registry(tool);
    await expect(r.call("resolve_places", "echo", { text: "" })).rejects.toBeInstanceOf(ToolArgumentError);
    await expect(r.call("resolve_places", "echo", { text: "hi", url: "http://x" })).rejects.toThrow(/url|Unrecognized/i);
    expect(tool.calls).toBe(0);
  });

  it("retries a transient failure once and records both attempts", async () => {
    const tool = echoTool([new DependencyError("maps", "unavailable", "503")]);
    const r = registry(tool);
    await expect(r.call("resolve_places", "echo", { text: "hi" })).resolves.toBe("hi");
    expect(tool.calls).toBe(2);
    expect(r.trace[0]).toMatchObject({ status: "ok", attempts: 2 });
  });

  it("does not retry a failure that will not go away", async () => {
    const tool = echoTool([new DependencyError("maps", "invalid_request", "400")]);
    const r = registry(tool);
    await expect(r.call("resolve_places", "echo", { text: "hi" })).rejects.toBeInstanceOf(DependencyError);
    expect(tool.calls).toBe(1);
    expect(r.trace[0]).toMatchObject({ status: "failed", attempts: 1, error: "maps invalid_request" });
  });

  it("stops after the attempt limit", async () => {
    const down = () => new DependencyError("maps", "unavailable", "503");
    const tool = echoTool([down(), down(), down()]);
    const r = registry(tool, 2);
    await expect(r.call("resolve_places", "echo", { text: "hi" })).rejects.toBeInstanceOf(DependencyError);
    expect(tool.calls).toBe(2);
  });

  it("rejects registering the same tool twice", () => {
    expect(() => registry().register(echoTool())).toThrow(/already registered/);
  });
});
