// Only --weekly may publish a draft. Never run code from the upstream checkout.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fork = "vsumner/pstack-claude";
const weekly = process.argv[2] === "--weekly";
if (process.argv.length !== (weekly ? 3 : 2)) throw new Error("Usage: node tools/check-upstream.mjs [--weekly]");

function run(cmd, ...args) {
  return execFileSync(cmd, args, { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function check(dir) {
  run("git", "clone", "-q", "--bare", "--single-branch", "--branch", "main", "https://github.com/" + fork + ".git", dir);
  const git = (...args) => run("git", "-C", dir, ...args);
  git("fetch", "-q", "--no-tags", "https://github.com/michael-denyer/pstack-claude.git", "refs/heads/main");
  const main = git("rev-parse", "HEAD");
  const tip = git("rev-parse", "FETCH_HEAD");
  console.log("Fork", main, "upstream", tip);
  if (git("merge-base", main, tip) === tip) return console.log("Already current");
  const branch = "codex/upstream-" + tip.slice(0, 12);
  const gh = (...args) => run("gh", "pr", ...args, "--repo", fork);
  const prs = JSON.parse(gh("list", "--base", "main", "--state", "all", "--limit", "100", "--json", "headRefName,state,url,isCrossRepository"))
    .filter(pr => !pr.isCrossRepository);
  const open = prs.find(pr => pr.state === "OPEN" && pr.headRefName.startsWith("codex/upstream-"));
  if (open) return console.log("Review the outstanding upstream PR first: " + open.url);
  if (prs.some(pr => pr.headRefName === branch)) return console.log("Already proposed " + tip + ". Check its previous PR.");
  // Compute the candidate tree without checking out or executing upstream code.
  try {
    git("merge-tree", "--write-tree", main, tip);
  } catch (error) {
    console.error(error.stdout?.toString());
    throw error;
  }
  if (git("diff", "--name-only", main + "..." + tip, "--", ".github/workflows")) {
    throw new Error("Upstream changes workflows. Review " + tip + " manually before publishing.");
  }
  if (!weekly) return console.log("Would propose " + tip + " in a draft PR.");
  const ref = "refs/heads/" + branch;
  const existing = git("ls-remote", "origin", ref);
  // The empty lease requires a new branch, even if another check wins the race.
  if (!existing) git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
    "push", "--force-with-lease=" + ref + ":", "origin", tip + ":" + ref);
  else if (existing.split(/\s/)[0] !== tip) throw new Error(branch + " already has different work");
  const url = gh("create", "--draft", "--head", branch, "--base", "main",
    "--title", "Sync upstream " + tip.slice(0, 12),
    "--body", "Upstream commit " + tip + ". Review the diff and wait for CI. Use a merge commit to retain upstream ancestry.");
  console.log("Draft ready for CI and review: " + url);
}

const dir = mkdtempSync(join(tmpdir(), "pstack-upstream-"));
try {
  check(dir);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
