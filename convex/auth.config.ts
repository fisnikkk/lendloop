import { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

/**
 * Convex verifies every request's sign-in token against Clerk. The issuer URL
 * comes from the deployment's settings (see README), not from the repo.
 */
export default {
  providers: [
    {
      domain: env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
