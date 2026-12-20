// Run with Bun. Only --weekly may publish a draft. GitHub runs the existing PR checks.
import { spawnSync } from "node:child_process";
import { checkFork, fork, run } from "./update-codex-pin.mjs";

const weekly = process.argv[2] === "--weekly";
if (process.argv.length !== (weekly ? 3 : 2)) throw new Error("Usage: bun tools/check-upstream.mjs [--weekly]");

function report(message) {
  console.log(new Date().toISOString(), message);
  if (weekly && process.platform === "darwin") {
    spawnSync("osascript", ["-e", "on run argv", "-e",
      'display notification (item 1 of argv) with title "pstack update"', "-e", "end run", "--", message]);
  }
}

function check(dir, main) {
  const git = (...args) => run("git", "-C", dir, ...args);
  git("fetch", "-q", "--no-tags", "https://github.com/michael-denyer/pstack-claude.git", "refs/heads/main");
  const tip = git("rev-parse", "FETCH_HEAD");
  if (git("merge-base", main, tip) === tip) return;
  const branch = "codex/upstream-" + tip.slice(0, 12);
  const gh = (...args) => run("gh", "pr", ...args, "--repo", fork);
  const prs = JSON.parse(gh("list", "--base", "main", "--state", "all", "--limit", "100", "--json", "headRefName,state,url"));
  const open = prs.find(pr => pr.state === "OPEN" && pr.headRefName.startsWith("codex/upstream-"));
  if (open) return report("Review the outstanding upstream PR first: " + open.url);
  if (prs.some(pr => pr.headRefName === branch)) return report("Already proposed " + tip + ". Check its previous PR.");
  // Compute the candidate tree without checking out or executing upstream code.
  try {
    git("merge-tree", "--write-tree", main, tip);
  } catch (error) {
    console.error(error.stdout?.toString());
    throw error;
  }
  if (git("diff", "--name-only", main + "..." + tip, "--", ".github/workflows")) {
    return report("Upstream changes workflows. Review " + tip + " manually before publishing.");
  }
  if (!weekly) return report("Would propose " + tip + " in a draft PR.");
  const ref = "refs/heads/" + branch;
  const existing = git("ls-remote", "origin", ref);
  // The empty lease requires a new branch, even if another check wins the race.
  if (!existing) git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
    "push", "--force-with-lease=" + ref + ":", "origin", tip + ":" + ref);
  else if (existing.split(/\s/)[0] !== tip) throw new Error(branch + " already has different work");
  const url = gh("create", "--draft", "--head", branch, "--base", "main",
    "--title", "Sync upstream " + tip.slice(0, 12),
    "--body", "Upstream commit " + tip + ". Review the diff and wait for CI. Use a merge commit to retain upstream ancestry.");
  report("Draft ready for CI and review: " + url);
}

try {
  const pin = checkFork(weekly, check);
  if (pin) report((weekly ? "Pin ready for review: " : "Would prepare pin: ") + pin);
} catch (error) {
  process.exitCode = 1;
  console.error(error.message);
  report("Check failed. Review the pstack update log before retrying.");
}
