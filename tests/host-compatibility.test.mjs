// These are instruction-output contracts. They do not prove model compliance.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { loadModels } from "../tools/generate.mjs";
import { codexModelNamesSection, piModelNamesSection } from "../tools/runtimes.mjs";

const skills = join(import.meta.dir, "../plugins/pstack/skills");
const read = (path) => readFileSync(join(skills, path), "utf8");

test("Codex's generated model guidance reads saved choices without changing global instructions", () => {
  const text = codexModelNamesSection(loadModels());
  expect(text).toContain("`${CODEX_HOME:-$HOME/.codex}/pstack-models.md`");
  expect(text).toContain("Without an explicit user-selected model or effort, inherit the host session settings");
  expect(text).toContain("Keep global `AGENTS.md` unchanged");
  const setup = read("setup-pstack/references/runtimes.md");
  const wiring = setup.split("**Step 7 (wire it in).**")[1].split("\n")[0];
  expect(wiring).toContain("Leave global `AGENTS.md` unchanged");
  const row = setup.split("\n").find((line) => line.startsWith("| Codex |"));
  expect(row).toContain("read at dispatch");
  expect(row).not.toContain("paste");
});

test("Pi's generated catalog guidance requires a listed choice rather than guessing a replacement", () => {
  const text = piModelNamesSection(loadModels());
  expect(text).toContain("A shipped default can be absent on an older host");
  expect(text).toContain("Do not invent a replacement or switch providers");
  expect(text).toContain("use an `inherit-parent` role choice");
  expect(text).toContain("Catalog presence does not prove account access");
});

test("Codex resolves each field from the user, sheet and host before considering examples", () => {
  const mapping = read("poteto-mode/references/codex-tools.md");
  expect(mapping).toContain("Current user instructions take precedence over saved role choices");
  expect(mapping).toContain("With no overrides, omit both fields");
  expect(mapping).toContain("Never silently replace a model, provider or effort");
  expect(mapping).toContain("list_agent_models");
  expect(read("setup-pstack/references/runtimes.md")).toContain("Preserve unsupported saved values");
  expect(read("poteto-mode/SKILL.md")).toContain("Codex dispatch rules");
});

test("Pi and Codex describe session inheritance and saved effort choices", () => {
  expect(read("poteto-mode/SKILL.md")).toContain("The role's `@level` overrides the sheet's `default effort`");
  expect(read("poteto-mode/references/pi-tools.md")).toContain("`inherit-parent`, `auto`, or no `model` runs the child on the parent's current model");
  expect(read("poteto-mode/references/codex-tools.md")).toContain("unless the user requested task adjustment");
  expect(read("poteto-mode/references/codex-tools.md")).toContain("Without an explicit user-selected model or effort, inherit the host session settings");
});

test("the workflow preserves existing authority instead of granting external-action permission", () => {
  const skill = read("poteto-mode/SKILL.md");
  expect(skill).toContain("A workflow or available MCP tool does not authorize messages");
  expect(skill).toContain("Apply authority the user already granted");
  expect(skill).not.toContain("external actions (team chat, ticket updates, kicking off evals) proceed without asking");
});


test("host tool capabilities and completion do not assume one universal API", () => {
  const codex = read("poteto-mode/references/codex-tools.md");
  const pi = read("poteto-mode/references/pi-tools.md");
  const skill = read("poteto-mode/SKILL.md");
  expect(codex).toContain("not a universal API");
  expect(codex).toContain("`wait_agent`");
  expect(codex).toContain("do not add a separate process manager");
  expect(codex).toContain("Resolve each action against the tools actually exposed");
  expect(pi).toContain("`pi mcp list`");
  expect(skill).toContain("means the completion was *notified*, not that the process exited");
});

test("reflection copies use host roots and protect pinned installs", () => {
  const pi = read("poteto-mode/references/pi-tools.md");
  const codex = read("poteto-mode/references/codex-tools.md");
  for (const mapping of [pi, codex]) {
    expect(mapping).toContain("never edit the installed");
    expect(mapping).toContain("project-skills.md");
  }
  expect(pi).toContain("name collision keeps the project skill over the personal one");
});

test("Persistent mode stays opt-in and separate from scheduled wake-ups", () => {
  const mapping = read("poteto-mode/references/codex-tools.md");
  expect(mapping).toContain("gpt-6.3-astra");
  expect(mapping).toContain("Never enable it automatically");
  expect(mapping).toContain("copy it into a worker override just because the parent uses it");
  expect(mapping).toContain("Persistent mode alone on a supported Codex model | unable |");
  expect(mapping).toContain("interactive CLI with legacy goal tools");
  for (const playbook of ["autonomous-run", "babysit", "orchestrate", "autopilot-full"]) {
    expect(read(`poteto-mode/playbooks/${playbook}.md`)).toContain("codex-tools.md#persistent-mode");
  }
});

test("routine changes stay local while mandatory reviews and isolated writes remain explicit", () => {
  const policy = read("poteto-mode/SKILL.md");
  expect(policy).toContain("Work directly on a single, tightly coupled change");
  expect(policy).toContain("Never escalate after a failed attempt");
  expect(policy).not.toMatch(/two xhigh runs|closest valid slug|Raise any other role/);
  for (const name of ["feature", "bug-fix", "refactoring", "perf-issue", "hillclimb"]) {
    const steps = read(`poteto-mode/playbooks/${name}.md`);
    expect(steps).toContain("../SKILL.md#subagents");
    expect(steps).not.toMatch(/Mandatory: no skip|Pick each subagent's reasoning level/);
  }
  for (const name of ["swarm", "no-comments", "thermos", "arena"]) {
    expect(read(`${name}/SKILL.md`)).not.toMatch(/closest valid slug|nearest valid slug|rejects a slug, use the default/);
  }
  expect(read("poteto-mode/playbooks/orchestrate.md")).not.toContain("retry on a different model");
  expect(read("poteto-mode/playbooks/bug-fix.md")).toContain("require an independent correctness reviewer");
  expect(read("poteto-mode/playbooks/feature.md")).toContain("Give every file-writing delegate its own worktree");
});

test("simple lookups stay read-only and reviews keep their evidence requirements", () => {
  const steps = read("poteto-mode/playbooks/investigation.md");
  expect(steps).toContain("read-only");
  expect(steps).toContain("cite the source");
  expect(steps).not.toMatch(/throughput checkpoint|Overview \/ Key Concepts/);
  const mode = read("poteto-mode/SKILL.md");
  expect(mode).toContain("For a single read-only lookup, skip task tracking");
  expect(mode).toContain("Reproduce consequential review findings");
  expect(mode).toContain("Keep required independent reviews even on small changes");
});

test("investigations scope reads and retain operational outcomes", () => {
  const steps = read("poteto-mode/playbooks/investigation.md");
  expect(steps).toContain("Start at the named symbol or observed output");
  expect(steps).toContain("Stop when the evidence answers the question");
  expect(steps).toContain("Use **why** for design rationale or history");
  expect(steps).toContain("exit codes, timing thresholds and retry conditions");
});

test("bug fixes test state boundaries and scope selection on the original surface", () => {
  const steps = read("poteto-mode/playbooks/bug-fix.md");
  expect(steps).toContain("matching, missing and unrelated IDs");
  expect(steps).toContain("just before, at and just after the threshold");
  expect(steps).toContain("Put an ineligible match for the scope before the real one and assert the exact result");
  expect(steps).toContain("Verify on the same surface");
  expect(steps).toContain("Every other step and any required independent review remain in force");
});

test("Codex uses principle summaries without skipping required reads or citing unread leaves", () => {
  const mode = read("poteto-mode/SKILL.md");
  expect(mode).toContain("On Codex, use the summaries below");
  expect(mode).toContain("the user requests it or a required check calls for it");
  expect(mode).toContain("On other hosts, read the full leaf for each principle you apply");
  expect(mode).toContain("you read its leaf this session");
});

test("Codex routes routine work locally and keeps the detailed dispatch rules reachable", () => {
  const mode = read("poteto-mode/SKILL.md");
  expect(mode).toContain("Use native tools for routine reads, edits and tests");
  expect(mode).toContain("On Codex, read [`references/codex-tools.md`](references/codex-tools.md) by section");
  expect(mode).toContain("before dispatch, model or effort selection, scheduling, unattended work, transcript access");
  expect(mode).toContain("references/codex-tools.md#subagent-policy");
});
