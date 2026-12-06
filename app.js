"use strict";
/* ============================================================
   Projects — a small Jira-style board app (no build step)

   DATA LAYER
   ----------
   All reads/writes go through the `Store` object below, which
   talks to the backend in server/server.js. The app requires
   sign-in: until GET /api/auth/me succeeds, only the login /
   register screen is shown. Everyone signed in shares one
   workspace, so changes persist server-side for the whole team.
   ============================================================ */

const API_BASE = "/api";             // backend base URL (same origin)

/* ---------- Team (assignee display names) ---------- */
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

/* ---------- Store: REST API (server/server.js) ----------
   Auth is a signed httpOnly cookie set by the server, so fetch
   just needs credentials: "same-origin". A 401 from any call
   means the session is gone — the app drops back to the login
   screen. Mutations go through the specific endpoints; the
   local `state` is updated from what the server returns. */
async function api(path, options = {}) {
  const res = await fetch(API_BASE + path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options
  });
  if (res.status === 401) {
    showAuth();
    throw new Error("Not signed in");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Request failed: " + res.status));
  return data;
}

const Store = {
  data: null,

  async load() {
    this.data = await api("/state");
    return this.data;
  },

  async createProject(name, key) {
    const { project } = await api("/projects", {
      method: "POST",
      body: JSON.stringify({ name, key })
    });
    this.data.projects.push(project);
    this.data.seq[project.key] = 1;
    return project;
  },

  async createTicket(projectId, fields) {
    const { ticket } = await api(`/projects/${encodeURIComponent(projectId)}/tickets`, {
      method: "POST",
      body: JSON.stringify(fields)
    });
    this.data.tickets.push(ticket);
    this.data.seq[ticket.key.split("-")[0]] = parseInt(ticket.key.split("-")[1], 10) + 1;
    return ticket;
  },

  async updateTicket(id, fields) {
    const { ticket } = await api(`/tickets/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(fields)
    });
    const idx = this.data.tickets.findIndex((t) => t.id === id);
    if (idx !== -1) this.data.tickets[idx] = ticket;
    return ticket;
  },

  async deleteTicket(id) {
    await api(`/tickets/${encodeURIComponent(id)}`, { method: "DELETE" });
    this.data.tickets = this.data.tickets.filter((t) => t.id !== id);
  },

  async addComment(ticketId, author, text) {
    const { comment } = await api(`/tickets/${encodeURIComponent(ticketId)}/comments`, {
      method: "POST",
      body: JSON.stringify({ author, text })
    });
    const t = this.data.tickets.find((x) => x.id === ticketId);
    if (t) t.comments.push(comment);
    return comment;
  },

  /* Multipart upload — fetch sets the multipart Content-Type itself,
     so this can't go through the JSON `api()` helper. */
  async uploadAttachment(file, ticketId, commentId = null) {
    const form = new FormData();
    form.append("file", file);
    const path = commentId
      ? `/tickets/${encodeURIComponent(ticketId)}/comments/${encodeURIComponent(commentId)}/attachments`
      : `/tickets/${encodeURIComponent(ticketId)}/attachments`;
    const res = await fetch(API_BASE + path, { method: "POST", credentials: "same-origin", body: form });
    if (res.status === 401) { showAuth(); throw new Error("Not signed in"); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("Upload failed: " + res.status));
    const t = this.data.tickets.find((x) => x.id === ticketId);
    if (t) {
      if (commentId) {
        const c = t.comments.find((x) => x.id === commentId);
        if (c) c.attachments.push(data.attachment);
      } else {
        t.attachments.push(data.attachment);
      }
    }
    return data.attachment;
  },

  async deleteAttachment(id) {
    await api(`/attachments/${encodeURIComponent(id)}`, { method: "DELETE" });
    for (const t of this.data.tickets) {
      t.attachments = t.attachments.filter((a) => a.id !== id);
      for (const c of t.comments) c.attachments = c.attachments.filter((a) => a.id !== id);
    }
  },

  async importJson(mode, data) {
    return api("/import", { method: "POST", body: JSON.stringify({ mode, data }) });
  },

  async importCsv(projectId, csv) {
    return api("/import/csv", { method: "POST", body: JSON.stringify({ projectId, csv }) });
  }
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
let currentUser = null;
let appStarted = false;
let viewMode = "board"; // "board" | "timeline"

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
  $("#viewBoardBtn").classList.toggle("active", viewMode === "board");
  $("#viewTimelineBtn").classList.toggle("active", viewMode === "timeline");
  const tickets = visibleTickets(activeProjectId);
  if (viewMode === "timeline") {
    $("#emptyState").hidden = true;
    renderTimeline(tickets);
    return;
  }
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

/* ---------- Timeline (Gantt) view ---------- */
const DAY_MS = 86400000;
function dateToMs(s) {
  const [y, m, d] = String(s).split("-").map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}
function fmtDateShort(ms) {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

function renderTimeline(tickets) {
  const board = $("#board");
  if (!tickets.length) {
    board.innerHTML = `<div class="tl-empty glass">No tickets match — clear the search/filters or create a ticket.</div>`;
    return;
  }
  const sorted = [...tickets].sort((a, b) => {
    const ka = a.startDate ? dateToMs(a.startDate) : a.createdAt;
    const kb = b.startDate ? dateToMs(b.startDate) : b.createdAt;
    return ka - kb;
  });

  // Range: cover every ticket's span plus today, padded by 3 days each side.
  let min = Infinity, max = -Infinity;
  for (const t of sorted) {
    const s = t.startDate ? dateToMs(t.startDate) : (t.dueDate ? dateToMs(t.dueDate) : t.createdAt);
    const e = t.dueDate ? dateToMs(t.dueDate) : s;
    min = Math.min(min, s); max = Math.max(max, e);
  }
  const today = (() => { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); })();
  min = Math.min(min, today) - 3 * DAY_MS;
  max = Math.max(max, today) + 3 * DAY_MS;
  const totalDays = Math.round((max - min) / DAY_MS) + 1;
  const pxPerDay = Math.max(13, Math.min(40, Math.floor(1150 / totalDays)));
  const width = totalDays * pxPerDay;
  const x = (ms) => Math.round(((ms - min) / DAY_MS) * pxPerDay);
  const weekBg = `background-image: repeating-linear-gradient(to right, rgba(127,160,200,0.13) 0, rgba(127,160,200,0.13) 1px, transparent 1px, transparent ${7 * pxPerDay}px);`;

  // Month labels along the scale.
  let months = "";
  const cursor = new Date(min);
  cursor.setUTCDate(1);
  if (cursor.getTime() < min) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  while (cursor.getTime() <= max) {
    months += `<span class="tl-month" style="left:${x(cursor.getTime()) + 4}px">${cursor.toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" })}</span>`;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const todayMark = (trackWidth) =>
    (today >= min && today <= max) ? `<div class="tl-today" style="left:${x(today)}px"></div>` : "";

  const rows = sorted.map((t) => {
    const col = COLUMNS.find((c) => c.id === t.status) || COLUMNS[0];
    const hasDates = !!(t.startDate || t.dueDate);
    const s = t.startDate ? dateToMs(t.startDate) : (t.dueDate ? dateToMs(t.dueDate) : t.createdAt);
    const e = t.dueDate ? dateToMs(t.dueDate) : s;
    const pr = PRIORITY[t.priority] || PRIORITY.medium;
    const dateText = hasDates
      ? `${t.startDate ? fmtDateShort(dateToMs(t.startDate)) : "…"} → ${t.dueDate ? fmtDateShort(dateToMs(t.dueDate)) : "…"}`
      : "No dates — placed at creation";
    let marker;
    if (hasDates) {
      const w = Math.max((e - s) / DAY_MS * pxPerDay + pxPerDay, 26);
      marker = `<div class="tl-bar" data-ticket="${t.id}" style="left:${x(s)}px;width:${w}px;background:${col.color}" title="${esc(t.key)} · ${esc(col.title)} · ${pr.label} priority">${esc(t.key)}</div>`;
    } else {
      marker = `<div class="tl-dot" data-ticket="${t.id}" style="left:${x(t.createdAt)}px;background:${col.color}" title="${esc(t.key)} · unscheduled (created ${fmtDateShort(t.createdAt)})"></div>`;
    }
    return `<div class="tl-row">
      <div class="tl-label">
        <div class="tl-key">${esc(t.key)} · ${esc(col.title)} · <span style="color:var(--p-${t.priority})">${pr.arrow} ${pr.label}</span></div>
        <div class="tl-name" title="${esc(t.title)}">${esc(t.title)}</div>
        <div class="tl-dates">${dateText}</div>
      </div>
      <div class="tl-track" style="width:${width}px;${weekBg}">${todayMark(width)}${marker}</div>
    </div>`;
  }).join("");

  board.innerHTML = `<div class="tl-wrap glass"><div class="tl-inner">
    <div class="tl-head">
      <div class="tl-label"><div class="tl-name">Ticket</div><div class="tl-dates">Today marked in red</div></div>
      <div class="tl-scale" style="width:${width}px;${weekBg}">${todayMark(width)}${months}</div>
    </div>
    ${rows}
  </div></div>`;

  board.querySelectorAll("[data-ticket]").forEach((el) =>
    el.addEventListener("click", () => openDrawer(el.dataset.ticket)));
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
    zone.addEventListener("drop", async (e) => {
      e.preventDefault();
      zone.classList.remove("drag-over");
      const id = e.dataTransfer.getData("text/plain");
      const ticket = state.tickets.find((t) => t.id === id);
      if (ticket && ticket.status !== zone.dataset.column) {
        const status = zone.dataset.column;
        ticket.status = status; // optimistic; server copy updated below
        renderBoard(); renderProjects();
        try { await Store.updateTicket(id, { status }); }
        catch (err) { state = await Store.load(); render(); }
      }
    });
  });
}

/* ---------- Ticket CRUD ---------- */
async function createTicket(status = "todo") {
  const project = state.projects.find((p) => p.id === activeProjectId);
  if (!project) return;
  const ticket = await Store.createTicket(project.id, {
    title: "New ticket", type: "task", priority: "medium", assignee: "",
    labels: [], status, description: ""
  });
  render();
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
  $("#drawerStart").value = t.startDate || "";
  $("#drawerDue").value = t.dueDate || "";
  $("#commentAuthor").innerHTML = PEOPLE.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
  renderAttachments(t);
  renderComments(t);
  $("#drawerOverlay").hidden = false;
  $("#ticketDrawer").hidden = false;
}

function formatBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}

function attachmentItemHTML(a) {
  return `<div class="attachment-item">
    <a href="/api/attachments/${encodeURIComponent(a.id)}" download>${esc(a.name)}</a>
    <span class="attachment-size">${formatBytes(a.size)}</span>
    <button class="icon-btn attachment-del" data-del-attachment="${a.id}" title="Delete attachment">✕</button>
  </div>`;
}

function renderAttachments(t) {
  $("#attachmentList").innerHTML = t.attachments.length
    ? t.attachments.map(attachmentItemHTML).join("")
    : `<p class="no-comments">No attachments yet.</p>`;
  wireAttachmentDeletes();
}

function wireAttachmentDeletes() {
  document.querySelectorAll("[data-del-attachment]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const id = btn.dataset.delAttachment;
      await Store.deleteAttachment(id);
      const t = state.tickets.find((x) => x.id === openTicketId);
      if (t) { renderAttachments(t); renderComments(t); }
    }));
}

function renderComments(t) {
  $("#commentList").innerHTML = t.comments.length
    ? t.comments.map((c) => {
        const p = person(c.author);
        const atts = (c.attachments || []).length
          ? `<div class="comment-attachments">${c.attachments.map((a) =>
              `<span class="comment-attachment"><a href="/api/attachments/${encodeURIComponent(a.id)}" download>${esc(a.name)}</a><button class="icon-btn" data-del-attachment="${a.id}" title="Delete attachment">✕</button></span>`).join("")}</div>`
          : "";
        return `<div class="comment">${avatarHTML(c.author)}<div class="comment-body">
          <div class="comment-meta"><b>${esc(p ? p.name : "Unknown")}</b> · ${new Date(c.at).toLocaleString()}</div>
          <div class="comment-text">${esc(c.text)}</div>${atts}</div></div>`;
      }).join("")
    : `<p class="no-comments">No comments yet.</p>`;
  wireAttachmentDeletes();
}

function closeDrawer() {
  openTicketId = null;
  $("#drawerOverlay").hidden = true;
  $("#ticketDrawer").hidden = true;
}

async function saveDrawer() {
  const t = state.tickets.find((x) => x.id === openTicketId);
  if (!t) return;
  const fields = {
    title: $("#drawerTitle").value.trim() || t.title,
    status: $("#drawerStatus").value,
    priority: $("#drawerPriority").value,
    assignee: $("#drawerAssignee").value,
    type: $("#drawerType").value,
    labels: $("#drawerLabels").value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    description: $("#drawerDesc").value,
    startDate: $("#drawerStart").value || null,
    dueDate: $("#drawerDue").value || null
  };
  Object.assign(t, fields); // optimistic; server copy updated below
  render();
  try { await Store.updateTicket(t.id, fields); }
  catch (err) { state = await Store.load(); render(); }
}

function showAttachError(message) {
  const el = $("#attachError");
  el.textContent = message || "";
  el.hidden = !message;
}

/* ---------- Export / import ---------- */
function downloadFile(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* Attachment files don't travel in exports — strip their metadata too. */
function exportableTicket(t) {
  const { attachments, ...rest } = t;
  return { ...rest, comments: t.comments.map((c) => { const { attachments: ca, ...crest } = c; return crest; }) };
}

function exportJson(projects, tickets, filename) {
  const payload = {
    app: "projects-board",
    version: 1,
    exportedAt: new Date().toISOString(),
    projects,
    tickets: tickets.map(exportableTicket),
    seq: state.seq
  };
  downloadFile(filename, JSON.stringify(payload, null, 2), "application/json");
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportCsv(tickets, filename) {
  const statusName = (id) => (COLUMNS.find((c) => c.id === id) || {}).title || id;
  const head = ["Key", "Title", "Status", "Priority", "Assignee", "Labels", "Description", "Start Date", "Due Date"];
  const lines = [head.join(",")];
  for (const t of tickets) {
    const p = person(t.assignee);
    lines.push([
      t.key, t.title, statusName(t.status), t.priority,
      p ? p.name : t.assignee, t.labels.join("; "), t.description,
      t.startDate || "", t.dueDate || ""
    ].map(csvCell).join(","));
  }
  downloadFile(filename, lines.join("\n"), "text/csv");
}

function stamp() { return new Date().toISOString().slice(0, 10); }

function wireDataButtons() {
  $("#exportJsonBtn").addEventListener("click", () =>
    exportJson(state.projects, state.tickets, `workspace-export-${stamp()}.json`));

  $("#exportProjectBtn").addEventListener("click", () => {
    const project = state.projects.find((p) => p.id === activeProjectId);
    if (!project) return;
    exportJson([project], state.tickets.filter((t) => t.projectId === project.id),
      `${project.key.toLowerCase()}-export-${stamp()}.json`);
  });

  $("#exportCsvBtn").addEventListener("click", () => {
    const project = state.projects.find((p) => p.id === activeProjectId);
    exportCsv(state.tickets.filter((t) => t.projectId === activeProjectId),
      `${project ? project.key.toLowerCase() : "tickets"}-tickets-${stamp()}.csv`);
  });

  $("#importBtn").addEventListener("click", () => {
    $("#importProject").innerHTML = state.projects.map((p) =>
      `<option value="${p.id}" ${p.id === activeProjectId ? "selected" : ""}>${esc(p.name)} (${esc(p.key)})</option>`).join("");
    $("#importResult").hidden = true;
    $("#importError").hidden = true;
    $("#importModal").hidden = false;
  });
  $("#importCancel").addEventListener("click", () => { $("#importModal").hidden = true; });

  $("#importFile").addEventListener("change", () => {
    const file = $("#importFile").files[0];
    const isCsv = file && /\.csv$/i.test(file.name);
    $("#importJsonOptions").hidden = !!isCsv;
    $("#importCsvOptions").hidden = !isCsv;
    $("#importResult").hidden = true;
    $("#importError").hidden = true;
  });

  $("#importRun").addEventListener("click", async () => {
    const file = $("#importFile").files[0];
    const resultEl = $("#importResult");
    const errorEl = $("#importError");
    resultEl.hidden = true; errorEl.hidden = true;
    if (!file) { errorEl.textContent = "Choose a file first."; errorEl.hidden = false; return; }
    try {
      const text = await file.text();
      let summary;
      if (/\.csv$/i.test(file.name)) {
        const r = await Store.importCsv($("#importProject").value, text);
        summary = `Imported ${r.imported} ticket(s) into the selected project. Skipped ${r.skipped}.`;
        if (r.errors && r.errors.length) summary += "\n" + r.errors.join("\n");
      } else {
        let data;
        try { data = JSON.parse(text); }
        catch (e) { throw new Error("That file isn't valid JSON."); }
        if (!data || !Array.isArray(data.projects) || !Array.isArray(data.tickets)) {
          throw new Error("That JSON doesn't look like a workspace export — it needs \"projects\" and \"tickets\" arrays.");
        }
        const mode = document.querySelector('input[name="importMode"]:checked').value;
        const r = await Store.importJson(mode, data);
        summary = `${mode === "replace" ? "Replaced the workspace" : "Merged"}: imported ${r.importedTickets} ticket(s)` +
          (r.importedProjects ? ` and ${r.importedProjects} new project(s)` : "") + `. Skipped ${r.skipped}.`;
        if (r.errors && r.errors.length) summary += "\n" + r.errors.join("\n");
      }
      state = await Store.load();
      if (!state.projects.some((p) => p.id === activeProjectId)) {
        activeProjectId = state.projects[0] ? state.projects[0].id : null;
      }
      render();
      resultEl.textContent = summary;
      resultEl.hidden = false;
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    }
  });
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
  $("#drawerDelete").addEventListener("click", async () => {
    const id = openTicketId;
    closeDrawer();
    await Store.deleteTicket(id);
    render();
  });
  $("#commentAdd").addEventListener("click", async () => {
    const text = $("#commentText").value.trim();
    if (!text) return;
    const t = state.tickets.find((x) => x.id === openTicketId);
    if (!t) return;
    const file = $("#commentFile").files[0] || null;
    $("#commentText").value = "";
    $("#commentFile").value = "";
    const comment = await Store.addComment(t.id, $("#commentAuthor").value, text);
    if (file) {
      try { await Store.uploadAttachment(file, t.id, comment.id); }
      catch (err) { showAttachError("Comment posted, but the file didn't attach: " + err.message); }
    }
    renderComments(t); renderBoard();
  });

  $("#attachBtn").addEventListener("click", async () => {
    const file = $("#attachFile").files[0];
    const t = state.tickets.find((x) => x.id === openTicketId);
    if (!file || !t) { if (!file) showAttachError("Choose a file first."); return; }
    showAttachError("");
    try {
      await Store.uploadAttachment(file, t.id);
      $("#attachFile").value = "";
      renderAttachments(t);
    } catch (err) {
      showAttachError(err.message);
    }
  });

  $("#viewBoardBtn").addEventListener("click", () => { viewMode = "board"; renderBoard(); });
  $("#viewTimelineBtn").addEventListener("click", () => { viewMode = "timeline"; renderBoard(); });

  wireDataButtons();
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { saveDrawer(); closeDrawer(); $("#projectModal").hidden = true; $("#importModal").hidden = true; } });

  $("#newProjectBtn").addEventListener("click", () => { $("#projectModal").hidden = false; $("#npName").focus(); });
  $("#npCancel").addEventListener("click", () => { $("#projectModal").hidden = true; });
  $("#npCreate").addEventListener("click", async () => {
    const name = $("#npName").value.trim();
    const key = $("#npKey").value.trim().toUpperCase().replace(/[^A-Z]/g, "");
    if (!name || key.length < 2) return;
    const project = await Store.createProject(name, key);
    activeProjectId = project.id;
    $("#npName").value = ""; $("#npKey").value = "";
    $("#projectModal").hidden = true;
    render();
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

/* ---------- Auth flow ---------- */
function showAuth() {
  $("#appRoot").hidden = true;
  $("#authScreen").hidden = false;
}

function showApp() {
  $("#authScreen").hidden = true;
  $("#appRoot").hidden = false;
  $("#currentUser").textContent = currentUser ? currentUser.name : "";
}

function authError(message) {
  const el = $("#authError");
  el.textContent = message || "";
  el.hidden = !message;
}

function setAuthTab(which) {
  $("#tabLogin").classList.toggle("active", which === "login");
  $("#tabRegister").classList.toggle("active", which === "register");
  $("#loginForm").hidden = which !== "login";
  $("#registerForm").hidden = which !== "register";
  authError("");
}

async function authRequest(path, payload) {
  const res = await fetch(API_BASE + path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

async function startApp() {
  state = await Store.load();
  activeProjectId = state.projects[0] ? state.projects[0].id : null;
  showApp();
  if (!appStarted) {
    appStarted = true;
    init();
  }
  render();
}

function initAuth() {
  $("#tabLogin").addEventListener("click", () => setAuthTab("login"));
  $("#tabRegister").addEventListener("click", () => setAuthTab("register"));

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    authError("");
    try {
      const { user } = await authRequest("/auth/login", {
        email: $("#loginEmail").value,
        password: $("#loginPassword").value
      });
      currentUser = user;
      await startApp();
    } catch (err) {
      authError(err.message);
    }
  });

  $("#registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    authError("");
    try {
      const { user } = await authRequest("/auth/register", {
        name: $("#regName").value,
        email: $("#regEmail").value,
        password: $("#regPassword").value
      });
      currentUser = user;
      await startApp();
    } catch (err) {
      authError(err.message);
    }
  });

  $("#signOutBtn").addEventListener("click", async () => {
    try {
      await fetch(API_BASE + "/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch (e) { /* cookie is cleared server-side on success; reload either way */ }
    location.reload();
  });
}

/* ---------- Boot: check the session, then load the board ---------- */
initAuth();
(async () => {
  // Theme is a per-browser UI preference, applied even on the login screen.
  const savedTheme = localStorage.getItem("projects-app-theme");
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;

  try {
    const res = await fetch(API_BASE + "/auth/me", { credentials: "same-origin" });
    if (!res.ok) throw new Error("Not signed in");
    const { user } = await res.json();
    currentUser = user;
    await startApp();
  } catch (e) {
    showAuth();
  }
})();
