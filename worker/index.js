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
function regionKey(value) { const raw = String(value || "").trim(); const aliases = { "1|SO":"southern", "2|CE":"central", "3|UC":"upper chitral", "4|LC":"lower chitral", "5|GY":"gupis-yasin", "6|IP":"ishkoman-puniyal", "7|HZ":"hunza", "8|GL":"gilgit" }; const key = raw.toLowerCase(); return aliases[key] || raw.replace(/_\d+$/, "").replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase(); }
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
    const row = await env.DB.prepare("SELECT record_json FROM receipts WHERE json_extract(record_json, '$.publicToken')=? OR EXISTS (SELECT 1 FROM json_each(record_json, '$.recDispatches') WHERE json_extract(value, '$.publicToken')=?)").bind(token, token).first();
    if (!row) return json({ error: "This acknowledgement link is invalid or unavailable." }, 404);
    const receipt = JSON.parse(row.record_json);
    const dispatches = Array.isArray(receipt.recDispatches) ? receipt.recDispatches : [];
    const allocationIndex = dispatches.findIndex(item => item.publicToken === token);
    const allocation = allocationIndex >= 0 ? dispatches[allocationIndex] : null;
    const expected = Number(allocation?.forwardedQuantity ?? receipt.forwardedQuantity ?? 0);
    const target = allocation || receipt;
    if (request.method === "GET") return json({ receipt: {
      id: receipt.id, resourceName: receipt.resourceName, region: receipt.region,
      localBoard: target.localBoard || receipt.localBoard, recName: target.recName || receipt.recName,
      forwardedQuantity: expected, recReceiptDeadline: target.recReceiptDeadline || receipt.recReceiptDeadline,
      recAcknowledgement: target.recAcknowledgement || receipt.recAcknowledgement || "",
      recReceivedQuantity: target.recReceivedQuantity ?? receipt.recReceivedQuantity ?? null,
    }});
    if (request.method === "POST") {
      if (allocation ? (allocation.recAcknowledgement || allocation.status === "acknowledged") : ((Number(receipt.stage) || 0) < 3 || receipt.recAcknowledgement)) {
        return json({ error: "This dispatch has already been acknowledged or is not yet available." }, 409);
      }
      const input = await body(request);
      const acknowledgement = String(input.acknowledgement || "");
      const receivedDate = String(input.receivedDate || "");
      const quantity = Number(input.quantity);
      const receiverName = String(input.receiverName || "").trim().slice(0,100);
      const designation = String(input.designation || "").trim().slice(0,100);
      const receiverEmail = String(input.receiverEmail || "").trim().toLowerCase().slice(0,254);
      if (!["received-within-deadline","received-after-deadline","not-received"].includes(acknowledgement)) return json({ error: "Select a valid acknowledgement." }, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate) || !Number.isInteger(quantity) || quantity < 0 || quantity > expected || !receiverName || !designation || !validEmail(receiverEmail)) return json({ error: "Enter a valid date, actual quantity received, receiver name, designation and email. Quantity must be between zero and the dispatched quantity." }, 400);
      if ((quantity === 0 && acknowledgement !== "not-received") || (quantity > 0 && acknowledgement === "not-received")) return json({ error: "Select 'Not received' only when the actual quantity received is zero." }, 400);
      const completedAt = new Date().toISOString();
      const result = {
        recAcknowledgement: quantity === 0 || acknowledgement === "not-received" ? "not-received" : acknowledgement,
        recReceivedDate: receivedDate, recReceivedQuantity: quantity, recReceivedName: receiverName,
        recReceivedDesignation: designation, recReceivedEmail: receiverEmail,
        shortageReason: "",
        status: "acknowledged", acknowledgedAt: completedAt,
      };
      if (allocation) dispatches[allocationIndex] = { ...allocation, ...result };
      else Object.assign(receipt, result);
      receipt.recDispatches = dispatches;
      const allAcknowledged = dispatches.length > 0 && dispatches.every(item => item.status === "acknowledged" || item.recAcknowledgement);
      const remainingStock = Number(receipt.physicalRemainingQuantity ?? 0);
      if ((allAcknowledged && remainingStock === 0) || (!dispatches.length && result.recAcknowledgement)) receipt.stage = 4;
      else receipt.stage = 3;
      receipt.updatedAt = completedAt;
      receipt.timeline = [...(Array.isArray(receipt.timeline) ? receipt.timeline : []), {
        stage: 4, allocationId: allocation?.id || "", recName: target.recName || receipt.recName,
        event: "REC " + (target.recName || receipt.recName || "") + " acknowledged receipt",
        completedAt, status: result.recAcknowledgement, expectedQuantity: expected,
        actualQuantity: quantity, difference: expected - quantity,
      }];
      await env.DB.prepare("UPDATE receipts SET record_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(receipt), completedAt, String(receipt.id)).run();
      return json({ ok: true, complete: receipt.stage === 4, message: "Your acknowledgement has been recorded. Thank you." });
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
      if (!isAdmin && !(Array.isArray(user.panels) && user.panels.includes("receipts"))) return json({ error: "Delivery Receipts panel access is required." }, 403);
      if (request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT record_json FROM receipts ORDER BY updated_at DESC").all();
        const records = results.map(row => JSON.parse(row.record_json));
        return json({ receipts: isAdmin ? records : records.filter(receipt => receipt.region === user.region) });
      }
      if (request.method === "DELETE") {
        if (!isAdmin) return json({ error: "Admin access is required." }, 403);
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
        const existingRow = await env.DB.prepare("SELECT record_json FROM receipts WHERE id=?").bind(String(receipt.id)).first();
        const existing = existingRow ? JSON.parse(existingRow.record_json) : null;
        let authorizedReceipt = receipt;
        if (!isAdmin) {
          if (!existing || existing.region !== user.region || user.role !== "REGION") return json({ error: "You can only update delivery receipts assigned to your region." }, 403);
          if (![2,3].includes(Number(receipt.stage)) || Number(receipt.stage) < Number(existing.stage || 1)) return json({ error: "Regional users can only confirm regional receipt and REC dispatch stages." }, 403);
          if (Number(receipt.regionReceivedQuantity) > Number(existing.headOfficeDispatchQuantity)) return json({ error: "Regional receipt quantity cannot exceed the Head Office dispatch." }, 400);
          if (Number(receipt.stage) === 2) {
            if (existing.regionStaffEmail && existing.regionStaffEmail.toLowerCase() !== user.email.toLowerCase()) return json({ error: "Sign in with the regional staff email recorded by Head Office for this dispatch." }, 403);
            if (existing.regionReceivedByEmail && existing.regionReceivedByEmail !== user.email) return json({ error: "Only the regional staff member who recorded receipt can update this Stage 2 confirmation." }, 403);
            const receivedQuantity = Number(receipt.regionReceivedQuantity);
            if (!Number.isInteger(receivedQuantity) || receivedQuantity < 0 || receivedQuantity > Number(existing.headOfficeDispatchQuantity) || !/^\d{4}-\d{2}-\d{2}$/.test(String(receipt.regionReceivedDate || "")) || !String(receipt.regionReceivedBy || "").trim() || !/^\d{4}-\d{2}-\d{2}$/.test(String(receipt.regionDispatchDeadline || ""))) return json({ error: "Enter a valid received quantity, date, recipient and REC dispatch deadline." }, 400);
            authorizedReceipt = {
              ...existing, stage: 2, regionReceivedDate: receipt.regionReceivedDate,
              regionReceivedQuantity: receivedQuantity, regionReceivedBy: receipt.regionReceivedBy,
              regionReceivedByEmail: user.email, regionDispatchDeadline: receipt.regionDispatchDeadline, timeline: receipt.timeline,
            };
            if (Number(authorizedReceipt.regionReceivedQuantity) !== Number(existing.headOfficeDispatchQuantity)) {
              const expected = Number(existing.headOfficeDispatchQuantity), actual = Number(authorizedReceipt.regionReceivedQuantity);
              const previous = existing.stage1Discrepancy;
              authorizedReceipt.stage1Discrepancy = previous && previous.expectedQuantity === expected && previous.actualQuantity === actual
                ? previous : { expectedQuantity: expected, actualQuantity: actual, difference: expected - actual, reason: "", status: "awaiting-head-office-explanation" };
            } else authorizedReceipt.stage1Discrepancy = null;
          }
          if (Number(receipt.stage) === 3) {
            if (Number(existing.stage || 0) < 2 || !Number.isInteger(Number(existing.regionReceivedQuantity))) return json({ error: "Stage 2 regional receipt must be confirmed before dispatching resources to RECs." }, 409);
            const previousDispatches = Array.isArray(existing.recDispatches) ? existing.recDispatches : [];
            const submittedDispatches = Array.isArray(receipt.recDispatches) ? receipt.recDispatches : [];
            const submittedIds = new Set(submittedDispatches.map(item => item.id));
            if (previousDispatches.some(item => !submittedIds.has(item.id))) return json({ error: "Previously saved REC dispatches cannot be removed from the stock ledger." }, 409);
            const dispatches = submittedDispatches.map(item => {
              const previous = previousDispatches.find(saved => saved.id === item.id);
              if (previous?.recAcknowledgement) return previous;
              if (previous?.regionDispatchedByEmail && previous.regionDispatchedByEmail !== user.email) return previous;
              return { ...item, regionDispatchedByEmail: previous?.regionDispatchedByEmail || user.email };
            });
            const total = dispatches.reduce((sum, item) => sum + Number(item.forwardedQuantity || 0), 0);
            if (!dispatches.length || dispatches.some(item => !item.id || !item.publicToken || !item.recName || !item.localBoard || !item.regionDispatchedBy || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.recDispatchDate || "")) || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.recReceiptDeadline || "")) || !Number.isInteger(Number(item.forwardedQuantity)) || Number(item.forwardedQuantity) < 1) || new Set(dispatches.map(item => item.publicToken)).size !== dispatches.length || total > Number(existing.regionReceivedQuantity)) return json({ error: "REC dispatch details and quantities must be valid and cannot exceed confirmed regional stock." }, 400);
            const physicalRemaining = Number(receipt.physicalRemainingQuantity);
            const expectedRemaining = Number(existing.regionReceivedQuantity) - total;
            if (!Number.isInteger(physicalRemaining) || physicalRemaining < 0) return json({ error: "Enter the physical regional stock remaining." }, 400);
            const previousStockDiscrepancy = existing.stage2StockDiscrepancy;
            const stockDiscrepancy = physicalRemaining !== expectedRemaining
              ? (previousStockDiscrepancy && previousStockDiscrepancy.expectedQuantity === expectedRemaining && previousStockDiscrepancy.actualQuantity === physicalRemaining
                ? previousStockDiscrepancy
                : { expectedQuantity: expectedRemaining, actualQuantity: physicalRemaining, difference: expectedRemaining - physicalRemaining, reason: "", status: "awaiting-regional-explanation" })
              : null;
            authorizedReceipt = {
              ...existing, stage: 3, recDispatches: dispatches, physicalRemainingQuantity: physicalRemaining,
              stage2StockDiscrepancy: stockDiscrepancy, timeline: receipt.timeline,
            };
          }
        } else if (!existing && Number(receipt.stage) !== 1) {
          return json({ error: "A new delivery receipt must begin at Stage 1." }, 400);
        } else if (!existing && ( !receipt.resourceName || !receipt.region || !validEmail(String(receipt.regionStaffEmail || "")) || !Number.isInteger(Number(receipt.headOfficeDispatchQuantity)) || Number(receipt.headOfficeDispatchQuantity) < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(String(receipt.headOfficeDispatchDate || "")) || !String(receipt.headOfficeDispatchedBy || "").trim() || !/^\d{4}-\d{2}-\d{2}$/.test(String(receipt.regionReceiptDeadline || "")))) {
          return json({ error: "Complete the Head Office dispatch details, regional staff email and quantity." }, 400);
        }
        const { reminderEvents, ...record } = authorizedReceipt;
        if (isAdmin && !existing && Number(record.stage) === 1) record.headOfficeDispatchedByEmail = user.email;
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

    if (path === "/api/receipts/explanation" && request.method === "POST") {
      if (!isAdmin && !(Array.isArray(user.panels) && user.panels.includes("receipts"))) return json({ error: "Delivery Receipts panel access is required." }, 403);
      const input = await body(request);
      const receiptId = String(input.receiptId || "").trim();
      const reason = String(input.reason || "").trim().slice(0,1000);
      const resolutionNote = String(input.resolutionNote || "").trim().slice(0,1000);
      const resolving = input.action === "resolve";
      if (!receiptId || (resolving ? resolutionNote.length < 5 : reason.length < 5)) return json({ error: resolving ? "Describe how the discrepancy was resolved in at least five characters." : "Enter an explanation of at least five characters." }, 400);
      const row = await env.DB.prepare("SELECT record_json FROM receipts WHERE id=?").bind(receiptId).first();
      if (!row) return json({ error: "Receipt not found." }, 404);
      const receipt = JSON.parse(row.record_json);
      if (resolving) {
        const now = new Date().toISOString();
        if (input.kind === "head-office") {
          if (!isAdmin || !receipt.stage1Discrepancy?.reason || (receipt.headOfficeDispatchedByEmail && receipt.headOfficeDispatchedByEmail !== user.email)) return json({ error: "Only the authorized Head Office dispatcher can resolve this explanation." }, 403);
          receipt.stage1Discrepancy = { ...receipt.stage1Discrepancy, status: "resolved", resolutionNote, resolvedBy: user.email, resolvedAt: now };
        } else if (input.kind === "regional-stock") {
          if (isAdmin || receipt.region !== user.region || !receipt.stage2StockDiscrepancy?.reason || (receipt.regionReceivedByEmail && receipt.regionReceivedByEmail !== user.email)) return json({ error: "Only the Stage 2 regional receiver can resolve this explanation." }, 403);
          receipt.stage2StockDiscrepancy = { ...receipt.stage2StockDiscrepancy, status: "resolved", resolutionNote, resolvedBy: user.email, resolvedAt: now };
        } else if (input.kind === "regional") {
          if (!isAdmin && receipt.region !== user.region) return json({ error: "Only the assigned regional office can resolve this explanation." }, 403);
          const dispatches = Array.isArray(receipt.recDispatches) ? receipt.recDispatches : [];
          const index = dispatches.findIndex(item => item.id === String(input.allocationId || ""));
          if (index < 0 || !dispatches[index].senderExplanation || (!isAdmin && dispatches[index].regionDispatchedByEmail && String(dispatches[index].regionDispatchedByEmail).trim().toLowerCase() !== String(user.email || "").trim().toLowerCase())) return json({ error: "Only the responsible regional sender can resolve this explanation." }, 403);
          dispatches[index] = { ...dispatches[index], senderExplanationStatus: "resolved", senderResolutionNote: resolutionNote, senderExplanationResolvedBy: user.email, senderExplanationResolvedAt: now };
          receipt.recDispatches = dispatches;
        } else return json({ error: "Select a valid explanation stage." }, 400);
        receipt.timeline = [...(Array.isArray(receipt.timeline) ? receipt.timeline : []), { stage: input.kind === "head-office" ? 2 : input.kind === "regional-stock" ? 3 : 4, allocationId: input.allocationId || "", event: "Discrepancy explanation marked as resolved", resolutionNote, completedAt: now, resolvedBy: user.email }];
      } else if (input.kind === "head-office") {
        if (!isAdmin || !receipt.stage1Discrepancy || (receipt.headOfficeDispatchedByEmail && receipt.headOfficeDispatchedByEmail !== user.email)) return json({ error: "Only the Head Office dispatcher can respond to this Stage 2 shortage." }, 403);
        receipt.stage1Discrepancy = { ...receipt.stage1Discrepancy, reason, status: "explained", explainedBy: user.email, explainedAt: new Date().toISOString() };
        receipt.timeline = [...(Array.isArray(receipt.timeline) ? receipt.timeline : []), { stage: 2, event: "Head Office explained the regional receipt discrepancy", completedAt: new Date().toISOString(), explainedBy: user.email }];
      } else if (input.kind === "regional") {
        if (!isAdmin && receipt.region !== user.region) return json({ error: "Only the assigned regional office can respond to this REC shortage." }, 403);
        const dispatches = Array.isArray(receipt.recDispatches) ? receipt.recDispatches : [];
        const index = dispatches.findIndex(item => item.id === String(input.allocationId || ""));
        if (index < 0 || !dispatches[index].recAcknowledgement || Number(dispatches[index].recReceivedQuantity) >= Number(dispatches[index].forwardedQuantity) || (!isAdmin && dispatches[index].regionDispatchedByEmail && String(dispatches[index].regionDispatchedByEmail).trim().toLowerCase() !== String(user.email || '').trim().toLowerCase())) return json({ error: "No unresolved shortage exists for this REC dispatch, or this account is not authorized." }, 409);
        dispatches[index] = { ...dispatches[index], senderExplanation: reason, senderExplanationBy: user.email, senderExplanationRecordedFor: dispatches[index].regionDispatchedByEmail || dispatches[index].regionDispatchedBy || "Regional sender", senderExplanationRecordedByAdmin: isAdmin, senderExplanationAt: new Date().toISOString(), senderExplanationStatus: "explained" };
        receipt.recDispatches = dispatches;
        receipt.timeline = [...(Array.isArray(receipt.timeline) ? receipt.timeline : []), { stage: 4, allocationId: dispatches[index].id, event: "Regional sender explained the REC quantity discrepancy", completedAt: new Date().toISOString(), explainedBy: user.email }];
      } else if (input.kind === "regional-stock") {
        if (isAdmin || receipt.region !== user.region || !receipt.stage2StockDiscrepancy || (receipt.regionReceivedByEmail && receipt.regionReceivedByEmail !== user.email)) return json({ error: "Only the Stage 2 regional receiver can explain this stock discrepancy." }, 403);
        receipt.stage2StockDiscrepancy = { ...receipt.stage2StockDiscrepancy, reason, status: "explained", explainedBy: user.email, explainedAt: new Date().toISOString() };
        receipt.timeline = [...(Array.isArray(receipt.timeline) ? receipt.timeline : []), { stage: 3, event: "Stage 2 regional receiver explained the Stage 3 stock discrepancy", completedAt: new Date().toISOString(), explainedBy: user.email }];
      } else return json({ error: "Select a valid explanation stage." }, 400);
      receipt.updatedAt = new Date().toISOString();
      await env.DB.prepare("UPDATE receipts SET record_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(receipt), receipt.updatedAt, receipt.id).run();
      return json({ ok: true, receipt });
    }

    if (path === "/api/red-flags") {
      if (request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT flag_key,reason_json FROM red_flag_reasons").all();
        const reasons = {};
        for (const row of results) {
          const reason = JSON.parse(row.reason_json);
          if (isAdmin || user.region === "All" || regionKey(reason.region) === regionKey(user.region)) reasons[row.flag_key] = reason;
        }
        return json({ reasons });
      }
      if (request.method === "POST") {
        const input = await body(request);
        const key = String(input.key || "").trim();
        const reason = input.reason;
        if (!key || !reason || !String(reason.reason || "").trim() || !String(reason.name || "").trim() || !String(reason.designation || "").trim()) return json({ error: "Complete the reason, name and designation." }, 400);
        if (!isAdmin && user.region !== "All" && regionKey(reason.region) !== regionKey(user.region)) return json({ error: "Region authorization mismatch. Login region: " + String(user.region || "(empty)") + " [" + regionKey(user.region) + "]; REC region: " + String(reason.region || "(empty)") + " [" + regionKey(reason.region) + "].", diagnostic: { email: user.email, assignedRegion: user.region || "", recRegion: reason.region || "", assignedRegionKey: regionKey(user.region), recRegionKey: regionKey(reason.region), api: "worker-red-flags-v2" } }, 403);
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
        if (!isAdmin && user.region !== "All" && regionKey(existing.region) !== regionKey(user.region)) {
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
