// Bun, macOS. Run locally to stage a checkout. Only an interactive invocation can activate it.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { strict as assert } from "node:assert";

const fork = "vsumner/pstack-claude";
const url = "https://github.com/" + fork + ".git";
const home = process.env.CODEX_HOME || join(homedir(), ".codex");
const pins = join(homedir(), ".local/share/pstack-claude");
const config = join(home, "config.toml");
const cache = "plugins/cache/pstack-claude";
const id = "pstack@pstack-claude";
const hookKey = id + ":hooks/codex-hooks.json:session_start:0:0";
const read = file => readFileSync(file, "utf8");
const plugin = dir => join(dir, "plugins/pstack");
const version = dir => JSON.parse(read(join(plugin(dir), ".codex-plugin/plugin.json"))).version;
function run(cmd, ...args) {
  return execFileSync(cmd, args, { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function snapshot(dir, sha) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  assert(!lstatSync(dir).isSymbolicLink());
  assert.equal(run("git", "-C", dir, "rev-parse", "HEAD"), sha);
  assert.equal(run("git", "-C", dir, "status", "--porcelain", "--ignored"), "", "Snapshot has local changes");
  const { name, plugins } = JSON.parse(read(join(dir, ".agents/plugins/marketplace.json")));
  assert(name === "pstack-claude" && plugins.length === 1 && plugins[0].name === "pstack" &&
    plugins[0].source.path === "./plugins/pstack", "Unexpected marketplace layout");
}

function current() {
  assert(lstatSync(config).isFile(), "Expected a regular Codex config");
  const settings = Bun.TOML.parse(read(config));
  const market = settings.marketplaces["pstack-claude"];
  const old = market.source;
  assert(market.source_type === "local" && old === join(pins, basename(old)) && settings.plugins[id].enabled);
  snapshot(old, basename(old));
  verifyCache(home, old);
  return old;
}

function green(sha) {
  const [ci] = JSON.parse(run("gh", "run", "list", "--repo", fork, "--workflow", "ci.yml",
    "--commit", sha, "--event", "push", "--limit", "1", "--json", "headSha,conclusion"));
  assert(ci?.headSha === sha && ci.conclusion === "success", "Fork CI has not passed for " + sha);
}

function checkFork() {
  const dir = mkdtempSync(join(tmpdir(), "pstack-pin-"));
  try {
    run("git", "clone", "-q", "--bare", "--single-branch", "--branch", "main", url, dir);
    const head = run("git", "-C", dir, "rev-parse", "HEAD");
    return preparePin(dir, head, true) ? head : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function preparePin(repo, sha, stage) {
  const old = basename(current());
  const git = (...args) => run("git", "-C", repo, ...args);
  if (old === sha) return false;
  git("merge-base", "--is-ancestor", old, sha);
  if (!git("diff", "--name-only", old, sha, "--", "plugins/pstack", ".agents/plugins")) return false;
  if (stage) {
    green(sha);
    const next = join(pins, sha);
    if (!existsSync(next)) {
      run("git", "clone", "-q", "--no-local", "--no-checkout", repo, next);
      run("git", "-C", next, "remote", "set-url", "origin", url);
      run("git", "-C", next, "checkout", "-q", "--detach", sha);
    }
    snapshot(next, sha);
  }
  return true;
}

export function verifyCatalog(catalog, source, cached, previous = new Map()) {
  const roots = [source, cached].map(dir => realpathSync(dir) + sep);
  for (const error of catalog.errors) {
    if (roots.some(root => error.path.startsWith(root))) throw new Error(error.path + ": " + error.message);
  }
  const expected = readdirSync(join(source, "skills"), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => "pstack:" + entry.name).sort();
  const skills = catalog.skills.filter(skill => skill.pluginId === id);
  assert.deepEqual(skills.map(skill => skill.name).sort(), expected, "Unexpected pstack skill catalog");
  const enabled = new Map();
  for (const skill of skills) {
    const file = join(cached, "skills", skill.name.slice("pstack:".length), "SKILL.md");
    assert.equal(realpathSync(skill.path), realpathSync(file), "Wrong path for " + skill.name);
    if (previous.has(skill.name)) assert.equal(skill.enabled, previous.get(skill.name), "Setting changed for " + skill.name);
    enabled.set(skill.name, skill.enabled);
  }
  assert(enabled.get("pstack:poteto-mode"), "Expected enabled pstack:poteto-mode");
  return enabled;
}

// Read native discovery and trust without starting a thread or calling a model.
async function inspect(root, dir, previous) {
  const child = spawn("codex", ["app-server", "--listen", "stdio://"], {
    cwd: tmpdir(), env: { ...process.env, CODEX_HOME: root }, timeout: 30000, stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function call(id, method, params) {
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    while (true) {
      const line = await lines.next();
      assert(!line.done, "Codex stopped before answering " + method);
      const reply = JSON.parse(line.value);
      if (reply.id !== id) continue;
      if (reply.error) throw new Error(reply.error.message);
      return reply.result;
    }
  }
  try {
    await call(1, "initialize", { clientInfo: { name: "pstack-pin", version: "1" }, capabilities: { experimentalApi: true } });
    child.stdin.write('{"method":"initialized"}\n');
    const cwds = [tmpdir()];
    const [catalog] = (await call(2, "skills/list", { cwds, forceReload: true })).data;
    const [hooks] = (await call(3, "hooks/list", { cwds })).data;
    const enabled = verifyCatalog(catalog, plugin(dir), join(root, cache, "pstack", version(dir)), previous);
    const own = hooks.hooks.filter(h => h.pluginId === id);
    assert(own.length === 1 && own[0].key === hookKey && own[0].enabled, "Unexpected pstack hooks");
    return { hook: own[0], enabled };
  } finally {
    child.stdin.end();
  }
}

function verifyCache(root, dir) {
  const store = join(root, cache);
  assert(lstatSync(store).isDirectory());
  assert.deepEqual(readdirSync(store), ["pstack"]);
  assert.deepEqual(readdirSync(join(store, "pstack")), [version(dir)]);
  run("git", "diff", "--no-index", "--quiet", plugin(dir), join(store, "pstack", version(dir)));
}

// Reverse only the fields we wrote. Preserve the live file's other bytes, including comments.
function rollbackConfig(before, updated, staged, backup) {
  const live = read(config);
  if (live === before) return;
  let restored = before;
  if (live !== updated) {
    const previous = Bun.TOML.parse(before);
    const installed = Bun.TOML.parse(updated);
    const expected = Bun.TOML.parse(live);
    restored = live;
    function undo(field, table) {
      const from = table(installed)?.[field];
      const to = table(previous)?.[field];
      if (from === to || table(expected)?.[field] !== from) return;
      table(expected)[field] = to;
      // The same value can appear under another hook or marketplace.
      for (const match of restored.matchAll(/(["'])(.*?)\1/g)) {
        if (match[2] !== from) continue;
        const start = match.index + 1;
        const candidate = restored.slice(0, start) + to + restored.slice(start + from.length);
        if (isDeepStrictEqual(Bun.TOML.parse(candidate), expected)) {
          restored = candidate;
          return;
        }
      }
      throw new Error("Cannot safely restore pstack " + field + ". Check the backup in " + backup);
    }
    undo("source", settings => settings.marketplaces?.["pstack-claude"]);
    undo("trusted_content_hash", settings => settings.hooks?.state?.[hookKey]);
  }
  if (restored === live) return;
  writeFileSync(staged, restored, { mode: 0o600 });
  assert(read(config) === live, "Config changed during rollback");
  renameSync(staged, config);
}

async function activate(sha) {
  assert(process.stdin.isTTY && process.stdout.isTTY, "Activation requires an interactive terminal");
  const old = current(), next = join(pins, sha);
  assert.equal(run("git", "ls-remote", url, "refs/heads/main").split(/\s/)[0], sha, "Fork main moved");
  snapshot(next, sha);
  assert(preparePin(next, sha, false), "Plugin is already current");
  green(sha);
  const before = read(config);
  const { hook, enabled } = await inspect(home, old);
  assert.equal(hook.trustStatus, "trusted", "Review existing routing trust first");
  const source = 'source = "' + old + '"';
  assert.equal(before.split(source).length, 2);
  let updated = before.replace(source, 'source = "' + next + '"');
  const backup = mkdtempSync(join(home, "pstack-update-"));
  const stage = join(backup, "stage");
  const staged = join(stage, "config.toml");
  const saved = join(backup, "previous-cache");
  try {
    mkdirSync(stage, { mode: 0o700 });
    writeFileSync(staged, updated, { mode: 0o600 });
    execFileSync("codex", ["plugin", "add", id, "--json"], {
      cwd: tmpdir(), env: { ...process.env, CODEX_HOME: stage }, timeout: 60000,
    });
    verifyCache(stage, next);
    const { hook: candidate, enabled: stagedSkills } = await inspect(stage, next, enabled);
    const [command, content] = hook.currentHash.split("/");
    const [nextCommand, nextContent] = candidate.currentHash.split("/");
    assert(command === nextCommand && content && nextContent, "Routing command changed. Review manually.");
    console.log("Review " + old + "/plugins/pstack against " + plugin(next));
    console.log(candidate.command, candidate.currentHash);
    if (candidate.trustStatus === "modified") {
      const field = 'trusted_content_hash = "' + content + '"';
      assert.equal(before.split(field).length, 2);
      assert.equal(Bun.TOML.parse(before).hooks.state[hookKey].trusted_content_hash, content);
      if (prompt("Approve only pstack SessionStart for " + sha + "? Type TRUST to continue") !== "TRUST") {
        console.log("Cancelled. Kept the existing pin.");
        return;
      }
      updated = updated.replace(field, 'trusted_content_hash = "' + nextContent + '"');
      writeFileSync(staged, updated);
    }
    const { hook: approved } = await inspect(stage, next, stagedSkills);
    assert(approved.trustStatus === "trusted" && approved.currentHash === candidate.currentHash);
    assert(read(staged) === updated && read(config) === before, "Codex settings changed during review");
    snapshot(next, sha);
    verifyCache(home, old);
    verifyCache(stage, next);
    writeFileSync(join(backup, "previous.toml"), before, { mode: 0o600 });
    let configInstalled = false;
    renameSync(join(home, cache), saved);
    try {
      renameSync(join(stage, cache), join(home, cache));
      assert(read(config) === before, "Codex settings changed during review");
      renameSync(staged, config);
      configInstalled = true;
      verifyCache(home, next);
      const { hook: active } = await inspect(home, next, stagedSkills);
      assert(active.trustStatus === "trusted" && active.currentHash === approved.currentHash);
      assert(read(config) === updated, "Config changed during activation");
      console.log("Active", sha, "Backup", backup);
    } catch (error) {
      if (configInstalled) rollbackConfig(before, updated, staged, backup);
      if (existsSync(join(home, cache))) {
        verifyCache(home, next);
        renameSync(join(home, cache), join(stage, cache));
      }
      renameSync(saved, join(home, cache));
      throw error;
    }
  } finally {
    rmSync(existsSync(saved) ? stage : backup, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , flag, sha] = process.argv;
  if (flag === "--activate" && /^[0-9a-f]{40}$/.test(sha) && process.argv.length === 4) {
    await activate(sha);
  } else if (process.argv.length === 2) {
    const pin = checkFork();
    console.log(pin ? "Review before --activate " + pin : "Plugin already current");
  } else throw new Error("Usage: bun tools/update-codex-pin.mjs [--activate FULL_SHA]");
}
