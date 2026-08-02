# Deployment

`compose.yaml` runs the browser, API, and durable SQLite worker. Both Python
processes share `/data`; all durable product state is reconstructed from B2.

```sh
cp .env.example .env
chmod 600 .env
docker compose up -d --build
curl --fail http://localhost:8080/healthz
```

Install the systemd units by copying them to `/etc/systemd/system/`, then run
`sudo systemctl daemon-reload && sudo systemctl enable --now demoform.service`.
The repository must live at `/opt/demoform`; change `WorkingDirectory` if it does not.

The optional Quick Tunnel unit provides a random no-domain HTTPS URL. Run
`journalctl -u demoform-cloudflared-quick.service` to obtain it. The URL may change
after restart. Add the exact URL to `PUBLIC_BASE_URL`, `CORS_ORIGINS`, and B2 CORS,
then rebuild. A remotely managed free tunnel is preferred when a stable hostname is
available.

If an existing hostname points at EC2, set `CADDY_SITE_ADDRESS` to that hostname,
set `PUBLIC_BASE_URL=https://<hostname>`, and start with both Compose files:

```sh
docker compose -f compose.yaml -f deployment/compose.ec2.yaml up -d --build
```

Caddy then binds ports 80/443 and obtains HTTPS automatically. Without a hostname,
leave `CADDY_SITE_ADDRESS=:8080` and use Cloudflare Tunnel.

See `SETUP_REQUIRED.md` before touching B2 Object Lock or invoking providers.
The files `b2-cors.template.json` and `b2-lifecycle-native.json` hold the reviewed
bucket rule shapes. Replace the deployed-origin placeholder before applying CORS.
