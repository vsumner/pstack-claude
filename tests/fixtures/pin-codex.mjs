#!/usr/bin/env bun
// Stand in for plugin installation and the two app-server discovery calls.
import { appendFileSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const { CODEX_HOME, LIVE_HOME, SCENARIO } = process.env;
const config = Bun.TOML.parse(readFileSync(join(CODEX_HOME, "config.toml"), "utf8"));
const cached = join(CODEX_HOME, "plugins/cache/pstack-claude/pstack/1.0.0");
if (process.argv[2] === "plugin" && process.argv[3] === "add") {
  cpSync(join(config.marketplaces["pstack-claude"].source, "plugins/pstack"), cached, { recursive: true });
  process.exit(0);
}
if (process.argv[2] !== "app-server") throw new Error("Unexpected Codex invocation");

const pluginId = "pstack@pstack-claude";
const key = pluginId + ":hooks/codex-hooks.json:session_start:0:0";
const path = join(cached, "skills/poteto-mode/SKILL.md");
const revision = readFileSync(path, "utf8");
const staged = CODEX_HOME !== LIVE_HOME;
const active = !staged && revision === "new";
const command = staged && SCENARIO === "command" ? "changed" : "original";
const trustStatus = config.hooks.state[key].trusted_content_hash === revision ? "trusted" : "modified";

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (method === "initialized") continue;
  let result = {};
  if (method === "skills/list") {
    const skills = [{ pluginId, name: "pstack:poteto-mode", enabled: true, path }];
    if (active && SCENARIO === "discovery") skills.pop();
    result = { data: [{ skills, errors: [] }] };
  } else if (method === "hooks/list") {
    if ((staged && trustStatus === "modified" && SCENARIO === "review-edit") ||
        (active && SCENARIO === "active-edit")) {
      appendFileSync(join(LIVE_HOME, "config.toml"), "# concurrent edit\n");
    }
    if (active && SCENARIO === "settings-edit") {
      const file = join(LIVE_HOME, "config.toml");
      const edited = readFileSync(file, "utf8")
        .replace('model = "chosen"', 'model = "custom"')
        .replace('model_reasoning_effort = "high"', 'model_reasoning_effort = "medium"')
        .replace('trusted_content_hash = "new"', 'trusted_content_hash = "user-choice"');
      writeFileSync(file, edited + '[projects."/work"]\ntrust_level = "trusted"\n');
    }
    const hook = { pluginId, key, enabled: true, command, currentHash: command + "/" + revision, trustStatus };
    result = { data: [{ hooks: [hook] }] };
  } else if (method !== "initialize") throw new Error(method);
  console.log(JSON.stringify({ id, result }));
}
