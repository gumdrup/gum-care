/**
 * Entry point. One image, two services:
 *   node dist/index.cjs worker     queue worker + schedules + POST /jobs  (port 8080)
 *   node dist/index.cjs realtime   Socket.IO + POST /events               (port 8081)
 */
import { startRealtime } from "./realtime";
import { startWorker } from "./worker";

const mode = process.argv[2] ?? process.env.WORKER_MODE ?? "worker";

async function main(): Promise<void> {
  if (mode !== "worker" && mode !== "realtime") {
    throw new Error(`Unknown mode "${mode}": use "worker" or "realtime".`);
  }
  const stop = mode === "worker" ? await startWorker() : await startRealtime();

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[${mode}] ${signal}: shutting down`);
    const force = setTimeout(() => process.exit(1), 30_000);
    stop()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        console.error(error);
        process.exit(1);
      })
      .finally(() => clearTimeout(force));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error(`[${mode}] failed to start`, error);
  process.exit(1);
});
