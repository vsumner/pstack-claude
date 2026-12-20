import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedEnv } from "../tools/test-suites.mjs";

const dev = createRequire(new URL("../plugins/package.json", import.meta.url));
const hegel = dev("@hegeldev/hegel");
const g = dev("@hegeldev/hegel/generators");
const updater = join(import.meta.dir, "../tools/update-codex-pin.mjs");
const read = path => readFileSync(path, "utf8");

function activate(scenario, settings = 'model = "chosen"\nmodel_reasoning_effort = "high"\n') {
  const root = mkdtempSync(join(tmpdir(), "pin-activation-"));
  try {
    const env = isolatedEnv(root);
    env.PATH = env.HOME + ":" + env.PATH;
    env.GIT_ALLOW_PROTOCOL = "file";
    env.LIVE_HOME = env.CODEX_HOME;
    env.SCENARIO = scenario;
    const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main", "fork");
    git("config", "--global", "url.file://" + join(root, "fork") + ".insteadOf", "https://github.com/vsumner/pstack-claude.git");
    const plugin = join(root, "fork/plugins/pstack");
    const skill = "skills/poteto-mode/SKILL.md";
    mkdirSync(join(plugin, ".codex-plugin"), { recursive: true });
    writeFileSync(join(plugin, ".codex-plugin/plugin.json"), '{"version":"1.0.0"}');
    mkdirSync(join(plugin, "skills/poteto-mode"), { recursive: true });
    mkdirSync(join(root, "fork/.agents/plugins"), { recursive: true });
    copyFileSync(join(import.meta.dir, "../.agents/plugins/marketplace.json"), join(root, "fork/.agents/plugins/marketplace.json"));
    function snapshot(revision) {
      writeFileSync(join(plugin, skill), revision);
      git("-C", "fork", "add", ".");
      git("-C", "fork", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", revision);
      const sha = git("-C", "fork", "rev-parse", "HEAD");
      const dir = join(env.HOME, ".local/share/pstack-claude", sha);
      git("clone", "-q", "fork", dir);
      return { sha, dir };
    }
    const old = snapshot("old");
    const cache = "plugins/cache/pstack-claude/pstack/1.0.0";
    cpSync(plugin, join(env.CODEX_HOME, cache), { recursive: true });
    const next = snapshot("new");
    const config = join(env.CODEX_HOME, "config.toml");
    const render = (pin, hash) => settings + `[marketplaces.pstack-claude]
source_type = "local"
source = "${pin.dir}"
[plugins."pstack@pstack-claude"]
enabled = true
[hooks.state."pstack@pstack-claude:hooks/codex-hooks.json:session_start:0:0"]
trusted_content_hash = "${hash}"
`;
    const before = render(old, "old");
    const after = render(next, "new");
    writeFileSync(config, before);
    copyFileSync(join(import.meta.dir, "fixtures/pin-codex.mjs"), join(env.HOME, "codex"));
    chmodSync(join(env.HOME, "codex"), 0o755);
    writeFileSync(join(env.HOME, "gh"), `#!/bin/sh
echo '[{"headSha":"${next.sha}","conclusion":"success"}]'
`, { mode: 0o755 });
    // Simulate the terminal only in the updater child. The non-TTY guard has its own test.
    const tty = join(root, "tty.mjs");
    writeFileSync(tty, `
      for (const stream of [process.stdin, process.stdout]) Object.defineProperty(stream, "isTTY", { value: true });
      globalThis.prompt = message => {
        console.log(message);
        return process.env.SCENARIO === "decline" ? "no" : "TRUST";
      };
    `);
    const result = spawnSync(process.execPath, ["--preload", tty, updater, "--activate", next.sha],
      { cwd: root, env, encoding: "utf8", timeout: 15000 });
    if (result.error) throw result.error;
    const backups = readdirSync(env.CODEX_HOME).filter(name => name.startsWith("pstack-update-"));
    if (scenario === "success") {
      expect(result.status, result.stderr).toBe(0);
      expect(backups).toHaveLength(1);
      const backup = join(env.CODEX_HOME, backups[0]);
      expect(read(join(backup, "previous.toml"))).toBe(before);
      expect(read(join(backup, "previous-cache/pstack/1.0.0", skill))).toBe("old");
    }
    return { ...result, before, after, config: read(config), cached: read(join(env.CODEX_HOME, cache, skill)) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("declining the routing change keeps the old pin and cache", () => {
  const run = activate("decline");
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toContain("Cancelled");
  expect(run.config).toBe(run.before);
  expect(run.cached).toBe("old");
}, 20000);

test.each([
  ["command", "Routing command changed"],
  ["review-edit", "Codex settings changed during review"],
  ["discovery", "Unexpected pstack skill catalog"],
])("pin activation fails safely on %s", (scenario, message) => {
  const run = activate(scenario);
  expect(run.status).toBe(1);
  expect(run.stderr).toContain(message);
  expect(run.cached).toBe("old");
  expect(run.config).toBe(run.before + (scenario === "review-edit" ? "# concurrent edit\n" : ""));
  if (scenario === "command") expect(run.stdout).not.toContain("Type TRUST");
}, 20000);

test.each([
  ["a concurrent comment", undefined],
  ["another hook with the same hash", '[hooks.state."other"]\ntrusted_content_hash = "new"\n'],
])("rollback restores the pin and routing trust while preserving %s", (_, settings) => {
  const run = activate("active-edit", settings);
  expect(run.status).toBe(1);
  expect(run.stderr).toContain("Config changed during activation");
  expect(run.cached).toBe("old");
  expect(run.config).toBe(run.before + "# concurrent edit\n");
}, 20000);

test("rollback keeps concurrent model, effort, project and routing trust choices", () => {
  const run = activate("settings-edit");
  expect(run.status).toBe(1);
  expect(run.stderr).toContain("Config changed during activation");
  expect(run.cached).toBe("old");
  const expected = run.before
    .replace('model = "chosen"', 'model = "custom"')
    .replace('model_reasoning_effort = "high"', 'model_reasoning_effort = "medium"')
    .replace('trusted_content_hash = "old"', 'trusted_content_hash = "user-choice"');
  expect(run.config).toBe(expected + '[projects."/work"]\ntrust_level = "trusted"\n');
}, 20000);

test("approved activation saves a recoverable backup and changes only the pin and routing trust", () => {
  const run = activate("success");
  expect(run.stdout).toContain("Type TRUST");
  expect(run.cached).toBe("new");
  expect(run.config).toBe(run.after);
}, 20000);

// Each example runs the CLI with two real Git snapshots and a fresh home.
test.each(["success", "discovery", "active-edit"])("pin %s preserves unrelated configuration byte for byte", scenario => {
  hegel.test(tc => {
    const model = tc.draw(g.sampledFrom(["gpt-6.3-astra", "gpt-6.2-sol", "custom-model"]));
    const effort = tc.draw(g.sampledFrom(["low", "medium", "high", "xhigh"]));
    const marker = tc.draw(g.integers({ minValue: 1, maxValue: 999999 }));
    const newline = tc.draw(g.sampledFrom(["\n", "\r\n"]));
    const settings = [
      `model = "${model}" # keep ${marker}`,
      `model_reasoning_effort = "${effort}"`,
      "",
      `[projects."/work/project-${marker}"]`,
      'trust_level = "trusted"',
      '[hooks.state."another-plugin:session_start:0:0"]',
      `trusted_content_hash = "old-${marker}"`,
      "",
    ].join(newline);
    const run = activate(scenario, settings);
    const success = scenario === "success";
    expect(run.status, run.stderr).toBe(success ? 0 : 1);
    if (scenario === "discovery") expect(run.stderr).toContain("Unexpected pstack skill catalog");
    const edit = scenario === "active-edit" ? "# concurrent edit\n" : "";
    expect(run.config).toBe(success ? run.after : run.before + edit);
    expect(run.cached).toBe(success ? "new" : "old");
  }, { seed: 1234, database: hegel.Database.disabled, testCases: 8 });
}, 60000);
