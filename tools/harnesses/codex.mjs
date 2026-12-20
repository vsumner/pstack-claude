import { PLUGIN, SKILLS } from "../plugin.mjs";
import {
  OFF_CASES,
  READ_SHEET_SH,
  SESSION_START_PS1,
  SESSION_START_SH,
  tierExamples,
  tierModelNamesSection,
  WINDOWS_OFF_CASES,
} from "./shared.mjs";

// Codex's per-skill metadata, planned for every principle leaf (#543).
const CODEX_PRINCIPLE_POLICY = "policy:\n  allow_implicit_invocation: false\n";

const presentations = {
  "poteto-mode": ["Pstack", "Plan, implement and verify a change", "work through this change and verify the result."],
  "setup-pstack": ["Configure Pstack", "Review model, effort and routing preferences", "review my settings and ask before changing them."],
  architect: ["Explore designs", "Sketch types, interfaces and module boundaries", "sketch a design for this change before writing code."],
  interrogate: ["Challenge a design", "Test assumptions and reproduce failure cases", "challenge this design and show evidence for each finding."],
  arena: ["Compare implementations", "Try competing approaches and combine the best parts", "compare implementations of this task against the same checks."],
  tdd: ["Test-driven development", "Start with a failing test, then make it pass", "write a failing test for this behavior, then make it pass."],
};

export function codexModelNamesSection(models) {
  return tierModelNamesSection(models, {
    label: "Codex",
    block: models.codex,
    worker: "fast Codex code model",
    panel: (list) =>
      `on ChatGPT is ${list}. If only one model family is reachable, or \`spawn_agent\` exposes no \`model\` field, ` +
      "report reduced diversity. Vary effort only when selected by the user and supported by the schema.",
    dispatch:
      "Before dispatching a pstack role, read `${CODEX_HOME:-$HOME/.codex}/pstack-models.md` if present. " +
      "Without an explicit user-selected model or effort, inherit the host session settings for that field. " +
      "Treat every example above, including the panel, as a setup suggestion only. Keep global `AGENTS.md` unchanged.",
    ids: "Codex model slugs",
  });
}

export function validateCodexMarketplace(text, { expectedName, pathExists }) {
  const manifest = JSON.parse(text);
  const plugins = manifest.plugins ?? [];
  if (plugins.length !== 1) {
    throw new Error(`.agents/plugins/marketplace.json: expected 1 plugin entry, found ${plugins.length}`);
  }
  const [plugin] = plugins;
  if (plugin.name !== expectedName) {
    throw new Error(
      `.agents/plugins/marketplace.json: plugin name "${plugin.name}" != Codex manifest name "${expectedName}"`,
    );
  }
  const path = plugin.source?.path;
  if (!path || !pathExists(path)) {
    throw new Error(`.agents/plugins/marketplace.json: source.path "${path}" does not resolve to a directory`);
  }
}

export default {
  id: "codex",
  install: "codex",
  name: "Codex",
  routing: "hook",
  envOptOut: "if-forwarded",
  key: "codex",
  mapping: "codex-tools.md",
  modelNames: codexModelNamesSection,
  windowsHook: { form: "commandWindows", file: "hooks/codex-hooks.json" },
  sheetReaders: [
    { file: SESSION_START_SH, through: [READ_SHEET_SH], cases: "tests/session-hook.test.mjs" },
    { file: SESSION_START_PS1, cases: "tests/session-hook-windows.test.mjs" },
  ],
  reflect: { folder: "`.agents/skills/<skill>/`", stated: "the repository's `.agents/skills/<skill>/` for a project copy" },
  sessionHookOff: { form: "silent", cases: OFF_CASES, windowsCases: WINDOWS_OFF_CASES },
  wakeUp: [
    {
      when: "Persistent mode alone on a supported Codex model",
      answer: "unable",
      condition: "Continue and wait inside the active turn. Persistent mode alone guarantees no scheduled wake-up after the turn ends. Check for a separate scheduled task or active legacy goal before promising another turn.",
      evidence: "[Long-running work](https://learn.chatgpt.com/docs/long-running-work?surface=app) and [CLI goal behavior](https://github.com/openai/codex/pull/67315)",
    },
    {
      when: "a scheduled task in the ChatGPT desktop app",
      answer: "able",
      condition: "returns to this chat with its context while the computer is on and the app is running. The task runs unattended under your default sandbox, which must allow the step's commands. Where admin requirements disallow `approval_policy = \"never\"`, the task falls back to the approvals of your permission mode, so it is a wake-up only when none of the step's commands would wait for an approval.",
      evidence: "ChatGPT desktop scheduled tasks docs",
    },
    {
      when: "a scheduled task in ChatGPT web",
      answer: "able",
      condition: "returns to this chat with no local folder or worktree between runs, only when the step needs no local checkout and its commands run there",
      evidence: "ChatGPT web scheduled tasks docs",
    },
    {
      when: "an active legacy goal (`create_goal`) in an interactive Codex CLI session",
      answer: "able",
      condition: "starts the next turn in this chat by itself as soon as a turn ends, with no input and no delay. The turns stop when the goal is marked complete, paused or blocked, or when Codex stops it at a token budget or usage limit. Codex asks the model to mark a goal blocked once the same blocker has held for three goal turns, so a long wait on a reviewer can end it. A goal takes no wake-up time, so a step that waits on CI or a reviewer waits inside a turn. The turns run in the background app server the CLI starts, and go on after the terminal closes while that app server keeps running, unless the CLI ran with `--no-daemon`. Esc pauses the goal, and a paused goal stays paused. It is a wake-up only when the sandbox runs each of the step's commands without an approval. A command that waits holds the goal while the approval waits, also after the terminal closes, and `approval_policy = \"never\"` rejects such a command instead. Under the default `workspace-write` sandbox, that rules out network commands such as `gh`, `git fetch` and `git push` unless network access is on, and `git commit`, since `.git` is read-only in each writable root (see [Sandbox writes under the Git common directory](#sandbox-writes-under-the-git-common-directory)).",
      evidence: "Codex CLI 0.175.0 on macOS, run against a local stub provider, not signed in, with an unlisted model slug, 2026-12-10; the blocked, budget and usage-limit stops, network commands, and a commit in a primary checkout come from that run's tool schema, goal prompt and sandbox policy, not from a run",
    },
    {
      when: "the Codex CLI or IDE extension in any other case, `codex exec` included",
      answer: "unable",
      condition: "Scheduled tasks are created and managed in ChatGPT web and the desktop app, and the docs don't say that one can return to a Codex CLI or IDE extension session, so count that session as unable to wake itself after the turn ends. `clock.sleep` pauses inside the active turn and has not been tested after the turn ends. `codex exec` runs one turn and exits. It starts a goal's next turn and aborts it on the way out, so the goal stays active with no turn to run it. A goal in the IDE extension has not been tested.",
      evidence: "Codex CLI 0.179.0-alpha.5.1 probe (`tools/runtime-schemas/codex.json`), docs, and the Codex CLI 0.175.0 stub-provider run of `codex exec`, 2026-12-10",
    },
  ],
  stampWakeUp: true,
  checkModels: tierExamples("codex"),
  preamble: "On Codex, read the [platform mapping](../poteto-mode/references/codex-tools.md) by section. Start with this skill’s per-skill notes. Read Tool actions for principle paths and other Claude equivalents.",
  manifest: `${PLUGIN}/.codex-plugin/plugin.json`,
  validate: ({ manifest, read, pathExists }) =>
    validateCodexMarketplace(read(".agents/plugins/marketplace.json"), { expectedName: manifest.name, pathExists }),
  hooks: (manifest) => [manifest.hooks],
  planFiles({ skills, put }) {
    for (const [name, [title, description, prompt]] of Object.entries(presentations)) {
      const starter = `Use $pstack:${name} to ${prompt}`;
      put(`${SKILLS}/${name}/agents/openai.yaml`, [
        "interface:",
        `  display_name: ${JSON.stringify(title)}`,
        `  short_description: ${JSON.stringify(description)}`,
        `  default_prompt: ${JSON.stringify(starter)}`,
        "",
      ].join("\n"));
    }
    // #543: Codex ignores user-invocable, so principle leaves reach its catalog
    // unless per-skill policy metadata opts them out of implicit invocation.
    for (const { name } of skills.filter(({ name }) => name.startsWith("principle-"))) {
      put(`${SKILLS}/${name}/agents/openai.yaml`, CODEX_PRINCIPLE_POLICY);
    }
  },
};
