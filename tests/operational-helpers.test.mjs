// Opt in to the separate real locked bootstrap, in a disposable writable copy:
// PSTACK_TEST_HELPER_BOOTSTRAP=1 bun test tests/operational-helpers.test.mjs
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { isolatedEnv } from "../tools/test-suites.mjs";

const repo = join(import.meta.dir, "..");
function run(command, args, { env, cwd, timeout = 30000 } = {}) {
  const result = spawnSync(command, args, { env, cwd, encoding: "utf8", timeout });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}
function tree(directory) {
  const out = {};
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else out[relative(directory, path)] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  visit(directory); return out;
}

test.skipIf(process.env.PSTACK_TEST_HELPER_BOOTSTRAP !== "1")("installed coordinator bootstraps outside the installation and resumes one durable program with a fake forge", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pstack-operational-helper-")));
  try {
    const env = isolatedEnv(join(root, "first-shell"));
    const installed = join(root, "plugin-only-install"), store = join(root, "durable-program");
    const gitEnv = { ...env, GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid" };
    const git = (cwd, ...args) => {
      const result = run("git", args, { cwd, env: gitEnv });
      if (result.code !== 0) throw new Error(result.stderr);
      return result.stdout.trim();
    };
    cpSync(join(repo, "plugins/pstack"), installed, { recursive: true, filter: (path) => basename(path) !== "node_modules" });
    const before = tree(installed);
    const common = { ORCH_STORE: store, XDG_CACHE_HOME: env.XDG_CACHE_HOME, ORCH: join(installed, "skills/poteto-mode/scripts/orch/orch.ts") };
    const first = run("sh", ["-ec", 'bun "$ORCH" init && bun "$ORCH" unit add task-1 --track sample'], { env: { ...env, ...common }, cwd: root, timeout: 60000 });
    expect(first.code, first.stdout + first.stderr).toBe(0);
    expect(tree(installed)).toEqual(before);

    const program = join(root, "program-repo"), bin = join(root, "bin"); mkdirSync(program); mkdirSync(bin);
    git(program, "init", "--quiet", "-b", "main"); writeFileSync(join(program, "file"), "base\n"); git(program, "add", "."); git(program, "commit", "--quiet", "-m", "Base");
    git(program, "switch", "--quiet", "-c", "topic"); writeFileSync(join(program, "file"), "candidate\n"); git(program, "commit", "--quiet", "-am", "Candidate");
    git(program, "remote", "add", "origin", "https://github.com/fixture/project.git");
    const sha = git(program, "rev-parse", "HEAD");
    const pr = JSON.stringify([{ number: 1, state: "OPEN", headRefName: "topic", baseRefName: "main", headRepository: { name: "project" }, headRepositoryOwner: { login: "fixture" } }]);
    writeFileSync(join(bin, "gh"), `#!/bin/sh\ncase "$*" in "pr list --head topic "*) printf '%s\\n' '${pr}';; "pr list --base topic "*) printf '[]\\n';; *) echo 'Unexpected fake forge command' >&2; exit 90;; esac\n`, { mode: 0o755 });
    const resumedEnv = { ...isolatedEnv(join(root, "second-shell")), ...common, PATH: `${bin}:${env.PATH}` };
    const resumed = run("sh", ["-ec", '\nbun "$ORCH" unit set task-1 --state verified\nbun "$ORCH" frontier set --repo "$PROGRAM_REPO"\nbun "$ORCH" status --json\n'], { env: { ...resumedEnv, PROGRAM_REPO: program }, cwd: root });
    expect(resumed.code, resumed.stdout + resumed.stderr).toBe(0);
    expect(resumed.stdout).toContain("verified");
    const frontier = JSON.parse(readFileSync(join(store, "frontier.json"), "utf8"));
    expect(JSON.stringify(frontier)).toContain(sha);
    expect(readFileSync(join(store, "units.tsv"), "utf8")).toContain("task-1\tsample\tverified");
    expect(tree(installed)).toEqual(before);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 90000);
