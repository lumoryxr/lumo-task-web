import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { API_ROUTES } from "../registry.js";
import { ChatRequestSchema } from "../ai.js";
import * as contracts from "../index.js";

/**
 * Settings → Integrations (the private iCal subscription feed and the .ics
 * calendar import) was removed. Nothing in the API surface should still offer it.
 */
describe("Integrations removed", () => {
  test("no calendar-feed endpoints are registered", () => {
    assert.deepEqual(API_ROUTES.filter((r) => r.path.startsWith("/v1/calendar")), []);
  });

  test("no route uses the query-string feed-token auth mode any more", () => {
    assert.equal(API_ROUTES.some((r) => (r.auth as string) === "feed-token"), false);
  });

  test("the calendar-feed schema is no longer exported", () => {
    assert.equal("CalendarFeedResponseSchema" in contracts, false);
  });

  test("AI chat context no longer carries imported-calendar busy hours", () => {
    const parsed = ChatRequestSchema.parse({ messages: [], context: { calendarBusyHours: 3 } });
    assert.equal("calendarBusyHours" in (parsed.context ?? {}), false);
  });
});
