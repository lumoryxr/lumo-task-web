/**
 * Durable audit log (审计日志): every audit event lands in `audit_events`
 * (except the noisy stdout-only ones), email addresses are stored only as a
 * keyed hash, admin actions and AI key changes are recorded, old rows are
 * pruned, and only admins can read the log through GET /v1/admin/audit.
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken, expectConforms } from "../helpers/index.js";
import { execute, query, queryOne } from "../../db/client.js";
import { AdminAuditResponseSchema } from "@lumo/contracts";
import { audit } from "../../lib/audit.js";
import {
  auditEmailHash,
  auditUsernameHash,
  flushAuditWrites,
  pruneAuditEvents,
  toAuditRow,
} from "../../lib/auditStore.js";
import { decodeAuditCursor, encodeAuditCursor } from "../../routes/adminAudit.js";

let user = { token: "", userId: "", username: "", email: "" };
let admin = { token: "", userId: "", email: "" };
const origAdmins = process.env.LUMO_ADMIN_EMAILS;

type Row = { id: string; event: string; user_id: string | null; target_user_id: string | null; ip: string | null; details_json: string };

async function rowsFor(event: string, userId?: string): Promise<Row[]> {
  await flushAuditWrites();
  return query<Row>(
    `SELECT id, event, user_id, target_user_id, ip, details_json FROM audit_events
      WHERE event = :event ${userId ? "AND (user_id = :uid OR target_user_id = :uid)" : ""}
      ORDER BY ts DESC, id DESC`,
    userId ? { event, uid: userId } : { event },
  );
}

before(async () => {
  await setupDb();
  const u = await newUserWithToken("audu");
  user = { token: u.token, userId: u.userId, username: u.username, email: u.email };
  const a = await newUserWithToken("audadmin");
  admin = { token: a.token, userId: a.userId, email: a.email };
  process.env.LUMO_ADMIN_EMAILS = admin.email;
});

after(() => {
  if (origAdmins === undefined) delete process.env.LUMO_ADMIN_EMAILS;
  else process.env.LUMO_ADMIN_EMAILS = origAdmins;
});

describe("persistence", () => {
  test("a sign-in is written to the table with who, where and the request id", async () => {
    const r = await req("POST", "/v1/auth/signin", {
      body: { username: user.username, password: "password123" },
      headers: { "x-request-id": "req-audit-test-1" },
    });
    assert.equal(r.status, 200);
    const rows = await rowsFor("auth.signin.ok", user.userId);
    assert.ok(rows.length >= 1);
    const full = await queryOne<{ request_id: string | null }>(
      "SELECT request_id FROM audit_events WHERE id = :id",
      { id: rows[0].id },
    );
    assert.equal(full?.request_id, "req-audit-test-1");
  });

  test("a wrong password is recorded against the account, without what was typed", async () => {
    await req("POST", "/v1/auth/signin", { body: { username: user.username, password: "wrong-password" } });
    await flushAuditWrites();
    const row = await queryOne<{ user_id: string | null; target_user_id: string | null; details_json: string }>(
      "SELECT user_id, target_user_id, details_json FROM audit_events WHERE event = 'auth.signin.fail' AND target_user_id = :id",
      { id: user.userId },
    );
    assert.ok(row, "failed sign-in row present, findable by the account");
    assert.equal(row.user_id, null, "nobody is signed in");
    const d = JSON.parse(row.details_json);
    assert.equal(d.reason, "bad_password");
    assert.equal(d.username, undefined);
  });

  test("an unknown typed username is kept only as a keyed hash", async () => {
    // People sometimes type a password into the username box.
    const typed = "Maybe-My-Password-42";
    await req("POST", "/v1/auth/signin", { body: { username: typed, password: "whatever123" } });
    await flushAuditWrites();
    const all = await query<{ details_json: string }>("SELECT details_json FROM audit_events");
    for (const r of all) assert.ok(!r.details_json.toLowerCase().includes("maybe-my-password"), "no clear typed username");
    const rows = await rowsFor("auth.signin.fail");
    const hashed = rows.map((r) => JSON.parse(r.details_json)).find((d) => d.usernameHash === auditUsernameHash(typed));
    assert.ok(hashed, "row carries usernameHash");
    assert.equal(hashed.reason, "no_user");
    assert.equal(auditUsernameHash(typed), auditUsernameHash(typed.toLowerCase()), "hash ignores case");
  });

  test("token refreshes stay in the log stream only", async () => {
    audit("auth.refresh.ok", { userId: user.userId });
    assert.equal((await rowsFor("auth.refresh.ok", user.userId)).length, 0);
  });

  test("an email address is never stored in clear", async () => {
    const email = "Someone.Unknown@Example.com";
    await req("POST", "/v1/auth/forgot-password", { body: { email } });
    const rows = await rowsFor("auth.password_reset.request_unknown");
    assert.ok(rows.length >= 1);
    const all = await query<{ details_json: string }>("SELECT details_json FROM audit_events");
    for (const r of all) assert.ok(!r.details_json.toLowerCase().includes("someone.unknown"), "no clear email");
    const details = JSON.parse(rows[0].details_json);
    assert.equal(details.emailHash, auditEmailHash("someone.unknown@example.com"), "hash ignores case");
    assert.equal(details.email, undefined);
  });

  test("secret-looking fields are redacted and oversized details are cut", () => {
    const row = toAuditRow("x.test", { userId: "u1", password: "hunter2", token: "abc" });
    const d = JSON.parse(row.details_json);
    assert.notEqual(d.password, "hunter2");
    assert.notEqual(d.token, "abc");
    const big = toAuditRow("x.test", { blob: "a".repeat(5000) });
    assert.deepEqual(JSON.parse(big.details_json), { truncated: true });
  });

  test("a typed username written straight to the row is hashed too", () => {
    const row = toAuditRow("x.test", { typedUsername: "SomeName" });
    const d = JSON.parse(row.details_json);
    assert.equal(d.typedUsername, undefined);
    assert.equal(d.usernameHash, auditUsernameHash("somename"));
  });

  test("LUMO_AUDIT_DB=0 turns the table writes off", async () => {
    process.env.LUMO_AUDIT_DB = "0";
    try {
      audit("x.disabled_check", { userId: user.userId });
    } finally {
      delete process.env.LUMO_AUDIT_DB;
    }
    assert.equal((await rowsFor("x.disabled_check")).length, 0);
  });
});

describe("AI key and provider changes", () => {
  test("setting, replacing and deleting a key are recorded without the key", async () => {
    const set = await req("PATCH", "/v1/settings", {
      token: user.token,
      body: { ai_configs_update: { provider: "openai", key: "sk-audit-secret-123456" } },
    });
    assert.equal(set.status, 200);
    await req("PATCH", "/v1/settings", {
      token: user.token,
      body: { ai_configs_update: { provider: "openai", key: "sk-audit-secret-654321" } },
    });
    await req("PATCH", "/v1/settings", {
      token: user.token,
      body: { ai_configs_update: { provider: "openai", key: null } },
    });
    const sets = await rowsFor("settings.ai_key.set", user.userId);
    assert.equal(sets.length, 2);
    assert.deepEqual(
      sets.map((r) => JSON.parse(r.details_json).replaced).sort(),
      [false, true],
    );
    const removed = await rowsFor("settings.ai_key.removed", user.userId);
    assert.equal(removed.length, 1);
    assert.equal(JSON.parse(removed[0].details_json).reason, "deleted");
    const all = await query<{ details_json: string }>("SELECT details_json FROM audit_events");
    for (const r of all) assert.ok(!r.details_json.includes("sk-audit-secret"), "key never stored");
  });

  test("a provider switch is recorded with from and to", async () => {
    await req("PATCH", "/v1/settings", { token: user.token, body: { ai_provider: "deepseek" } });
    const rows = await rowsFor("settings.ai_provider.changed", user.userId);
    assert.equal(rows.length, 1);
    assert.equal(JSON.parse(rows[0].details_json).to, "deepseek");
    // Same value again: no new event.
    await req("PATCH", "/v1/settings", { token: user.token, body: { ai_provider: "deepseek" } });
    assert.equal((await rowsFor("settings.ai_provider.changed", user.userId)).length, 1);
  });
});

describe("admin actions", () => {
  test("quota set, grant and reset name the admin and the account", async () => {
    const t = admin.token;
    assert.equal((await req("PUT", `/v1/admin/ai-quota/${user.userId}`, { token: t, body: { monthly_tokens: 1234 } })).status, 200);
    assert.equal((await req("POST", `/v1/admin/ai-quota/${user.userId}/grants`, { token: t, body: { tokens: 99 } })).status, 201);
    assert.equal((await req("DELETE", `/v1/admin/ai-quota/${user.userId}`, { token: t })).status, 200);
    for (const [event, key, value] of [
      ["admin.ai_quota.set", "monthlyLimit", 1234],
      ["admin.ai_quota.grant", "grantAmount", 99],
      ["admin.ai_quota.reset", null, null],
    ] as const) {
      const rows = await rowsFor(event, user.userId);
      assert.equal(rows.length, 1, event);
      assert.equal(rows[0].user_id, admin.userId);
      assert.equal(rows[0].target_user_id, user.userId);
      if (key) assert.equal(JSON.parse(rows[0].details_json)[key], value);
    }
  });
});

describe("GET /v1/admin/audit", () => {
  test("a regular account gets 403, no token gets 401", async () => {
    assert.equal((await req("GET", "/v1/admin/audit", { token: user.token })).status, 403);
    assert.equal((await req("GET", "/v1/admin/audit")).status, 401);
  });

  test("returns events newest first with usernames, matching the contract", async () => {
    const { status, body } = await req("GET", `/v1/admin/audit?userId=${user.userId}`, { token: admin.token });
    assert.equal(status, 200);
    const r = expectConforms(AdminAuditResponseSchema, body);
    assert.ok(r.items.length > 0);
    assert.equal(r.retentionDays, 180);
    for (const it of r.items) assert.ok(it.userId === user.userId || it.targetUserId === user.userId);
    const signin = r.items.find((i) => i.event === "auth.signin.ok");
    assert.equal(signin?.username, user.username);
    const sorted = [...r.items].sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : a.id < b.id ? 1 : -1));
    assert.deepEqual(r.items.map((i) => i.id), sorted.map((i) => i.id));
  });

  test("filters by exact event and by prefix", async () => {
    const exact = await req("GET", "/v1/admin/audit?event=admin.ai_quota.grant", { token: admin.token });
    assert.equal(exact.status, 200);
    assert.ok(exact.body.items.length >= 1);
    for (const it of exact.body.items) assert.equal(it.event, "admin.ai_quota.grant");
    const prefix = await req("GET", "/v1/admin/audit?event=admin.", { token: admin.token });
    assert.ok(prefix.body.items.length >= 3);
    for (const it of prefix.body.items) assert.ok(it.event.startsWith("admin."));
  });

  test("pages with the cursor without skipping or repeating", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/v1/admin/audit?limit=2${cursor ? `&before=${cursor}` : ""}`;
      const { status, body } = await req("GET", url, { token: admin.token });
      assert.equal(status, 200);
      for (const it of body.items) seen.push(it.id);
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 500);
    assert.equal(new Set(seen).size, seen.length, "no repeats");
    const total = await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events");
    assert.ok(seen.length >= Number(total?.n) - 5, "every event reachable");
  });

  test("a malformed cursor or filter is a 400", async () => {
    assert.equal((await req("GET", "/v1/admin/audit?before=bm90LWEtY3Vyc29y", { token: admin.token })).status, 400);
    assert.equal((await req("GET", "/v1/admin/audit?event=DROP%20TABLE", { token: admin.token })).status, 400);
    assert.equal((await req("GET", "/v1/admin/audit?limit=5000", { token: admin.token })).status, 400);
  });

  test("cursor encoding round-trips and rejects junk", () => {
    const c = encodeAuditCursor("2026-12-14T10:00:00.000Z", "ae_abcDEF123_-xyz");
    assert.deepEqual(decodeAuditCursor(c), { ts: "2026-12-14T10:00:00.000Z", id: "ae_abcDEF123_-xyz" });
    assert.equal(decodeAuditCursor("%%%"), null);
    assert.equal(decodeAuditCursor(Buffer.from("x|' OR 1=1").toString("base64url")), null);
  });
});

describe("account deletion", () => {
  test("the audit trail outlives the account, including the deletion itself", async () => {
    const gone = await newUserWithToken("audgone");
    const del = await req("DELETE", "/v1/user", { token: gone.token, body: { password: "password123" } });
    assert.equal(del.status, 200);
    assert.equal((await rowsFor("account.deleted", gone.userId)).length, 1);
    assert.ok((await rowsFor("auth.register", gone.userId)).length >= 1);
    const { body } = await req("GET", `/v1/admin/audit?userId=${gone.userId}`, { token: admin.token });
    const deleted = body.items.find((i: { event: string }) => i.event === "account.deleted");
    assert.ok(deleted);
    assert.equal(deleted.username, null, "the username goes with the account");
  });
});

describe("retention", () => {
  test("rows older than the retention period are pruned", async () => {
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString();
    await execute(
      `INSERT INTO audit_events (id, ts, event, details_json) VALUES ('ae_oldrowfortest', :ts, 'x.old', '{}')`,
      { ts: old },
    );
    const removed = await pruneAuditEvents(180);
    assert.ok(removed >= 1);
    assert.equal(await queryOne("SELECT id FROM audit_events WHERE id = 'ae_oldrowfortest'"), undefined);
  });
});
