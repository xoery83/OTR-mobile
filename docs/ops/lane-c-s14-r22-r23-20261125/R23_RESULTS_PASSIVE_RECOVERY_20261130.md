# R23 ordinary Results passive recovery

PR #20 restored the existing Task in Import Activity. Ordinary Results now
uses the same Account, Trip and Batch to recover the original Task.

Passive run(false) now discovers the original Task even with the local-first
bundle flag false/absent. An existing Task selects V3 regardless of new-execution
availability. Without an existing Task and with the flag disabled, the ordinary
legacy path is retained. Initial selection is unresolved until the read returns;
no existing V3 Task is prematurely labelled legacy.

Write behavior remains gated separately: disabled V3 or unresolved identity cannot
start, stage/upload or queue a deferred start, even through a direct start()
call. canStart/canStartDuringRead use the resolved selection state, keeping the
existing Results auto-start effect inert for disabled historical recovery.
Unassigned and incomplete drafts retain their legacy display while the flag
is disabled. Verified legacy selection preserves its original behavior. The Results view still checks original candidate receipts in read-only mode.
It cannot confirm a new Core operation from retained submission intent. The existing
explicit Review entry retains its original behavior. Enabled Analyze
coalescing and original stage-error readback remain covered. No new authority,
Provider call or schema was added.

Validation: PROCESSING/REVIEW_READY/NEEDS_ACTION disabled-flag regressions failed
before the fix. All three states pass with false and absent flags. PROCESSING
only polls the original GET; manual/automatic start gates stay closed. No-existing
legacy behavior, unresolved identity, private401/403/404 and503 no-fallback are
covered, together with existing Account/generation and hidden-view cases.
Integration passed 227 focused Hook, Results, Activity, Review and transport
tests. The nonempty Results regression verifies original readback with zero new
confirmations while disabled and preserves confirmation in the enabled path.
Full TypeScript, scoped ESLint and UI Guard passed.

No closed sample was opened, no account logged in, no Hosted configuration or
Provider was touched. Actor A Session and BETA09 original live Task/custody
readback remain pending. Source success does not prove device layout or mixed
PDF/image/text and P2–P5 business closure. Beta/TestFlight NO GO.

Data Path Checklist: (1) existing shared Task/result and private originals;
(2) no storage changes; (3) existing authenticated capability/execution GET;
(4) no redispatch or denial fallback, current Account/Trip fences retained;
(5) L2 PASS, current L1/device and L3 pending; (6) Native integration and original
same-Actor session/readback remain.

Simplification: reused the existing Hook/transport, removed passive dependence
on an execution flag, used resolved UI state rather than another state machine.
Execution flags, cost protection and original operation identities stay intact.
