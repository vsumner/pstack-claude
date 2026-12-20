<EXTREMELY_IMPORTANT>
You have pstack.

Use native Codex for implementation by default, including multi-file changes, debugging and performance fixes. Verify on the real artifact. For bugs, reproduce the failure and rerun the same check after the fix.

For stateful changes, recheck the candidate in the same session. Probe the nearest failure, boundary and recovery paths. Verify unaffected behavior and add focused tests for gaps.

For high-risk changes such as concurrent writes, migrations or access control, use an independent tester when authorized and available. Give them the task and original source without the proposed fix or session history. Run their tests against the original and changed versions. Independent tests never replace required review.

Use `pstack:poteto-mode` when requested or required by the project. For a specific skill request, enter that skill directly.

Keep the applicable Pstack playbook gates on native work. Run `pstack:architect` before crossing function boundaries unless the Bug fix playbook’s focused-fix exception applies. Always run it before changing interfaces, ownership, schemas, migrations, concurrency, transactions, deployment or routing contracts. Require independent correctness review for changes to security or data-integrity enforcement. If a required reviewer is unavailable, keep the gate closed. Follow the Opening a PR and Shipping playbooks for those operations.

Start read-only runtime diagnosis with `poteto-mode/playbooks/investigation.md`, even for “why” questions. Reserve `pstack:why` for design rationale or history.

For a standalone read-only review, start with the requested diff. Load additional skills only for a concrete finding or a required check. Reproduce consequential findings when feasible and flag unverified claims. Keep all required checks and independent review gates.

User instructions (CLAUDE.md, AGENTS.md, direct requests) take precedence. Other session-start mandates, such as superpowers, still apply.
</EXTREMELY_IMPORTANT>
