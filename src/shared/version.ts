/**
 * Contract version: first 12 hex chars of SHA-256 over events.ts, jobs.ts, outbox.ts and
 * signing.ts (concatenated in that order). Sent on every Next -> worker/socket request in
 * the `x-gumdrup-contract` header; a side running a different version refuses the request,
 * and Next keeps the job in the outbox until both sides are deployed with the same version.
 *
 * `shared.test.ts` fails when a contract file changes without this value being updated.
 * Recompute: cd src/shared && cat events.ts jobs.ts outbox.ts signing.ts | shasum -a 256 | cut -c1-12
 */
export const CONTRACT_VERSION = "0d58b9718631";
