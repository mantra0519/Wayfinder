import { createHash } from "node:crypto";

export interface PromptTemplate<Input> {
  /** Stable id of the task, e.g. "intent.extract". */
  id: string;
  /** Bumped whenever the text changes. Recorded with every trace and eval result. */
  version: number;
  system: string;
  /** Builds the user message. Untrusted text must go through `untrusted()`. */
  user: (input: Input) => string;
}

export interface RegisteredPrompt<Input> extends PromptTemplate<Input> {
  /** "intent.extract@1", the label used in traces. */
  ref: string;
  /** sha256 of the system text. Tests pin it, so a silent edit is caught. */
  fingerprint: string;
}

export function fingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/**
 * Wraps untrusted text (the user's request, place descriptions, notes) in tags the system prompt
 * tells the model to treat as data. Any tag of the same name inside the text is neutralised, so the
 * text cannot close the block early. This lowers the risk of injection; it does not remove it,
 * which is why code still validates everything the model returns.
 */
export function untrusted(tag: string, text: string): string {
  const cleaned = text.replace(new RegExp(`<\\s*/?\\s*${tag}\\s*>`, "gi"), "[removed tag]");
  return `<${tag}>\n${cleaned}\n</${tag}>`;
}

export class PromptRegistry {
  private readonly prompts = new Map<string, RegisteredPrompt<any>[]>();

  register<Input>(template: PromptTemplate<Input>): RegisteredPrompt<Input> {
    const versions = this.prompts.get(template.id) ?? [];
    if (versions.some((p) => p.version === template.version)) {
      throw new Error(`prompt ${template.id}@${template.version} is already registered`);
    }
    const registered = { ...template, ref: `${template.id}@${template.version}`, fingerprint: fingerprint(template.system) };
    this.prompts.set(template.id, [...versions, registered].sort((a, b) => a.version - b.version));
    return registered;
  }

  /** The latest version, or a pinned one (for replaying an old eval). */
  get<Input>(id: string, version?: number): RegisteredPrompt<Input> {
    const versions = this.prompts.get(id);
    const found = version === undefined ? versions?.at(-1) : versions?.find((p) => p.version === version);
    if (!found) throw new Error(`unknown prompt ${version === undefined ? id : `${id}@${version}`}`);
    return found;
  }

  list(): { ref: string; fingerprint: string }[] {
    return [...this.prompts.values()].flat().map((p) => ({ ref: p.ref, fingerprint: p.fingerprint }));
  }
}
