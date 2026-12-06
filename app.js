"use strict";
/* ============================================================
   Projects — a small Jira-style board app (no build step)

   DATA LAYER
   ----------
   All reads/writes go through the `Store` object below.
   Today it persists to localStorage. To add multi-user sync
   later, implement the same Store methods against the REST
   API described in the "BACKEND API STUB" section and flip
   USE_API to true — the UI code does not change.
   ============================================================ */

const USE_API = false;               // <- set true when the backend exists
const API_BASE = "/api";             // <- backend base URL (see README)

/* ---------- Seed data (first run only) ---------- */
const PEOPLE = [
  { id: "david",  name: "David VanWormer", color: "#0a6cff" },
  { id: "lydia",  name: "Lydia VanWormer", color: "#e56ba1" },
  { id: "sam",    name: "Sam Rivera",      color: "#12b76a" },
  { id: "priya",  name: "Priya Nair",      color: "#f79009" },
  { id: "marcus", name: "Marcus Lee",      color: "#7b5cff" }
];

const COLUMNS = [
  { id: "backlog",     title: "Backlog",     color: "#98a2b3" },
  { id: "todo",        title: "To Do",       color: "#0a6cff" },
  { id: "inprogress",  title: "In Progress", color: "#f79009" },
  { id: "review",      title: "In Review",   color: "#7b5cff" },
  { id: "done",        title: "Done",        color: "#12b76a" }
];

const LABEL_COLORS = ["#0a6cff", "#12b76a", "#f79009", "#e5484d", "#7b5cff", "#e56ba1", "#0e9384"];

function seedData() {
  const now = Date.now();
  const t = (id, key, n, title, type, priority, assignee, labels, status, desc, comments) => ({
    id, key: key + "-" + n, projectId: key === "HOME" ? "home" : "ivr", title, type, priority, assignee,
    labels, status, description: desc, comments: comments || [], createdAt: now
  });
  return {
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
}

/* ---------- Store: localStorage today, REST later ---------- */
const Store = {
  KEY: "projects-app-v1",
  data: null,

  async load() {
    if (USE_API) return this._apiLoad();
    let raw = null;
    try {
      raw = localStorage.getItem(this.KEY);
      this.data = raw ? JSON.parse(raw) : seedData();
    } catch (e) {
      this.data = seedData();
    }
    if (!raw) this.save();
    return this.data;
  },

  save() {
    if (USE_API) return this._apiSave();
    localStorage.setItem(this.KEY, JSON.stringify(this.data));
  },

  /* ===== BACKEND API STUB =====
     When the backend phase ships, implement these against:
       GET    /api/state                      -> full board state
       POST   /api/projects                   -> create project
       POST   /api/projects/:id/tickets       -> create ticket
       PATCH  /api/tickets/:id                -> update / move ticket
       DELETE /api/tickets/:id                -> delete ticket
       POST   /api/tickets/:id/comments       -> add comment
     Auth: bearer token from the team's login session.
     ============================ */
  async _apiLoad() { throw new Error("Backend not wired up yet — see README"); },
  async _apiSave() { /* no-op: API mode saves per-mutation */ }
};

/* ---------- Helpers ---------- */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const person = (id) => PEOPLE.find((p) => p.id === id);
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
const labelColor = (label) => {
  let h = 0; for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return LABEL_COLORS[h % LABEL_COLORS.length];
};
const PRIORITY = {
  highest: { arrow: "⬆⬆", label: "Highest" }, high: { arrow: "⬆", label: "High" },
  medium: { arrow: "＝", label: "Medium" }, low: { arrow: "⬇", label: "Low" },
  lowest: { arrow: "⬇⬇", label: "Lowest" }
};
const avatarHTML = (id, cls = "") => {
  const p = person(id);
  if (!p) return `<span class="unassigned" title="Unassigned">?</span>`;
  return `<span class="avatar ${cls}" style="background:${p.color}" title="${esc(p.name)}">${initials(p.name)}</span>`;
};

/* ---------- App state ---------- */
let state = null;
let activeProjectId = null;
let openTicketId = null;

const filters = () => ({
  q: $("#searchInput").value.trim().toLowerCase(),
  assignee: $("#filterAssignee").value,
  priority: $("#filterPriority").value,
  label: $("#filterLabel").value
});

function visibleTickets(projectId) {
  const f = filters();
  return state.tickets.filter((t) => {
    if (t.projectId !== projectId) return false;
    if (f.assignee && t.assignee !== f.assignee) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.label && !t.labels.includes(f.label)) return false;
    if (f.q) {
      const hay = (t.title + " " + t.key + " " + t.description + " " + t.labels.join(" ")).toLowerCase();
      if (!hay.includes(f.q)) return false;
    }
    return true;
  });
}

/* ---------- Rendering ---------- */
function renderProjects() {
  $("#projectList").innerHTML = state.projects.map((p) => {
    const count = state.tickets.filter((t) => t.projectId === p.id).length;
    return `<div class="project-item ${p.id === activeProjectId ? "active" : ""}" data-project="${p.id}">
      <span class="project-avatar" style="background:${p.color}">${esc(p.key.slice(0, 2))}</span>
      <span><div class="p-name">${esc(p.name)}</div><div class="p-count">${count} tickets</div></span>
    </div>`;
  }).join("");
  document.querySelectorAll(".project-item").forEach((el) =>
    el.addEventListener("click", () => { activeProjectId = el.dataset.project; render(); }));
}

function renderTeam() {
  $("#teamList").innerHTML = PEOPLE.map((p) =>
    `<div class="team-member">${avatarHTML(p.id)} ${esc(p.name)}</div>`).join("");
}

function renderFilterOptions() {
  const aSel = $("#filterAssignee");
  if (aSel.options.length === 1) {
    PEOPLE.forEach((p) => aSel.insertAdjacentHTML("beforeend", `<option value="${p.id}">${esc(p.name)}</option>`));
  }
  const labels = [...new Set(state.tickets.flatMap((t) => t.labels))].sort();
  const lSel = $("#filterLabel");
  const current = lSel.value;
  lSel.innerHTML = `<option value="">Any label</option>` + labels.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join("");
  lSel.value = labels.includes(current) ? current : "";
}

function cardHTML(t) {
  const pr = PRIORITY[t.priority] || PRIORITY.medium;
  return `<article class="card" draggable="true" data-ticket="${t.id}">
    <div class="card-top">
      <span class="type-badge type-${t.type}">${t.type}</span>
      <span class="card-key">${esc(t.key)}</span>
      <span class="priority" style="color:var(--p-${t.priority})" title="${pr.label} priority">${pr.arrow}</span>
    </div>
    <p class="card-title">${esc(t.title)}</p>
    ${t.labels.length ? `<div class="card-labels">${t.labels.map((l) => `<span class="label-chip" style="background:${labelColor(l)}">${esc(l)}</span>`).join("")}</div>` : ""}
    <div class="card-foot">
      ${t.comments.length ? `<span class="card-comments">💬 ${t.comments.length}</span>` : "<span></span>"}
      ${avatarHTML(t.assignee)}
    </div>
  </article>`;
}

function renderBoard() {
  const project = state.projects.find((p) => p.id === activeProjectId);
  $("#projectTitle").textContent = project ? project.name : "Board";
  $("#projectKey").textContent = project ? project.key : "";
  const tickets = visibleTickets(activeProjectId);
  $("#board").innerHTML = COLUMNS.map((col) => {
    const inCol = tickets.filter((t) => t.status === col.id);
    return `<section class="column glass">
      <div class="column-head">
        <span class="column-dot" style="background:${col.color}"></span>
        <span class="column-title">${col.title}</span>
        <span class="column-count">${inCol.length}</span>
        <button class="icon-btn column-add" data-add="${col.id}" title="Add ticket to ${col.title}">＋</button>
      </div>
      <div class="column-cards" data-column="${col.id}">${inCol.map(cardHTML).join("")}</div>
    </section>`;
  }).join("");
  $("#emptyState").hidden = tickets.length > 0;
  wireBoard();
}

function render() { renderProjects(); renderFilterOptions(); renderBoard(); }

/* ---------- Drag & drop + board events ---------- */
function wireBoard() {
  document.querySelectorAll(".column-add").forEach((btn) =>
    btn.addEventListener("click", () => createTicket(btn.dataset.add)));

  document.querySelectorAll(".card").forEach((card) => {
    card.addEventListener("click", () => openDrawer(card.dataset.ticket));
    card.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/plain", card.dataset.ticket);
      e.dataTransfer.effectAllowed = "move";
      requestAnimationFrame(() => card.classList.add("dragging"));
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
  });

  document.querySelectorAll(".column-cards").forEach((zone) => {
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("drag-over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.classList.remove("drag-over");
      const id = e.dataTransfer.getData("text/plain");
      const ticket = state.tickets.find((t) => t.id === id);
      if (ticket && ticket.status !== zone.dataset.column) {
        ticket.status = zone.dataset.column;
        Store.save(); renderBoard(); renderProjects();
      }
    });
  });
}

/* ---------- Ticket CRUD ---------- */
function createTicket(status = "todo") {
  const project = state.projects.find((p) => p.id === activeProjectId);
  if (!project) return;
  const n = state.seq[project.key] || 1;
  state.seq[project.key] = n + 1;
  const ticket = {
    id: "t" + Date.now(), key: project.key + "-" + n, projectId: project.id,
    title: "New ticket", type: "task", priority: "medium", assignee: "",
    labels: [], status, description: "", comments: [], createdAt: Date.now()
  };
  state.tickets.push(ticket);
  Store.save(); render();
  openDrawer(ticket.id);
  setTimeout(() => { const el = $("#drawerTitle"); el.focus(); el.select(); }, 30);
}

function openDrawer(id) {
  const t = state.tickets.find((x) => x.id === id);
  if (!t) return;
  openTicketId = id;
  $("#drawerKey").textContent = t.key;
  $("#drawerTitle").value = t.title;
  $("#drawerStatus").innerHTML = COLUMNS.map((c) =>
    `<option value="${c.id}" ${c.id === t.status ? "selected" : ""}>${c.title}</option>`).join("");
  $("#drawerPriority").value = t.priority;
  $("#drawerAssignee").innerHTML = `<option value="">Unassigned</option>` + PEOPLE.map((p) =>
    `<option value="${p.id}" ${p.id === t.assignee ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  $("#drawerType").value = t.type;
  $("#drawerLabels").value = t.labels.join(", ");
  $("#drawerDesc").value = t.description;
  $("#commentAuthor").innerHTML = PEOPLE.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
  renderComments(t);
  $("#drawerOverlay").hidden = false;
  $("#ticketDrawer").hidden = false;
}

function renderComments(t) {
  $("#commentList").innerHTML = t.comments.length
    ? t.comments.map((c) => {
        const p = person(c.author);
        return `<div class="comment">${avatarHTML(c.author)}<div class="comment-body">
          <div class="comment-meta"><b>${esc(p ? p.name : "Unknown")}</b> · ${new Date(c.at).toLocaleString()}</div>
          <div class="comment-text">${esc(c.text)}</div></div></div>`;
      }).join("")
    : `<p class="no-comments">No comments yet.</p>`;
}

function closeDrawer() {
  openTicketId = null;
  $("#drawerOverlay").hidden = true;
  $("#ticketDrawer").hidden = true;
}

function saveDrawer() {
  const t = state.tickets.find((x) => x.id === openTicketId);
  if (!t) return;
  t.title = $("#drawerTitle").value.trim() || t.title;
  t.status = $("#drawerStatus").value;
  t.priority = $("#drawerPriority").value;
  t.assignee = $("#drawerAssignee").value;
  t.type = $("#drawerType").value;
  t.labels = $("#drawerLabels").value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  t.description = $("#drawerDesc").value;
  Store.save(); render();
}

/* ---------- Wire up static controls ---------- */
function init() {
  ["searchInput", "filterAssignee", "filterPriority", "filterLabel"].forEach((id) => {
    $("#" + id).addEventListener("input", renderBoard);
    $("#" + id).addEventListener("change", renderBoard);
  });
  $("#newTicketBtn").addEventListener("click", () => createTicket("todo"));
  $("#drawerClose").addEventListener("click", () => { saveDrawer(); closeDrawer(); });
  $("#drawerOverlay").addEventListener("click", () => { saveDrawer(); closeDrawer(); });
  $("#drawerSave").addEventListener("click", () => { saveDrawer(); closeDrawer(); });
  $("#drawerDelete").addEventListener("click", () => {
    state.tickets = state.tickets.filter((t) => t.id !== openTicketId);
    Store.save(); closeDrawer(); render();
  });
  $("#commentAdd").addEventListener("click", () => {
    const text = $("#commentText").value.trim();
    if (!text) return;
    const t = state.tickets.find((x) => x.id === openTicketId);
    t.comments.push({ author: $("#commentAuthor").value, text, at: Date.now() });
    $("#commentText").value = "";
    Store.save(); renderComments(t); renderBoard();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { saveDrawer(); closeDrawer(); $("#projectModal").hidden = true; } });

  $("#newProjectBtn").addEventListener("click", () => { $("#projectModal").hidden = false; $("#npName").focus(); });
  $("#npCancel").addEventListener("click", () => { $("#projectModal").hidden = true; });
  $("#npCreate").addEventListener("click", () => {
    const name = $("#npName").value.trim();
    const key = $("#npKey").value.trim().toUpperCase().replace(/[^A-Z]/g, "");
    if (!name || key.length < 2) return;
    const id = "p" + Date.now();
    const colors = ["#0a6cff", "#12b76a", "#f79009", "#e5484d", "#7b5cff", "#e56ba1", "#0e9384"];
    state.projects.push({ id, name, key, color: colors[state.projects.length % colors.length] });
    state.seq[key] = 1;
    activeProjectId = id;
    $("#npName").value = ""; $("#npKey").value = "";
    $("#projectModal").hidden = true;
    Store.save(); render();
  });

  const savedTheme = localStorage.getItem("projects-app-theme");
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  $("#themeToggle").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("projects-app-theme", next);
  });

  renderTeam();
}

Store.load().then((data) => {
  state = data;
  activeProjectId = state.projects[0] ? state.projects[0].id : null;
  init();
  render();
});
