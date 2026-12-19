### Investigation

Keep investigations read-only. Answer the question directly and cite the source.

1. Start at the named symbol or observed output. For a lookup, give the answer and location. For behavior, read the relevant branch and its closest test. Follow callers or dependencies only to resolve a specific gap. Stop when the evidence answers the question.
2. Use **why** for design rationale or history. For current behavior, trace the code even if the question starts with “why”.
3. Connect each condition to its outcome. Include relevant exit codes, timing thresholds and retry conditions. Distinguish what you ran from what you inferred.
4. When choosing between alternatives, recommend one and explain the tradeoffs. Challenge a mistaken premise with evidence.

If the user also requested a change, continue under Bug fix or Feature with its verification and review gates. Otherwise stop after the answer.
