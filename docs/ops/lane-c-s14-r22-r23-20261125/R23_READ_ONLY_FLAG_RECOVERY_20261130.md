# R23 original Task read — final correction, 30 November 2026

LOCAL_PASS; isolated source, Native integration pending. Supersedes c0e5aa's
error fallback implementation. Current Main inspected at8487b906; no Hosted,
Provider, device, login or formal business write/read occurred.

The original reader skipped existing V3 history when the local-first bundle flag
was absent/false. It now reads the existing capability/result regardless of that
flag for V3-observation callers. Existing V3 results stay V3. Without an existing
V3 result, an authorized capability200 may belong to archived V2 history: its
localFirst value describes availability, not historical protocol. Read the same
original V2 Context and keep its Account/Actor/Trip/Batch checks. Callers without
a V3 observation callback retain their original V2 reader.

Main transport already translates explicit old-endpoint404 NOT_FOUND to
{localFirst:false,existing:null}. Native caught that the previous reader mocks
threw directly and did not test that composition. The final fix reuses that
transport behavior. No new option, second catch, route or protocol marker.
Client NOT_FOUND projection is narrowed to GET of the exact existing capability
path (query allowed), instead of exposing this code to unrelated API consumers.
Actual private404 UNIVERSAL_V3_INTAKE_UNAVAILABLE and 401/403/503 still throw;
the reader makes no fallback GET on them. An ambiguous/malformed/network failure
is not authorization to fall back or regenerate anything.

Actual transport + mock HTTP tests cover: old404→original Context; authorized200
with both availability values→original Context; private404→no fallback. They
check GET-only request counts (two for allowed history, one for private denial),
valid V2 context observation, and unchanged default transport compatibility.
Client tests cover capabilityGET code visibility vs POST, suffix and unrelated
GET suppression. Original absent/false-flag regression ran red before fixing.
An intermediate strict-option test also exposed Main swallowing behavior; that
option was then removed because both legal cases share the existing V2 reader.
Final suites:69 PASS; full TypeScript/scoped lint/diff PASS. Independent final
review PASS; reader/client independently50 PASS.

Archive scope: BETA09 is the known V3 Task, not a V2 acceptance fixture. Existing
reader model has no per-Batch V2/V3 discriminator. Isolated V2 Context coverage
uses the existing schema and reader; no live archived V2 GET or current Session
was inferred from those synthetic tests. Original source/Task identities remain.
BETA09 Actor A Session remains NOT_VERIFIED; Native combines it with invitation
account acceptance. No credentials exported, no logout Session borrowed.

Main8487b906's transport catch is equivalent to this older branch's backport;
retain Main's implementation when integrating. Main-relative production delta:
reader selection/fallback and narrowed client NOT_FOUND projection only. No
Analyze/upload/Submit/Queue/Provider gate changed. Runtime source already allows
anchored original read with Provider/decoder unavailable; mount, current ordinary
Actor/Trip authorization and actual custody still apply, not historic QA grants.

Data Path Checklist: (1) existing shared result/local-private custody; (2) no
storage change; (3) existing GET contracts; (4) no replay/denial fallback;
(5) L2 PASS, existing local cold evidence reused, current L3 original GET pending;
(6) Native integration, same-Actor normal Session and actual readback remain.
Beta/TestFlight NO GO.

Simplification: removed historical reader flag and duplicate catch/optional
parameter; reused existing transport compatibility and original V2 reader.
Authentication, Trip isolation, integrity, original IDs and cost protection stay.
