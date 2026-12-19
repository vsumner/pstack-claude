### Feature

**You own the design. Plan, review, verify.**

1. Trace the affected subsystem.
2. `architect` for the shape.
3. Before parallel work, identify blocking steps, disjoint outputs and shared state. Serialize shared writes.
4. Implement directly or follow [Subagents](../SKILL.md#subagents) for separable work. Choose the data shape before writing logic, per **principle-model-the-domain**. Use **arena** for an authorized comparison when competing designs justify independent implementations. **Give every file-writing delegate its own worktree** (spawn it with `isolation: "worktree"`, or hand it an exclusive branch), and do not write files or run a suite in a worktree a delegate still holds. On Claude Code, `isolation: "worktree"` branches from the remote default branch unless the `worktree.baseRef` setting is `"head"`. When the delegate builds on commits the default branch lacks, commit them, create its worktree with `git worktree add <path> -b <delegate-branch> HEAD`, and name that base commit in the brief. Fencing a file in the brief's prose is not a lock (**principle-separate-before-serializing-shared-state**). Surgical edits, re-ground against the source for upstream-derived files. Port shared-primitive improvements to all consumers and verify each. Commit liberally.
5. Verify on the matching surface. "Inconclusive" or wrong-surface is not a pass. Flag it.
6. Rebase into small, ordered commits. Stack follow-ups.
   Use the **sequence-verifiable-units** principle skill, building, verifying, and committing each small unit before the next.
7. If the design is contested, `interrogate` before shipping.
8. Run **Opening a PR**.

**Reply:** what you built, what you chose and why, open decisions. Tables for design alternatives.
