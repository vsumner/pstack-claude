import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSettings, parseSheet, resolveModel } from "../plugins/pstack/pi/config.ts";
import { activeEffort } from "../plugins/pstack/skills/poteto-mode/scripts/codex-session-effort.mjs";
import { openStore } from "../plugins/pstack/skills/poteto-mode/scripts/orch/store.ts";
import { WatchDeadline } from "../plugins/pstack/skills/poteto-mode/scripts/watch-pr/deadline.ts";
import { CANCEL_CONFIRM_SECONDS, cancelConfirmer, noChecksConfirmer } from "../plugins/pstack/skills/poteto-mode/scripts/watch-pr/policy.ts";

// Keep native test dependencies outside the installable Pi package.
const dev = createRequire(new URL("../plugins/package.json", import.meta.url));
const hegel = dev("@hegeldev/hegel");
const g = dev("@hegeldev/hegel/generators");
const settings = { seed: 1234, database: hegel.Database.disabled, testCases: 1000 };

test("only a live turn can supply Codex effort, regardless of log chunk boundaries", async () => {
  await hegel.testAsync(async (tc) => {
    const kinds = ["start", "context", "stale", "complete", "abort", "abortOther", "abortUnknown"];
    const events = tc.draw(g.arrays(g.sampledFrom(kinds), { maxSize: 20 }));
    const rows = [{ type: "session_meta", payload: { id: "thread" } }];
    let turn = 0;
    let active = false;
    let expected = null;
    for (const event of events) {
      if (event === "start") {
        active = true;
        expected = null;
        rows.push({ type: "event_msg", payload: { type: "task_started", turn_id: String(++turn) } });
      } else if (event === "context" || event === "stale") {
        const effort = tc.draw(g.sampledFrom(["medium", "high", "ultra", "persistent"]));
        const id = event === "context" ? turn : turn - 1;
        rows.push({ type: "turn_context", payload: { turn_id: String(id), effort } });
        if (active && event === "context") expected = effort;
      } else {
        const type = event === "complete" ? "task_complete" : "turn_aborted";
        const id = event === "abortOther" ? turn - 1 : turn;
        rows.push({ type: "event_msg", payload: { type, turn_id: event === "abortUnknown" ? undefined : String(id) } });
        if (event === "abortOther") continue;
        active = false;
        expected = null;
      }
    }
    const text = rows.map((row) => JSON.stringify(row)).join("\n");
    const cut = tc.draw(g.integers({ minValue: 0, maxValue: text.length }));
    const result = activeEffort([text.slice(0, cut), text.slice(cut)], "thread");
    if (expected === null) await expect(result).rejects.toThrow("no explicit effort");
    else expect(await result).toBe(expected);
  }, settings);
});

test("Pi preserves explicit mappings and inherited models across providers", () => {
  const defaults = defaultSettings(() => 0);
  hegel.test((tc) => {
    const alias = tc.draw(g.sampledFrom(["opus", "sonnet", "haiku", "fable"]));
    const provider = tc.draw(g.sampledFrom(["openai", "openai-codex", "anthropic", "custom"]));
    const parent = `${provider}/parent`;
    const choice = `chosen/model-${tc.draw(g.integers({ minValue: 1, maxValue: 9999 }))}`;
    const sheet = parseSheet(`pi models: ${alias}=${choice}\n`);
    const catalog = { find: () => { throw new Error("explicit choices must bypass catalog fallbacks"); } };
    expect(resolveModel(alias, defaults, sheet, parent, catalog)).toBe(choice);
    expect(resolveModel("inherit-parent", defaults, sheet, parent, catalog)).toBe(parent);
  }, settings);
});

test("fractional deadlines expire monotonically and a changed head restarts confirmation", () => {
  hegel.test((tc) => {
    const milliseconds = g.integers({ minValue: 0, maxValue: 120000 });
    const budget = tc.draw(milliseconds);
    let elapsed = 0;
    const clock = { now: () => elapsed / 1000 };
    const deadline = new WatchDeadline(budget / 1000, clock.now);
    const confirm = noChecksConfirmer(clock);
    const head = (headRefOid) => ({ context: { number: 1 }, headRefOid });
    expect(confirm(head("A"))).toBe(false);
    let previous = deadline.remaining();
    for (const delta of tc.draw(g.arrays(milliseconds, { minSize: 1, maxSize: 8 }))) {
      elapsed += delta;
      const left = deadline.remaining();
      expect(left).toBeLessThanOrEqual(previous);
      if (budget === 0) expect(left).toBe(Infinity);
      else expect(left).toBeCloseTo(Math.max(0, budget - elapsed) / 1000, 9);
      previous = left;
    }
    expect(confirm(head("A"))).toBe(elapsed >= 60000);
    expect(confirm(head("B"))).toBe(false);
    expect(confirm(head("A"))).toBe(false);
  }, settings);
});

test("the 15-second cancellation window starts at first observation", () => {
  let now = 100;
  const confirm = cancelConfirmer({ now: () => now });
  const head = { context: { number: 1 }, headRefOid: "A" };
  const id = "unfollowed:42:1";
  confirm.observe(head, new Set([id]));
  for (const [elapsed, expected] of [[14, false], [15, true], [16, true]]) {
    now = 100 + elapsed;
    expect(confirm.isConfirmed(head, id)).toBe(expected);
  }
});

test("only a continuously observed cancellation on the same head and attempt can time out", () => {
  hegel.test((tc) => {
    let now = 0;
    const confirm = cancelConfirmer({ now: () => now });
    const head = { context: { number: 1 }, headRefOid: "A" };
    const first = "unfollowed:42:1";
    const retry = "unfollowed:42:2";
    const interval = g.integers({ minValue: 0, maxValue: 30 });
    confirm.observe(head, new Set([first]));
    now += tc.draw(interval);
    const retryStart = now;
    confirm.observe(head, new Set([first, retry]));
    now += tc.draw(interval);
    expect(confirm.isConfirmed(head, first)).toBe(now >= CANCEL_CONFIRM_SECONDS);
    expect(confirm.isConfirmed(head, retry)).toBe(now - retryStart >= CANCEL_CONFIRM_SECONDS);
    confirm.observe(head, new Set([retry]));
    expect(confirm.isConfirmed(head, first)).toBe(false);
    confirm.observe(head, new Set([first, retry]));
    expect(confirm.isConfirmed(head, first)).toBe(false);
    expect(confirm.isConfirmed(head, retry)).toBe(now - retryStart >= CANCEL_CONFIRM_SECONDS);
    const next = { ...head, headRefOid: "B" };
    confirm.observe(next, new Set([retry]));
    expect(confirm.isConfirmed(next, retry)).toBe(false);
  }, settings);
});

test("reopening the ledger preserves verdicts only for the recorded PR and revision", async () => {
  await hegel.testAsync(async (tc) => {
    const pr = tc.draw(g.integers({ minValue: 1, maxValue: 10000 }));
    const sha = tc.draw(g.integers({ minValue: 1, maxValue: 10000 })).toString(16).padStart(40, "0");
    const verdict = tc.draw(g.sampledFrom(["unit-test-verified", "verifier-blocked", "verifier-failed"]));
    const dir = mkdtempSync(join(tmpdir(), "pstack-ledger-"));
    let store = openStore(dir);
    try {
      await store.init();
      await store.ledger.record({ pr, sha, verdict: "unit-test-verified", evidence: "fixture" });
      await store.ledger.record({ pr, sha, verdict, evidence: "latest" });
      await store.close();
      store = openStore(dir);
      expect(await store.ledger.check({ pr, sha })).toMatchObject({ verdict, evidence: "latest" });
      await expect(store.ledger.check({ pr: pr + 1, sha })).rejects.toThrow("NOT-VERIFIED");
      await expect(store.ledger.check({ pr, sha: "1" + sha.slice(1) })).rejects.toThrow("NOT-VERIFIED");
    } finally {
      await store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, { ...settings, testCases: 30 });
});
