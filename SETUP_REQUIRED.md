# Demoform human setup checklist

This file contains console actions and credentials that code cannot create safely.
Complete only the sections whose code path is ready. Never paste secrets into Git,
screenshots, issue trackers, or the browser client.

## 1. Cost guard confirmation

- [ ] Copy `.env.example` to `.env` on the deployment host.
- [ ] Leave `MAX_EXTERNAL_SPEND_USD=0` exactly as written.
- [ ] Disable automatic balance reload or auto-recharge in every provider account.
- [ ] Run `make provider-preflight` before any generation. Do not proceed unless
      every selected route says `allow_confirmed_free`.
- [ ] Keep the public browser-session generation cap at 10 or lower.

## 2. Backblaze B2 bucket and credentials

Object Lock is irreversible at the bucket level. Once enabled, Backblaze does not
allow it to be disabled. Governance retention can also prevent deletion until its
retention date. Confirm the exact bucket before clicking the final enable action.

- [ ] Sign in to Backblaze and open **B2 Cloud Storage > Buckets**.
- [ ] Create one private, globally unique bucket named `demoform-media-<suffix>`.
- [ ] Enable **Object Lock** for that exact bucket. Record the bucket name and region.
- [ ] Do not configure bucket-wide default retention. The application applies
      30-day governance retention only to `projects/*/provenance/` and
      `projects/*/manifest_history/` objects.
- [ ] Open the bucket's **Lifecycle Settings**, choose custom rules, and add exactly
      one rule with `fileNamePrefix=rejected/`,
      `daysFromUploadingToHiding=7`, and `daysFromHidingToDeleting=1`.
      Lifecycle processing is daily, not immediate.
- [ ] Do not add a lifecycle rule with an empty prefix. It can affect the whole bucket.
- [ ] Add S3-compatible CORS for the deployed origins. Allow `GET`, `HEAD`, and
      presigned `PUT`; allow request headers `content-type`, `x-amz-*`; expose
      `etag`, `content-length`, and `content-type`. Use `http://localhost:8080` for
      local development and add the final HTTPS origin after deployment. Do not use
      `*` for the deployed origin. The reviewed shape is in
      `deployment/b2-cors.template.json`; replace its hostname placeholder first.
- [ ] Create one bucket-scoped application key. It needs list/read/write object
      access plus read/write file retention and legal-hold metadata. Do not grant
      account-wide bucket deletion.
- [ ] Set `B2_ENDPOINT_URL`, `B2_REGION`, `B2_BUCKET`, `B2_KEY_ID`, and
      `B2_APP_KEY` in the host `.env`.
- [ ] Set `USE_LOCAL_STORAGE=false` on the deployment host. Local object storage is
      permitted only for credential-free development; deployed durable truth is B2.
- [ ] Run `make storage-preflight`. Verify upload, presigned download, manifest
      history retention, and lifecycle inspection against the intended bucket.

NOTE(prd): B2 lifecycle filters match a literal prefix and cannot match
`projects/*/rejected/`. Rejected attempts therefore use
`rejected/{project_id}/{scene_id}/{asset_id}`. This preserves the seven-day behavior
without a dangerous `projects/` rule that would expire accepted assets.
The exact Native API rule payload is `deployment/b2-lifecycle-native.json`.

Backblaze references:

- Object Lock: https://www.backblaze.com/docs/cloud-storage-object-lock
- Lifecycle rules: https://www.backblaze.com/docs/en/cloud-storage-lifecycle-rules
- CORS rules: https://www.backblaze.com/docs/cloud-storage-cross-origin-resource-sharing-rules

## 3. Provider credentials and free-quota evidence

Add only keys for accounts that exist. The preflight command must distinguish a
configured key from authenticated access and confirmed free quota.

- [ ] `OPENAI_API_KEY`: OpenAI chat, TTS, and image integration. Select only when
      the account UI or provider response confirms usable free/test credit.
- [ ] `NVIDIA_API_KEY`: NVIDIA NIM chat and any live NIM TTS/image/video routes.
- [ ] `ELEVENLABS_API_KEY`: free-tier TTS primary. Disable paid overages/auto-reload.
- [ ] `ELEVENLABS_VOICE_NARRATOR_A` through `ELEVENLABS_VOICE_NARRATOR_E`:
      set each to an ElevenLabs voice ID available to this account. These are the five
      editor presets; display names are not valid API voice IDs.
- [ ] `REPLICATE_API_TOKEN`: select only models currently labeled Try for Free and
      confirmed by live preflight. Disable automatic billing.
- [ ] `LUMA_API_KEY`: implement and authenticate, but execute only if free API
      credit is explicitly confirmed. Disable automatic billing.
- [ ] Run `make provider-preflight` and save the JSON report with the submission
      evidence. A key name, model listing, or successful authentication alone is
      not proof of free quota.

The hard guard blocks routes with positive-balance requirements or unknown quota.
If no free route exists for a capability, generation remains queued/blocked with a
clear error; it must never silently spend money or fabricate an attempt.

## 4. Final sample recording

- [ ] Record a real, public-safe 1920x1080 Ripple or Meridian walkthrough.
- [ ] Remove secrets, personal data, notifications, and private URLs from the capture.
- [ ] Place it at `sample/recording.mp4`.
- [ ] Run `make verify-final-sample`; this must reject the development fixture.
- [ ] Run the seed builder only after every generated asset has real Genblaze
      provenance and the required persisted fallback example exists.
- [ ] Run `make seed`. It is intentionally fail-closed: if the real run does not
      produce cross-provider rejected-to-accepted fallback evidence, it exits with
      an error. Do not weaken this check or synthesize an attempt; rerun only after
      confirmed-free primary and fallback routes are genuinely executable.

`sample/dev-fixture.mp4` is generated test material and is forbidden in the final
judge workspace.

## 5. Deployment path A: EC2 when credits are active

AWS credits offset eligible charges but do not cap spend. A budget is an alert, not
a hard shutdown. Do not launch EC2 until the remaining credit and expiration are
verified.

- [ ] Sign in to AWS and open **Billing and Cost Management > Credits**.
- [ ] Confirm credit status is active, remaining balance is positive, expiration is
      after August 3, 2026, and EC2 plus its storage are eligible services.
- [ ] Open **Bills** and **Cost Explorer** and check for existing spend.
- [ ] Create a zero-dollar or lowest-available AWS Budget alert to the owner email.
      Treat it as notification only.
- [ ] If sufficient, launch one Ubuntu 24.04 `t3.medium` in a supported region with
      an encrypted 30GB gp3 volume. Do not reserve capacity or buy a Savings Plan.
- [ ] Security group: allow SSH 22 only from the developers' current IPs; allow 80
      and 443 publicly. Do not expose ports 8000, 5173, or SQLite.
- [ ] Install Docker Engine plus the Compose plugin, copy the repository, create
      root-owned `.env` mode `0600`, and run `docker compose up -d --build`.
- [ ] A domain is optional. Without one, use the Linux NUC Cloudflare route below
      or a Cloudflare Tunnel from EC2. Caddy automatic public TLS requires a hostname.
- [ ] If an existing hostname points to EC2, set `CADDY_SITE_ADDRESS=<hostname>`
      and run `docker compose -f compose.yaml -f deployment/compose.ec2.yaml up -d --build`
      so Caddy binds ports 80/443 and obtains HTTPS automatically.

## 6. Deployment path B: Linux NUC plus free Cloudflare HTTPS

Use this path if AWS credit is absent, insufficient, ineligible, or too close to
expiration. It does not require purchasing a domain.

- [ ] Install Docker Engine plus the Compose plugin on the NUC.
- [ ] Copy the repository and create root-owned `.env` mode `0600`.
- [ ] Run `docker compose up -d --build` and verify `http://localhost:8080/healthz`.
- [ ] Install the current `cloudflared` package from Cloudflare's official repository.
- [ ] For the submission, create a free Cloudflare account and a remotely managed
      tunnel in **Cloudflare One > Networks > Tunnels**. A named tunnel is preferred
      because Quick Tunnel URLs change and have no SLA.
- [ ] If no managed hostname is available, run the no-domain fallback:
      `cloudflared tunnel --url http://localhost:8080`. Copy the generated
      `https://<random>.trycloudflare.com` URL into `PUBLIC_BASE_URL`, rebuild the
      frontend, and restart Compose.
- [ ] Keep the `cloudflared` process supervised with the supplied systemd unit or
      Compose profile. Quick Tunnels are for testing, have a 200 in-flight request
      limit, and provide no uptime guarantee. Demoform uses polling, not SSE.
- [ ] Add the exact HTTPS tunnel origin to B2 CORS and rerun browser upload/playback.

Cloudflare reference:
https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/

## 7. Final external test gates

- [ ] `make provider-preflight`: selected routes authenticated, live, and confirmed free.
- [ ] `make storage-preflight`: intended B2 bucket only; Object Lock and lifecycle visible.
- [ ] `make test`: all credential-free backend/frontend/contracts tests pass.
- [ ] Delete local SQLite, restart, and reopen every seeded project from B2 manifests.
- [ ] Kill the worker during a leased job; restart and verify expired-lease recovery.
- [ ] Open the public URL from a clean browser and complete upload, analysis, review,
      generation, comment regeneration, trims, insert, export, provenance, and watch.
- [ ] Confirm every displayed generated asset opens its real native Genblaze manifest.
- [ ] Confirm one live short TTS regeneration creates a new immutable version and
      rerenders only one segment without positive external spend.
- [ ] Confirm cached seeded jobs say `cache_hit` internally and retain original real
      provenance without claiming a new provider invocation.
