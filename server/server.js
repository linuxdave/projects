"use strict";
/* ============================================================
   Projects — backend server

   - Serves the static frontend (index.html, styles.css, app.js)
     from the repo root.
   - User accounts with scrypt-hashed passwords and signed
     httpOnly session cookies.
   - One shared workspace: every registered user sees the same
     projects and tickets. The first registered user triggers
     seeding with the sample board.
   - Persistence has two modes behind one storage layer:
       * AWS mode (TABLE_NAME set): the whole state document
         (users + workspace + attachment metadata) lives in
         DynamoDB as a single item; attachment bytes live in S3
         when FILES_BUCKET is set. Uses AWS SDK v3, loaded lazily
         so local dev needs no dependencies installed.
       * Local mode (default): state in a JSON file (DATA_FILE
         env var, or ./data.json next to this file) and attachment
         bytes on disk (FILES_DIR). Written through on every
         mutation (temp file + rename).

   Run:  node server/server.js        (PORT env var, default 3000;
                                       App Runner sets PORT=8080)
   ============================================================ */

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PORT = process.env.PORT || 3000;
/* No fallback secret is ever hardcoded: in production the host provides
   SESSION_SECRET (on AWS, App Runner injects it from Secrets Manager —
   see infra/template.yaml). Without it we mint a random per-boot secret,
   which is safe but means existing sessions stop working whenever the
   server restarts. */
const SESSION_SECRET = process.env.SESSION_SECRET || (() => {
  console.warn("WARNING: SESSION_SECRET is not set — using a random per-boot secret. " +
    "Sessions will not survive restarts. Set SESSION_SECRET in the environment for production.");
  return crypto.randomBytes(32).toString("hex");
})();
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const FILES_DIR = process.env.FILES_DIR || path.join(path.dirname(DATA_FILE), "files");
const ROOT = path.join(__dirname, "..");

/* AWS mode switches. TABLE_NAME turns on DynamoDB state storage;
   FILES_BUCKET turns on S3 attachment storage. Each falls back to the
   local file/disk mode independently when unset. */
const TABLE_NAME = process.env.TABLE_NAME || "";
const FILES_BUCKET = process.env.FILES_BUCKET || "";
const AWS_REGION = process.env.AWS_REGION || "us-east-1";
const USE_DYNAMODB = Boolean(TABLE_NAME);
const USE_S3 = Boolean(FILES_BUCKET);
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const COOKIE_NAME = "session";
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per attachment
const BLOCKED_EXTS = new Set([
  ".exe", ".msi", ".bat", ".cmd", ".com", ".scr", ".pif", ".jar", ".dll", ".sys",
  ".ps1", ".psm1", ".vbs", ".jse", ".wsf", ".wsh", ".sh", ".bash", ".zsh", ".run", ".app", ".dmg"
]);

/* ---------- Seed data (created when the first user registers) ---------- */
function seedWorkspace() {
  const now = Date.now();
  const day = 86400000;
  const fmt = (ts) => new Date(ts).toISOString().slice(0, 10);
  const t = (id, key, n, title, type, priority, assignee, labels, status, desc, comments) => ({
    id, key: key + "-" + n, projectId: key === "HOME" ? "home" : "ivr", title, type, priority, assignee,
    labels, status, description: desc, comments: comments || [], createdAt: now,
    startDate: null, dueDate: null, attachments: []
  });
  const ws = {
    projects: [
      { id: "ivr", name: "IVR Platform", key: "IVR", color: "#0a6cff" },
      { id: "home", name: "Home Projects", key: "HOME", color: "#12b76a" }
    ],
    tickets: [
      t("t1", "IVR", 101, "Migrate call-center telephony to cloud contact center", "story", "high", "david",
        ["cloud", "migration"], "inprogress",
        "Move the on-prem call queues to the cloud platform. Phase 1: pilot with one call center, validate call quality and failover before the full cutover.",
        [{ author: "david", text: "Pilot group picked — 12 agents. Starting with inbound queues only.", at: now - 86400000 }]),
      t("t2", "IVR", 102, "Fix audio dropouts on transferred calls", "bug", "highest", "david",
        ["telephony", "bug"], "todo",
        "Agents report 2–3 second audio gaps right after a warm transfer. Suspect the SBC session timer — check the re-INVITE handling first.", []),
      t("t3", "IVR", 103, "Design new board UI with Liquid Glass styling", "task", "medium", "sam",
        ["frontend", "design"], "review",
        "Frosted panels, backdrop blur, rounded corners. Keep contrast readable in both light and dark mode.",
        [{ author: "sam", text: "Draft is up — blur reads well, checking dark mode contrast now.", at: now - 43200000 }]),
      t("t4", "IVR", 104, "Set up projects.ivr.dev subdomain", "task", "medium", "david",
        ["infra"], "todo",
        "Point projects.ivr.dev at the GitHub Pages site (CNAME) and add the custom domain in the repo settings.", []),
      t("t5", "IVR", 105, "Add team accounts and shared workspaces", "story", "high", "priya",
        ["backend"], "backlog",
        "Backend phase: user accounts, workspace membership, and real-time sync so the whole team sees the same board. REST API + hosted database.", []),
      t("t6", "IVR", 106, "Write onboarding doc for new agents", "chore", "low", "lydia",
        ["docs"], "done",
        "One-pager covering login, headset setup, and who to call when calls fail.", []),
      t("t7", "HOME", 201, "Replace patio light fixtures with smart ones", "task", "medium", "david",
        ["home-assistant", "hue"], "inprogress",
        "Swap the exterior fixtures for Hue-compatible smart ones and add them to Home Assistant automations.", []),
      t("t8", "HOME", 202, "Pool tile calcium cleaning", "chore", "low", "david",
        ["pool"], "backlog",
        "Pumice stone pass on the waterline scale. No draining.", []),
      t("t9", "HOME", 203, "Presence sensor for bathroom music automation", "task", "low", "david",
        ["home-assistant"], "backlog",
        "mmWave sensor (Aqara FP2 or Everything Presence One) so music keeps playing while someone is sitting still — a plain motion sensor goes quiet.", [])
    ],
    seq: { IVR: 107, HOME: 204 }
  };
  // Give a few tickets dates so the timeline view has something to show,
  // and normalize comments (ids + empty attachment lists).
  const dates = {
    t1: [now - 10 * day, now + 20 * day],
    t2: [now - 2 * day, now + 5 * day],
    t3: [now - 6 * day, now + 3 * day],
    t5: [now + 4 * day, now + 30 * day],
    t7: [now - 3 * day, now + 12 * day]
  };
  for (const ticket of ws.tickets) {
    if (dates[ticket.id]) {
      ticket.startDate = fmt(dates[ticket.id][0]);
      ticket.dueDate = fmt(dates[ticket.id][1]);
    }
    ticket.comments.forEach((c, i) => {
      c.id = ticket.id + "-c" + (i + 1);
      c.attachments = [];
    });
  }
  return ws;
}

/* ---------- Persistence ----------
   One in-memory `db` document is the source of truth at runtime; every
   mutation calls saveDb(), which writes the whole document through to
   the active backend:
     - DynamoDB (TABLE_NAME set): a single item, pk = "STATE", with the
       document serialized as a JSON string attribute. (DynamoDB items
       cap at 400 KB — see AWS-DEPLOY.md for the growth path.)
     - Local file (default): DATA_FILE, temp file + rename.
   The AWS SDK is required lazily, only in AWS mode, so local dev runs
   with zero installed dependencies. */
let db = { users: [], workspace: null };

let dynamo = null; // { client, GetItemCommand, PutItemCommand }, built on first use
function dynamoClients() {
  if (!dynamo) {
    const { DynamoDBClient, GetItemCommand, PutItemCommand } = require("@aws-sdk/client-dynamodb");
    dynamo = { client: new DynamoDBClient({ region: AWS_REGION }), GetItemCommand, PutItemCommand };
  }
  return dynamo;
}

function fileLoad() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.users)) db = parsed;
  } catch (e) {
    if (e.code !== "ENOENT") console.error("Could not read data file, starting fresh:", e.message);
  }
  normalizeDb();
}

async function loadDb() {
  if (!USE_DYNAMODB) { fileLoad(); return; }
  const { client, GetItemCommand } = dynamoClients();
  console.log(`State storage: DynamoDB table "${TABLE_NAME}" (${AWS_REGION})`);
  const out = await client.send(new GetItemCommand({
    TableName: TABLE_NAME,
    Key: { pk: { S: "STATE" } },
    ConsistentRead: true
  }));
  if (out.Item && out.Item.state && typeof out.Item.state.S === "string") {
    const parsed = JSON.parse(out.Item.state.S);
    if (parsed && Array.isArray(parsed.users)) db = parsed;
  }
  normalizeDb();
}

/* Backfill fields on data written by older versions. */
function normalizeDb() {
  if (!db.workspace) return;
  for (const ticket of db.workspace.tickets) {
    if (!Array.isArray(ticket.attachments)) ticket.attachments = [];
    if (ticket.startDate === undefined) ticket.startDate = null;
    if (ticket.dueDate === undefined) ticket.dueDate = null;
    if (!Array.isArray(ticket.comments)) ticket.comments = [];
    if (!Array.isArray(ticket.labels)) ticket.labels = [];
    for (const c of ticket.comments) {
      if (!c.id) c.id = "c" + crypto.randomBytes(6).toString("hex");
      if (!Array.isArray(c.attachments)) c.attachments = [];
    }
  }
}

async function saveDb() {
  if (USE_DYNAMODB) {
    const { client, PutItemCommand } = dynamoClients();
    await client.send(new PutItemCommand({
      TableName: TABLE_NAME,
      Item: {
        pk: { S: "STATE" },
        state: { S: JSON.stringify(db) },
        updatedAt: { N: String(Date.now()) }
      }
    }));
    return;
  }
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

/* ---------- Password hashing (scrypt + per-user salt) ---------- */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return salt + ":" + hash;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(":");
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

/* ---------- Sessions (signed cookie) ---------- */
function signSession(userId) {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_TTL_MS })).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return payload + "." + sig;
}

function verifySession(token) {
  if (!token || typeof token !== "string") return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.uid || !data.exp || Date.now() > data.exp) return null;
    return data.uid;
  } catch (e) {
    return null;
  }
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function currentUser(req) {
  const uid = verifySession(parseCookies(req)[COOKIE_NAME]);
  if (!uid) return null;
  return db.users.find((u) => u.id === uid) || null;
}

function sessionCookie(req, value, maxAgeSeconds) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email };
}

/* ---------- HTTP helpers ---------- */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) { reject(new Error("Body too large")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch (e) { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

const STATIC_FILES = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" }
};

function serveStatic(req, res, pathname) {
  const entry = STATIC_FILES[pathname];
  if (!entry) return false;
  fs.readFile(path.join(ROOT, entry.file), (err, data) => {
    if (err) { sendJson(res, 404, { error: "Not found" }); return; }
    res.writeHead(200, { "Content-Type": entry.type, "Content-Length": data.length, "Cache-Control": "no-cache" });
    res.end(data);
  });
  return true;
}

/* ---------- API handlers ---------- */
async function handleAuth(req, res, pathname) {
  if (pathname === "/api/auth/register" && req.method === "POST") {
    const { name, email, password } = await readBody(req);
    const cleanName = String(name || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanName || !cleanEmail || !String(password || "")) {
      return sendJson(res, 400, { error: "Name, email, and password are all required." });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return sendJson(res, 400, { error: "That email address doesn't look right." });
    }
    if (String(password).length < 8) {
      return sendJson(res, 400, { error: "Password must be at least 8 characters." });
    }
    if (db.users.some((u) => u.email === cleanEmail)) {
      return sendJson(res, 409, { error: "An account with that email already exists. Try signing in." });
    }
    const user = {
      id: "u" + crypto.randomBytes(8).toString("hex"),
      name: cleanName,
      email: cleanEmail,
      passwordHash: hashPassword(String(password)),
      createdAt: Date.now()
    };
    db.users.push(user);
    if (!db.workspace) db.workspace = seedWorkspace(); // first user seeds the shared board
    await saveDb();
    res.setHeader("Set-Cookie", sessionCookie(req, signSession(user.id), Math.floor(SESSION_TTL_MS / 1000)));
    return sendJson(res, 201, { user: publicUser(user) });
  }

  if (pathname === "/api/auth/login" && req.method === "POST") {
    const { email, password } = await readBody(req);
    const cleanEmail = String(email || "").trim().toLowerCase();
    const user = db.users.find((u) => u.email === cleanEmail);
    if (!user || !verifyPassword(String(password || ""), user.passwordHash)) {
      return sendJson(res, 401, { error: "Email or password is incorrect." });
    }
    res.setHeader("Set-Cookie", sessionCookie(req, signSession(user.id), Math.floor(SESSION_TTL_MS / 1000)));
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (pathname === "/api/auth/logout" && req.method === "POST") {
    res.setHeader("Set-Cookie", sessionCookie(req, "", 0));
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/auth/me" && req.method === "GET") {
    const user = currentUser(req);
    if (!user) return sendJson(res, 401, { error: "Not signed in." });
    return sendJson(res, 200, { user: publicUser(user) });
  }

  return sendJson(res, 404, { error: "Not found" });
}

const PROJECT_COLORS = ["#0a6cff", "#12b76a", "#f79009", "#e5484d", "#7b5cff", "#e56ba1", "#0e9384"];
const TICKET_FIELDS = ["title", "type", "priority", "assignee", "labels", "status", "description", "startDate", "dueDate"];

async function handleApi(req, res, pathname) {
  const ws = db.workspace;
  if (!ws) return sendJson(res, 500, { error: "Workspace not initialized." });

  const attResult = await handleAttachments(req, res, pathname);
  if (attResult !== null) return attResult;
  const importResult = await handleImport(req, res, pathname);
  if (importResult !== null) return importResult;

  if (pathname === "/api/state" && req.method === "GET") {
    return sendJson(res, 200, { projects: ws.projects, tickets: ws.tickets, seq: ws.seq });
  }

  if (pathname === "/api/projects" && req.method === "POST") {
    const body = await readBody(req);
    const name = String(body.name || "").trim();
    const key = String(body.key || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
    if (!name || key.length < 2) return sendJson(res, 400, { error: "Project needs a name and a key of at least 2 letters." });
    if (ws.projects.some((p) => p.key === key)) return sendJson(res, 409, { error: "A project with that key already exists." });
    const project = {
      id: "p" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
      name,
      key,
      color: body.color || PROJECT_COLORS[ws.projects.length % PROJECT_COLORS.length]
    };
    ws.projects.push(project);
    ws.seq[key] = 1;
    await saveDb();
    return sendJson(res, 201, { project });
  }

  const ticketCreateMatch = pathname.match(/^\/api\/projects\/([^/]+)\/tickets$/);
  if (ticketCreateMatch && req.method === "POST") {
    const project = ws.projects.find((p) => p.id === ticketCreateMatch[1]);
    if (!project) return sendJson(res, 404, { error: "Project not found." });
    const body = await readBody(req);
    const n = ws.seq[project.key] || 1;
    ws.seq[project.key] = n + 1;
    const ticket = {
      id: "t" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
      key: project.key + "-" + n,
      projectId: project.id,
      title: String(body.title || "New ticket"),
      type: body.type || "task",
      priority: body.priority || "medium",
      assignee: body.assignee || "",
      labels: Array.isArray(body.labels) ? body.labels : [],
      status: body.status || "todo",
      description: body.description || "",
      startDate: body.startDate || null,
      dueDate: body.dueDate || null,
      comments: [],
      attachments: [],
      createdAt: Date.now()
    };
    ws.tickets.push(ticket);
    await saveDb();
    return sendJson(res, 201, { ticket });
  }

  const commentMatch = pathname.match(/^\/api\/tickets\/([^/]+)\/comments$/);
  if (commentMatch && req.method === "POST") {
    const ticket = ws.tickets.find((t) => t.id === commentMatch[1]);
    if (!ticket) return sendJson(res, 404, { error: "Ticket not found." });
    const body = await readBody(req);
    const text = String(body.text || "").trim();
    if (!text) return sendJson(res, 400, { error: "Comment text is required." });
    const comment = {
      id: "c" + crypto.randomBytes(6).toString("hex"),
      author: String(body.author || ""), text, at: Date.now(), attachments: []
    };
    ticket.comments.push(comment);
    await saveDb();
    return sendJson(res, 201, { comment });
  }

  const ticketMatch = pathname.match(/^\/api\/tickets\/([^/]+)$/);
  if (ticketMatch && req.method === "PATCH") {
    const ticket = ws.tickets.find((t) => t.id === ticketMatch[1]);
    if (!ticket) return sendJson(res, 404, { error: "Ticket not found." });
    const body = await readBody(req);
    for (const field of TICKET_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(body, field)) ticket[field] = body[field];
    }
    await saveDb();
    return sendJson(res, 200, { ticket });
  }

  if (ticketMatch && req.method === "DELETE") {
    const idx = ws.tickets.findIndex((t) => t.id === ticketMatch[1]);
    if (idx === -1) return sendJson(res, 404, { error: "Ticket not found." });
    ws.tickets.splice(idx, 1);
    await saveDb();
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: "Not found" });
}

/* ---------- Attachments ----------
   Attachment metadata lives in the state document; the bytes live in
   one of two places behind this small interface:
     - S3 (FILES_BUCKET set): object key = attachment id. The bucket is
       private — downloads are streamed back through this server after
       the session check, never via public or presigned URLs.
     - Local disk (default): FILES_DIR, file named by att.storedName. */
let s3 = null; // { client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand }
function s3Clients() {
  if (!s3) {
    const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
    s3 = { client: new S3Client({ region: AWS_REGION }), PutObjectCommand, GetObjectCommand, DeleteObjectCommand };
  }
  return s3;
}

async function storeFile(att, data) {
  if (USE_S3) {
    const { client, PutObjectCommand } = s3Clients();
    await client.send(new PutObjectCommand({
      Bucket: FILES_BUCKET, Key: att.id, Body: data, ContentType: att.type
    }));
    return;
  }
  fs.mkdirSync(FILES_DIR, { recursive: true });
  fs.writeFileSync(path.join(FILES_DIR, att.storedName), data);
}

async function deleteStoredFile(att) {
  if (USE_S3) {
    const { client, DeleteObjectCommand } = s3Clients();
    try { await client.send(new DeleteObjectCommand({ Bucket: FILES_BUCKET, Key: att.id })); }
    catch (e) { /* already gone */ }
    return;
  }
  try { fs.unlinkSync(path.join(FILES_DIR, att.storedName)); } catch (e) { /* already gone */ }
}

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) { tooLarge = true; return; } // keep draining so the client gets a clean 413
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) reject(Object.assign(new Error("File too large"), { status: 413 }));
      else resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

/* Minimal multipart/form-data parser — enough for browser FormData uploads. */
function parseMultipart(buffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType || "");
  if (!m) throw new Error("Missing multipart boundary");
  const boundary = Buffer.from("--" + (m[1] || m[2]).trim());
  const parts = [];
  let start = buffer.indexOf(boundary);
  while (start !== -1) {
    let pos = start + boundary.length;
    if (buffer[pos] === 45 && buffer[pos + 1] === 45) break; // closing delimiter
    if (buffer[pos] === 13 && buffer[pos + 1] === 10) pos += 2;
    const headerEnd = buffer.indexOf("\r\n\r\n", pos);
    if (headerEnd === -1) break;
    const headers = buffer.slice(pos, headerEnd).toString("utf8");
    const dataStart = headerEnd + 4;
    const next = buffer.indexOf(boundary, dataStart);
    if (next === -1) break;
    let dataEnd = next;
    if (buffer[dataEnd - 2] === 13 && buffer[dataEnd - 1] === 10) dataEnd -= 2;
    parts.push({ headers, data: buffer.slice(dataStart, dataEnd) });
    start = next;
  }
  return parts;
}

function partDisposition(part) {
  const out = {};
  const line = part.headers.split("\r\n").find((h) => /^content-disposition:/i.test(h)) || "";
  for (const pair of line.split(";").slice(1)) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim().toLowerCase();
    let v = pair.slice(idx + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    out[k] = v;
  }
  const typeLine = part.headers.split("\r\n").find((h) => /^content-type:/i.test(h)) || "";
  out.contentType = typeLine.split(":").slice(1).join(":").trim() || "application/octet-stream";
  return out;
}

function findAttachment(id) {
  const ws = db.workspace;
  if (!ws) return null;
  for (const ticket of ws.tickets) {
    let idx = ticket.attachments.findIndex((a) => a.id === id);
    if (idx !== -1) return { list: ticket.attachments, idx, att: ticket.attachments[idx] };
    for (const c of ticket.comments) {
      idx = c.attachments.findIndex((a) => a.id === id);
      if (idx !== -1) return { list: c.attachments, idx, att: c.attachments[idx] };
    }
  }
  return null;
}

function publicAttachment(a) {
  return { id: a.id, name: a.name, size: a.size, type: a.type, at: a.at };
}

/* Shared upload path for ticket-level and comment-level attachments. */
async function handleUpload(req, res, owner) {
  let raw;
  try {
    raw = await readRawBody(req, MAX_FILE_BYTES + 1024 * 1024);
  } catch (e) {
    return sendJson(res, e.status || 400, { error: "Upload too large — max " + (MAX_FILE_BYTES / 1024 / 1024) + " MB per file." });
  }
  let parts;
  try {
    parts = parseMultipart(raw, req.headers["content-type"]);
  } catch (e) {
    return sendJson(res, 400, { error: "Could not parse the upload." });
  }
  const filePart = parts
    .map((p) => ({ disp: partDisposition(p), data: p.data }))
    .find((p) => p.disp.filename);
  if (!filePart) return sendJson(res, 400, { error: "No file was uploaded." });

  const originalName = path.basename(String(filePart.disp.filename)).trim();
  if (!originalName) return sendJson(res, 400, { error: "The file needs a name." });
  const ext = path.extname(originalName).toLowerCase();
  if (BLOCKED_EXTS.has(ext)) {
    return sendJson(res, 400, { error: "That file type is blocked (" + ext + " files aren't allowed)." });
  }
  if (filePart.data.length > MAX_FILE_BYTES) {
    return sendJson(res, 413, { error: "File too large — max " + (MAX_FILE_BYTES / 1024 / 1024) + " MB per file." });
  }
  if (filePart.data.length === 0) return sendJson(res, 400, { error: "That file is empty." });

  const id = "a" + crypto.randomBytes(8).toString("hex");
  const safeExt = /^(\.[a-z0-9]{1,10})$/.test(ext) ? ext : "";
  const att = {
    id,
    name: originalName,
    size: filePart.data.length,
    type: filePart.disp.contentType,
    storedName: id + safeExt,
    at: Date.now()
  };
  await storeFile(att, filePart.data);
  owner.attachments.push(att);
  await saveDb();
  return sendJson(res, 201, { attachment: publicAttachment(att) });
}

async function handleAttachments(req, res, pathname) {
  const ws = db.workspace;

  const ticketAtt = pathname.match(/^\/api\/tickets\/([^/]+)\/attachments$/);
  if (ticketAtt && req.method === "POST") {
    const ticket = ws.tickets.find((t) => t.id === ticketAtt[1]);
    if (!ticket) return sendJson(res, 404, { error: "Ticket not found." });
    return handleUpload(req, res, ticket);
  }

  const commentAtt = pathname.match(/^\/api\/tickets\/([^/]+)\/comments\/([^/]+)\/attachments$/);
  if (commentAtt && req.method === "POST") {
    const ticket = ws.tickets.find((t) => t.id === commentAtt[1]);
    if (!ticket) return sendJson(res, 404, { error: "Ticket not found." });
    const comment = ticket.comments.find((c) => c.id === commentAtt[2]);
    if (!comment) return sendJson(res, 404, { error: "Comment not found." });
    return handleUpload(req, res, comment);
  }

  const attMatch = pathname.match(/^\/api\/attachments\/([^/]+)$/);
  if (attMatch && req.method === "GET") {
    const found = findAttachment(attMatch[1]);
    if (!found) return sendJson(res, 404, { error: "Attachment not found." });
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(found.att.type) ? found.att.type : "application/octet-stream";
    const headers = {
      "Content-Type": type,
      "Content-Disposition": 'attachment; filename="' + found.att.name.replace(/["\r\n]/g, "_") + '"',
      "X-Content-Type-Options": "nosniff"
    };
    if (USE_S3) {
      const { client, GetObjectCommand } = s3Clients();
      let out;
      try {
        out = await client.send(new GetObjectCommand({ Bucket: FILES_BUCKET, Key: found.att.id }));
      } catch (e) {
        return sendJson(res, 404, { error: "Attachment file is missing." });
      }
      headers["Content-Length"] = out.ContentLength || found.att.size;
      res.writeHead(200, headers);
      out.Body.pipe(res);
      return res;
    }
    const filePath = path.join(FILES_DIR, found.att.storedName);
    let stat;
    try { stat = fs.statSync(filePath); }
    catch (e) { return sendJson(res, 404, { error: "Attachment file is missing." }); }
    headers["Content-Length"] = stat.size;
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
    return res;
  }

  if (attMatch && req.method === "DELETE") {
    const found = findAttachment(attMatch[1]);
    if (!found) return sendJson(res, 404, { error: "Attachment not found." });
    found.list.splice(found.idx, 1);
    await deleteStoredFile(found.att);
    await saveDb();
    return sendJson(res, 200, { ok: true });
  }

  return null; // not an attachment route
}

/* ---------- Import / export ---------- */
const VALID_STATUSES = ["backlog", "todo", "inprogress", "review", "done"];
const VALID_PRIORITIES = ["highest", "high", "medium", "low", "lowest"];
const VALID_TYPES = ["task", "bug", "story", "chore"];

function cleanDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s))) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // M/D/YYYY (Jira CSV style)
  if (m) {
    const iso = m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0");
    if (!isNaN(Date.parse(iso))) return iso;
  }
  return null;
}

function sanitizeImportedTicket(raw, projectId) {
  return {
    id: "t" + Date.now().toString(36) + crypto.randomBytes(4).toString("hex"),
    key: "", // assigned by caller from the target project's sequence
    projectId,
    title: String(raw.title || "Untitled ticket"),
    type: VALID_TYPES.includes(raw.type) ? raw.type : "task",
    priority: VALID_PRIORITIES.includes(raw.priority) ? raw.priority : "medium",
    assignee: typeof raw.assignee === "string" ? raw.assignee : "",
    labels: Array.isArray(raw.labels) ? raw.labels.map((l) => String(l).toLowerCase()).filter(Boolean) : [],
    status: VALID_STATUSES.includes(raw.status) ? raw.status : "todo",
    description: String(raw.description || ""),
    startDate: cleanDate(raw.startDate),
    dueDate: cleanDate(raw.dueDate),
    comments: (Array.isArray(raw.comments) ? raw.comments : []).map((c) => ({
      id: "c" + crypto.randomBytes(6).toString("hex"),
      author: String((c && c.author) || ""),
      text: String((c && c.text) || ""),
      at: Number(c && c.at) || Date.now(),
      attachments: [] // attachment files don't travel in JSON exports
    })),
    attachments: [],
    createdAt: Number(raw.createdAt) || Date.now()
  };
}

async function handleImport(req, res, pathname) {
  const ws = db.workspace;

  if (pathname === "/api/import" && req.method === "POST") {
    const body = await readBody(req);
    const mode = body.mode === "replace" ? "replace" : "merge";
    const data = body.data;
    if (!data || !Array.isArray(data.projects) || !Array.isArray(data.tickets)) {
      return sendJson(res, 400, { error: "That file doesn't look like a workspace export — it needs \"projects\" and \"tickets\" arrays." });
    }
    const result = { mode, importedProjects: 0, importedTickets: 0, skipped: 0, errors: [] };

    // Validate projects first.
    const validProjects = [];
    for (const p of data.projects) {
      const key = String((p && p.key) || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
      const name = String((p && p.name) || "").trim();
      if (!name || key.length < 2) { result.skipped++; result.errors.push("Skipped a project with a missing name or key."); continue; }
      validProjects.push({ sourceId: String(p.id || ""), name, key, color: p.color });
    }
    if (!validProjects.length) {
      return sendJson(res, 400, { error: "No valid projects found in that file.", ...result });
    }

    if (mode === "replace") {
      const newWs = { projects: [], tickets: [], seq: {} };
      const idMap = new Map();
      for (const p of validProjects) {
        const project = {
          id: "p" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
          name: p.name, key: p.key,
          color: p.color || PROJECT_COLORS[newWs.projects.length % PROJECT_COLORS.length]
        };
        newWs.projects.push(project);
        newWs.seq[p.key] = 1;
        if (p.sourceId) idMap.set(p.sourceId, project);
        result.importedProjects++;
      }
      for (const raw of data.tickets) {
        const target = idMap.get(String((raw && raw.projectId) || "")) ||
          newWs.projects.find((p) => raw && String(raw.key || "").split("-")[0] === p.key);
        if (!target || !String((raw && raw.title) || "").trim()) { result.skipped++; continue; }
        const ticket = sanitizeImportedTicket(raw, target.id);
        ticket.key = target.key + "-" + (newWs.seq[target.key]++);
        ticket.createdAt = Number(raw.createdAt) || Date.now();
        newWs.tickets.push(ticket);
        result.importedTickets++;
      }
      db.workspace = newWs;
    } else {
      // Merge: reuse an existing project when the key matches, else create one.
      const idMap = new Map();
      for (const p of validProjects) {
        let project = ws.projects.find((x) => x.key === p.key);
        if (!project) {
          project = {
            id: "p" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
            name: p.name, key: p.key,
            color: p.color || PROJECT_COLORS[ws.projects.length % PROJECT_COLORS.length]
          };
          ws.projects.push(project);
          ws.seq[p.key] = 1;
          result.importedProjects++;
        }
        if (p.sourceId) idMap.set(p.sourceId, project);
      }
      for (const raw of data.tickets) {
        const target = idMap.get(String((raw && raw.projectId) || "")) ||
          ws.projects.find((p) => raw && String(raw.key || "").split("-")[0] === p.key);
        if (!target || !String((raw && raw.title) || "").trim()) { result.skipped++; continue; }
        const ticket = sanitizeImportedTicket(raw, target.id);
        const n = ws.seq[target.key] || 1;
        ws.seq[target.key] = n + 1;
        ticket.key = target.key + "-" + n;
        ws.tickets.push(ticket);
        result.importedTickets++;
      }
    }
    await saveDb();
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/import/csv" && req.method === "POST") {
    const body = await readBody(req);
    const project = ws.projects.find((p) => p.id === body.projectId);
    if (!project) return sendJson(res, 400, { error: "Pick a project to import the CSV into." });
    if (typeof body.csv !== "string" || !body.csv.trim()) {
      return sendJson(res, 400, { error: "That CSV file looks empty." });
    }
    const result = importCsvTickets(ws, project, body.csv);
    await saveDb();
    return sendJson(res, 200, result);
  }

  return null; // not an import route
}

/* Hand-rolled CSV parser: quoted fields, embedded commas/newlines, "" escapes. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  const s = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n") {
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] && r[0].trim()));
}

function mapCsvStatus(value) {
  const v = String(value || "").trim().toLowerCase().replace(/[\s_]+/g, " ");
  if (VALID_STATUSES.includes(v.replace(/ /g, ""))) return v.replace(/ /g, "");
  const map = {
    "to do": "todo", "open": "todo", "new": "todo", "reopened": "todo",
    "in progress": "inprogress", "in review": "review", "code review": "review",
    "done": "done", "closed": "done", "resolved": "done", "backlog": "backlog"
  };
  return map[v] || "todo";
}

function mapCsvPriority(value) {
  const v = String(value || "").trim().toLowerCase();
  if (VALID_PRIORITIES.includes(v)) return v;
  const map = { "critical": "highest", "blocker": "highest", "major": "high", "minor": "low", "trivial": "lowest" };
  return map[v] || "medium";
}

function mapCsvAssignee(value) {
  let v = String(value || "").trim().toLowerCase();
  if (!v) return "";
  if (v.includes("@")) v = v.split("@")[0];
  return v.split(/[\s.]+/)[0].replace(/[^a-z0-9_-]/g, "");
}

/* Column mapping (case-insensitive, Jira-export friendly):
   Title|Summary, Status, Priority, Assignee, Labels (multiple columns OK),
   Description, Start Date, Due Date. */
function importCsvTickets(ws, project, csvText) {
  const result = { imported: 0, skipped: 0, errors: [] };
  const rows = parseCsv(csvText);
  if (rows.length < 2) { result.errors.push("No data rows found under the header row."); return result; }
  const headers = rows[0].map((h) => String(h).trim().toLowerCase());
  const col = (names) => headers.findIndex((h) => names.includes(h));
  const idx = {
    title: col(["title", "summary", "issue summary"]),
    status: col(["status"]),
    priority: col(["priority"]),
    assignee: col(["assignee"]),
    description: col(["description"]),
    startDate: col(["start date", "startdate", "start"]),
    dueDate: col(["due date", "duedate", "due"])
  };
  const labelIdx = headers.map((h, i) => (h === "labels" || h === "label" ? i : -1)).filter((i) => i >= 0);
  if (idx.title === -1) {
    result.errors.push('No "Title" (or "Summary") column found — nothing imported.');
    result.skipped = rows.length - 1;
    return result;
  }
  const get = (row, i) => (i >= 0 && row[i] !== undefined ? String(row[i]).trim() : "");
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const title = get(row, idx.title);
    if (!title) { result.skipped++; continue; }
    const labels = [...new Set(labelIdx.flatMap((i) =>
      get(row, i).split(/[;,]/).map((l) => l.trim().toLowerCase()).filter(Boolean)))];
    const ticket = sanitizeImportedTicket({
      title,
      status: mapCsvStatus(get(row, idx.status)),
      priority: mapCsvPriority(get(row, idx.priority)),
      assignee: mapCsvAssignee(get(row, idx.assignee)),
      labels,
      description: get(row, idx.description),
      startDate: cleanDate(get(row, idx.startDate)),
      dueDate: cleanDate(get(row, idx.dueDate))
    }, project.id);
    const n = ws.seq[project.key] || 1;
    ws.seq[project.key] = n + 1;
    ticket.key = project.key + "-" + n;
    ws.tickets.push(ticket);
    result.imported++;
  }
  return result; // caller persists (handleImport awaits saveDb)
}

/* ---------- Server ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const pathname = url.pathname;

    if (pathname.startsWith("/api/auth/")) {
      return await handleAuth(req, res, pathname);
    }

    if (pathname.startsWith("/api/")) {
      const user = currentUser(req);
      if (!user) return sendJson(res, 401, { error: "Not signed in." });
      return await handleApi(req, res, pathname);
    }

    if (req.method === "GET" && serveStatic(req, res, pathname)) return;

    return sendJson(res, 404, { error: "Not found" });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: e.message || "Server error" });
  }
});

(async () => {
  try {
    await loadDb();
  } catch (e) {
    // Fail fast rather than boot with an empty state and overwrite real
    // data on the first mutation.
    console.error(`Could not load state from DynamoDB table "${TABLE_NAME}" (${AWS_REGION}): ${e.name}: ${e.message}`);
    console.error("Refusing to start — check TABLE_NAME, AWS_REGION, and the instance role's DynamoDB permissions.");
    process.exit(1);
  }
  if (!USE_S3) fs.mkdirSync(FILES_DIR, { recursive: true });
  server.listen(PORT, () => {
    const stateDesc = USE_DYNAMODB ? `DynamoDB table ${TABLE_NAME}` : `data file: ${DATA_FILE}`;
    const filesDesc = USE_S3 ? `S3 bucket ${FILES_BUCKET}` : `files dir: ${FILES_DIR}`;
    console.log(`Projects server listening on port ${PORT} (${stateDesc}; attachments: ${filesDesc})`);
  });
})();
