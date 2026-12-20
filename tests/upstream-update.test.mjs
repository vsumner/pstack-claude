import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("weekly checks only draft PRs and the local updater only stages green pins", () => {
  const home = mkdtempSync(join(tmpdir(), "weekly-fixture-"));
  const path = (...parts) => join(home, ...parts);
  const env = {
    HOME: home, CODEX_HOME: path(".codex"), PATH: home + ":" + process.env.PATH,
    GIT_CONFIG_GLOBAL: path(".gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  };
  const git = (...args) => execFileSync("git", args, { cwd: home, env, encoding: "utf8" }).trim();
  const run = (script, ...args) => spawnSync(process.execPath, [join(import.meta.dir, "../tools", script + ".mjs"), ...args],
    { cwd: home, env, encoding: "utf8" });
  const weekly = () => run("check-upstream", "--weekly");
  const commit = dir => {
    git("-C", dir, "add", ".");
    git("-C", dir, "commit", "-qm", "test");
    return git("-C", dir, "rev-parse", "HEAD");
  };
  try {
    git("config", "--global", "user.email", "fixture@example.invalid");
    git("config", "--global", "user.name", "Fixture");
    git("init", "-q", "-b", "main", "fork");
    for (const [owner, dir] of [["vsumner", "fork"], ["michael-denyer", "upstream"]]) {
      git("config", "--global", "url.file://" + path(dir) + ".insteadOf", "https://github.com/" + owner + "/pstack-claude.git");
    }
    const plugin = path("fork/plugins/pstack");
    mkdirSync(join(plugin, ".codex-plugin"), { recursive: true });
    writeFileSync(join(plugin, ".codex-plugin/plugin.json"), '{"version":"1.0.0"}');
    mkdirSync(path("fork/.agents/plugins"), { recursive: true });
    writeFileSync(path("fork/.agents/plugins/marketplace.json"), '{"name":"pstack-claude","plugins":[{"name":"pstack","source":{"path":"./plugins/pstack"}}]}');
    const base = commit("fork");
    git("clone", "-q", "fork", "upstream");
    const pins = path(".local/share/pstack-claude");
    const old = join(pins, base);
    git("clone", "-q", "fork", old);
    cpSync(plugin, path(".codex/plugins/cache/pstack-claude/pstack/1.0.0"), { recursive: true });
    const config = '[marketplaces.pstack-claude]\nsource_type="local"\nsource="' + old + '"\n[plugins."pstack@pstack-claude"]\nenabled=true\n';
    writeFileSync(path(".codex/config.toml"), config);
    writeFileSync(path("gh"), `#!/bin/sh
echo "$@" >> calls
case "$1 $2" in
  "pr list") cat prs ;;
  "pr create") echo draft-url ;;
  "run list") cat ci ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    writeFileSync(path("prs"), "[]");
    writeFileSync(path("fork/README.md"), "docs only");
    const main = commit("fork");
    expect(weekly().stdout).toContain("Already current");
    writeFileSync(path("upstream/change"), "upstream");
    const tip = commit("upstream");
    const branch = "codex/upstream-" + tip.slice(0, 12);
    expect(run("check-upstream").stdout).toContain("Would propose");
    expect(git("-C", "fork", "branch", "--list", branch)).toBe("");
    const result = weekly();
    expect(result.status, result.stderr).toBe(0);
    expect(git("-C", "fork", "rev-parse", branch)).toBe(tip);
    expect(git("-C", "fork", "rev-parse", "main")).toBe(main);
    writeFileSync(path("prs"), JSON.stringify([{ headRefName: branch, state: "OPEN", url: "draft-url" }]));
    expect(weekly().stdout).toContain("outstanding");
    writeFileSync(path("prs"), JSON.stringify([{ headRefName: branch, state: "CLOSED" }]));
    expect(weekly().stdout).toContain("Already proposed");
    expect(readFileSync(path("calls"), "utf8").match(/pr create --draft/g)).toHaveLength(1);
    writeFileSync(join(plugin, "new"), "same version, new plugin");
    const next = commit("fork");
    writeFileSync(path("ci"), "[]");
    expect(weekly().status).toBe(0);
    expect(run("update-codex-pin").status).toBe(1);
    writeFileSync(path("ci"), JSON.stringify([{ headSha: next, conclusion: "success" }]));
    expect(weekly().status).toBe(0);
    expect(git("-C", "fork", "rev-parse", "main")).toBe(next);
    expect(readFileSync(path("calls"), "utf8").match(/run list/g)).toHaveLength(1);
    const ready = run("update-codex-pin");
    expect(ready.status, ready.stderr).toBe(0);
    expect(git("-C", join(pins, next), "rev-parse", "HEAD")).toBe(next);
    expect(run("update-codex-pin", "--activate", next).stderr).toContain("interactive terminal");
    expect(readFileSync(path(".codex/config.toml"), "utf8")).toBe(config);
    mkdirSync(path("upstream/.github/workflows"), { recursive: true });
    writeFileSync(path("upstream/.github/workflows/new.yml"), "new workflow");
    const workflowTip = commit("upstream");
    expect(weekly().stderr).toContain("Upstream changes workflows");
    expect(git("-C", "fork", "branch", "--list", "codex/upstream-" + workflowTip.slice(0, 12))).toBe("");
    writeFileSync(path("upstream/README.md"), "conflicting edit");
    const conflict = commit("upstream");
    const blocked = weekly();
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain("CONFLICT");
    expect(git("-C", "fork", "branch", "--list", "codex/upstream-" + conflict.slice(0, 12))).toBe("");
    expect(git("-C", "fork", "rev-parse", "main")).toBe(next);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30000);
