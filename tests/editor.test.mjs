import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  createPasswordChecker,
  hashPassword,
  isPasswordHash,
  verifyPassword,
} from "../src/lib/editor/password.ts";
import { consumeLoginAttempt } from "../src/lib/editor/rate-limit.ts";
import {
  createSessionToken,
  isSameOrigin,
  isValidCsrf,
  parseAppOrigin,
  parseAppOrigins,
  safeRedirectPath,
  SESSION_SECONDS,
  sessionCookie,
  verifySessionToken,
} from "../src/lib/editor/session.ts";

const PASSWORD = "çok-gizli-şifre-ğ";
const keys = { secret: "s".repeat(32), passwordHash: "hash-a" };
const now = Date.UTC(2026, 11, 23, 9);

test("password hash round-trip", async () => {
  const hash = await hashPassword(PASSWORD);
  assert.ok(isPasswordHash(hash));
  assert.ok(!hash.includes("$"));
  assert.notEqual(hash, await hashPassword(PASSWORD));
  assert.equal(await verifyPassword(PASSWORD, hash), true);
  assert.equal(await verifyPassword(PASSWORD.normalize("NFD"), hash), true);
  assert.equal(await verifyPassword(`${PASSWORD}x`, hash), false);
});

test("malformed hashes are rejected", async () => {
  const hash = await hashPassword(PASSWORD);
  for (const bad of ["", "scrypt-v1", hash.slice(0, -1), `${hash}A`, hash.replace("v1", "v2")]) {
    assert.equal(isPasswordHash(bad), false);
    assert.equal(await verifyPassword(PASSWORD, bad), false);
  }
});

test("hash script reads stdin, prints only the hash and refuses argv", async () => {
  const script = fileURLToPath(new URL("../scripts/hash-editor-password.mjs", import.meta.url));
  const run = (args, input) =>
    spawnSync(process.execPath, [script, ...args], { input, encoding: "utf8" });

  const good = run([], `${PASSWORD}\n`);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(await verifyPassword(PASSWORD, good.stdout.trimEnd()), true);

  for (const bad of [run([PASSWORD], ""), run([], "kisa\n")]) {
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
  }
});

test("session is valid for eight hours", () => {
  const token = createSessionToken(keys, now);
  assert.ok(verifySessionToken(token, keys, now));
  assert.ok(verifySessionToken(token, keys, now + (SESSION_SECONDS - 1) * 1000));
  assert.equal(verifySessionToken(token, keys, now + SESSION_SECONDS * 1000), null);
});

test("tampered or missing session tokens are rejected", () => {
  const token = createSessionToken(keys, now);
  const [version, expiry, nonce, signature] = token.split(".");
  const flipped = (signature[0] === "A" ? "B" : "A") + signature.slice(1);

  for (const bad of [
    undefined,
    "",
    "v1",
    `${version}.${Number(expiry) + 60}.${nonce}.${signature}`,
    `${version}.${expiry}.${"A".repeat(22)}.${signature}`,
    `${version}.${expiry}.${nonce}.${flipped}`,
    `v2.${expiry}.${nonce}.${signature}`,
    `${token}A`,
  ]) {
    assert.equal(verifySessionToken(bad, keys, now), null);
  }
});

test("rotating the secret or the password revokes sessions", () => {
  const token = createSessionToken(keys, now);
  assert.equal(verifySessionToken(token, { ...keys, secret: "t".repeat(32) }, now), null);
  assert.equal(verifySessionToken(token, { ...keys, passwordHash: "hash-b" }, now), null);
});

test("CSRF token belongs to one session", () => {
  const first = verifySessionToken(createSessionToken(keys, now), keys, now);
  const token = createSessionToken(keys, now);
  const second = verifySessionToken(token, keys, now);

  assert.equal(isValidCsrf(second.csrfToken, second), true);
  for (const bad of [null, "", first.csrfToken, token.split(".")[3]]) {
    assert.equal(isValidCsrf(bad, second), false);
  }
});

test("origin must match exactly", () => {
  const origin = "https://saksi.example";
  assert.equal(isSameOrigin(origin, [origin]), true);
  for (const bad of [
    null,
    "null",
    "http://saksi.example",
    "https://saksi.example:8443",
    "https://saksi.example.evil.test",
    "https://a.saksi.example",
  ]) {
    assert.equal(isSameOrigin(bad, [origin, "https://other.example"]), false);
  }

  assert.equal(parseAppOrigin(origin, true), origin);
  assert.equal(parseAppOrigin("http://localhost:3000", false), "http://localhost:3000");
  assert.equal(parseAppOrigin("http://127.0.0.1:3000", false), "http://127.0.0.1:3000");
  assert.equal(parseAppOrigin("http://[::1]:3000", false), "http://[::1]:3000");
  for (const bad of ["http://192.168.1.20:3000", "http://saksi.example", "http://localhost.evil.test"]) {
    assert.equal(parseAppOrigin(bad, false), null);
  }
  for (const bad of [undefined, "", "saksi.example", `${origin}/`, "http://localhost:3000"]) {
    assert.equal(parseAppOrigin(bad, true), null);
  }
});

test("several addresses must each be exact, and one bad entry closes all", () => {
  const [a, b] = ["https://saksi.example", "https://other.example"];
  assert.deepEqual(parseAppOrigins(a, true), [a]);
  assert.deepEqual(parseAppOrigins(`${a}, ${b}`, true), [a, b]);
  assert.equal(isSameOrigin(b, [a, b]), true);
  assert.equal(isSameOrigin(`${a},${b}`, [a, b]), false);
  for (const bad of [undefined, "", ",", `${a},`, `${a},${b}/`, `${a},*`, `${a},http://localhost:3000`]) {
    assert.equal(parseAppOrigins(bad, true), null);
  }
  assert.equal(parseAppOrigins(`${a},http://localhost:3000`, false), null);
});

test("redirect targets stay inside the app", () => {
  for (const good of ["/", "/lab-results", "/pots/3", "/history?range=60"]) {
    assert.equal(safeRedirectPath(good), good);
  }
  for (const bad of [
    undefined,
    ["/history"],
    "",
    "history",
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/%5Cevil.test",
    "/\t/evil.test",
    "/history\n",
    "/../api",
    "/a//b",
    "javascript:alert(1)",
    "/api/editor/logout",
    "/editor/login",
    `/${"a".repeat(300)}`,
  ]) {
    assert.equal(safeRedirectPath(bad), "/");
  }
});

test("cookie is host-locked except on loopback HTTP", () => {
  const secure = sessionCookie("https://saksi.example");
  assert.match(secure.name, /^__Host-/);
  assert.deepEqual(secure.options, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_SECONDS,
  });

  const development = sessionCookie("http://localhost:3000");
  assert.doesNotMatch(development.name, /^__/);
  assert.equal(development.options.secure, false);
});

test("password checks above the cap are rejected and slots are released", async () => {
  const pending = [];
  const check = createPasswordChecker(
    2,
    () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  );

  const first = check("a", "h");
  const second = check("b", "h");
  assert.equal(await check("c", "h"), "busy");
  assert.equal(pending.length, 2);

  pending[0].resolve(true);
  assert.equal(await first, "valid");
  const third = check("d", "h");
  assert.equal(await check("e", "h"), "busy");

  pending[1].reject(new Error("scrypt failed"));
  await assert.rejects(second, /scrypt failed/);
  const fourth = check("f", "h");
  assert.equal(await check("g", "h"), "busy");

  pending[2].resolve(false);
  pending[3].resolve(true);
  assert.equal(await third, "invalid");
  assert.equal(await fourth, "valid");
});

// A stand-in database: these cover the decisions, not the SQL.
function fakeDatabase() {
  const counts = new Map();
  return {
    counts,
    $queryRaw: async (_sql, bucket) => {
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
      return [{ count: counts.get(bucket), retryAfterSeconds: 42 }];
    },
    $executeRaw: async () => 0,
  };
}

function limiter(db, production = true) {
  return (ip) =>
    consumeLoginAttempt(ip, keys.secret, { production, getDatabase: async () => db });
}

test("one address gets twenty attempts and never affects another", async () => {
  const db = fakeDatabase();
  const attempt = limiter(db);

  for (let i = 0; i < 20; i += 1) {
    assert.deepEqual(await attempt("203.0.113.7"), { status: "allowed" });
  }
  for (let i = 0; i < 100; i += 1) {
    assert.deepEqual(await attempt("203.0.113.7, 10.0.0.1"), {
      status: "limited",
      retryAfterSeconds: 42,
    });
  }
  for (let i = 0; i < 100; i += 1) {
    assert.deepEqual(await attempt(`198.51.100.${i}`), { status: "allowed" });
  }
  assert.ok([...db.counts.keys()].every((key) => /^ip:[0-9a-f]{64}$/.test(key)));
});

test("production needs a valid client IP; development falls back", async (t) => {
  t.mock.method(console, "error", () => {});
  const db = fakeDatabase();
  for (const bad of [null, "", "unknown", "203.0.113", "203.0.113.7:443", ", 203.0.113.7"]) {
    assert.deepEqual(await limiter(db)(bad), { status: "unavailable" });
  }
  assert.equal(db.counts.size, 0);
  assert.deepEqual(await limiter(db)("2001:DB8::1"), { status: "allowed" });
  assert.deepEqual(await limiter(db, false)(null), { status: "allowed" });
});

test("IPv6 addresses are counted per /64", async () => {
  const db = fakeDatabase();
  const attempt = limiter(db);
  for (const same of [
    "2001:db8:1:2::1",
    "2001:DB8:1:2:ffff:1:2:3",
    "2001:0db8:0001:0002:0:0:0:9",
  ]) {
    await attempt(same);
  }
  assert.equal(db.counts.size, 1);
  await attempt("2001:db8:1:3::1");
  assert.equal(db.counts.size, 2);
  await attempt("::ffff:192.0.2.1");
  await attempt("::ffff:192.0.2.2");
  assert.equal(db.counts.size, 4);
});

test("limiter fails closed when the database errors", async (t) => {
  t.mock.method(console, "error", () => {});
  const result = await consumeLoginAttempt("203.0.113.7", keys.secret, {
    production: true,
    getDatabase: async () => {
      throw new Error("down");
    },
  });
  assert.deepEqual(result, { status: "unavailable" });
});

// Route handlers run without a Next.js server: the hooks resolve the "@/" alias
// and replace the cookie store and the database client with stand-ins.
const ORIGIN = "https://saksi.example";
const COOKIE = "__Host-saksi-editor";
const runtime = { cookies: new Map(), written: [], db: null };
globalThis.__editorTest = runtime;

const stubs = {
  "server-only": "export {};",
  "next/headers": `
    const { cookies: jar, written } = globalThis.__editorTest;
    export const cookies = async () => ({
      get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
      set: (name, value, options) => written.push({ name, value, options }),
    });`,
  "@/lib/db": `
    const state = globalThis.__editorTest;
    export const prisma = {
      $queryRaw: (...args) => state.db.$queryRaw(...args),
      $executeRaw: (...args) => state.db.$executeRaw(...args),
    };`,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(stubs, specifier)) {
      const url = `data:text/javascript,${encodeURIComponent(stubs[specifier])}`;
      return { url, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    const local = specifier.startsWith("./") && context.parentURL?.includes("/src/");
    return nextResolve(local && !specifier.endsWith(".ts") ? `${specifier}.ts` : specifier, context);
  },
});

async function setup(t) {
  const passwordHash = await hashPassword(PASSWORD);
  const env = {
    NODE_ENV: "production",
    EDITOR_PASSWORD_HASH: passwordHash,
    EDITOR_SESSION_SECRET: keys.secret,
    APP_ORIGIN: ORIGIN,
    DATABASE_URL: "postgresql://stand-in.invalid/none",
    DEMO_MODE: "1",
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  runtime.cookies.clear();
  runtime.written.length = 0;
  runtime.db = fakeDatabase();
  return { passwordHash, secret: keys.secret };
}

function signIn(config) {
  const token = createSessionToken(config);
  runtime.cookies.set(COOKIE, token);
  return verifySessionToken(token, config).csrfToken;
}

function login(body, headers = {}) {
  return new Request(`${ORIGIN}/api/editor/session`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "x-forwarded-for": "203.0.113.7",
      ...headers,
    },
    body,
    duplex: "half",
  });
}

test("login route sets the session cookie only for the right password", async (t) => {
  const config = await setup(t);
  const { POST } = await import("../src/app/api/editor/session/route.ts");

  assert.equal((await POST(login(JSON.stringify({ password: "yanlış-parola" })))).status, 401);
  assert.equal(
    (await POST(login(JSON.stringify({ password: PASSWORD }), { origin: "https://evil.test" })))
      .status,
    403,
  );
  assert.equal(runtime.written.length, 0);

  assert.equal((await POST(login(JSON.stringify({ password: PASSWORD })))).status, 200);
  assert.equal(runtime.written.length, 1);
  assert.equal(runtime.written[0].name, COOKIE);
  assert.ok(verifySessionToken(runtime.written[0].value, config));
});

test("login route stops reading an oversized streamed body", async (t) => {
  await setup(t);
  const { POST } = await import("../src/app/api/editor/session/route.ts");

  let sent = 0;
  const body = new ReadableStream({
    pull(controller) {
      sent += 1;
      if (sent > 1000) controller.close();
      else controller.enqueue(new Uint8Array(1024).fill(97));
    },
  });

  const request = login(body);
  assert.equal(request.headers.get("content-length"), null);
  assert.equal((await POST(request)).status, 413);
  assert.ok(sent < 10, `read ${sent} chunks`);
  assert.equal(runtime.db.counts.size, 0);
});

test("login route answers 429 and 503 with Retry-After", async (t) => {
  await setup(t);
  const { POST } = await import("../src/app/api/editor/session/route.ts");
  const body = JSON.stringify({ password: PASSWORD });

  const burst = await Promise.all([1, 2, 3, 4].map(() => POST(login(body))));
  assert.deepEqual(burst.map((response) => response.status).sort(), [200, 200, 503, 503]);
  assert.ok(burst.find((response) => response.status === 503).headers.get("retry-after"));
  assert.equal((await POST(login(body))).status, 200);

  for (const bucket of runtime.db.counts.keys()) runtime.db.counts.set(bucket, 20);
  const limited = await POST(login(body));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "42");
});

test("logout works in demo view, data writes do not", async (t) => {
  const config = await setup(t);
  const { POST } = await import("../src/app/api/editor/logout/route.ts");
  const { requireEditorWrite } = await import("../src/lib/editor/guard.ts");
  const csrf = signIn(config);
  runtime.cookies.set("gorunum", "demo");

  const request = (token) =>
    new Request(`${ORIGIN}/api/editor/logout`, {
      method: "POST",
      headers: { origin: ORIGIN, "x-csrf-token": token },
    });

  const write = await requireEditorWrite(request(csrf));
  assert.equal(write.ok, false);
  assert.equal(write.response.status, 403);
  assert.equal((await write.response.json()).code, "demo_view");

  assert.equal((await POST(request("wrong"))).status, 403);
  assert.equal(runtime.written.length, 0);
  assert.equal((await POST(request(csrf))).status, 200);
  assert.deepEqual(
    [runtime.written[0].name, runtime.written[0].value, runtime.written[0].options.maxAge],
    [COOKIE, "", 0],
  );

  runtime.cookies.set("gorunum", "canli");
  assert.deepEqual(await requireEditorWrite(request(csrf)), { ok: true });
});
