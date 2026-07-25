import { describe, it, expect, vi } from "vitest";
import { AGENT_TOOL_NAMES, registerAtriumTools, runGetStarted } from "@/lib/mcp-tools";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

// get_started makes setup self-driving: the guide (composed from the canonical
// skills/*/SKILL.md files) arrives through the tool result, so an agent works
// well with zero installation; installing the skills is an optional upgrade
// for persistence, and the guide carries the URLs + commands to do it.

describe("get_started", () => {
  it("is part of the registered tool surface", () => {
    expect(AGENT_TOOL_NAMES).toContain("get_started");
    const registerTool = vi.fn();
    registerAtriumTools({ registerTool } as never, "g");
    expect(registerTool.mock.calls.map((c) => c[0])).toContain("get_started");
  });

  it("returns the full guide: every tool, both skills, install URLs", async () => {
    const res = await runGetStarted();
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text;
    // The cheat-sheet must mention every registered tool (drift guard).
    for (const name of AGENT_TOOL_NAMES) {
      expect(text, `guide mentions ${name}`).toContain(name);
    }
    // The canonical skill bodies ride along (decision tree + lists workflow).
    expect(text).toMatch(/Choose the right path/);
    expect(text).toMatch(/Organizing passages into Lists/);
    // Persistent-install pointers: index endpoint + per-file fetch commands.
    expect(text).toContain("/api/agents/v1/skills");
    expect(text).toMatch(/\.claude\/skills/);
  });

  it("never references tools outside the registered surface", async () => {
    const res = await runGetStarted();
    const mentions = [...res.content[0].text.matchAll(/Atrium:([a-z_]+)/g)].map(
      (m) => m[1]
    );
    for (const tool of mentions) {
      expect(AGENT_TOOL_NAMES, `unknown tool ${tool}`).toContain(tool);
    }
  });
});
