# Demoform shared contracts

These JSON Schema files are the language-neutral boundary between the Python API
and worker and the TypeScript client. They use JSON Schema draft 2020-12.

- `manifest.schema.json` is durable product state. B2 is authoritative.
- `analysis-result.schema.json` is the constrained pre-generation scene proposal.
- `job.schema.json` matches the durable SQLite worker row exposed by `JobDatabase`.
  SQLite is authoritative only while a job is running; completed product effects
  are referenced from the B2 manifest.
- `provider-attempt.schema.json` matches the separate SQLite provider-attempt audit
  row, including reported/estimated cost and explicit cache reuse metadata.
- `provider-preflight.schema.json` is the machine-readable zero-spend route report.

The manifest intentionally requires an explicit `deleted` boolean on every scene.
This keeps active/deleted invariants testable without relying on JSON Schema default
values. A draft manifest may have `source: null`, an empty prompt, and no scenes.
Once `generation_frozen` is true, the schema requires a source, prompt, active intro
and outro, one physical b-roll node, and at least three footage nodes. The initial
analysis contract additionally caps footage at eight. The durable manifest does not
cap footage scenes because user-inserted footage is allowed after generation.

Canonical names are: `generation_frozen`; transition `crossfade | cut`; immutable
source bounds `recording_in_s` and `recording_out_s`; mutable nested trim
`trim: {in_s, out_s}`; background `{enabled, active_version, versions}`; and
`render_hash` for both segment and final render records. Runtime code must enforce
unique scene IDs/orders, active-version membership, trim ordering and bounds, b-roll
midpoint placement at initial analysis, and no post-freeze source-boundary mutation.

NOTE(prd): rejected attempts use the physical key
`rejected/{project_id}/{scene_id}/{asset_id}` rather than a rejected directory inside
each project. B2 lifecycle filters support literal prefixes only, so this is required
for one safe `rejected/` seven-day rule. Logical ownership remains in the manifest.

Generated asset versions are immutable. `cached_reuse` records cache resolution in
job metadata only. The asset keeps the original Genblaze manifest reference; a cache
hit never manufactures a provider run or provenance manifest.

Provider preflight separates `availability_status` from `live_checked`. A configured
key or successful authentication is not live model verification. A route may use
`availability_status: unknown` only when authentication and explicit free quota are
confirmed but the provider offers no non-generating liveness endpoint; its route
reason must say that the first free generation performs validation. Never relabel
that state as `available`.
