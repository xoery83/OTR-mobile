# P2 ordinary field edit

On the existing Core v2 `SET_AUTHORED_FLIGHT_DETAILS`, send the existing `{ patch: ... }` payload with MANUAL admission and the current Item base revision. Send only explicit user changes. Keep the original Operation ID on retry and resolve an attempted command through the existing receipt lookup.

The existing trusted Core transaction selects this path for normal sustained Native Beta MANUAL edits. It keeps locked active Actor/Trip and Item ownership, sparse shape, no active Booking and no service-owned flight. The narrow SQL delta permits this path without the historical Sparse Create receipt. Existing full payloads, Import and other command scopes keep their existing guards. Existing field codecs and domain patching preserve unedited endpoint and Source evidence.

Native owns the normal draft and worker integration. Use the accepted Item and current ownership for the patch path instead of the local Manual Sparse Create marker. The old full payload remains necessary for original pending commands and the original create sequence. Existing receipt-only recovery must precede fresh edit checks. This package makes no Journey changes.

Root2 needs fresh actual function preimage, grants/owner/OID readback, exact forward and inverse reviewed against the installed function, and the matching Backend build. The included SQL is disposable-fixture source only.
