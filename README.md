# Demoform

Demoform turns a raw product recording and a prompt into a polished demo video,
then lets the user revise individual scenes through timeline comments and immutable
asset versions. Generated media runs through Genblaze, durable project state lives
in Backblaze B2, and FFmpeg performs deterministic server-side assembly.

The full product requirements are supplied separately. Shared API contracts live in
`shared/schema/`; human-only credentials and irreversible storage setup are listed
in `SETUP_REQUIRED.md`.

## Local development

```sh
cp .env.example .env
make install
make dev-fixture
make test
docker compose up -d --build
```

Local development defaults to filesystem-backed storage and `DEMO_MODE=true`.
Provider calls remain blocked by `MAX_EXTERNAL_SPEND_USD=0` until `make
provider-preflight` confirms an executable free route. The development fixture is
never valid for the final seeded judge workspace.

The final B2-backed judge workspace is built with `make seed` after completing
`SETUP_REQUIRED.md`. The builder rejects local storage, development providers,
missing native provenance, missing Object Lock/lifecycle rules, and any seed that
lacks a real cross-provider fallback plus a resolved live comment.

## Deployment

See `deployment/README.md` and `SETUP_REQUIRED.md`. The supported targets are one
Ubuntu 24.04 EC2 host when active credits are sufficient, or an existing Linux NUC
behind a free Cloudflare Tunnel. Neither path requires purchasing a domain.
