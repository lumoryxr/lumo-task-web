/**
 * `/v1/oauth/*` — the signed-in side of connecting an AI app: the consent page
 * reads and answers a pending authorization, and the account page lists and
 * disconnects connected apps. Bearer-authenticated like the rest of /v1; the
 * logic lives in lib/oauthServer.ts.
 */
import { Hono } from "hono";
import {
  OAuthDecisionBodySchema,
  type OAuthDecisionResponse,
  type OAuthGrantListResponse,
} from "@lumo/contracts";
import type { Variables } from "../env.js";
import { authMiddleware } from "../middleware/auth.js";
import { validate } from "../lib/validate.js";
import { httpError } from "../lib/errors.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { queryOne } from "../db/client.js";
import { apiBaseUrl } from "../lib/appBaseUrl.js";
import { log } from "../lib/logger.js";
import {
  readAuthorizationRequest,
  decideAuthorizationRequest,
  listGrants,
  revokeGrantForUser,
} from "../lib/oauthServer.js";

const app = new Hono<{ Variables: Variables }>();
app.use("/*", authMiddleware);

const decisionLimit = createRateLimiter<{ Variables: Variables }>(20, 60_000, (c) => c.get("userId") as string);

function fail(c: Parameters<typeof httpError>[0], route: string, err: unknown) {
  log("error", { requestId: c.get("requestId"), route, msg: err instanceof Error ? err.message : String(err) });
  return httpError(c, 500, "INTERNAL_ERROR", "Internal server error");
}

app.get("/requests/:id", async (c) => {
  try {
    const request = await readAuthorizationRequest(c.req.param("id"));
    if (!request) return httpError(c, 404, "NOT_FOUND", "This connection request expired or was already answered");
    c.header("Cache-Control", "no-store");
    return c.json(request);
  } catch (err) {
    return fail(c, "GET /v1/oauth/requests/:id", err);
  }
});

app.post("/requests/:id/decision", decisionLimit, validate("json", OAuthDecisionBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  try {
    const user = await queryOne<{ session_version: number }>("SELECT session_version FROM users WHERE id = :id", {
      id: userId,
    });
    if (!user) return httpError(c, 404, "NOT_FOUND", "Not found");
    const result = await decideAuthorizationRequest(
      c.req.param("id"),
      userId,
      Number(user.session_version ?? 0),
      c.req.valid("json"),
      apiBaseUrl(c),
    );
    if (!result.ok) {
      if (result.reason === "access_exceeds_request") {
        return httpError(c, 400, "ACCESS_EXCEEDS_REQUEST", "This app asked for read-only access, so it can't be given more");
      }
      return httpError(c, 404, "NOT_FOUND", "This connection request expired or was already answered");
    }
    const body: OAuthDecisionResponse = { redirectTo: result.redirectTo };
    c.header("Cache-Control", "no-store");
    return c.json(body);
  } catch (err) {
    return fail(c, "POST /v1/oauth/requests/:id/decision", err);
  }
});

app.get("/grants", async (c) => {
  try {
    const body: OAuthGrantListResponse = { grants: await listGrants(c.get("userId") as string) };
    return c.json(body);
  } catch (err) {
    return fail(c, "GET /v1/oauth/grants", err);
  }
});

app.delete("/grants/:id", async (c) => {
  try {
    const ok = await revokeGrantForUser(c.get("userId") as string, c.req.param("id"));
    if (!ok) return httpError(c, 404, "NOT_FOUND", "No such connected app");
    return c.body(null, 204);
  } catch (err) {
    return fail(c, "DELETE /v1/oauth/grants/:id", err);
  }
});

export default app;
