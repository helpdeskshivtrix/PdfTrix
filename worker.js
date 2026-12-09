/**
 * PdfTrix by ShivTrix Enterprises - Cloudflare Worker + D1 Multi-Tenant Auth
 * - Single Super Admin authenticated via SUPER_ADMIN_SECRET (timing-safe check + D1 session token)
 * - Super Admin creates/updates/suspends client accounts (e.g., client01) in Cloudflare D1
 * - Client login & session verification via Cloudflare D1
 * - Serves ./www static PWA when deployed with Cloudflare Workers Static Assets
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400"
};

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json;charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS
    }
  });
}

function normCode(v) {
  return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
}

function normUser(u) {
  return String(u || "").trim().toLowerCase().replace(/[^a-z0-9@._-]/g, "");
}

function bufToHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBuf(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pw)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return `pbkdf2$100000$${bufToHex(salt)}$${bufToHex(bits)}`;
}

async function verifyPassword(pw, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iters = Number(parts[1]);
  const salt = hexToBuf(parts[2]);
  const expected = parts[3];
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pw)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" }, key, 256);
  const actual = bufToHex(bits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function timingSafeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function ensureTables(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS clients (
      client_id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      company_name TEXT NOT NULL,
      contact_name TEXT DEFAULT '',
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      apps_script_url TEXT DEFAULT '',
      sheet_id TEXT DEFAULT '',
      plan_notes TEXT DEFAULT 'Standard',
      status TEXT DEFAULT 'ACTIVE',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      client_id TEXT NOT NULL,
      username TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`)
  ]);
}

async function createSession(db, role, clientId, username) {
  const token = bufToHex(crypto.getRandomValues(new Uint8Array(24)));
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  await db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()).run();
  await db.prepare("INSERT INTO sessions (token, role, client_id, username, expires_at) VALUES (?, ?, ?, ?, ?)")
    .bind(token, role, clientId, username, expiresAt).run();
  return token;
}

async function requireSession(db, token, expectedRole) {
  const clean = String(token || "").trim();
  if (!clean) {
    const e = new Error("Session expired or missing. Please sign in again.");
    e.statusCode = 401;
    throw e;
  }
  const row = await db.prepare("SELECT * FROM sessions WHERE token = ?").bind(clean).first();
  if (!row || Number(row.expires_at) < Date.now()) {
    if (row) await db.prepare("DELETE FROM sessions WHERE token = ?").bind(clean).run();
    const e = new Error("Session expired. Please sign in again.");
    e.statusCode = 401;
    throw e;
  }
  if (expectedRole && row.role !== expectedRole) {
    const e = new Error("Unauthorized for this role.");
    e.statusCode = 403;
    throw e;
  }
  return row;
}

async function handleApi(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const db = env.DB;
  if (!db) {
    return jsonRes({ status: "error", ok: false, message: "Cloudflare D1 binding 'DB' is missing in wrangler.toml." }, 500);
  }
  await ensureTables(db);

  const nowIso = new Date().toISOString();

  if (request.method === "GET") {
    return jsonRes({
      status: "ok",
      ok: true,
      service: "PdfTrix by ShivTrix Enterprises Cloudflare D1 Auth API",
      version: "1.0.0-cf",
      timestamp: nowIso
    });
  }

  if (request.method !== "POST") {
    return jsonRes({ status: "error", ok: false, message: "Method not allowed" }, 405);
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 1000000) return jsonRes({ status: "error", ok: false, message: "Payload too large" }, 413);
    body = JSON.parse(raw);
  } catch (_) {
    return jsonRes({ status: "error", ok: false, message: "Invalid JSON payload" }, 400);
  }

  const action = String(body.action || "").trim();

  try {
    if (action === "ping") {
      return jsonRes({ status: "ok", ok: true, service: "PdfTrix Cloudflare D1", version: "1.0.0-cf" });
    }

    // 1. SUPER ADMIN LOGIN
    if (action === "super_login") {
      const secret = String(env.SUPER_ADMIN_SECRET || "").trim();
      if (!secret || secret.length < 6) {
        return jsonRes({ status: "error", ok: false, message: "SUPER_ADMIN_SECRET is not configured in Cloudflare Worker Secrets." }, 500);
      }
      const supplied = String(body.secret || body.super_secret || "").trim();
      if (!timingSafeEqual(supplied, secret)) {
        return jsonRes({ status: "error", ok: false, message: "Invalid Super Admin key." }, 401);
      }
      const token = await createSession(db, "SUPER", "MASTER", "SUPERADMIN");
      return jsonRes({ status: "ok", ok: true, auth_token: token });
    }

    // 2. SUPER ADMIN: LIST CLIENTS
    if (action === "super_list_clients" || action === "super_list_tenants") {
      await requireSession(db, body.auth_token, "SUPER");
      const res = await db.prepare(
        "SELECT client_id, username, company_name, contact_name, email, phone, plan_notes, status, created_at, updated_at FROM clients ORDER BY created_at DESC"
      ).all();
      const clients = res.results || [];
      return jsonRes({ status: "ok", ok: true, clients, tenants: clients });
    }

    // 3. SUPER ADMIN: CREATE OR UPDATE CLIENT (e.g., client01)
    if (action === "super_upsert_client" || action === "super_upsert_tenant") {
      await requireSession(db, body.auth_token, "SUPER");
      const username = normUser(body.username || body.company_id);
      const password = String(body.password || body.admin_pin || "");
      const companyName = String(body.company_name || "").trim();
      const contactName = String(body.contact_name || body.admin_name || "").trim();
      const email = String(body.email || body.admin_email || "").trim();
      const phone = String(body.phone || "").trim();
      const planNotes = String(body.plan_notes || "Standard").trim();

      if (!username || username.length < 2) {
        return jsonRes({ status: "error", ok: false, message: "Client username (e.g. client01) is required." }, 400);
      }
      if (!companyName) {
        return jsonRes({ status: "error", ok: false, message: "Client / Business name is required." }, 400);
      }

      const existing = await db.prepare("SELECT * FROM clients WHERE username = ?").bind(username).first();
      if (!existing && password.length < 6) {
        return jsonRes({ status: "error", ok: false, message: "Password must be at least 6 characters for a new client." }, 400);
      }
      if (password && password.length < 6) {
        return jsonRes({ status: "error", ok: false, message: "New password must be at least 6 characters." }, 400);
      }

      const pwHash = password ? await hashPassword(password) : existing.password_hash;

      if (existing) {
        await db.prepare(`
          UPDATE clients
          SET password_hash = ?, company_name = ?, contact_name = ?, email = ?, phone = ?, plan_notes = ?, status = 'ACTIVE', updated_at = ?
          WHERE client_id = ?
        `).bind(pwHash, companyName, contactName, email, phone, planNotes, nowIso, existing.client_id).run();

        const updated = await db.prepare("SELECT client_id, username, company_name, contact_name, email, phone, plan_notes, status, created_at, updated_at FROM clients WHERE client_id = ?")
          .bind(existing.client_id).first();
        return jsonRes({ status: "ok", ok: true, message: `Updated client ${companyName} (${username})`, client: updated });
      } else {
        const clientId = "CL-" + normCode(username).slice(0, 12) + "-" + Math.random().toString(36).slice(2, 5).toUpperCase();
        await db.prepare(`
          INSERT INTO clients (client_id, username, password_hash, company_name, contact_name, email, phone, plan_notes, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
        `).bind(clientId, username, pwHash, companyName, contactName, email, phone, planNotes, nowIso, nowIso).run();

        const created = await db.prepare("SELECT client_id, username, company_name, contact_name, email, phone, plan_notes, status, created_at, updated_at FROM clients WHERE client_id = ?")
          .bind(clientId).first();
        return jsonRes({ status: "ok", ok: true, message: `Created client ${companyName} (${username})`, client: created });
      }
    }

    // 4. SUPER ADMIN: SUSPEND / ACTIVATE CLIENT
    if (action === "super_toggle_client" || action === "super_toggle_status") {
      await requireSession(db, body.auth_token, "SUPER");
      const cid = String(body.client_id || body.company_id || "").trim();
      const nextStatus = body.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE";
      await db.prepare("UPDATE clients SET status = ?, updated_at = ? WHERE client_id = ?").bind(nextStatus, nowIso, cid).run();
      return jsonRes({ status: "ok", ok: true });
    }

    // 5. CLIENT LOGIN (e.g., client01 + password)
    if (action === "client_login" || action === "admin_login") {
      const username = normUser(body.username || body.company_id || body.email);
      const password = String(body.password || body.pin || body.admin_pin || "");
      if (!username || !password) {
        return jsonRes({ status: "error", ok: false, message: "Enter your username and password." }, 400);
      }

      const client = await db.prepare("SELECT * FROM clients WHERE username = ?").bind(username).first();
      if (!client || !(await verifyPassword(password, client.password_hash))) {
        return jsonRes({ status: "error", ok: false, message: "Invalid username or password." }, 401);
      }

      if (String(client.status || "ACTIVE").toUpperCase() !== "ACTIVE") {
        return jsonRes({ status: "error", ok: false, message: "This client account is suspended." }, 403);
      }

      const token = await createSession(db, "CLIENT", client.client_id, client.username);
      return jsonRes({
        status: "ok",
        ok: true,
        authorized: true,
        auth_token: token,
        client: {
          client_id: client.client_id,
          username: client.username,
          company_name: client.company_name,
          contact_name: client.contact_name || "",
          email: client.email || "",
          phone: client.phone || "",
          plan_notes: client.plan_notes || "Standard",
          status: client.status
        }
      });
    }

    // 6. CLIENT SESSION VERIFY
    if (action === "client_verify") {
      const sess = await requireSession(db, body.auth_token, "CLIENT");
      const client = await db.prepare("SELECT client_id, username, company_name, contact_name, email, phone, plan_notes, status FROM clients WHERE client_id = ?")
        .bind(sess.client_id).first();
      if (!client || String(client.status).toUpperCase() !== "ACTIVE") {
        return jsonRes({ status: "error", ok: false, message: "Client account inactive or suspended." }, 403);
      }
      return jsonRes({ status: "ok", ok: true, authorized: true, client });
    }

    // 7. LOGOUT
    if (action === "auth_logout" || action === "logout") {
      if (body.auth_token) {
        await db.prepare("DELETE FROM sessions WHERE token = ?").bind(String(body.auth_token)).run();
      }
      return jsonRes({ status: "ok", ok: true });
    }

    return jsonRes({ status: "error", ok: false, message: `Unknown action: ${action}` }, 400);
  } catch (err) {
    const code = Number(err && err.statusCode) || 500;
    return jsonRes({ status: "error", ok: false, message: err.message || "Internal server error" }, code);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname === "/api/auth" || url.pathname.startsWith("/api/")) {
      return handleApi(request, env);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("PdfTrix by ShivTrix Enterprises Cloudflare Worker active", { status: 200 });
  }
};
