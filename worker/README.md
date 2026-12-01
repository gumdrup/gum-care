# Gumdrup worker

Background jobs and realtime for gumdrup.com. Runs on the VPS, never on Vercel.

- **worker**: BullMQ queue on a private Redis. Runs the scheduled jobs that used to be Vercel
  schedules (reminders, open-packages, escalate-deliveries, purchase-digest) and on-demand jobs
  Next sends to `POST /jobs`.
- **realtime**: Socket.IO at `rt.gumdrup.com`. Next sends events to `POST /events`; the worker
  publishes on a private Redis channel.

Same image, two commands (`worker`, `realtime`).

## How it connects

```
Next (Vercel) ──signed HTTPS──► worker.gumdrup.com/jobs ──► BullMQ (Redis, private) ──► job code
      │            └─ if unreachable: Mongo `worker_outbox`, drained by the worker every minute
      └──signed HTTPS──► rt.gumdrup.com/events ──► Socket.IO rooms ──► browsers (token from Next)
```

- Redis is only on the Docker network. Vercel never connects to it.
- Requests are HMAC-signed with `WORKER_SHARED_SECRET` (5-minute window) and carry the contract
  version (`src/shared/version.ts`). A worker on a different version answers 409 and Next keeps
  the job in the outbox until both sides are deployed.
- Job ID = order / payment / product ID. A repeated ID within 7 days is ignored, so retries never
  run twice. Scheduled jobs are also safe to repeat (sends are claimed in Mongo first).

## Code layout

- `src/` here: entry point, HTTP endpoints, queue, socket service.
- `../src/shared/`: the contract (job names and payloads, events, rooms, signing, outbox). No
  imports from the rest of the app. Changing it requires updating `CONTRACT_VERSION`
  (`npm test` in `web/` fails until you do).
- The job code itself is the app's own `../src/lib/...`, bundled into `dist/index.cjs` by esbuild.
  Only npm packages stay outside the bundle (listed in this `package.json`). If a job starts using a
  new npm package, add it here too.

## Local development

```bash
cd worker && npm install
redis-server --port 6379            # or: docker run -p 6379:6379 redis:7-alpine
# in web/.env.local: REDIS_URL=redis://localhost:6379, WORKER_SHARED_SECRET=dev-secret,
#                    WORKER_URL=http://localhost:8080, REALTIME_URL=http://localhost:8081
npm run dev:worker                  # :8080
npm run dev:realtime                # :8081
```

Careful: the dev worker runs the real scheduled jobs against whatever `MONGODB_URI` points at
(reminder emails included).

Checks: `npm run typecheck && npm run build` (CI runs both).

## First deploy

1. **Image.** Pushing to `main` runs `.github/workflows/worker-image.yml`, which builds
   `ghcr.io/gumdrup/gum-care-worker:latest` (and `:sha-xxxxxxx`). Run it once by hand from the
   Actions tab for the first image. If the package is private, on the VPS run
   `docker login ghcr.io` with a GitHub token that has `read:packages`.
2. **DNS.** A records for `worker.gumdrup.com` and `rt.gumdrup.com` → VPS IP.
3. **VPS.** Install Docker, then:
   ```bash
   sudo mkdir -p /opt/gumdrup && cd /opt/gumdrup
   # copy worker/deploy/{docker-compose.yml,Caddyfile,env.example} here
   cp env.example .env && nano .env     # fill in every value
   docker compose pull && docker compose up -d
   curl https://worker.gumdrup.com/healthz && curl https://rt.gumdrup.com/healthz
   ```
   Firewall: allow only 22, 80, 443.
4. **Vercel.** Set `WORKER_URL`, `REALTIME_URL`, `WORKER_SHARED_SECRET` (same secret as the VPS)
   and redeploy. `vercel.json` no longer has schedules, so the worker is now the only scheduler.
   **Do step 3 before this one**, or nothing runs the reminders in between.
5. **Uptime monitoring.** Point UptimeRobot / Better Stack at both `/healthz` URLs (they return
   503 if Redis is down).
6. **Auto-deploy (optional).** Add Actions secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` and the
   repo variable `WORKER_AUTODEPLOY=true`; each image build then pulls and restarts on the VPS.

The old `/api/cron/*` routes still work with `CRON_SECRET` as manual triggers.

## Operations

- Logs: `docker compose logs -f worker realtime`
- Restart: `docker compose restart worker`
- Redis data survives restarts (AOF on the `redis-data` volume).
- If the VPS is down: pages still load, new jobs pile up in Mongo `worker_outbox`, and run when
  the worker is back. Realtime screens fall back to their normal loading.
