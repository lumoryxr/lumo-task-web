/**
 * UI integration tests — mock API, no real backend required.
 *
 * The app uses HashRouter: all routes live in the hash fragment (e.g. /#/today).
 * localStorage is injected via addInitScript so Zustand hydrates the correct
 * state before the first React render.
 *
 * Coverage:
 *   TC01–TC11  Onboarding wizard (4-step flow, each step's content)
 *   TC12–TC18  Auth pages (login, register, validation)
 *   TC19–TC27  Today page (conviction card, plan, quick-add modal)
 *   TC28–TC34  Matrix page (quadrants, task cards, calendar view)
 *   TC35–TC40  Focus page (timer, controls, empty state)
 *   TC41–TC53  Settings page (all 8 tabs, locale switch, replay)
 *   TC54–TC57  Habits page (auth gate, list, add modal)
 *   TC58–TC61  Stats page (auth gate, sections, stat cards)
 *   TC62–TC65  Countdown page (auth gate, list, add modal)
 *   TC66–TC70  Account & Change-password pages
 *   TC71–TC74  Navigation (sidebar links, routing, 404 redirect)
 *   TC75–TC78  i18n (no raw key leaks across pages + habit modals, en + 中文)
 *   TC79–TC81  Countdown lunar calendar (#43 P2: toggle, picker, card badge)
 *   TC99       Calendar week view column alignment
 */

import { test, expect, type Page, type Request } from "@playwright/test";
import { STRINGS } from "../src/i18n/strings";
import { SITE_LABEL } from "../src/config/app";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function skipOnboarding(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "lumo.app.v1",
      JSON.stringify({
        state: {
          locale: "en",
          accent: "green",
          onboarded: true,
        },
        version: 0,
      })
    );
  });
}

async function skipOnboardingAndSignIn(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "lumo.app.v1",
      JSON.stringify({
        state: {
          locale: "en",
          accent: "green",
          onboarded: true,
        },
        version: 0,
      })
    );
    localStorage.setItem(
      "lumo.auth.v1",
      JSON.stringify({
        state: {
          user: {
            id: "u1",
            email: "alex@stride.studio",
            name: "Alex",
            initials: "AL",
            local: false,
            plan: "free",
            stats: { tasks: 5, pomodoros: 3, syncOK: false },
          },
        },
        version: 0,
      })
    );
    localStorage.setItem("lumo.token", "mock-jwt-token-1234");
    // Seed habits and countdowns (localStorage-based APIs)
    localStorage.setItem(
      "lumo.habits.v1.u1",
      JSON.stringify([
        { id: "h1", title: "Morning exercise", frequency: "daily", color: "green", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "h2", title: "Read 30 minutes", frequency: "daily", color: "cyan", createdAt: "2026-01-01T00:00:00.000Z" },
      ])
    );
    localStorage.setItem(
      "lumo.countdowns.v1.u1",
      JSON.stringify([
        { id: "c1", title: "Product launch", date: "2026-12-01", repeat: "none", color: "green", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "c2", title: "Team offsite", date: "2026-08-15", repeat: "yearly", color: "cyan", createdAt: "2026-01-01T00:00:00.000Z" },
      ])
    );
  });
}

const MOCK_USER = {
  id: "u1",
  username: "alex",
  email: "alex@stride.studio",
  name: "Alex",
  initials: "AL",
  local: false,
  emailVerified: true,
  plan: "free",
  stats: { tasks: 5, pomodoros: 3, syncOK: false },
};

const MOCK_TASKS = [
  {
    id: "t1",
    title: { en: "Write integration tests" },
    quadrant: "Q1",
    today: true,
    completed: false,
    conviction: 0.95,
    pomos_done: 1,
    pomos_total: 2,
    duration: 30,
    assignee_ids: [],
  },
  {
    id: "t2",
    title: { en: "Review pull request" },
    quadrant: "Q2",
    today: true,
    completed: false,
    conviction: 0.7,
    pomos_done: 0,
    pomos_total: 1,
    duration: 15,
    assignee_ids: [],
  },
  {
    id: "t3",
    title: { en: "Update documentation" },
    quadrant: "Q3",
    today: false,
    completed: false,
    conviction: 0.4,
    pomos_done: 0,
    pomos_total: 1,
    duration: 20,
    assignee_ids: [],
  },
  {
    id: "t4",
    title: { en: "Check emails" },
    quadrant: "Q4",
    today: false,
    completed: false,
    conviction: 0.2,
    pomos_done: 0,
    pomos_total: 1,
    duration: 5,
    assignee_ids: [],
  },
];

const MOCK_HABITS = [
  { id: "h1", title: "Morning exercise", frequency: "daily", color: "green", createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "h2", title: "Read 30 minutes", frequency: "daily", color: "cyan", createdAt: "2026-01-01T00:00:00.000Z" },
];

const MOCK_COUNTDOWNS = [
  { id: "c1", title: "Product launch", date: "2026-12-01", repeat: "none", color: "green", createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "c2", title: "Team offsite", date: "2026-08-15", repeat: "yearly", color: "cyan", createdAt: "2026-01-01T00:00:00.000Z" },
  // Lunar anchor 2026-06-15 == 农历五月初一 (#43 P2).
  { id: "c3", title: "Lunar birthday", date: "2026-06-15", repeat: "yearly", color: "amber", calendar: "lunar", createdAt: "2026-01-01T00:00:00.000Z" },
];

const MOCK_COMPLETED = [
  { id: "e1", title: { en: "Write integration tests" }, duration: 30, quadrant: "Q1", completedAt: "2026-06-07T10:00:00.000Z" },
  { id: "e2", title: { en: "Review pull request" }, duration: 15, quadrant: "Q2", completedAt: "2026-06-06T10:00:00.000Z" },
];

/**
 * A task create/update answered the way the real server does: it stores what
 * was sent and returns it (the app checks the answer and flags a save the
 * server didn't keep, so a mock that ignores the body would look like a lost
 * save).
 */
function echoTask(req: Request, stored: Record<string, unknown> = {}) {
  const sent = JSON.parse(req.postData() || "{}") as Record<string, unknown>;
  const id = (sent.id as string | undefined) ?? req.url().match(/\/v1\/tasks\/([^/?]+)/)?.[1] ?? "t99";
  return {
    title: { en: "New task" }, quadrant: "unclassified", today: false, week_focus: false, due: null,
    duration: 0, pomos_done: 0, pomos_total: 0, completed: false, assignee_ids: [],
    ...stored, ...sent, id,
  };
}

/** Minimal mock — empty task list. Used by basic render / auth-gate tests. */
async function mockAPI(page: Page) {
  await page.route("**/v1/**", (route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes("/v1/auth/signin") && method === "POST") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-token", user: MOCK_USER }),
      });
    }
    if (url.includes("/v1/tasks")) {
      // GET list is the paginated envelope; a create/update echoes what was
      // stored, like the real server; anything else keeps its empty stub.
      const body = method === "GET"
        ? { items: [], nextCursor: null }
        : method === "POST" || method === "PATCH" ? echoTask(route.request()) : [];
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    }
    if (url.includes("/v1/people")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], nextCursor: null }),
      });
    }
    if (url.includes("/v1/countdowns")) {
      // GET list is the paginated envelope (#439); other methods keep an empty stub
      // so countdownApi.list()'s res.items.map never hits the {} catch-all.
      const body = method === "GET" ? { items: [], nextCursor: null } : {};
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    }
    if (url.includes("/v1/settings")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ locale: "en", accent: "green" }),
      });
    }
    if (url.includes("/v1/completed")) {
      // ?date= → array (per-day, bounded); no-date → paginated { items, nextCursor }.
      const body = url.includes("date=") ? [] : { items: [], nextCursor: null };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    }
    if (url.includes("/v1/user")) {
      // GET /v1/user returns the profile object DIRECTLY (api.getUser →
      // req<User>), not wrapped in { user }. AccountPage now calls refreshUser()
      // on mount, so a wrapped shape would blank out name/email/initials.
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_USER),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });
}

/** Full mock with realistic tasks, habits, countdowns, and auth responses. */
async function mockAPIWithData(page: Page) {
  // Stateful projects store (#211) for the create → detail → edit flow.
  const projects: any[] = [];
  await page.route("**/v1/**", (route) => {
    const url = route.request().url();
    const method = route.request().method();

    // Projects (#211) — stateful: POST appends, PATCH/DELETE mutate, GET lists.
    if (url.includes("/v1/projects")) {
      if (method === "POST") {
        const body = JSON.parse(route.request().postData() || "{}");
        const prj = {
          id: body.id || `prj_${projects.length + 1}`,
          name: body.name,
          category: body.category ?? null,
          color: body.color ?? "green",
          emoji: body.emoji ?? null,
          goals: body.goals ?? [],
          content: body.content ?? null,
          status: body.status ?? "active",
          createdAt: "2026-06-30T00:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z",
        };
        projects.push(prj);
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(prj) });
      }
      if (method === "PATCH") {
        const id = url.split("/v1/projects/")[1];
        const body = JSON.parse(route.request().postData() || "{}");
        const prj = projects.find((x) => x.id === id);
        if (prj) Object.assign(prj, body);
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(prj ?? {}) });
      }
      if (method === "DELETE") {
        const id = url.split("/v1/projects/")[1];
        const idx = projects.findIndex((x) => x.id === id);
        if (idx >= 0) projects.splice(idx, 1);
        return route.fulfill({ status: 204, body: "" });
      }
      // GET → keyset-paginated envelope { items, nextCursor } (single page here).
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: projects, nextCursor: null }) });
    }

    // Auth
    // Change password verifies the current password server-side: a sentinel
    // "wrong-password" → 400 WRONG_PASSWORD, anything else → 200. This lets the
    // e2e prove the page actually gates on the backend's answer (regression
    // guard for the old mock that "succeeded" on any input).
    if (method === "POST" && url.includes("/v1/auth/change-password")) {
      const body = JSON.parse(route.request().postData() || "{}");
      if (body.current_password === "wrong-password") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "WRONG_PASSWORD", message: "Current password is incorrect" },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    }
    if (method === "POST" && url.includes("/v1/auth/signin")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-token", user: MOCK_USER }),
      });
    }
    if (method === "POST" && url.includes("/v1/auth/register")) {
      // Username-first register returns the one-time recovery code, which the
      // RegisterPage surfaces via the RecoveryCodeCard gate before routing on.
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-token", recoveryCode: "MOCK-RECOVERY-CODE-1234", user: MOCK_USER }),
      });
    }

    // Tasks — complete must be checked before generic /v1/tasks POST
    if (method === "POST" && url.match(/\/v1\/tasks\/[^/]+\/complete/)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: "t1", completed: true }),
      });
    }
    if (method === "POST" && url.includes("/v1/tasks")) {
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(echoTask(route.request())) });
    }
    if (method === "PATCH" && url.match(/\/v1\/tasks\/[^/?]+$/)) {
      const stored = MOCK_TASKS.find((t) => url.endsWith(`/v1/tasks/${t.id}`)) ?? {};
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(echoTask(route.request(), stored)) });
    }
    if (url.includes("/v1/completed")) {
      // ?date= → array (per-day, bounded); no-date → paginated { items, nextCursor }.
      const body = url.includes("date=") ? MOCK_COMPLETED : { items: MOCK_COMPLETED, nextCursor: null };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    }
    if (url.includes("/v1/tasks")) {
      // GET /v1/tasks is keyset-paginated: { items, nextCursor } (ADR-0001).
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: MOCK_TASKS, nextCursor: null }),
      });
    }

    // People
    if (url.includes("/v1/people")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], nextCursor: null }),
      });
    }

    // Habits
    if (method === "POST" && url.includes("/v1/habits/migrate")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, migrated: 2 }),
      });
    }
    if (url.includes("/v1/habits/logs")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    }
    if (url.includes("/v1/habits")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: MOCK_HABITS, nextCursor: null }),
      });
    }

    // Countdowns
    if (method === "POST" && url.includes("/v1/countdowns/migrate")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, migrated: 2 }),
      });
    }
    if (method === "POST" && url.includes("/v1/countdowns")) {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "c99",
          userId: "u1",
          title: "New countdown",
          date: "2026-12-31",
          repeat: "none",
        }),
      });
    }
    if (url.includes("/v1/countdowns")) {
      // GET → keyset-paginated envelope { items, nextCursor } (#439; single page here).
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: MOCK_COUNTDOWNS, nextCursor: null }),
      });
    }

    // Settings / user / focus
    if (url.includes("/v1/settings")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ locale: "en", accent: "green" }),
      });
    }
    if (url.includes("/v1/user")) {
      // GET /v1/user returns the profile object DIRECTLY (api.getUser →
      // req<User>), not wrapped in { user }. AccountPage now calls refreshUser()
      // on mount, so a wrapped shape would blank out name/email/initials.
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_USER),
      });
    }
    if (method === "POST" && url.includes("/v1/focus")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ entry_id: "f1" }),
      });
    }

    // AI apps connected over MCP (Account → Connected AI apps)
    if (url.includes("/v1/oauth/grants")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ grants: [] }),
      });
    }

    // Catch-all for any other endpoints (health, etc)
    if (url.includes("/health")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// TC01–TC11  Onboarding wizard
// ─────────────────────────────────────────────────────────────────────────────

test("TC01 – Onboarding: complete full 4-step flow → lands on login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/#\/onboarding/);

  await expect(page.getByText("1 / 4")).toBeVisible();
  await page.locator("footer .btn-primary").click();

  for (let step = 2; step <= 3; step++) {
    await expect(page.getByText(`${step} / 4`)).toBeVisible();
    await page.locator("footer .btn-primary").click();
  }

  await expect(page.getByText("4 / 4")).toBeVisible();
  await page.locator("footer .btn-primary").click();

  await expect(page).toHaveURL(/login/);
});

test("TC02 – Onboarding: skip button exits to login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/#\/onboarding/);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page).toHaveURL(/login/);
});

test("TC03 – Onboarding: step 1 shows 'Welcome to Lumo' and primary CTA", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Welcome to Lumo")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("button", { name: /let's set it up/i })).toBeVisible();
});

test("TC04 – Onboarding: step 2 shows language selection (English / 中文)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await expect(page.locator("text=Language").first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/english/i)).toBeVisible();
  await expect(page.getByText("中文")).toBeVisible();
});

test("TC05 – Onboarding: step 3 shows accent color picker", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await page.getByRole("button", { name: /continue/i }).click();
  await expect(page.getByText("Pick an accent")).toBeVisible({ timeout: 10_000 });
});

test("TC06 – Onboarding: no density step — accent goes straight to the finish", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await page.getByRole("button", { name: /continue/i }).click();
  await expect(page.getByText("Pick an accent")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /continue/i }).click();
  await expect(page.getByText("All set")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Density")).toHaveCount(0);
  await expect(page.getByText("Compact")).toHaveCount(0);
});

test("TC07 – Onboarding: step 4 shows 'All set' and 'Open the matrix' CTA", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await page.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /continue/i }).click();
  await expect(page.getByText("All set")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /open the matrix/i })).toBeVisible();
});

test("TC08 – Onboarding: back button returns to previous step", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await expect(page.locator("text=Language").first()).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /back/i }).click();
  await expect(page.getByText("Welcome to Lumo")).toBeVisible({ timeout: 10_000 });
});

test("TC09 – Onboarding: selecting 中文 does not break navigation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await expect(page.locator("text=Language").first()).toBeVisible({ timeout: 10_000 });
  await page.getByText("中文").click();
  // After selecting 中文, button label switches to Chinese ("继续") — use class selector
  await page.locator("footer .btn-primary").click();
  await expect(page.getByText("Pick an accent").or(page.getByText("选一种强调色")).first()).toBeVisible({ timeout: 8_000 });
});

test("TC11 – Onboarding: step counter advances correctly 1→2→3", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("1 / 4")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /let's set it up/i }).click();
  await expect(page.getByText("2 / 4")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /continue/i }).click();
  await expect(page.getByText("3 / 4")).toBeVisible({ timeout: 10_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC12–TC18  Auth pages
// ─────────────────────────────────────────────────────────────────────────────

test("TC12 – Login: username, password, submit visible; Google/Apple removed (#15)", async ({ page }) => {
  await skipOnboarding(page);
  await page.goto("/#/login");
  await expect(page.locator('input[autocomplete="username"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  const submitBtn = page.locator('button[type="submit"]');
  await expect(submitBtn).toBeVisible();
  await expect(submitBtn).toBeEnabled();
  // Google/Apple stubs were removed (#15); GitHub is the only provider and is
  // env-gated (hidden unless the backend has GitHub credentials configured).
  await expect(page.getByText(/continue with google/i)).toHaveCount(0);
  await expect(page.getByText(/continue with apple/i)).toHaveCount(0);
});

test("TC13 – Login: 'Create account' navigates to /register", async ({ page }) => {
  await skipOnboarding(page);
  await page.goto("/#/login");
  const toRegisterBtn = page
    .locator('button[type="button"]')
    .filter({ hasText: /create account/i })
    .first();
  await toRegisterBtn.click();
  await expect(page).toHaveURL(/register/);
});

test("TC14 – Register: username, two password fields, and submit present", async ({ page }) => {
  await skipOnboarding(page);
  await page.goto("/#/register");
  await expect(page.locator('input[autocomplete="username"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(2);
  await expect(page.locator('button[type="submit"]')).toBeVisible();
});

test("TC15 – Register: mismatched passwords shows validation error", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPIWithData(page);
  await page.goto("/#/register");
  await page.locator('input[autocomplete="username"]').fill("testuser");
  await page.locator('input[type="password"]').first().fill("Password!123");
  await page.locator('input[type="password"]').nth(1).fill("Different!456");
  await page.locator('button[type="submit"]').click();
  await expect(
    page.getByText(/passwords don't match|do not match|mismatch/i).first()
  ).toBeVisible({ timeout: 10_000 });
});

test("TC16 – Register: successful mock submit → recovery-code gate → app shell", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPIWithData(page);
  await page.goto("/#/register");
  await page.locator('input[autocomplete="username"]').fill("newuser");
  await page.locator('input[type="password"]').first().fill("NewPass!123");
  await page.locator('input[type="password"]').nth(1).fill("NewPass!123");
  const tos = page.locator('input[type="checkbox"]');
  if (await tos.count() > 0) await tos.first().check();
  await page.locator('button[type="submit"]').click();

  // Post-register: the one-time recovery-code gate is shown before routing on.
  await expect(page.getByTestId("recovery-code")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "I've saved my recovery code" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/#\/today/, { timeout: 10_000 });
});

test("TC17 – Login: successful mock submit navigates to Today", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPIWithData(page);
  await page.goto("/#/login");
  await page.locator('input[autocomplete="username"]').fill("alex");
  await page.locator('input[type="password"]').fill("Password!123");
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/#\/(today|matrix)/, { timeout: 10_000 });
});

test("TC18 – Login is mandatory: no 'continue without an account' escape hatch", async ({ page }) => {
  await skipOnboarding(page);
  await page.goto("/#/login");
  // The escape hatch was removed (#14) — login is required to use the app.
  await expect(page.getByText(/continue without/i)).toHaveCount(0);
  // A protected route bounces a signed-out (but onboarded) visitor to /login.
  await page.goto("/#/today");
  await expect(page).toHaveURL(/#\/login/, { timeout: 8_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC19–TC27  Today page
// ─────────────────────────────────────────────────────────────────────────────

test("TC19 – Today: empty state shows 'Nothing planned yet' and Matrix CTA", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/today");
  await expect(page.getByText("Nothing planned yet")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("button", { name: /open matrix/i })).toBeVisible();
});

test("TC20 – Today: sidebar brand 'Lumo' is visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/today");
  await expect(page.getByText("Lumo").first()).toBeVisible({ timeout: 8_000 });
});

test("TC21 – Today: 'Recommended' conviction card shows Q1+today task", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await expect(page.getByText("Recommended").first()).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Write integration tests").first()).toBeVisible({ timeout: 10_000 });
});

test("TC22 – Today: 'Today's plan' section heading is visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await expect(page.getByText("Today's plan")).toBeVisible({ timeout: 12_000 });
});

test("TC23 – Today: 'Start focus' button is present on conviction card", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await expect(page.getByRole("button", { name: /start focus/i }).first()).toBeVisible({
    timeout: 12_000,
  });
});

test("TC24 – Today: Quick Add modal opens from the Today page", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await page.getByRole("button", { name: /new task/i }).first().click();
  await expect(page.getByPlaceholder(/what needs doing/i)).toBeVisible({ timeout: 10_000 });
});

test("TC25 – Today: Quick Add Cancel button closes the modal", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await page.getByRole("button", { name: /new task/i }).first().click();
  await expect(page.getByPlaceholder(/what needs doing/i)).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /cancel/i }).click();
  await expect(page.getByPlaceholder(/what needs doing/i)).not.toBeVisible({ timeout: 10_000 });
});

test("TC26 – Today: Quick Add Create submits and closes modal", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await page.getByRole("button", { name: /new task/i }).first().click();
  await page.getByPlaceholder(/what needs doing/i).fill("Brand new test task");
  await page.getByRole("button", { name: /^create$/i }).click();
  await expect(page.getByPlaceholder(/what needs doing/i)).not.toBeVisible({ timeout: 10_000 });
});

test("TC27 – Today: Today nav item is highlighted in sidebar", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/today");
  await expect(page.locator(".nav-item").filter({ hasText: /today/i }).first()).toBeVisible({
    timeout: 8_000,
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC28–TC34  Matrix page
// ─────────────────────────────────────────────────────────────────────────────

test("TC28 – Matrix: all four Eisenhower quadrant headers visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(page.getByText("Do first")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("Schedule")).toBeVisible();
  await expect(page.getByText("Delegate")).toBeVisible();
  await expect(page.getByText("Drop")).toBeVisible();
});

test("TC29 – Matrix: Q1 task card renders in the correct quadrant", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(page.getByText("Do first")).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Write integration tests")).toBeVisible({ timeout: 10_000 });
});

test("TC30 – Matrix: tasks in Q2, Q3, Q4 also render", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(page.getByText("Do first")).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Review pull request")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Update documentation")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Check emails")).toBeVisible({ timeout: 10_000 });
});

test("TC31 – Matrix: calendar view toggle shows week-day columns", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(page.getByText("Do first")).toBeVisible({ timeout: 8_000 });
  const calBtn = page.getByRole("button", { name: /calendar/i });
  if (await calBtn.isVisible({ timeout: 8_000 }).catch(() => false)) {
    await calBtn.click();
    await expect(
      page.getByText(/sun|mon|tue|wed|thu|fri|sat/i).first()
    ).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /matrix/i }).click();
    await expect(page.getByText("Do first")).toBeVisible({ timeout: 10_000 });
  }
});

test("TC32 – Matrix: the toolbar has New task and the view toggle, no AI classify button", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(page.getByText("Do first")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("button", { name: "New task" }).first()).toBeVisible();
  await expect(page.getByText(/ai classify/i)).toHaveCount(0);
});

test("TC33 – Matrix: page title 'Matrix' visible in topbar", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(page.getByText("Matrix").first()).toBeVisible({ timeout: 8_000 });
});

test("TC34 – Matrix: Eisenhower subtitle is present", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  await expect(
    page.getByText(/eisenhower|urgent.*important|important.*urgent/i).first()
  ).toBeVisible({ timeout: 8_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC35–TC40  Focus — a full-screen overlay opened from a task (not a page)
// ─────────────────────────────────────────────────────────────────────────────

test("TC35 – Focus: not a page any more — no sidebar entry, /focus lands on Today", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/focus");
  await expect(page).toHaveURL(/#\/today/);
  await expect(page.getByRole("link", { name: /^Focus$/i })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Focus" })).toHaveCount(0);
});

/** Open the focus overlay on a task by going through Today → Start focus. */
async function navigateToFocusWithTask(page: Page) {
  await page.goto("/#/today");
  await page.getByRole("button", { name: /start focus/i }).first().click();
  await expect(page.getByRole("dialog", { name: "Focus" })).toBeVisible({ timeout: 8_000 });
}

test("TC36 – Focus: timer renders in MM:SS format", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await navigateToFocusWithTask(page);
  await expect(page.getByText(/\d{1,2}:\d{2}/).first()).toBeVisible({ timeout: 8_000 });
});

test("TC37 – Focus: 'Do not disturb' label is visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await navigateToFocusWithTask(page);
  await expect(page.getByText("Do not disturb")).toBeVisible({ timeout: 12_000 });
});

test("TC38 – Focus: 'Mark complete' button present when a task is active", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await navigateToFocusWithTask(page);
  await expect(page.getByRole("button", { name: /mark complete/i })).toBeVisible({ timeout: 8_000 });
});

test("TC39 – Focus: pause or resume button visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await navigateToFocusWithTask(page);
  await expect(page.getByRole("button", { name: /pause|resume/i })).toBeVisible({ timeout: 8_000 });
});

test("TC40 – Focus: covers the app, locks it, and only Exit leaves", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await navigateToFocusWithTask(page);
  const overlay = page.getByRole("dialog", { name: "Focus" });
  // Full-window cover.
  const box = await overlay.boundingBox();
  const vp = page.viewportSize();
  expect(box?.width).toBe(vp?.width);
  expect(box?.height).toBe(vp?.height);
  // The app behind is inert: the sidebar can't be clicked and Esc doesn't close.
  expect(await page.locator("#root").getAttribute("inert")).not.toBeNull();
  await page.keyboard.press("Escape");
  await expect(overlay).toBeVisible();
  // Exit asks first once the timer has run, then returns to the app.
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Exit" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
  await expect(overlay).toHaveCount(0);
  expect(await page.locator("#root").getAttribute("inert")).toBeNull();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC41–TC53  Settings page — all tabs
// ─────────────────────────────────────────────────────────────────────────────

test("TC41 – Settings: General tab shows accent and language", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("English").first()).toBeVisible();
  await expect(page.getByText("中文").first()).toBeVisible();
});

test("TC42 – Settings: Density and Reduced motion are gone", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  await expect(page.getByText("English").first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("Density")).toHaveCount(0);
  await expect(page.getByText("Comfortable")).toHaveCount(0);
  await expect(page.getByText(/reduced motion/i)).toHaveCount(0);
});

test("TC43 – Settings: General tab shows English / 中文 language options", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  // Language lives on the General tab now (consolidated with Appearance).
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText(/english/i)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("中文")).toBeVisible();
});

test("TC44 – Settings: switching to 中文 locale updates visible text", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  await page.getByText("中文").click();
  await expect(page.getByText("中文")).toBeVisible({ timeout: 8_000 });
  // Restore English for subsequent tests
  await page.getByText(/english/i).click();
});

test("TC45 – Settings: Members tab shows 'Add member' button", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  await page.getByRole("button", { name: /members/i }).click();
  await expect(page.getByRole("button", { name: /add member/i })).toBeVisible({ timeout: 10_000 });
});

test("TC46 – Settings: Members tab empty state hint is visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 12_000 });
  await page.getByRole("button", { name: /members/i }).click();
  await expect(
    page.getByText(/no members|add teammates/i)
      .or(page.getByRole("button", { name: /add member/i }))
      .first()
  ).toBeVisible({ timeout: 8_000 });
});

test("TC47 – Settings: AI tab shows provider / model controls", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  const aiTab = page.getByRole("button", { name: /^AI$/i });
  if (await aiTab.isVisible({ timeout: 8_000 }).catch(() => false)) {
    await aiTab.click();
    await expect(
      page.getByText(/openai|provider|model|api/i).first()
    ).toBeVisible({ timeout: 10_000 });
  }
});

test("TC48 – Settings: Data & Sync tab is hidden on the web build", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  // Data & Sync (storage location + cloud sync) is a desktop-only concern, so the
  // whole tab is hidden on web — neither the tab nor its storage panel renders.
  await expect(page.getByRole("button", { name: /data & sync/i })).toHaveCount(0);
});

// NOTE: Data & Sync is desktop-only (#112): the whole tab (storage location +
// cloud sync) is hidden on the web build (TC48), so there is no web storage/sync
// test here; desktop coverage lives in electron.spec.ts. The old "Data" tab
// (Reset demo data / Replay onboarding) was removed in #111.

test("TC53 – Settings: Pet tab shows pet management controls", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  const petTab = page.getByRole("button", { name: /^pet$/i });
  if (await petTab.isVisible({ timeout: 8_000 }).catch(() => false)) {
    await petTab.click();
    await expect(
      page.getByText(/pet|dog|species|visible/i).first()
    ).toBeVisible({ timeout: 10_000 });
  }
});

test("TC96 – Settings: About shows the app version, the commit it was built from, and when", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  // The About tab also lists the caller's feedback; the catch-all mock has no list.
  await page.route("**/v1/feedback", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ feedback: [], isAdmin: false }) }),
  );
  await page.goto("/#/settings");
  await page.getByRole("button", { name: /^about/i }).first().click();
  // The dev server bakes in the nearest vX.Y.Z tag (or "Development build"
  // without one) and the commit, so this reads like the real thing.
  await expect(page.getByTestId("app-version")).toHaveText(/^(v\d+\.\d+\.\d+( \+\d+)?|Development build)$/, { timeout: 8_000 });
  await expect(page.getByRole("link", { name: /^[0-9a-f]{7}$/ })).toHaveAttribute("href", /github\.com\/lumoryxr\/lumo-task-web\/commit\/[0-9a-f]{40}$/);
  await expect(page.getByTestId("app-build-time")).not.toHaveText("");
  await expect(page.getByRole("button", { name: /copy version info/i })).toBeVisible();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC97  Project weekly brief (项目周报) — exported as an image
// ─────────────────────────────────────────────────────────────────────────────

/** A local calendar day `offset` days from today, YYYY-MM-DD (browser and runner share a TZ). */
function dayFromToday(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A launch project mid-flight: stages, goals, notes this week, risks, closed work. */
async function mockBriefProject(page: Page) {
  await mockAPIWithData(page);
  const today = dayFromToday(0);
  const monday = (() => { const d = new Date(); return dayFromToday(-((d.getDay() + 6) % 7)); })();
  const base = {
    ...MOCK_TASKS[0], desc: null, week_focus: false, due: null, next_step: null, reason: null, ai_suggest: null,
    not_now: [], recurrence: "none", subtasks: [], tags: [], scheduled_start: null, progress: 0, progress_log: [],
    stage_id: null, project_id: "prj_b", section_id: null, completed: false, today: false,
    success_rate: null, risk_level: null, value_amount: null, value_currency: null, assignee_ids: [],
    created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  };
  const note = (id: string, date: string, text: string) => ({ id, date, text, created_at: `${date}T09:00:00.000Z` });
  const tasks = [
    { ...base, id: "b1", title: { en: "Payments integration", zh: "支付接入" }, stage_id: "st_build", assignee_ids: ["per_mia"], section_id: "sec_core",
      progress: 70, success_rate: 85, value_amount: 250000, value_currency: "USD",
      progress_log: [note("n1", today, "Sandbox checkout passes end to end; live keys requested from the bank.")] },
    { ...base, id: "b2", title: { en: "Data migration", zh: "数据迁移" }, stage_id: "st_build", assignee_ids: ["per_leo"], section_id: "sec_core",
      due: dayFromToday(-3), risk_level: "high", success_rate: 45,
      progress_log: [note("n2", monday, "Blocked on the legacy export; vendor fix promised for Friday.")] },
    { ...base, id: "b3", title: { en: "Beta onboarding flow", zh: "Beta 引导流程" }, stage_id: "st_test", assignee_ids: ["per_mia"],
      due: dayFromToday(2), success_rate: 80, value_amount: 40000, value_currency: "USD",
      progress_log: [note("n3", today, "Usability round 2 done: completion up from 61% to 84%.")] },
    { ...base, id: "b4", title: { en: "Pricing page", zh: "定价页" }, stage_id: "st_plan", due: dayFromToday(5) },
    { ...base, id: "b5", title: { en: "Security review", zh: "安全评审" }, stage_id: "st_test", risk_level: "medium", success_rate: 70 },
  ];
  const project = {
    id: "prj_b", name: "Atlas launch", category: "Product", color: "green", emoji: "🚀", content: null,
    goals: [
      { text: "1,000 beta sign-ups", done: false, target: 1000, current: 620, confidence: "on_track" },
      { text: "Ship v1 by Dec 31", done: false, confidence: "at_risk" },
    ],
    status: "active", pinned: false, sections: [{ id: "sec_core", name: "Core platform" }],
    stages: [{ id: "st_plan", name: "Plan" }, { id: "st_build", name: "Build" }, { id: "st_test", name: "Test" }, { id: "st_ship", name: "Ship" }],
    createdAt: "2026-06-30T00:00:00.000Z", updatedAt: "2026-06-30T00:00:00.000Z",
  };
  const closed = (id: string, en: string, zh: string, day: string) => ({
    id, task_id: id, title: { en, zh }, duration: 30, completedAt: `${day}T15:00:00.000Z`, project_id: "prj_b",
  });
  const completed = [
    closed("c1", "Design system tokens", "设计系统 Token", today),
    closed("c2", "API rate limiting", "API 限流", monday),
    closed("c3", "Kick-off workshop", "启动会", dayFromToday(-20)),
  ];
  // The closed task in full: who did it and its checklist.
  const closedTask = {
    ...base, id: "c1", title: { en: "Design system tokens", zh: "设计系统 Token" }, completed: true, assignee_ids: ["per_mia"],
    subtasks: [
      { id: "st1", title: "Colour audit", completed: true },
      { id: "st2", title: "Dark-mode pass", completed: true, assignee_id: "per_leo" },
      { id: "st3", title: "Docs page", completed: false },
    ],
  };
  const people = [
    { id: "per_mia", name: "Mia Chen", initials: "MC", color: "cyan" },
    { id: "per_leo", name: "Leo Park", initials: "LP", color: "amber" },
  ];
  await page.route("**/v1/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() !== "GET") return route.fallback();
    if (url.pathname.endsWith("/v1/tasks")) return json({ items: tasks, nextCursor: null });
    if (url.pathname.endsWith("/v1/tasks/c1")) return json(closedTask);
    if (/\/v1\/tasks\/c\d+$/.test(url.pathname)) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_FOUND", message: "gone" } }) });
    if (url.pathname.endsWith("/v1/projects")) return json({ items: [project], nextCursor: null });
    if (url.pathname.endsWith("/v1/projects/prj_b")) return json(project);
    if (url.pathname.endsWith("/v1/people")) return json({ items: people, nextCursor: null });
    if (url.pathname.endsWith("/v1/completed")) return json(url.searchParams.has("date") ? [] : { items: completed, nextCursor: null });
    return route.fallback();
  });
}

test("TC97 – a project exports this week's brief as a window-wide image, at least 3,240 px: summary, tasks, done, people", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockBriefProject(page);
  await page.goto("/#/projects/prj_b");
  await page.getByRole("button", { name: "Weekly brief" }).click({ timeout: 10_000 });

  const poster = page.getByTestId("project-brief-poster");
  await expect(poster.getByText("Atlas launch")).toBeVisible();
  // An overdue high-risk task puts the project off track, and the summary says why.
  await expect(poster.getByText("Off track")).toBeVisible();
  await expect(poster.getByText("2 tasks closed this week, 38% complete overall, 1 item needs attention.")).toBeVisible();
  // As wide as the window (1280 px less the dialog's 32 px gutters).
  expect((await poster.boundingBox())?.width).toBe(1248);
  // Sections are numbered 1–4; team goals and stage counts are not in the image.
  await expect(poster.getByRole("region")).toHaveCount(4);
  await expect(poster.getByRole("region", { name: "Team goals" })).toHaveCount(0);
  await expect(poster.getByRole("region", { name: "Tasks by stage" })).toHaveCount(0);

  // 1. Summary: numbers, charts, and what needs attention (why, and who).
  const summary = poster.getByRole("region", { name: "Summary" });
  await expect(summary.getByTestId("brief-daily-bar")).toHaveCount(7);
  await expect(summary).toContainText("Data migration");
  await expect(summary).toContainText("3d overdue");
  await expect(summary).toContainText("Leo Park");
  // 2. Open tasks by group, each with its latest note.
  const current = poster.getByRole("region", { name: "Current tasks" });
  await expect(current).toContainText("Core platform");
  await expect(current).toContainText("Ungrouped");
  await expect(current).toContainText("Sandbox checkout passes end to end");
  // …and, on the right, where each sits in the flow and how far along it is.
  const paymentsStatus = current.locator("li", { hasText: "Payments integration" }).getByTestId("brief-task-status");
  await expect(paymentsStatus).toContainText("Build");
  await expect(paymentsStatus).toContainText("2/4");
  await expect(paymentsStatus).toContainText("70%");
  // 3. Closed this week, with the subtasks of each.
  const done = poster.getByRole("region", { name: "Completed this week" });
  await expect(done).toContainText("Design system tokens");
  await expect(done).toContainText("Subtasks 2/3");
  await expect(done).toContainText("Dark-mode pass");
  await expect(done).not.toContainText("Kick-off workshop");
  // 4. Work per person and what is planned next.
  const people = poster.getByRole("region", { name: "People & workload" });
  await expect(people.getByTestId("brief-person").first()).toContainText("Mia Chen");
  await expect(people.getByTestId("brief-people-total")).toBeVisible();

  // Export downloads a PNG of the poster alone, at the screen's density or
  // sharper — at least 3,240 px wide (1248 px × 2.6 on this 1× screen).
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export image" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^atlas-launch-brief-\d{4}-\d{2}-\d{2}\.png$/);
  const png = await (await import("node:fs/promises")).readFile(await download.path());
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  const box = (await poster.boundingBox())!;
  const scale = Math.ceil((3240 / box.width) * 100) / 100;
  expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(3240);
  expect(Math.abs(png.readUInt32BE(16) - box.width * scale)).toBeLessThanOrEqual(1);
  expect(Math.abs(png.readUInt32BE(20) - box.height * scale)).toBeLessThanOrEqual(1);
  await expect(page.getByText("Brief saved as an image")).toBeVisible();

  await page.getByRole("button", { name: "Close" }).first().click();
  await expect(poster).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// TC54–TC57  Habits page
// ─────────────────────────────────────────────────────────────────────────────

test("TC54 – Habits: shows sign-in CTA when not authenticated", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPI(page);
  await page.goto("/#/habits");
  await expect(
    page.getByRole("button", { name: /sign in/i })
  ).toBeVisible({ timeout: 8_000 });
});

test("TC55 – Habits: heading and habit list render when signed in", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/habits");
  await expect(page.getByText("Habits").first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("Morning exercise")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Read 30 minutes")).toBeVisible({ timeout: 10_000 });
});

test("TC56 – Habits: 'Add' button opens habit creation modal", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/habits");
  await expect(page.getByText("Habits").first()).toBeVisible({ timeout: 8_000 });
  await page.getByRole("button", { name: /new habit/i }).first().click();
  await expect(page.locator('[role="dialog"] input').first()).toBeVisible({ timeout: 10_000 });
  const closeBtn = page.getByRole("button", { name: /close/i });
  if (await closeBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await closeBtn.click();
  } else {
    await page.keyboard.press("Escape");
  }
});

test("TC57 – Habits: today overview, a 7-day strip and a Check in button on each card", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/habits");
  await expect(page.getByText("Morning exercise")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("region", { name: "Today at a glance" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Last 7 days" }).first().getByRole("listitem")).toHaveCount(7);
  await expect(page.getByRole("button", { name: "Check in" }).first()).toBeVisible({ timeout: 10_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC58–TC61  Stats page
// ─────────────────────────────────────────────────────────────────────────────

test("TC58 – Stats: shows sign-in CTA when not authenticated", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPI(page);
  await page.goto("/#/stats");
  await expect(
    page.getByRole("button", { name: /sign in/i })
  ).toBeVisible({ timeout: 8_000 });
});

test("TC59 – Stats: dashboard renders with a range picker and the daily chart", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/stats");
  await expect(page.getByRole("radio", { name: "30 days" })).toHaveAttribute("aria-checked", "true", { timeout: 8_000 });
  await expect(page.getByRole("heading", { name: "Daily output" })).toBeVisible();
  await page.getByRole("radio", { name: "90 days" }).click();
  await expect(page.getByRole("radio", { name: "90 days" })).toHaveAttribute("aria-checked", "true");
});

test("TC60 – Stats: 'All time' section renders", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/stats");
  await expect(page.getByText(/all time/i)).toBeVisible({ timeout: 8_000 });
});

test("TC61 – Stats: Tasks, Focus, and Streak stat cards are visible", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/stats");
  await expect(page.getByRole("group", { name: "Tasks completed" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("group", { name: "Focus time" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Current streak" })).toBeVisible();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC62–TC65  Countdown page
// ─────────────────────────────────────────────────────────────────────────────

test("TC62 – Countdown: shows sign-in CTA when not authenticated", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPI(page);
  await page.goto("/#/countdown");
  await expect(
    page.getByRole("button", { name: /sign in/i })
  ).toBeVisible({ timeout: 8_000 });
});

test("TC63 – Countdown: renders countdown list when signed in", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");
  await expect(page.getByText(/countdown/i).first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("Product launch")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Team offsite")).toBeVisible({ timeout: 10_000 });
});

test("TC64 – Countdown: 'Add' button opens creation modal", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");
  await expect(page.getByText(/countdown/i).first()).toBeVisible({ timeout: 8_000 });
  await page.getByRole("button", { name: /new event/i }).first().click();
  await expect(page.locator('[role="dialog"] input').first()).toBeVisible({ timeout: 10_000 });
  const closeBtn = page.getByRole("button", { name: /close/i });
  if (await closeBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await closeBtn.click();
  } else {
    await page.keyboard.press("Escape");
  }
});

test("TC65 – Countdown: cards show time-remaining information", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");
  await expect(page.getByText("Product launch")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText(/days|upcoming|past/i).first()).toBeVisible({ timeout: 10_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC79–TC81  Countdown lunar calendar (#43 P2)
// ─────────────────────────────────────────────────────────────────────────────

test("TC79 – Countdown form: Solar/Lunar toggle reveals the lunar year/month/day picker", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");
  await page.getByRole("button", { name: /new event/i }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  // Solar is the default → native date input present, no select-based picker.
  await expect(dialog.locator('input[type="date"]')).toBeVisible();
  await expect(dialog.locator("select")).toHaveCount(0);

  // Switch to Lunar → date input gone, the three year/month/day selects appear.
  await dialog.getByRole("radio", { name: "Lunar" }).click();
  await expect(dialog.locator('input[type="date"]')).toHaveCount(0);
  await expect(dialog.locator("select")).toHaveCount(3);
  await expect(dialog.getByLabel("Year")).toBeVisible();
  await expect(dialog.getByLabel("Month")).toBeVisible();
  await expect(dialog.getByLabel("Day")).toBeVisible();
});

test("TC80 – Countdown lunar picker: no raw i18n keys leak in the open form", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");
  await page.getByRole("button", { name: /new event/i }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("radio", { name: "Lunar" }).click();
  await expect(dialog.getByLabel("Month")).toBeVisible();

  // No visible text inside the dialog should look like a bare countdown.* key.
  const text = await dialog.innerText();
  const leaked = text
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => /^countdown\.[a-z0-9.]+$/i.test(s));
  expect(leaked).toEqual([]);
});

test("TC81 – Countdown: lunar event card shows the Lunar badge and a Chinese lunar date", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");
  await expect(page.getByText("Lunar birthday")).toBeVisible({ timeout: 10_000 });
  // The amber lunar card carries the "Lunar" badge…
  await expect(page.getByText("Lunar", { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  // …and renders the lunar date string (农历五月初一 → 五月初一) rather than a solar one.
  await expect(page.getByText(/五月初一/).first()).toBeVisible({ timeout: 10_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC66–TC70  Account & Change password
// ─────────────────────────────────────────────────────────────────────────────

test("TC66 – Account: shows local-account prompt when not signed in", async ({ page }) => {
  await skipOnboarding(page);
  await mockAPI(page);
  await page.goto("/#/account");
  await expect(
    page.getByText(/local account|using local/i)
      .or(page.getByRole("button", { name: /sign in/i }))
  ).toBeVisible({ timeout: 8_000 });
});

test("TC67 – Account: shows user name and email when signed in", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/account");
  await expect(page.getByText("Account").first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("main").getByText("Alex").first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("alex@stride.studio").first()).toBeVisible({ timeout: 10_000 });
});

test("TC68 – Account: 'Sign out' button visible when signed in", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/account");
  await expect(page.getByRole("button", { name: /sign out/i })).toBeVisible({ timeout: 8_000 });
});

test("TC69 – Change password: has current, new, and confirm password inputs", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/account/change-password");
  await expect(page.locator('input[type="password"]')).toHaveCount(3, { timeout: 8_000 });
});

test("TC70 – Change password: mismatched new passwords shows error", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/account/change-password");
  await page.locator('input[type="password"]').first().fill("OldPassword!123");
  await page.locator('input[type="password"]').nth(1).fill("NewPass!123");
  await page.locator('input[type="password"]').nth(2).fill("Differ!456");
  await page.getByRole("button", { name: /update password|save/i }).click();
  await expect(page.getByText(/match|mismatch|do not match/i)).toBeVisible({ timeout: 10_000 });
});

test("TC70b – Change password: a WRONG current password is rejected (no success)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/account/change-password");
  await page.locator('input[type="password"]').first().fill("wrong-password");
  await page.locator('input[type="password"]').nth(1).fill("NewPass!123");
  await page.locator('input[type="password"]').nth(2).fill("NewPass!123");
  await page.getByRole("button", { name: /update password|save/i }).click();
  // The backend says the current password is wrong → inline error, and crucially
  // NO success confirmation (the regression: the old mock accepted any input).
  await expect(page.getByText(/current password is incorrect/i)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/updated successfully/i)).toHaveCount(0);
  await expect(page).toHaveURL(/change-password/);
});

test("TC70c – Change password: a correct current password succeeds", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/account/change-password");
  await page.locator('input[type="password"]').first().fill("OldPass!123");
  await page.locator('input[type="password"]').nth(1).fill("NewPass!123");
  await page.locator('input[type="password"]').nth(2).fill("NewPass!123");
  await page.getByRole("button", { name: /update password|save/i }).click();
  await expect(page.getByText(/updated successfully/i)).toBeVisible({ timeout: 10_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC71–TC74  Navigation & routing
// ─────────────────────────────────────────────────────────────────────────────

test("TC71 – Navigation: Today → Matrix → Settings updates URL correctly", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await page.getByText(/^Matrix$/i).click();
  await expect(page).toHaveURL(/matrix/);
  await page.getByText(/^Settings$/i).click();
  await expect(page).toHaveURL(/settings/);
  await page.getByText(/^Today$/i).click();
  await expect(page).toHaveURL(/today/);
});

test("TC72 – Navigation: the shell nav links load their pages (Focus is not one)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");

  const routes: [RegExp, RegExp][] = [
    [/^Today\b/i,    /nothing planned|recommended|today's plan/i],
    [/^Matrix\b/i,   /do first/i],
    [/^Stats$/i,     /this week|stats|focus report/i],
    [/^Settings$/i,  /accent/i],
  ];

  for (const [navLabel, expectedText] of routes) {
    await page.getByRole("link", { name: navLabel }).click();
    await expect(page.getByText(expectedText).first()).toBeVisible({ timeout: 8_000 });
  }
  await expect(page.getByRole("link", { name: /^Focus$/i })).toHaveCount(0);
});

test("TC73 – Navigation: unknown hash route redirects to Today", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  await page.goto("/#/nonexistent-route-xyz");
  await expect(page).toHaveURL(/#\/today/);
});

test("TC74 – Navigation: a task row's Focus button opens the focus overlay", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/matrix");
  const row = page.getByText("Write integration tests").first();
  await row.hover();
  await page.locator('button[aria-label="Start focus"]:visible').first().click();
  await expect(page.getByRole("dialog", { name: "Focus" })).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText(/\d{1,2}:\d{2}/).first()).toBeVisible();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC75–TC78  i18n: no untranslated key leaks into the rendered UI
//
// Companion to the static guard in src/i18n/__tests__/strings.test.ts. That one
// proves every *referenced* key EXISTS in the dictionary; these prove the
// *rendered* UI never displays a raw key — the 乱码 bug a user actually sees
// (e.g. a habit-frequency pill reading "habit.freq.weekend" instead of its
// translation). Detection: any visible text (or aria-label/placeholder/title)
// that is exactly a known i18n key, or matches the dotted-key shape under a real
// key namespace, is a leak.
// ─────────────────────────────────────────────────────────────────────────────

const I18N_KEYS = new Set(Object.keys(STRINGS.en));
const I18N_NAMESPACES = new Set([...I18N_KEYS].map((k) => k.split(".")[0]));
const I18N_KEY_SHAPE = /^[a-z][a-z0-9]*(?:\.[a-z0-9_]+)+$/;

async function findRawI18nKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    ({ keys, namespaces, shapeSrc, allow }) => {
      const KEYS = new Set(keys);
      const NS = new Set(namespaces);
      const ALLOW = new Set(allow);
      const shape = new RegExp(shapeSrc);
      const hits = new Set<string>();
      const consider = (raw: string | null) => {
        const t = (raw || "").trim();
        if (!t || ALLOW.has(t)) return;
        if (KEYS.has(t) || (shape.test(t) && NS.has(t.split(".")[0]))) hits.add(t);
      };
      const visible = (el: Element | null) => {
        if (!el) return false;
        const cs = getComputedStyle(el as HTMLElement);
        if (cs.visibility === "hidden" || cs.display === "none") return false;
        const r = (el as HTMLElement).getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) {
        if (visible(n.parentElement)) consider(n.textContent);
      }
      document.querySelectorAll("[aria-label],[placeholder],[title]").forEach((el) => {
        if (!visible(el)) return;
        consider(el.getAttribute("aria-label"));
        consider(el.getAttribute("placeholder"));
        consider(el.getAttribute("title"));
      });
      return [...hits];
    },
    {
      keys: [...I18N_KEYS],
      namespaces: [...I18N_NAMESPACES],
      shapeSrc: I18N_KEY_SHAPE.source,
      // The brand footer prints the site label (e.g. `task.lumoryxr.com`), which
      // collides with the `task.` i18n namespace under the dotted-key heuristic.
      // It's an intentional domain, not a leaked key — allowlist it so a real
      // `task.*` leak elsewhere is still caught.
      allow: [SITE_LABEL],
    },
  );
}

async function expectNoRawKeys(page: Page, where: string) {
  const leaks = await findRawI18nKeys(page);
  expect(leaks, `raw i18n keys leaked into UI at ${where}: ${leaks.join(", ")}`).toEqual([]);
}

test("TC75 – i18n: core pages render no raw i18n keys (en)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  for (const route of ["today", "matrix", "focus", "stats", "habits", "countdown", "account", "settings"]) {
    await page.goto(`/#/${route}`);
    await expect(page.getByRole("link", { name: /^Today\b/i }).first()).toBeVisible({ timeout: 8_000 });
    await expectNoRawKeys(page, `/#/${route}`);
  }
});

test("TC76 – i18n: Habit creation modal shows no raw keys across frequency modes (en)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/habits");
  await expect(page.getByText("Habits").first()).toBeVisible({ timeout: 8_000 });
  await page.getByRole("button", { name: /new habit/i }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog.locator("input").first()).toBeVisible({ timeout: 10_000 });
  await expectNoRawKeys(page, "habit modal (default frequency)");
  // Each sub-config (weekday picker, times/week, interval) is rendered only when
  // its frequency pill is selected — visit each so habit.day.* and the *.label
  // keys actually render.
  for (const pill of ["Pick days", "Times / week", "Interval"]) {
    await dialog.getByRole("button", { name: pill, exact: true }).click();
    await expectNoRawKeys(page, `habit modal (${pill})`);
  }
});

test("TC77 – i18n: Habit calendar modal shows no raw keys (en)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/habits");
  await expect(page.getByText("Morning exercise")).toBeVisible({ timeout: 8_000 });
  await page.getByRole("button", { name: "Habit calendar" }).first().click();
  await expect(page.locator('[role="dialog"]')).toBeVisible({ timeout: 10_000 });
  await expectNoRawKeys(page, "habit calendar modal");
});

test("TC78 – i18n: core pages + habit modal show no raw keys (中文)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  // Switch to 中文 via Settings (same flow as TC44; language is on the General tab).
  await page.goto("/#/settings");
  await expect(page.getByText("General").first()).toBeVisible({ timeout: 8_000 });
  await page.getByText("中文").click();
  await expect(page.getByText("中文")).toBeVisible({ timeout: 8_000 });
  for (const route of ["today", "matrix", "stats", "habits", "countdown", "settings"]) {
    await page.goto(`/#/${route}`);
    await page.waitForLoadState("networkidle");
    await expectNoRawKeys(page, `zh /#/${route}`);
  }
  // Habit modal in 中文 — the richest dynamic-key surface (freq pills + sub-configs).
  await page.goto("/#/habits");
  await page.getByRole("button", { name: /新建习惯/ }).first().click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog.locator("input").first()).toBeVisible({ timeout: 10_000 });
  await expectNoRawKeys(page, "zh habit modal (default frequency)");
  for (const pill of ["指定星期", "每周几次", "间隔"]) {
    await dialog.getByRole("button", { name: pill, exact: true }).click();
    await expectNoRawKeys(page, `zh habit modal (${pill})`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// TC82  Accessibility: every icon-only button has an accessible name
//
// Screen-reader users hit an icon-only button (close ✕, "more options" ⋯, month
// arrows) as a nameless "button" with no idea what it does — WCAG 4.1.2. This
// guard scans every visible <button> for an accessible name (text content, or
// aria-label / title / aria-labelledby) and fails listing any that lack one, so
// a new unlabeled icon button can't regress in. Covers the core shell (incl. the
// countdown card "more options" menu) plus the countdown form's close button.
// ─────────────────────────────────────────────────────────────────────────────

async function findUnlabeledButtons(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const cs = getComputedStyle(el as HTMLElement);
      if (cs.visibility === "hidden" || cs.display === "none") return false;
      const r = (el as HTMLElement).getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const named = (el: Element): boolean => {
      if ((el.textContent || "").trim()) return true;
      const label = el.getAttribute("aria-label");
      if (label && label.trim()) return true;
      const title = el.getAttribute("title");
      if (title && title.trim()) return true;
      const lb = el.getAttribute("aria-labelledby");
      if (lb && lb.split(/\s+/).some((id) => (document.getElementById(id)?.textContent || "").trim())) return true;
      return false;
    };
    const bad: string[] = [];
    document.querySelectorAll("button").forEach((el) => {
      if (visible(el) && !named(el)) {
        bad.push(el.outerHTML.replace(/\s+/g, " ").slice(0, 120));
      }
    });
    return bad;
  });
}

async function expectAllButtonsNamed(page: Page, where: string) {
  const bad = await findUnlabeledButtons(page);
  expect(bad, `icon-only button(s) without an accessible name at ${where}:\n${bad.join("\n")}`).toEqual([]);
}

test("TC82 – a11y: icon-only buttons across the shell expose an accessible name", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  for (const route of ["today", "matrix", "focus", "stats", "habits", "countdown", "account", "settings"]) {
    await page.goto(`/#/${route}`);
    await expect(page.getByRole("link", { name: /^Today\b/i }).first()).toBeVisible({ timeout: 8_000 });
    await expectAllButtonsNamed(page, `/#/${route}`);
  }

  // Countdown form modal — the close button was previously nameless.
  await page.goto("/#/countdown");
  await page.getByRole("button", { name: /new event/i }).first().click();
  const form = page.locator('[role="dialog"]');
  await expect(form).toBeVisible({ timeout: 10_000 });
  await expectAllButtonsNamed(page, "countdown form modal");
});

// ─────────────────────────────────────────────────────────────────────────────
// TC83  Accessibility: modal keyboard behaviour (Esc closes, focus returns)
//
// Backs the shared useModalA11y hook end-to-end in a real browser: opening a
// dialog moves focus inside it, Escape closes it, and focus returns to the
// trigger that opened it (so keyboard users aren't dumped at the top of the page).
// ─────────────────────────────────────────────────────────────────────────────

test("TC83 – a11y: dialog opens with focus inside, Esc closes it and returns focus to the trigger", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/countdown");

  const trigger = page.getByRole("button", { name: /new event/i }).first();
  await trigger.focus();
  await trigger.press("Enter");

  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible({ timeout: 10_000 });

  // Focus moved into the dialog on open.
  const focusInDialog = await dialog.evaluate(
    (el) => el.contains(document.activeElement) && el !== document.activeElement,
  );
  expect(focusInDialog, "focus should be inside the dialog on open").toBe(true);

  // Escape closes it…
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden({ timeout: 8_000 });

  // …and focus returns to the button that opened it.
  await expect(trigger).toBeFocused();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC84  Accessibility: keyboard focus paints a visible ring
//
// Backs the global :focus-visible rule — Tab (keyboard) must paint an accent
// outline on the focused control so keyboard users can see where they are.
// (The mouse-focus "no ring" half is the standard :focus:not(:focus-visible)
// branch; it's not asserted here because Chromium's focus-visible heuristic
// after a prior keyboard event makes it flaky to drive in an e2e run.)
// ─────────────────────────────────────────────────────────────────────────────

test("TC84 – a11y: keyboard focus paints a visible outline", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");
  await expect(page.getByRole("link", { name: /^Today\b/i }).first()).toBeVisible({ timeout: 8_000 });

  // Tab through the first several controls; each focused element must show a
  // visible focus indicator — the global :focus-visible outline for buttons/links,
  // or the .input:focus box-shadow ring for inputs — never nothing.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { focused: false, indicated: false, tag: "" };
      const cs = getComputedStyle(el);
      const hasOutline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth || "0") > 0;
      const hasShadow = cs.boxShadow !== "none" && cs.boxShadow !== "";
      return { focused: true, indicated: hasOutline || hasShadow, tag: el.tagName.toLowerCase() };
    });
    expect(focused.focused, `an element should be focused after Tab #${i + 1}`).toBe(true);
    expect(focused.indicated, `focused <${focused.tag}> must show a focus indicator after Tab #${i + 1}`).toBe(true);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// TC87  Templates are gone: a task's ⋯ menu offers no "Save as template" and the
// Matrix toolbar has no Templates library — tasks are simply created directly.
// ─────────────────────────────────────────────────────────────────────────────

test("TC87 – no templates: the task menu and the Matrix toolbar offer none", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");

  const moreBtn = page.getByRole("button", { name: "More actions" }).first();
  await expect(moreBtn).toBeAttached({ timeout: 10_000 });
  // The ⋯ sits in a hover-gated container; dispatch the click straight to it.
  await moreBtn.dispatchEvent("click");
  await expect(page.getByRole("button", { name: "Duplicate" })).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("button", { name: "Save as template" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/#/matrix");
  await expect(page.getByRole("button", { name: "New task" }).first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Templates" })).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// TC88  Batch task operations: select mode → multi-select → action bar.
//
// Wiring-only and deterministic: the task mock isn't stateful (GET always
// returns the full seed), so asserting post-mutation state would be flaky.
// Mutation outcomes are covered by unit (useTasksStore.batch) + component
// (BatchActionBar) tests; here we prove the select-mode UI is wired end to end.
// Select mode makes rows plain checkboxes (no hover gating) so this is robust.
// ─────────────────────────────────────────────────────────────────────────────

test("TC88 – batch: select mode toggles a checkbox row and the action bar tracks the count", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/today");

  await expect(page.getByText("Today's plan")).toBeVisible({ timeout: 12_000 });

  // Enter select mode from the plan header → the floating action toolbar appears.
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bar = page.getByRole("toolbar");
  await expect(bar).toBeVisible({ timeout: 8_000 });
  await expect(bar.getByText("0 selected")).toBeVisible();
  // Batch actions are present.
  await expect(bar.getByRole("button", { name: "Complete" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Delete" })).toBeVisible();

  // Selectable rows expose a checkbox (only in select mode). Clicking one — no
  // hover needed — selects it and the count advances.
  const checkbox = page.getByRole("checkbox").first();
  await expect(checkbox).toBeVisible({ timeout: 8_000 });
  await checkbox.click();
  await expect(checkbox).toHaveAttribute("aria-checked", "true");
  await expect(bar.getByText("1 selected")).toBeVisible();

  // Done exits select mode → bar disappears, Select toggle returns.
  await bar.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC89  Projects (#211): create a project from the gallery, land on its detail
// page, add a key goal. Exercises the gallery → create → detail → goal-edit
// slice against the stateful projects mock.
// ─────────────────────────────────────────────────────────────────────────────

test("TC89 – projects: create a project and add a key goal", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await page.goto("/#/projects");

  // Empty state → create the first project.
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible({ timeout: 12_000 });
  await page.getByRole("button", { name: "New project" }).first().click();

  // A create dialog appears — name the project and confirm.
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 8_000 });
  await page.getByPlaceholder("Project name").fill("My Project");
  await page.getByRole("button", { name: "Create" }).click();

  // Lands on the detail page (key-goals section visible) and can add a goal.
  await expect(page.getByText("Key goals")).toBeVisible({ timeout: 8_000 });
  // Goals are added in a dialog: name, target, unit, current value.
  await page.getByRole("button", { name: "Add goal" }).click();
  const goalDialog = page.getByRole("dialog", { name: "New key goal" });
  await goalDialog.getByRole("textbox", { name: "Goal" }).fill("Ship the V1");
  await goalDialog.getByRole("button", { name: "Add goal" }).click();
  await expect(goalDialog).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Ship the V1" })).toBeVisible({ timeout: 8_000 });

  // …and edited in the same dialog, name included.
  await page.getByRole("button", { name: "Edit goal: Ship the V1" }).click();
  const editDialog = page.getByRole("dialog", { name: "Edit goal" });
  await editDialog.getByRole("textbox", { name: "Goal", exact: true }).fill("Ship the V1 beta");
  await editDialog.getByRole("textbox", { name: "Target" }).fill("100");
  await editDialog.getByRole("textbox", { name: "Unit" }).fill("users");
  await editDialog.getByRole("textbox", { name: "Current value" }).fill("40");
  await editDialog.getByRole("button", { name: "Save" }).click();
  await expect(editDialog).toHaveCount(0);
  await expect(page.getByText("Ship the V1 beta")).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("40%")).toBeVisible();

  // The new project shows up back in the gallery.
  await page.getByRole("button", { name: "Projects" }).first().click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible({ timeout: 8_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC91  Data safety: a progress note survives editing the task.
//
// Regression for notes vanishing after a task edit: the note must be saved on
// its own endpoint, the task edit must not carry (and so cannot overwrite) the
// note list, and the note is still there afterwards.
// ─────────────────────────────────────────────────────────────────────────────

test("TC91 – progress notes survive editing the task", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);

  // A tiny stateful server for one task, so what the UI shows after the edit
  // is what the "server" actually stored.
  const task: Record<string, unknown> = {
    ...MOCK_TASKS[0], desc: null, week_focus: false, due: null, next_step: null, reason: null, ai_suggest: null,
    not_now: [], recurrence: "none", subtasks: [], tags: [], project_id: null, scheduled_start: null,
    progress: 0, progress_log: [], section_id: null, stage_id: null,
    created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  };
  const patchBodies: Record<string, unknown>[] = [];
  await page.route("**/v1/tasks**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/tasks")) return json(200, { items: [task], nextCursor: null });
    if (req.method() === "POST" && url.pathname.endsWith("/v1/tasks/t1/progress-notes")) {
      const b = JSON.parse(req.postData() || "{}");
      task.progress_log = [...(task.progress_log as unknown[]), { ...b, created_at: new Date().toISOString() }];
      return json(201, task);
    }
    if (req.method() === "PATCH" && url.pathname.endsWith("/v1/tasks/t1")) {
      const b = JSON.parse(req.postData() || "{}");
      patchBodies.push(b);
      // Behave like the real server: a task PATCH never touches the notes.
      const { progress_log: _ignored, ...fields } = b;
      Object.assign(task, fields);
      return json(200, task);
    }
    return route.fallback();
  });

  await page.goto("/#/matrix");
  await page.getByText("Write integration tests").first().click();
  const detail = page.getByRole("dialog").first();
  await expect(detail).toBeVisible({ timeout: 10_000 });

  // Log progress.
  await detail.getByRole("button", { name: /Progress updates/ }).click();
  await page.getByRole("textbox", { name: "Progress update" }).fill("Wrote the first 10 tests");
  await page.getByRole("button", { name: "Add update" }).click();
  await expect(page.getByText("Wrote the first 10 tests").first()).toBeVisible();
  await expect.poll(() => (task.progress_log as unknown[]).length).toBe(1);
  await page.keyboard.press("Escape");

  // Edit the task's settings and save.
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const title = page.getByRole("dialog").getByRole("textbox").first();
  await title.fill("Write integration tests (v2)");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => patchBodies.length).toBeGreaterThan(0);

  // The edit did not carry the notes, the server still has the note, and the UI shows it.
  for (const b of patchBodies) expect(b).not.toHaveProperty("progress_log");
  expect((task.progress_log as { text: string }[]).map((n) => n.text)).toEqual(["Wrote the first 10 tests"]);
  await page.reload();
  await page.getByText("Write integration tests (v2)").first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Progress updates (1)" })).toBeVisible({ timeout: 10_000 });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC85  Mobile: no horizontal overflow on a Pixel-5-class viewport
//
// The most common mobile bug is content wider than the screen (a fixed-width row,
// an un-wrapping flex line, a too-wide card) — it clips or forces a sideways
// scroll. This walks every shell page at 393px wide and fails if the document
// is wider than the viewport, listing the widest visible offenders to debug.
// ─────────────────────────────────────────────────────────────────────────────

test.describe("mobile viewport", () => {
  test.use({ viewport: { width: 393, height: 851 } });

  test("TC85 – mobile: shell pages have no horizontal overflow", async ({ page }) => {
    await skipOnboardingAndSignIn(page);
    await mockAPIWithData(page);

    const offenders: string[] = [];
    for (const route of ["today", "matrix", "stats", "habits", "countdown", "account", "settings"]) {
      await page.goto(`/#/${route}`);
      await page.locator('nav[aria-label="Tab bar"]').waitFor({ state: "visible", timeout: 8_000 });
      const m = await page.evaluate(() => {
        const vw = window.innerWidth;
        const wide: string[] = [];
        document.querySelectorAll<HTMLElement>("body *").forEach((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (cs.visibility === "hidden" || cs.display === "none" || r.width === 0) return;
          if (r.right > vw + 1 && r.width <= vw + 200) {
            wide.push(`${el.tagName.toLowerCase()}.${String(el.className).replace(/\s+/g, ".").slice(0, 40)} right=${Math.round(r.right)}`);
          }
        });
        return { vw, scrollW: document.body.scrollWidth, wide: wide.slice(0, 4) };
      });
      if (m.scrollW > m.vw + 1) {
        offenders.push(`${route}: body ${m.scrollW}px > ${m.vw}px [${m.wide.join(" | ")}]`);
      }
    }
    expect(offenders, `horizontal overflow:\n${offenders.join("\n")}`).toEqual([]);
  });

  // TC86 — the primary mobile navigation (bottom tab bar) must have comfortable
  // touch targets. WCAG 2.5.5 (enhanced) asks for 44×44 CSS px; these are the
  // most-tapped controls on mobile, so guard them against shrinking.
  test("TC86 – mobile: bottom tab bar buttons meet the 44px touch target", async ({ page }) => {
    await skipOnboardingAndSignIn(page);
    await mockAPIWithData(page);
    await page.goto("/#/today");
    const tabbar = page.locator('nav[aria-label="Tab bar"]');
    await tabbar.waitFor({ state: "visible", timeout: 8_000 });

    const buttons = tabbar.locator("button");
    const count = await buttons.count();
    expect(count, "tab bar should render its buttons").toBeGreaterThan(0);

    const tooSmall: string[] = [];
    for (let i = 0; i < count; i++) {
      const box = await buttons.nth(i).boundingBox();
      const label = (await buttons.nth(i).innerText()).replace(/\s+/g, " ").trim();
      if (!box || box.height < 44 || box.width < 44) {
        tooSmall.push(`"${label}" ${box ? `${Math.round(box.width)}×${Math.round(box.height)}` : "no box"}`);
      }
    }
    expect(tooSmall, `tab bar targets below 44px:\n${tooSmall.join("\n")}`).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TC90  Matrix: a quadrant holding more tasks than fit scrolls its own list
// (regression: a `sm:` prefix on the custom `scroll-y` class generated no CSS,
// so overflowing tasks were clipped with no scrollbar).
// ─────────────────────────────────────────────────────────────────────────────

test("TC90 – Matrix: a crowded quadrant scrolls its own task list", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  const tasks = Array.from({ length: 14 }, (_, i) => ({
    id: `q1-${i}`, title: { en: `Crowded task ${i + 1}` }, quadrant: "Q1", today: false, completed: false,
    pomos_done: 0, pomos_total: 1, duration: 30, assignee_ids: [],
  }));
  await page.route("**/v1/tasks**", (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: tasks, nextCursor: null }) })
      : r.fallback(),
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/#/matrix");
  await expect(page.getByText("Crowded task 1", { exact: true })).toBeVisible({ timeout: 10_000 });

  const list = page.locator("[data-quadrant-list]").first();
  const metrics = await list.evaluate((el) => ({
    overflowY: getComputedStyle(el).overflowY,
    overflows: el.scrollHeight > el.clientHeight,
  }));
  expect(metrics).toEqual({ overflowY: "auto", overflows: true });

  // The last task is out of view until the list is scrolled with the wheel.
  const last = page.getByText("Crowded task 14", { exact: true });
  const box = await list.boundingBox();
  if (!box) throw new Error("quadrant list has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(last).toBeInViewport();
});

// ─────────────────────────────────────────────────────────────────────────────
// TC92  One scrollbar per page
//
// The Shell's content area is the page scroller. A page that also makes its own
// root scrollable shows two stacked scrollbars once the content is long (Stats
// did). Walk the main pages with plenty of data and fail if any scrolling
// element sits inside another scrolling element (Matrix quadrant lists are
// intentional inner scrollers and are excluded).
// ─────────────────────────────────────────────────────────────────────────────

test("TC92 – pages have a single scroll area (no nested scrollbars)", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  const habits = Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, title: `Habit ${i}`, emoji: "🏃", color: "green", frequency: "daily", createdAt: "2026-09-01T00:00:00.000Z" }));
  const completed = Array.from({ length: 90 }, (_, i) => ({
    id: `e${i}`, title: { en: `Task ${i}` }, duration: 30, quadrant: "Q1", completedAt: `${day(i % 30)}T10:00:00.000Z`,
  }));
  await page.route("**/v1/**", (route) => {
    const url = route.request().url();
    if (url.includes("/v1/habits/logs")) return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    if (url.includes("/v1/habits")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: habits, nextCursor: null }) });
    if (url.includes("/v1/completed")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.includes("date=") ? completed : { items: completed, nextCursor: null }) });
    return route.fallback();
  });

  for (const route of ["/stats", "/today", "/habits", "/countdown", "/projects", "/settings"]) {
    await page.goto(`/#${route}`);
    await page.waitForLoadState("networkidle");
    const ok = page.getByRole("button", { name: "Awesome!" });
    if (await ok.isVisible().catch(() => false)) await ok.click();
    await page.waitForTimeout(300);
    const nested = await page.evaluate(() => {
      const scrolls = (el: Element) =>
        /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
      return [...document.querySelectorAll("*")]
        .filter((el) => scrolls(el) && !el.classList.contains("quadrant-list"))
        .filter((el) => {
          for (let p = el.parentElement; p; p = p.parentElement) if (scrolls(p)) return true;
          return false;
        })
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 60)}`);
    });
    expect(nested, `${route} has a scroll area nested inside another`).toEqual([]);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// TC93  History entries open their details
// ─────────────────────────────────────────────────────────────────────────────

async function mockHistoryDetail(page: Page) {
  const now = new Date();
  const at = (h: number) => { const d = new Date(now); d.setHours(h, 20, 0, 0); return d.toISOString(); };
  const entries = [
    {
      id: "e1", task_id: "t9", title: { en: "Ship the Q4 report" }, duration: 45, quadrant: "Q1",
      startedAt: at(9), completedAt: at(10), project_id: null, tags: ["writing", "board"],
      subtasks: [
        { id: "s1", title: "Collect the numbers", completed: true },
        { id: "s2", title: "Write the summary", completed: true },
        { id: "s3", title: "Proofread", completed: false },
      ],
    },
  ];
  const task = {
    ...MOCK_TASKS[0], id: "t9", title: { en: "Ship the Q4 report" }, completed: true, success_rate: 70, risk_level: "medium",
    desc: { en: "The quarterly summary for the board meeting on Friday." },
    next_step: { en: "Send to the finance team" }, due: now.toISOString().slice(0, 10),
    progress_log: [
      { id: "n1", date: now.toISOString().slice(0, 10), text: "Summary drafted, waiting on final numbers", created_at: at(9) },
    ],
  };
  await page.route("**/v1/**", (route) => {
    const url = route.request().url();
    if (url.includes("/v1/completed")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.includes("date=") ? entries : { items: entries, nextCursor: null }) });
    if (url.endsWith("/v1/tasks/t9")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(task) });
    return route.fallback();
  });
}

test("TC93 – a completed task on Today opens in the normal task view, read-only", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  await mockHistoryDetail(page);
  await page.goto("/#/today");
  await page.getByRole("button", { name: "Ship the Q4 report" }).click();
  const detail = page.getByRole("dialog", { name: "Ship the Q4 report" });
  await expect(detail).toBeVisible({ timeout: 8_000 });
  // The same view as any task: description, assessment, steps, progress updates.
  await expect(detail.getByText("The quarterly summary for the board meeting on Friday.")).toBeVisible();
  await expect(detail.getByTestId("meta-success-rate")).toContainText("70%");
  await expect(detail.getByTestId("meta-risk")).toContainText("Medium risk");
  await expect(detail.getByText("Proofread")).toBeVisible();
  await expect(detail.getByText("Summary drafted, waiting on final numbers")).toBeVisible();
  // Read-only: no editing from here — reopen first.
  await expect(detail.getByRole("status")).toContainText("Read only");
  for (const name of ["Edit", "Mark complete", "Start focus", "Adjust"]) {
    await expect(detail.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(detail.getByRole("button", { name: /Reopen/ })).toBeVisible();
  await detail.getByRole("button", { name: "Done", exact: true }).click();
  await expect(detail).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// TC94  Success rate / risk level stand out; project groups sort by them
// ─────────────────────────────────────────────────────────────────────────────

test("TC94 – project tasks show success rate and risk, and a group sorts by success rate", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  const base = {
    ...MOCK_TASKS[0], desc: null, week_focus: false, due: null, next_step: null, reason: null, ai_suggest: null,
    not_now: [], recurrence: "none", subtasks: [], tags: [], scheduled_start: null, progress: 0, progress_log: [],
    stage_id: null, project_id: "prj_x", section_id: "sec_a", completed: false, today: false,
    created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  };
  const tasks = [
    { ...base, id: "ta", title: { en: "Pilot rollout" }, success_rate: 35, risk_level: "high", progress: 20 },
    { ...base, id: "tb", title: { en: "Billing migration" }, success_rate: 85, risk_level: "low", progress: 60 },
    { ...base, id: "tc", title: { en: "Customer interviews" }, success_rate: null, risk_level: null, progress: 90 },
  ];
  const project = {
    id: "prj_x", name: "Expansion", category: null, color: "green", emoji: null, goals: [], content: null,
    status: "active", pinned: false, stages: [], sections: [{ id: "sec_a", name: "Now" }],
    createdAt: "2026-06-30T00:00:00.000Z", updatedAt: "2026-06-30T00:00:00.000Z",
  };
  await page.route("**/v1/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/tasks")) return json({ items: tasks, nextCursor: null });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/projects")) return json({ items: [project], nextCursor: null });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/projects/prj_x")) return json(project);
    return route.fallback();
  });

  await page.goto("/#/projects/prj_x");
  const group = page.getByRole("region", { name: "Now" });
  await expect(group.getByText("Pilot rollout")).toBeVisible({ timeout: 10_000 });
  await expect(group.getByTestId("badge-risk").first()).toHaveText("High risk");
  await expect(group.getByTestId("badge-success-rate").first()).toHaveText("35% success");

  const order = () => group.getByText(/^(Pilot rollout|Billing migration|Customer interviews)$/).allTextContents();
  await expect.poll(order).toEqual(["Pilot rollout", "Billing migration", "Customer interviews"]);

  await group.getByRole("button", { name: "Sort tasks in Now" }).click();
  await page.getByRole("menuitemradio", { name: "Success rate" }).click();
  await expect.poll(order).toEqual(["Billing migration", "Pilot rollout", "Customer interviews"]);

  await group.getByRole("button", { name: "Sort tasks in Now" }).click();
  await page.getByRole("menuitemradio", { name: "Completion" }).click();
  await expect.poll(order).toEqual(["Customer interviews", "Billing migration", "Pilot rollout"]);

  // The choice is remembered.
  await page.reload();
  await expect.poll(order, { timeout: 10_000 }).toEqual(["Customer interviews", "Billing migration", "Pilot rollout"]);
});

// ─────────────────────────────────────────────────────────────────────────────
// TC95  Task value (价值 / 空间): shown compact on rows, in full in the task
// view, and a project group can sort by it
// ─────────────────────────────────────────────────────────────────────────────

test("TC95 – a task's value shows on its row and in its details, and groups sort by value", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPIWithData(page);
  const base = {
    ...MOCK_TASKS[0], desc: null, week_focus: false, due: null, next_step: null, reason: null, ai_suggest: null,
    not_now: [], recurrence: "none", subtasks: [], tags: [], scheduled_start: null, progress: 0, progress_log: [],
    stage_id: null, project_id: "prj_v", section_id: "sec_v", completed: false, today: false,
    success_rate: null, risk_level: null,
    created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  };
  const tasks = [
    { ...base, id: "v1", title: { en: "Small upsell" }, value_amount: 800, value_currency: "USD" },
    { ...base, id: "v2", title: { en: "Enterprise deal" }, value_amount: 120000, value_currency: "USD" },
    { ...base, id: "v3", title: { en: "Internal tooling" }, value_amount: null, value_currency: null },
  ];
  const project = {
    id: "prj_v", name: "Sales", category: null, color: "green", emoji: null, goals: [], content: null,
    status: "active", pinned: false, stages: [], sections: [{ id: "sec_v", name: "Pipeline" }],
    createdAt: "2026-06-30T00:00:00.000Z", updatedAt: "2026-06-30T00:00:00.000Z",
  };
  await page.route("**/v1/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/tasks")) return json({ items: tasks, nextCursor: null });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/projects")) return json({ items: [project], nextCursor: null });
    if (req.method() === "GET" && url.pathname.endsWith("/v1/projects/prj_v")) return json(project);
    return route.fallback();
  });

  await page.goto("/#/projects/prj_v");
  const group = page.getByRole("region", { name: "Pipeline" });
  await expect(group.getByText("Enterprise deal")).toBeVisible({ timeout: 10_000 });
  // On a project list the value stands out at the row's right edge, and the
  // group header totals it.
  await expect(group.getByTestId("row-value").filter({ hasText: "$120K" })).toBeVisible();
  await expect(group.getByTestId("group-value")).toHaveText(/\$120\.8K/);
  await expect(page.getByTestId("overview-value")).toContainText("$120.8K");

  const order = () => group.getByText(/^(Small upsell|Enterprise deal|Internal tooling)$/).allTextContents();
  await group.getByRole("button", { name: "Sort tasks in Pipeline" }).click();
  await page.getByRole("menuitemradio", { name: "Value" }).click();
  await expect.poll(order).toEqual(["Enterprise deal", "Small upsell", "Internal tooling"]);

  await group.getByText("Enterprise deal").click();
  const detail = page.getByRole("dialog", { name: "Enterprise deal" });
  await expect(detail.getByTestId("meta-value")).toContainText("$120,000");
  // Every field, one click away.
  await detail.getByRole("button", { name: /All details/ }).click();
  await expect(detail.getByRole("region", { name: "All details" })).toContainText("$120,000");
});

// ─────────────────────────────────────────────────────────────────────────────
// TC98  Support lives in one place: Settings → About & Support
// ─────────────────────────────────────────────────────────────────────────────

test("TC98 – Supporting Lumo is in Settings → About & Support, not on the Account page", async ({ page }) => {
  await skipOnboardingAndSignIn(page);
  await mockAPI(page);
  // The About tab also lists the user's own feedback (registered last, so it wins over mockAPI's catch-all).
  await page.route("**/v1/feedback", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ feedback: [], isAdmin: false }) }));
  await page.goto("/#/settings");
  await page.getByRole("button", { name: "About & Support" }).click();
  const about = page.getByRole("region", { name: "About & Support" });
  await expect(about.getByText("Report a bug or send feedback")).toBeVisible();
  await expect(about.getByText("Support Lumo")).toBeVisible();
  const donate = about.getByRole("link", { name: /Support on GitHub/ });
  await expect(donate).toHaveAttribute("href", /github\.com/);
  await expect(donate).toHaveAttribute("target", "_blank");

  await page.goto("/#/account");
  await expect(page.getByRole("region", { name: "Security" })).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole("region", { name: "Support" })).toHaveCount(0);
  await expect(page.getByText("Support Lumo")).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// TC99  Calendar week view: the header row and the hour grid share one set of columns
// ─────────────────────────────────────────────────────────────────────────────

// Playwright's headless Chromium hides scrollbars by default (--hide-scrollbars),
// which hides this bug. TC99 launches its own browser without that flag, so the
// hour grid gets the classic, space-taking scrollbar that Windows (and macOS with
// a mouse) shows.
test("TC99 – Calendar week: day headers, all-day tasks and today's highlight line up with the hour grid at every width", async ({ playwright, baseURL }, testInfo) => {
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await (await browser.newContext({ baseURL })).newPage();
    await skipOnboardingAndSignIn(page);
    await mockAPIWithData(page);
    const today = dayFromToday(0);
    const base = {
      ...MOCK_TASKS[0], desc: null, week_focus: false, next_step: null, reason: null, ai_suggest: null, completed: false,
    };
    const tasks = [
      { ...base, id: "cal1", title: { en: "Due today, all day" }, due: today, scheduled_start: null },
      { ...base, id: "cal2", title: { en: "Timed block" }, due: today, scheduled_start: `${today}T09:00:00` },
    ];
    await page.route("**/v1/**", (route) => {
      const req = route.request();
      if (req.method() === "GET" && new URL(req.url()).pathname.endsWith("/v1/tasks")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: tasks, nextCursor: null }) });
      }
      return route.fallback();
    });

    const heads = page.getByTestId("cal-day-head");
    const cols = page.getByTestId("cal-day-col");
    const grid = page.getByTestId("cal-grid-scroll");

    const expectColumnsAligned = async (label: string) => {
      for (let i = 0; i < 7; i++) {
        const h = await heads.nth(i).boundingBox();
        const c = await cols.nth(i).boundingBox();
        if (!h || !c) throw new Error(`${label}: day ${i} is not on screen`);
        expect.soft(Math.abs(h.x - c.x), `${label}: day ${i} left edge (header ${h.x}, grid ${c.x})`).toBeLessThanOrEqual(1);
        expect.soft(Math.abs(h.width - c.width), `${label}: day ${i} width (header ${h.width}, grid ${c.width})`).toBeLessThanOrEqual(1);
      }
    };

    // Wide like a desktop window, a laptop, and narrow enough that the week scrolls sideways.
    for (const width of [1886, 1280, 960]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/#/matrix");
      await page.getByRole("button", { name: "Calendar", exact: true }).click();
      await expect(heads).toHaveCount(7);
      await expect(cols).toHaveCount(7);
      await expect(page.getByTestId("cal-day-head").filter({ hasText: "Due today, all day" })).toBeVisible();

      // The hour grid is taller than the window, so it shows a real scrollbar here.
      const gutter = await grid.evaluate((el) => el.offsetWidth - el.clientWidth);
      expect(gutter, `${width}px: the hour grid should show a space-taking scrollbar`).toBeGreaterThan(0);

      await expectColumnsAligned(`${width}px`);
      // Kept in the HTML report, so the layout can be looked at, not only measured.
      await testInfo.attach(`calendar-week-${width}px`, { body: await page.screenshot(), contentType: "image/png" });

      // Today's column is tinted the same in the header and in the hour grid.
      const headBg = await page.locator('[data-testid="cal-day-head"][data-today]').evaluate((el) => getComputedStyle(el).backgroundColor);
      const colBg = await page.locator('[data-testid="cal-day-col"][data-today]').evaluate((el) => getComputedStyle(el).backgroundColor);
      expect.soft(headBg, `${width}px: today's header tint`).toBe(colBg);
      expect(headBg).not.toBe("rgba(0, 0, 0, 0)");

      // When the week is wider than the window, scrolling it sideways moves the header too.
      const overflow = await grid.evaluate((el) => el.scrollWidth - el.clientWidth);
      if (overflow > 0) {
        await grid.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
        // The header follows on the grid's scroll event, which fires on the next frame.
        await expect.poll(async () => {
          const h = await heads.first().boundingBox();
          const c = await cols.first().boundingBox();
          return h && c ? Math.abs(h.x - c.x) : Infinity;
        }, { message: `${width}px: the header should follow the grid's sideways scroll` }).toBeLessThanOrEqual(1);
        await expectColumnsAligned(`${width}px scrolled sideways`);
      }
    }
  } finally {
    await browser.close();
  }
});
