import { defineApp } from "convex/server";
import { v } from "convex/values";

/**
 * Every setting the backend reads, declared in one place. The values live in
 * the Convex deployment (dashboard or `npx convex env set`), never in the repo.
 * The automation settings are optional at deploy time, so a missing one shows
 * up as a clear, recorded failure in the app instead of a deploy error.
 */
const app = defineApp({
  env: {
    // Clerk's Frontend API URL, used by auth.config.ts to verify sign-in tokens.
    // Required: without it nobody can sign in, so the deploy should say so.
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // Where Convex sends loan events (the n8n webhook's production URL).
    N8N_WEBHOOK_URL: v.optional(v.string()),
    // Signs Convex -> n8n calls. n8n holds the same value to verify them.
    LENDLOOP_WEBHOOK_SECRET: v.optional(v.string()),
    // Verifies n8n -> Convex calls. n8n holds the same value to sign them.
    LENDLOOP_CALLBACK_SECRET: v.optional(v.string()),
  },
});

export default app;
