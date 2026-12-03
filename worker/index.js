const SESSION_DAYS = 7;
const COOKIE = "ecd_session";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}
function cookie(request, name) {
  const part = (request.headers.get("Cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : "";
}
function cookieHeader(token, maxAge) {
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function id() { return crypto.randomUUID().replaceAll("-", ""); }
async function body(request) {
  try { return await request.json(); } catch { throw new Error("Invalid JSON."); }
}
async function currentUser(request, env) {
  const token = cookie(request, COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT u.id,u.email,u.role,u.region,u.panels FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1"
  ).bind(await digest(token), Date.now()).first();
  if (!row) return null;
  let assignedPanels = [];
  try { assignedPanels = JSON.parse(row.panels || '["access"]'); } catch { assignedPanels = ["access"]; }
  return { ...row, panels: row.role === "ADMIN" ? ["*"] : (Array.isArray(assignedPanels) ? assignedPanels : ["access"]) };
}
async function requireUser(request, env) {
  const user = await currentUser(request, env);
  return user;
}
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
async function ensureLoginActivityTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS login_activity (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL UNIQUE,
    login_at TEXT NOT NULL,
    logout_at TEXT,
    ip_address TEXT,
    user_agent TEXT
  )`).run();
}
async function saveSession(user, env, request) {
  await ensureLoginActivityTable(env);
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  const sessionId = id();
  const loginAt = new Date(now).toISOString();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at<=?").bind(now).run();
  await env.DB.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)")
    .bind(sessionId, user.id, await digest(token), now + SESSION_DAYS * 86400000, now).run();
  await env.DB.prepare("INSERT INTO login_activity(id,user_id,session_id,login_at,ip_address,user_agent) VALUES(?,?,?,?,?,?)")
    .bind(id(), user.id, sessionId, loginAt, request.headers.get("CF-Connecting-IP") || null, request.headers.get("User-Agent") || null).run();
  return token;
}
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "GET" && path === "/api/health") return json({ ok: true });

  if (request.method === "POST" && path === "/api/auth/login") {
    const input = await body(request);
    const email = String(input.email || "").trim().toLowerCase();
    if (!validEmail(email)) return json({ error: "Enter a valid email address." }, 400);
    let user = await env.DB.prepare("SELECT id,email,role,region,panels FROM users WHERE email=? AND active=1").bind(email).first();
    if (user) {
      let assignedPanels = [];
      try { assignedPanels = JSON.parse(user.panels || '["access"]'); } catch { assignedPanels = ["access"]; }
      user.panels = user.role === "ADMIN" ? ["*"] : (Array.isArray(assignedPanels) ? assignedPanels : ["access"]);
    }

    // Bootstrap the first administrator using the ADMIN_EMAIL Worker secret.
    if (!user) {
      const admins = await env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE role='ADMIN'").first();
      const configuredEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
      if (!admins.total && configuredEmail && email === configuredEmail) {
        const adminId = id();
        await env.DB.prepare("INSERT INTO users(id,email,role,region,active,created_at) VALUES(?,?,'ADMIN','All',1,?)")
          .bind(adminId, email, new Date().toISOString()).run();
        user = { id: adminId, email, role: "ADMIN", region: "All" };
      }
    }
    if (!user) return json({ error: "This email address does not have an active account." }, 401);
    const token = await saveSession(user, env, request);
    return json({ user }, 200, { "Set-Cookie": cookieHeader(token, SESSION_DAYS * 86400) });
  }

  if (request.method === "POST" && path === "/api/auth/logout") {
    const token = cookie(request, COOKIE);
    if (token) {
      await ensureLoginActivityTable(env);
      const session = await env.DB.prepare("SELECT id FROM sessions WHERE token_hash=?").bind(await digest(token)).first();
      if (session) {
        await env.DB.prepare("UPDATE login_activity SET logout_at=? WHERE session_id=? AND logout_at IS NULL")
          .bind(new Date().toISOString(), session.id).run();
        await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(session.id).run();
      }
    }
    return json({ ok: true }, 200, { "Set-Cookie": cookieHeader("", 0) });
  }

  if (request.method === "GET" && path === "/api/auth/me") {
    const user = await requireUser(request, env);
    return user ? json({ user }) : json({ error: "Not signed in." }, 401);
  }

  const publicReceiptMatch = path.match(/^\/api\/public\/receipt\/([a-f0-9-]{36})$/i);
  if (publicReceiptMatch) {
    const token = publicReceiptMatch[1];
    const row = await env.DB.prepare("SELECT record_json FROM receipts WHERE json_extract(record_json, '$.publicToken')=?").bind(token).first();
    if (!row) return json({ error: "This acknowledgement link is invalid or unavailable." }, 404);
    const receipt = JSON.parse(row.record_json);
    if (request.method === "GET") return json({ receipt: { id: receipt.id, resourceName: receipt.resourceName, region: receipt.region, localBoard: receipt.localBoard, recName: receipt.recName, forwardedQuantity: receipt.forwardedQuantity, recReceiptDeadline: receipt.recReceiptDeadline, recAcknowledgement: receipt.recAcknowledgement || "" } });
    if (request.method === "POST") {
      if ((Number(receipt.stage) || 0) < 3) return json({ error: "The regional office has not dispatched this receipt to the REC yet." }, 409);
      if (receipt.recAcknowledgement) return json({ error: "This receipt has already been acknowledged. Contact your regional office for corrections." }, 409);
      const input = await body(request);
      const acknowledgement = String(input.acknowledgement || "");
      const received = acknowledgement !== "not-received";
      const receivedDate = String(input.receivedDate || "");
      const quantity = Number(input.quantity);
      const receiverName = String(input.receiverName || "").trim().slice(0,100);
      const designation = String(input.designation || "").trim().slice(0,100);
      const receiverEmail = String(input.receiverEmail || "").trim().toLowerCase().slice(0,254);
      if (!["received-within-deadline","received-after-deadline","not-received"].includes(acknowledgement)) return json({ error: "Select a valid acknowledgement." }, 400);
      if (received && (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate) || !Number.isInteger(quantity) || quantity < 1 || quantity > Number(receipt.forwardedQuantity) || !receiverName || !designation || !validEmail(receiverEmail))) return json({ error: "Enter a valid date, quantity, receiver name, designation and receiver email. Quantity cannot exceed the dispatched amount." }, 400);
      receipt.recAcknowledgement = acknowledgement; receipt.recReceivedDate = received ? receivedDate : ""; receipt.recReceivedQuantity = received ? quantity : 0; receipt.recReceivedName = receiverName; receipt.recReceivedDesignation = designation; receipt.recReceivedEmail = receiverEmail; receipt.stage = 4; receipt.updatedAt = new Date().toISOString();
      receipt.timeline = [...(Array.isArray(receipt.timeline) ? receipt.timeline : []), { stage: 4, event: acknowledgement === "not-received" ? "REC reported the resource was not received" : "REC confirmed receipt through public acknowledgement link", completedAt: receipt.updatedAt, status: acknowledgement, acknowledgement }];
      await env.DB.prepare("UPDATE receipts SET record_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(receipt), receipt.updatedAt, String(receipt.id)).run();
      return json({ ok: true, message: "Your acknowledgement has been submitted." });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  if (path.startsWith("/api/")) {
    const user = await requireUser(request, env);
    if (!user) return json({ error: "Please sign in to continue." }, 401);
    const isAdmin = user.role === "ADMIN";

    if (path === "/api/admin/login-activity") {
      if (!isAdmin) return json({ error: "Admin access is required." }, 403);
      if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      await ensureLoginActivityTable(env);
      const { results: events } = await env.DB.prepare(`
        SELECT la.id, u.email, u.role, u.region, la.login_at AS loginAt,
          la.logout_at AS logoutAt, la.ip_address AS ipAddress, la.user_agent AS userAgent
        FROM login_activity la JOIN users u ON u.id=la.user_id
        ORDER BY la.login_at DESC LIMIT 500
      `).all();
      const { results: users } = await env.DB.prepare(`
        SELECT u.id, u.email, u.role, u.region, u.active,
          COUNT(la.id) AS totalLogins, MAX(la.login_at) AS lastLogin,
          SUM(CASE WHEN la.logout_at IS NULL AND s.expires_at>? THEN 1 ELSE 0 END) AS activeSessions
        FROM users u
        LEFT JOIN login_activity la ON la.user_id=u.id
        LEFT JOIN sessions s ON s.id=la.session_id
        GROUP BY u.id, u.email, u.role, u.region, u.active
        ORDER BY lastLogin DESC, u.email COLLATE NOCASE
      `).bind(Date.now()).all();
      return json({ events, users });
    }

    if (path === "/api/admin/users") {
      if (!isAdmin) return json({ error: "Admin access is required." }, 403);
      const allowedPanels = ["classrooms", "access", "materials", "requests", "receipts", "kgii-assessment"];
      const cleanPanels = value => [...new Set((Array.isArray(value) ? value : ["access"]).filter(panel => allowedPanels.includes(panel)))];
      if (request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT id,email,region,panels,active,created_at AS createdAt FROM users WHERE role!='ADMIN' ORDER BY created_at DESC").all();
        return json({ users: results.map(u => {
          let panels = [];
          try { panels = JSON.parse(u.panels || '["access"]'); } catch { panels = ["access"]; }
          return { ...u, panels: cleanPanels(panels), active: !!u.active };
        }) });
      }
      if (request.method === "POST") {
        const input = await body(request);
        const email = String(input.email || "").trim().toLowerCase();
        const region = String(input.region || "").trim();
        const panels = cleanPanels(input.panels);
        if (!validEmail(email)) return json({ error: "Enter a valid email address." }, 400);
        if (!region) return json({ error: "Select a region." }, 400);
        if (!panels.length) return json({ error: "Assign at least one panel." }, 400);
        const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
        if (exists) return json({ error: "This email already has an account." }, 409);
        const user = { id: id(), email, region, panels, active: true, createdAt: new Date().toISOString() };
        await env.DB.prepare("INSERT INTO users(id,email,role,region,panels,active,created_at) VALUES(?,?,'REGION',?,?,1,?)").bind(user.id,email,region,JSON.stringify(panels),user.createdAt).run();
        return json({ user });
      }
      if (request.method === "PATCH") {
        const input = await body(request);
        const target = await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='REGION'").bind(String(input.id || "")).first();
        if (!target) return json({ error: "User not found." }, 404);
        if (input.region) await env.DB.prepare("UPDATE users SET region=? WHERE id=?").bind(String(input.region).trim(), target.id).run();
        if (Array.isArray(input.panels)) {
          const panels = cleanPanels(input.panels);
          if (!panels.length) return json({ error: "Assign at least one panel." }, 400);
          await env.DB.prepare("UPDATE users SET panels=? WHERE id=?").bind(JSON.stringify(panels), target.id).run();
        }
        if (typeof input.active === "boolean") await env.DB.prepare("UPDATE users SET active=? WHERE id=?").bind(input.active ? 1 : 0, target.id).run();
        return json({ ok: true });
      }
      return json({ error: "Method not allowed." }, 405);
    }

    if (path === "/api/receipts") {
      if (!isAdmin) return json({ error: "Admin access is required." }, 403);
      if (request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT record_json FROM receipts ORDER BY updated_at DESC").all();
        return json({ receipts: results.map(row => JSON.parse(row.record_json)) });
      }
      if (request.method === "DELETE") {
        const input = await body(request);
        const receiptId = String(input.id || "").trim();
        if (!receiptId) return json({ error: "Receipt ID is required." }, 400);
        await env.DB.prepare("DELETE FROM receipts WHERE id=?").bind(receiptId).run();
        return json({ ok: true });
      }
      if (request.method === "POST") {
        const input = await body(request);
        const receipt = input.receipt;
        if (!receipt?.id || !Number.isInteger(Number(receipt.stage)) || Number(receipt.stage) < 1 || Number(receipt.stage) > 4) return json({ error: "Receipt details are incomplete." }, 400);
        const { reminderEvents, ...record } = receipt;
        record.timeline = (Array.isArray(receipt.timeline) ? receipt.timeline : []).filter(event => event.kind !== "reminder").map(event => {
          const { senderEmail, receiverEmail, notifyEmails, emailedTo, emailStatus, emailError, ...stageEvent } = event;
          return stageEvent;
        });
        record.updatedAt = new Date().toISOString();
        await env.DB.prepare("INSERT INTO receipts(id,record_json,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json,updated_at=excluded.updated_at")
          .bind(String(record.id), JSON.stringify(record), record.updatedAt).run();
        return json({ receipt: record });
      }
      return json({ error: "Method not allowed." }, 405);
    }

    if (path === "/api/red-flags") {
      if (request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT flag_key,reason_json FROM red_flag_reasons").all();
        const reasons = {};
        for (const row of results) {
          const reason = JSON.parse(row.reason_json);
          if (isAdmin || user.region === "All" || reason.region === user.region) reasons[row.flag_key] = reason;
        }
        return json({ reasons });
      }
      if (request.method === "POST") {
        const input = await body(request);
        const key = String(input.key || "").trim();
        const reason = input.reason;
        if (!key || !reason || !String(reason.reason || "").trim() || !String(reason.name || "").trim() || !String(reason.designation || "").trim()) return json({ error: "Complete the reason, name and designation." }, 400);
        if (!isAdmin && user.region !== "All" && reason.region !== user.region) return json({ error: "You can only save reasons for your assigned region." }, 403);
        const saved = { ...reason, region: isAdmin || user.region === "All" ? String(reason.region || "").trim() : user.region, submittedBy: user.email, updatedAt: new Date().toISOString() };
        await env.DB.prepare("INSERT INTO red_flag_reasons(flag_key,region,reason_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(flag_key) DO UPDATE SET region=excluded.region,reason_json=excluded.reason_json,updated_at=excluded.updated_at")
          .bind(key, saved.region, JSON.stringify(saved), saved.updatedAt).run();
        return json({ ok: true, reason: saved });
      }
      if (request.method === "DELETE") {
        const input = await body(request);
        const key = String(input.key || "").trim();
        if (!key) return json({ error: "Select a saved reason to delete." }, 400);
        const existing = await env.DB.prepare("SELECT region,reason_json FROM red_flag_reasons WHERE flag_key=?").bind(key).first();
        if (!existing) return json({ error: "This saved reason no longer exists." }, 404);
        if (!isAdmin && user.region !== "All" && existing.region !== user.region) {
          return json({ error: "You can only delete reasons in your assigned region." }, 403);
        }
        await env.DB.prepare("DELETE FROM red_flag_reasons WHERE flag_key=?").bind(key).run();
        return json({ ok: true, deletedKey: key });
      }
      return json({ error: "Method not allowed." }, 405);
    }
    return json({ error: "Not found." }, 404);
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    try {
      if (new URL(request.url).pathname.startsWith("/api/")) return await handleApi(request, env);
      return await env.ASSETS.fetch(request);
    } catch (error) {
      console.error("ECD Resource Hub request failed:", error);
      return json({ error: "The service could not complete this request." }, 500);
    }
  },
};
