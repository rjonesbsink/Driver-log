/* Driver Log — a roadside service driver's daily log sheet.
   Plain JavaScript, no build step, no outside servers. Everything is stored in
   this browser (IndexedDB, with localStorage as a fallback). */
"use strict";

/* ---------- Columns ---------- */
// Widths are percentages of the sheet width. The same <colgroup> is used on
// screen and on paper, so columns line up identically.
const FIELDS = {
  call:       { label: "Call #",          short: "Call #",         input: "text", caps: "characters" },
  code:       { label: "Service Code",    short: "Service Code",   input: "select", list: "code" },
  vehicle:    { label: "Vehicle",         short: "Vehicle",        input: "text", caps: "words", ph: "Year make model color" },
  address:    { label: "Address",         short: "Address",        input: "area", caps: "words", ph: "Street, town" },
  dest:       { label: "Tow Destination", short: "Tow Destination",input: "area", caps: "words", ph: "Shop / address, town" },
  resolution: { label: "Resolution",      short: "Resolution",     input: "select", list: "resolution" },
  invoice:    { label: "Invoice",         short: "Invoice",        input: "text", caps: "characters" },
  payment:    { label: "Payment",         short: "Payment",        input: "text", list: "payment" },
  cc:         { label: "CC Time",         short: "CC Time",        input: "time" },
  battery:    { label: "Battery",         short: "Battery",        input: "text", list: "battery", caps: "characters" },
  enMiles:    { label: "Enroute Miles",   short: "Enroute Miles",  input: "num" },
  towMiles:   { label: "Tow Miles",       short: "Tow Miles",      input: "num" },
};
const LAYOUTS = {
  light: {
    name: "Light service",
    cols: [["call",8],["code",9],["vehicle",15],["address",21],["resolution",12],["invoice",8],["payment",8],["cc",6],["battery",7],["enMiles",6]],
    note: "",
  },
  tow: {
    name: "Tow",
    cols: [["call",7],["code",8],["vehicle",12],["address",17],["dest",16],["resolution",10],["invoice",7],["payment",7],["cc",5],["enMiles",6],["towMiles",5]],
    note: "NOTE: Include town in location and/or tow destination columns if out of our zone.",
  },
};
const ROW_KEYS = Object.keys(FIELDS);

// Paid by check → the CC Time column holds the check number instead of a time.
const isCheck = p => /\bche(ck|que)s?\b/i.test(p || "");
const looksLikeTime = v => /^\s*\d{1,2}:\d{2}/.test(v || "");
function cellVal(r, k) {
  const v = r[k] ?? "";
  if (k === "cc" && v && isCheck(r.payment) && !looksLikeTime(v) && !/^\s*c(k|heck)/i.test(v)) return "Ck #" + String(v).replace(/^#\s*/, "");
  return v;
}

const STARTER_LISTS = {
  code: ["Jump start", "Battery service", "Lockout", "Fuel delivery", "Tire change", "Winch / extrication", "Tow"],
  resolution: ["Completed", "Gone on arrival (GOA)", "Cancelled", "Customer refused service", "Tow required", "Unable to complete", "Referred"],
  payment: ["Motor club (covered)", "Cash", "Credit card", "Check", "Billed", "No charge"],
  battery: ["Group 24F", "Group 35", "Group 48 (H6)", "Group 51R", "Group 65", "Group 94R (H7)"],
};
const SHIFT_SUGGEST = ["Days", "Evenings", "Overnight", "7a–3p", "3p–11p", "11p–7a"];

/* ---------- Small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad2 = n => String(n).padStart(2, "0");
const isoDate = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const todayIso = () => isoDate(new Date());
const parseIso = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseIso(s); d.setDate(d.getDate() + n); return isoDate(d); };
const prettyDate = (s, long) => parseIso(s).toLocaleDateString(undefined, long ? { weekday: "long", year: "numeric", month: "long", day: "numeric" } : { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const num = v => { const m = String(v ?? "").replace(/,/g, ".").match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : 0; };
const fmtNum = n => (Math.round(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
const isValidIso = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parseIso(s));
const debounce = (fn, ms) => { let t; const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; f.flush = (...a) => { clearTimeout(t); fn(...a); }; return f; };
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isPhoneLike = () => window.matchMedia("(pointer: coarse)").matches;

function toast(msg, ms = 2200) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

/* ---------- Storage: IndexedDB with localStorage fallback ---------- */
const Store = (() => {
  const DB = "driver-log", VER = 1;
  let db = null, mode = "idb";
  const LS_LOGS = "driverlog.logs", LS_KV = "driverlog.kv";

  function open() {
    return new Promise(res => {
      if (!("indexedDB" in window)) { mode = "ls"; return res(); }
      let req;
      try { req = indexedDB.open(DB, VER); } catch (_) { mode = "ls"; return res(); }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("logs")) d.createObjectStore("logs", { keyPath: "date" });
        if (!d.objectStoreNames.contains("kv")) d.createObjectStore("kv");
      };
      req.onsuccess = () => { db = req.result; db.onversionchange = () => db.close(); res(); };
      req.onerror = () => { mode = "ls"; res(); };
      req.onblocked = () => { mode = "ls"; res(); };
    });
  }
  const tx = (store, rw, fn) => new Promise((res, rej) => {
    const t = db.transaction(store, rw ? "readwrite" : "readonly");
    const p = Promise.resolve(fn(t.objectStore(store)));
    t.oncomplete = () => p.then(res, rej); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || "{}"); } catch (_) { return {}; } };
  const lsSet = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  return {
    get mode() { return mode; },
    open,
    async allLogs() {
      if (mode === "idb") return tx("logs", false, s => reqP(s.getAll()));
      return Object.values(lsGet(LS_LOGS));
    },
    async putLog(log) {
      if (mode === "idb") return tx("logs", true, s => s.put(log));
      const all = lsGet(LS_LOGS); all[log.date] = log; lsSet(LS_LOGS, all);
    },
    async putLogs(logs) {
      if (mode === "idb") return tx("logs", true, s => logs.forEach(l => s.put(l)));
      const all = lsGet(LS_LOGS); logs.forEach(l => { all[l.date] = l; }); lsSet(LS_LOGS, all);
    },
    async deleteLog(date) {
      if (mode === "idb") return tx("logs", true, s => s.delete(date));
      const all = lsGet(LS_LOGS); delete all[date]; lsSet(LS_LOGS, all);
    },
    async get(key) {
      if (mode === "idb") return tx("kv", false, s => reqP(s.get(key)));
      return lsGet(LS_KV)[key];
    },
    async set(key, val) {
      if (mode === "idb") return tx("kv", true, s => s.put(val, key));
      const kv = lsGet(LS_KV); kv[key] = val; lsSet(LS_KV, kv);
    },
    async eraseAll() {
      if (mode === "idb") { await tx("logs", true, s => s.clear()); await tx("kv", true, s => s.clear()); }
      localStorage.removeItem(LS_LOGS); localStorage.removeItem(LS_KV);
    },
  };
})();

/* ---------- State ---------- */
const DEFAULT_SETTINGS = () => ({
  name: "", driverNo: "", shift: "", logType: "light", company: "",
  lists: JSON.parse(JSON.stringify(STARTER_LISTS)),
  email: "", lastBackup: null, iosTipDone: false,
});
let settings = DEFAULT_SETTINGS();
const logs = new Map();          // date -> log
let curDate = todayIso();
let editingId = null;            // row id open in the editor

function blankLog(date) {
  return { date, name: settings.name, driverNo: settings.driverNo, shift: settings.shift, type: settings.logType, rows: [], comments: "", created: Date.now(), updated: 0 };
}
const curLog = () => logs.get(curDate) || blankLog(curDate);
const hasContent = l => l && (l.rows.length || (l.comments || "").trim());

/* ---------- Saving ---------- */
const dirty = new Set();
let settingsDirty = false;
function setSaveState(saving) {
  const el = $("#saveState");
  el.textContent = saving ? "Saving…" : (Store.mode === "idb" ? "Saved on this device" : "Saved on this device (basic storage)");
  el.classList.toggle("saving", saving);
}
const flushSave = debounce(async () => {
  try {
    const toSave = [...dirty].map(d => logs.get(d)).filter(Boolean); dirty.clear();
    if (toSave.length) await Store.putLogs(toSave);
    if (settingsDirty) { settingsDirty = false; await Store.set("settings", settings); }
    setSaveState(false);
    AutoFile.changed();
  } catch (e) {
    console.error(e); setSaveState(false); toast("Could not save — storage may be full or blocked.", 4000);
  }
}, 350);
function touchLog(log) {
  log.updated = Date.now();
  if (!logs.has(log.date)) logs.set(log.date, log);
  dirty.add(log.date); setSaveState(true); flushSave();
}
function saveSettings() { settingsDirty = true; setSaveState(true); flushSave(); }
// Write right away when the app goes to the background or closes.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave.flush(); });
window.addEventListener("pagehide", () => flushSave.flush());

/* ---------- Table rendering (shared by screen and print) ---------- */
function tableHTML(log, { forPrint = false } = {}) {
  const L = LAYOUTS[log.type] || LAYOUTS.light;
  const cols = L.cols;
  let h = "<colgroup>" + cols.map(([, w]) => `<col style="width:${w}%">`).join("") + "</colgroup>";
  h += "<thead><tr>" + cols.map(([k]) => `<th class="${FIELDS[k].input === "num" ? "num" : ""}">${esc(FIELDS[k].short)}</th>`).join("") + "</tr></thead><tbody>";
  log.rows.forEach((r, i) => {
    h += `<tr data-id="${esc(r.id)}">` + cols.map(([k], ci) => {
      const v = esc(cellVal(r, k));
      const cls = FIELDS[k].input === "num" ? "num" : "";
      const lead = ci === 0 && !forPrint ? `<span class="rownum">${i + 1}</span>` : "";
      return `<td class="${cls}">${lead}${v}</td>`;
    }).join("") + "</tr>";
  });
  if (forPrint) {
    for (let i = log.rows.length; i < 16; i++) h += "<tr>" + cols.map(() => "<td></td>").join("") + "</tr>";
  } else if (!log.rows.length) {
    h += `<tr class="empty"><td colspan="${cols.length}">No calls yet. Tap <b>+ Add call</b> below.</td></tr>`;
  }
  h += "</tbody>";
  const t = totalsOf(log);
  if (log.rows.length || forPrint) {
    h += "<tfoot><tr>" + cols.map(([k], ci) => {
      if (ci === 0) return `<td>Calls: ${t.calls}</td>`;
      if (k === "enMiles") return `<td class="num">${fmtNum(t.en)}</td>`;
      if (k === "towMiles") return `<td class="num">${fmtNum(t.tow)}</td>`;
      return "<td></td>";
    }).join("") + "</tr></tfoot>";
  }
  return h;
}
function totalsOf(log) {
  return {
    calls: log.rows.length,
    en: log.rows.reduce((a, r) => a + num(r.enMiles), 0),
    tow: log.rows.reduce((a, r) => a + num(r.towMiles), 0),
  };
}

/* ---------- Sheet view ---------- */
function renderSheet() {
  const log = curLog();
  $("#dayPicker").value = curDate;
  $("#h-name").value = log.name || "";
  $("#h-driver").value = log.driverNo || "";
  $("#h-shift").value = log.shift || "";
  $("#h-comments").value = log.comments || "";
  const b = $("#typeBadge"); b.textContent = LAYOUTS[log.type]?.name || "Light service"; b.classList.toggle("tow", log.type === "tow");
  renderTable();
}
function renderTable(flashId) {
  const log = curLog();
  $("#logTable").innerHTML = tableHTML(log);
  $("#tableHint").hidden = !log.rows.length;
  $("#reorderBtn").hidden = log.rows.length < 2;
  const t = totalsOf(log);
  $("#totals").innerHTML =
    `<div class="total"><b>${t.calls}</b><span>Calls</span></div>` +
    `<div class="total"><b>${fmtNum(t.en)}</b><span>Enroute miles</span></div>` +
    (log.type === "tow" ? `<div class="total"><b>${fmtNum(t.tow)}</b><span>Tow miles</span></div>` : "");
  if (flashId) { const tr = $(`#logTable tr[data-id="${CSS.escape(flashId)}"]`); if (tr) { tr.classList.add("flash"); tr.scrollIntoView({ block: "nearest" }); } }
}
function goDay(date) {
  if (!isValidIso(date)) return;
  flushSave.flush();
  curDate = date; renderSheet();
}
function bindHeaderField(sel, key) {
  $(sel).addEventListener("input", e => {
    const log = curLog(); log[key] = e.target.value; touchLog(log);
  });
}

/* ---------- Row editor ---------- */
function openEditor(id) {
  const log = curLog();
  const row = log.rows.find(r => r.id === id); if (!row) return;
  editingId = id;
  const L = LAYOUTS[log.type] || LAYOUTS.light;
  const idx = log.rows.indexOf(row);
  $("#editorTitle").textContent = `Call ${idx + 1} of ${log.rows.length}`;
  let h = "";
  for (const [k] of L.cols) {
    const f = FIELDS[k]; const v = esc(row[k]);
    const common = `data-k="${k}" id="f-${k}" ${f.caps ? `autocapitalize="${f.caps}"` : ""} ${f.ph ? `placeholder="${esc(f.ph)}"` : ""}`;
    if (f.input === "area") {
      h += `<label>${esc(f.label)}<textarea ${common} rows="2">${v}</textarea></label>`;
    } else if (f.input === "time") {
      const ck = k === "cc" && isCheck(row.payment);
      h += `<div class="field-row"><label><span id="lab-${k}">${ck ? "Check #" : esc(f.label)}</span><input ${common} value="${v}" inputmode="numeric" placeholder="${ck ? "Check number" : "HH:MM"}"></label><button type="button" class="btn now-btn" data-act="now" data-for="${k}"${ck ? " hidden" : ""}>Now</button></div>`;
    } else if (f.input === "select") {
      // Drop-down built from the user's own list (Settings → Pick lists).
      const items = settings.lists[f.list] || [];
      const cur = row[k] || "";
      const known = !cur || items.includes(cur);
      h += `<label>${esc(f.label)}<select data-k="${k}" id="f-${k}" class="pick"><option value="">— Choose —</option>` +
        items.map(it => `<option value="${esc(it)}"${it === cur ? " selected" : ""}>${esc(it)}</option>`).join("") +
        `<option value="__other"${known ? "" : " selected"}>Other (type it)…</option></select></label>` +
        `<input data-k="${k}" data-other="1" id="f-${k}-other" value="${known ? "" : v}" placeholder="Type the ${esc(f.label.toLowerCase())}"${known ? " hidden" : ""}>`;
    } else if (f.input === "num") {
      h += `<label>${esc(f.label)}<input ${common} value="${v}" inputmode="decimal"></label>`;
    } else {
      h += `<label>${esc(f.label)}<input ${common} value="${v}" ${f.list ? `list="dl-${f.list}"` : ""}></label>`;
      if (f.list) {
        const items = settings.lists[f.list] || [];
        if (items.length) h += `<div class="chips" data-for="${k}">` + items.map(it => `<button type="button" class="chip${it === row[k] ? " on" : ""}" data-act="chip" data-val="${esc(it)}">${esc(it)}</button>`).join("") + "</div>";
      }
    }
  }
  $("#editorFields").innerHTML = h;
  const dlg = $("#editor");
  if (!dlg.open) dlg.showModal();
  $("#editorFields").scrollTop = 0;
}
function editorRow() { return curLog().rows.find(r => r.id === editingId); }
function closeEditor() {
  const dlg = $("#editor"); if (dlg.open) dlg.close();
}
$("#editor").addEventListener("close", () => {
  const id = editingId; editingId = null;
  // A call that was added but never filled in is dropped.
  const log = curLog(), i = log.rows.findIndex(r => r.id === id);
  if (i >= 0 && ROW_KEYS.every(k => !String(log.rows[i][k] || "").trim())) { log.rows.splice(i, 1); touchLog(log); }
  flushSave.flush(); renderTable(id);
});
function onEditorInput(e) {
  const k = e.target.dataset.k; if (!k) return;
  const log = curLog(); const row = editorRow(); if (!row) return;
  let val = e.target.value;
  if (e.target.tagName === "SELECT") {
    const other = $(`#f-${k}-other`);
    if (val === "__other") { if (other.hidden) { other.hidden = false; other.focus(); } val = other.value; }
    else if (other) { other.hidden = true; other.value = ""; }
  }
  if (row[k] === val) return;
  row[k] = val; row.updated = Date.now();
  const chips = $(`.chips[data-for="${k}"]`);
  if (chips) $$(".chip", chips).forEach(c => c.classList.toggle("on", c.dataset.val === row[k]));
  if (k === "payment") updateCcField(row);
  touchLog(log);
}
function updateCcField(row) {
  const lab = $("#lab-cc"); if (!lab) return;
  const ck = isCheck(row.payment);
  lab.textContent = ck ? "Check #" : FIELDS.cc.label;
  $("#f-cc").placeholder = ck ? "Check number" : "HH:MM";
  $('[data-act="now"][data-for="cc"]').hidden = ck;
}
$("#editorFields").addEventListener("input", onEditorInput);
$("#editorFields").addEventListener("change", onEditorInput);   // some phones only send "change" for drop-downs
function addCall() {
  const log = curLog();
  const row = { id: uid(), updated: Date.now() }; ROW_KEYS.forEach(k => row[k] = "");
  log.rows.push(row); touchLog(log); renderTable();
  openEditor(row.id);
  setTimeout(() => $("#f-call")?.focus(), 60);
}
// "Put calls in order": a simple list where each call has ▲ / ▼ to move it one line.
function reorderHTML() {
  const log = curLog();
  return `<h3>Put calls in order</h3><p class="hint">Tap ▲ or ▼ to move a call up or down one line on the sheet.</p><ol class="reorder">` +
    log.rows.map((r, i) => `<li><div class="ro-text"><b>${i + 1}.</b> ${esc(r.call ? "Call " + r.call : "No call #")}<span>${esc([r.code, r.address].filter(Boolean).join(" · ") || " ")}</span></div>
      <button type="button" class="ro-btn" data-act="ro-move" data-i="${i}" data-d="-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>▲</button>
      <button type="button" class="ro-btn" data-act="ro-move" data-i="${i}" data-d="1" aria-label="Move down"${i === log.rows.length - 1 ? " disabled" : ""}>▼</button></li>`).join("") + "</ol>";
}
function openReorder() {
  if (curLog().rows.length < 2) return toast("Add at least two calls to change their order.");
  openMenu(reorderHTML(), "Done");
}
function moveRowAt(i, d) {
  const log = curLog(), j = i + d; if (j < 0 || j >= log.rows.length) return;
  [log.rows[i], log.rows[j]] = [log.rows[j], log.rows[i]];
  touchLog(log); renderTable();
  $("#menuBody").innerHTML = reorderHTML();
  $(`#menuBody .ro-btn[data-i="${j}"][data-d="${d}"]`)?.focus();
}
function deleteRow() {
  const log = curLog(); const i = log.rows.findIndex(r => r.id === editingId); if (i < 0) return;
  const r = log.rows[i];
  const label = r.call ? `call ${r.call}` : `line ${i + 1}`;
  if (!confirm(`Delete ${label} from this day?`)) return;
  log.rows.splice(i, 1); touchLog(log); editingId = null; closeEditor(); renderTable();
  toast("Call deleted");
}

/* ---------- Sheet menu ---------- */
function openMenu(html, closeLabel = "Cancel") { $("#menuBody").innerHTML = html; $("#menuClose").textContent = closeLabel; $("#menu").showModal(); }
function sheetMenu() {
  const log = curLog();
  const other = log.type === "tow" ? "light" : "tow";
  openMenu(`<h3>${esc(prettyDate(curDate))}</h3>
    <button type="button" class="btn" data-act="switch-type">Switch this day to ${esc(LAYOUTS[other].name)} sheet</button>
    <button type="button" class="btn" data-act="pdf-file">Save as PDF file</button>
    <button type="button" class="btn" data-act="move-day">Move this day to another date…</button>
    <button type="button" class="btn danger" data-act="delete-day">Delete this day</button>`);
}
function copyHeader() {
  const prev = [...logs.values()].filter(l => l.date < curDate && (l.name || l.driverNo || l.shift)).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!prev) return toast("No earlier day to copy from.");
  const log = curLog();
  log.name = prev.name; log.driverNo = prev.driverNo; log.shift = prev.shift;
  if (!log.rows.length) log.type = prev.type;
  touchLog(log); renderSheet(); toast(`Copied header from ${prettyDate(prev.date)}`);
}

/* ---------- History ---------- */
function renderHistory() {
  const q = $("#histSearch").value.trim().toLowerCase();
  const all = [...logs.values()].filter(hasContent).sort((a, b) => b.date.localeCompare(a.date));
  const list = q ? all.filter(l => logText(l).includes(q)) : all;
  if (!all.length) { $("#histList").innerHTML = `<li class="hist-empty">No saved days yet.</li>`; return; }
  if (!list.length) { $("#histList").innerHTML = `<li class="hist-empty">Nothing matches “${esc(q)}”.</li>`; return; }
  $("#histList").innerHTML = list.slice(0, 500).map(l => {
    const t = totalsOf(l);
    let match = "";
    if (q) {
      const hit = l.rows.find(r => ROW_KEYS.some(k => String(r[k] || "").toLowerCase().includes(q)));
      const src = hit ? [hit.call, hit.code, hit.vehicle, hit.address, hit.dest].filter(Boolean).join(" · ") : (l.comments || "");
      match = `<div class="m">${highlight(src.slice(0, 120), q)}</div>`;
    }
    return `<li><button class="hist-item" data-act="open-day" data-date="${esc(l.date)}">
      <div><div class="d">${esc(prettyDate(l.date))}</div>
      <div class="m">${esc(LAYOUTS[l.type]?.name || "")}${l.shift ? " · " + esc(l.shift) : ""}${l.name ? " · " + esc(l.name) : ""}</div>${match}</div>
      <div class="n"><b>${t.calls}</b>${t.calls === 1 ? "call" : "calls"} · ${fmtNum(t.en + t.tow)} mi</div></button></li>`;
  }).join("");
}
function logText(l) {
  return [l.date, prettyDate(l.date, true), l.name, l.driverNo, l.shift, l.comments, ...l.rows.flatMap(r => ROW_KEYS.map(k => r[k]))].join(" ").toLowerCase();
}
function highlight(s, q) {
  const i = s.toLowerCase().indexOf(q); if (i < 0) return esc(s);
  return esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length));
}

/* ---------- Settings ---------- */
function renderSettings() {
  $("#s-name").value = settings.name; $("#s-driver").value = settings.driverNo; $("#s-shift").value = settings.shift;
  $("#s-company").value = settings.company; $("#s-email").value = settings.email || "";
  $$('input[name="s-type"]').forEach(r => r.checked = r.value === settings.logType);
  $("#s-codes").value = settings.lists.code.join("\n");
  $("#s-res").value = settings.lists.resolution.join("\n");
  $("#s-pay").value = settings.lists.payment.join("\n");
  $("#s-bat").value = settings.lists.battery.join("\n");
  renderBackupStatus(); renderStorageStatus(); AutoFile.render();
  (window.caches ? caches.keys() : Promise.resolve([])).then(k => { const v = k.find(n => n.startsWith("driverlog-")); $("#versionLine").textContent = "Driver Log" + (v ? " " + v.replace("driverlog-", "v") : ""); }).catch(() => {});
}
function bindSetting(sel, key) { $(sel).addEventListener("input", e => { settings[key] = e.target.value; saveSettings(); }); }
function bindList(sel, key) {
  $(sel).addEventListener("input", e => {
    settings.lists[key] = e.target.value.split("\n").map(s => s.trim()).filter(Boolean);
    saveSettings(); fillDatalists();
  });
}
function fillDatalists() {
  const fill = (id, arr) => { $(id).innerHTML = arr.map(v => `<option value="${esc(v)}"></option>`).join(""); };
  fill("#dl-code", settings.lists.code); fill("#dl-resolution", settings.lists.resolution);
  fill("#dl-payment", settings.lists.payment); fill("#dl-battery", settings.lists.battery);
  fill("#dl-shift", [...new Set([settings.shift, ...SHIFT_SUGGEST].filter(Boolean))]);
}
async function renderStorageStatus() {
  const el = $("#persistStatus"), use = $("#usageStatus");
  if (!navigator.storage || !navigator.storage.persisted) { el.textContent = "Permanent storage: not supported by this browser."; }
  else {
    const p = await navigator.storage.persisted().catch(() => false);
    el.textContent = p ? "✓ Permanent storage: granted — the browser won't clear your logs to free up space."
                       : "Permanent storage: not granted. The browser may clear data if space runs low" + (isIOS() && !isStandalone() ? " or if the site isn't opened for 7 days" : "") + ". Keep backups.";
  }
  if (navigator.storage?.estimate) {
    const e = await navigator.storage.estimate().catch(() => null);
    if (e) use.textContent = `Using ${(e.usage / 1024).toFixed(0)} KB on this device · ${logs.size} day(s) saved · storage: ${Store.mode === "idb" ? "IndexedDB" : "localStorage"}`;
  } else use.textContent = `${logs.size} day(s) saved · storage: ${Store.mode === "idb" ? "IndexedDB" : "localStorage"}`;
}
async function askPersist() {
  if (!navigator.storage?.persist) return false;
  try { return await navigator.storage.persist(); } catch (_) { return false; }
}

/* ---------- Backup reminders & iPhone tip ---------- */
function renderBackupStatus() {
  const lb = settings.lastBackup;
  $("#lastBackup").textContent = "Last backup: " + (lb ? new Date(lb).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");
}
function renderBanners() {
  const anyData = [...logs.values()].some(hasContent);
  const lb = settings.lastBackup;
  const days = lb ? Math.floor((Date.now() - lb) / 86400000) : null;
  const due = anyData && (lb === null || days >= 7) && !(sessionStorage.getItem("driverlog.remindHidden"));
  $("#backupRemind").hidden = !due;
  if (due) $("#backupRemindText").textContent = "Last backup: " + (lb ? `${days} days ago` : "never") + ". Logs live only on this device.";
  $("#iosTip").hidden = !(isIOS() && !isStandalone() && !settings.iosTipDone);
}

/* ---------- Files: share sheet on phones, download elsewhere ---------- */
async function deliverFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (isPhoneLike() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return "shared"; }
    catch (e) { if (e.name === "AbortError") return "cancelled"; /* fall through to download */ }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return "downloaded";
}

/* ---------- JSON backup / restore ---------- */
function backupObject() {
  const days = [...logs.values()].filter(hasContent).sort((a, b) => a.date.localeCompare(b.date));
  const { lastBackup, iosTipDone, ...portable } = settings;
  return { app: "driver-log", format: 1, exported: new Date().toISOString(), settings: portable, logs: days };
}
async function exportBackup() {
  flushSave.flush();
  const blob = new Blob([JSON.stringify(backupObject(), null, 1)], { type: "application/json" });
  const r = await deliverFile(blob, `driver-log-backup-${todayIso()}.json`);
  if (r === "cancelled") return;
  settings.lastBackup = Date.now(); saveSettings(); renderBackupStatus(); renderBanners();
  toast(r === "shared" ? "Backup shared" : "Backup file saved to Downloads");
}
function cleanRow(r) {
  const o = { id: typeof r.id === "string" && r.id ? r.id.slice(0, 80) : uid(), updated: Number(r.updated) || 0 };
  ROW_KEYS.forEach(k => { o[k] = r[k] == null ? "" : String(r[k]).slice(0, 2000); });
  return o;
}
function cleanLog(l) {
  if (!l || !isValidIso(l.date)) return null;
  return {
    date: l.date, name: String(l.name ?? "").slice(0, 200), driverNo: String(l.driverNo ?? "").slice(0, 100),
    shift: String(l.shift ?? "").slice(0, 100), type: l.type === "tow" ? "tow" : "light",
    rows: Array.isArray(l.rows) ? l.rows.slice(0, 500).map(cleanRow) : [],
    comments: String(l.comments ?? "").slice(0, 20000), created: Number(l.created) || Date.now(), updated: Number(l.updated) || 0,
  };
}
const rowSig = r => ROW_KEYS.map(k => String(r[k] || "").trim().toLowerCase()).join("\u0001");
function mergeLog(local, inc) {
  // Same day on both sides: keep every call once. Same row id → keep the newer edit.
  // Identical content under a different id → treat as the same call.
  let added = 0;
  const byId = new Map(local.rows.map(r => [r.id, r]));
  const sigs = new Set(local.rows.map(rowSig));
  for (const r of inc.rows) {
    const mine = byId.get(r.id);
    if (mine) { if ((r.updated || 0) > (mine.updated || 0)) Object.assign(mine, r); continue; }
    if (sigs.has(rowSig(r))) continue;
    local.rows.push(r); byId.set(r.id, r); sigs.add(rowSig(r)); added++;
  }
  const incNewer = (inc.updated || 0) > (local.updated || 0);
  for (const k of ["name", "driverNo", "shift"]) if (!local[k] || (incNewer && inc[k])) local[k] = inc[k];
  const a = (local.comments || "").trim(), b = (inc.comments || "").trim();
  if (b && !a) local.comments = inc.comments;
  else if (b && a && a !== b && !a.includes(b)) local.comments = b.includes(a) ? inc.comments : a + "\n\n" + b;
  local.updated = Math.max(local.updated || 0, inc.updated || 0, Date.now());
  return added;
}
async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (_) { return alert("That file isn't a Driver Log backup (couldn't read it)."); }
  const incoming = Array.isArray(data?.logs) ? data.logs.map(cleanLog).filter(Boolean) : null;
  if (data?.app !== "driver-log" || !incoming) return alert("That file isn't a Driver Log backup.");
  let newDays = 0, mergedDays = 0, newCalls = 0;
  const changed = [];
  for (const inc of incoming) {
    const local = logs.get(inc.date);
    if (!local || !hasContent(local)) { logs.set(inc.date, inc); newDays++; newCalls += inc.rows.length; changed.push(inc); }
    else { newCalls += mergeLog(local, inc); mergedDays++; changed.push(local); }
  }
  await Store.putLogs(changed);
  if (data.settings && typeof data.settings === "object") {
    const fresh = !settings.name && !settings.driverNo;
    if (fresh || confirm("Also restore the name, driver number, shift, log type and pick lists from the backup? (Cancel keeps your current settings.)")) {
      const s = data.settings;
      for (const k of ["name", "driverNo", "shift", "company", "email"]) if (typeof s[k] === "string") settings[k] = s[k].slice(0, 200);
      if (s.logType === "tow" || s.logType === "light") settings.logType = s.logType;
      if (s.lists) for (const k of Object.keys(STARTER_LISTS)) if (Array.isArray(s.lists[k])) settings.lists[k] = s.lists[k].map(String).filter(Boolean).slice(0, 300);
      saveSettings(); fillDatalists();
    }
  }
  renderSheet(); renderSettings(); renderBanners(); AutoFile.changed();
  alert(`Restore finished.\n\n${newDays} new day(s) added.\n${mergedDays} day(s) merged with what was already here.\n${newCalls} call(s) added. Calls you already had were skipped.`);
}

/* ---------- CSV ---------- */
const CSV_COLS = ["call", "code", "vehicle", "address", "dest", "resolution", "invoice", "payment", "cc", "battery", "enMiles", "towMiles"];
function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;          // keep spreadsheets from running it as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csvFor(days) {
  const head = ["Date", "Employee Name", "Shift", "Driver Number", "Log Type", "Line", ...CSV_COLS.map(k => FIELDS[k].label), "Day Comments"];
  const lines = [head.map(csvCell).join(",")];
  for (const l of days) {
    const base = [l.date, l.name, l.shift, l.driverNo, LAYOUTS[l.type]?.name || ""];
    if (!l.rows.length) lines.push([...base, "", ...CSV_COLS.map(() => ""), l.comments].map(csvCell).join(","));
    l.rows.forEach((r, i) => lines.push([...base, i + 1, ...CSV_COLS.map(k => cellVal(r, k)), i === 0 ? l.comments : ""].map(csvCell).join(",")));
  }
  return "\ufeff" + lines.join("\r\n") + "\r\n";
}
async function exportCsv(from, to) {
  flushSave.flush();
  const days = [...logs.values()].filter(l => hasContent(l) && l.date >= from && l.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  if (!days.length) return toast("No saved calls in that range.");
  const name = from === to ? `driver-log-${from}.csv` : `driver-log-${from}-to-${to}.csv`;
  await deliverFile(new Blob([csvFor(days)], { type: "text/csv" }), name);
}
function csvRangeDialog() {
  const dates = [...logs.values()].filter(hasContent).map(l => l.date).sort();
  const first = dates[0] || todayIso(), last = dates[dates.length - 1] || todayIso();
  openMenu(`<h3>CSV for a date range</h3>
    <label>From<input type="date" id="rngFrom" value="${esc(first)}"></label>
    <label>To<input type="date" id="rngTo" value="${esc(last)}"></label>
    <p class="hint">One line per call. Opens in Excel, Numbers or Google Sheets.</p>
    <button type="button" class="btn primary" data-act="csv-range-go" style="justify-content:center;margin-top:10px">Export CSV</button>`);
}

/* ---------- Print ---------- */
function buildPrint(log) {
  const L = LAYOUTS[log.type] || LAYOUTS.light;
  const co = (settings.company || "").trim();
  $("#printArea").innerHTML = `
    <div class="p-title"><h1>DRIVER DAILY LOG</h1>${co ? `<span class="co">${esc(co)}</span>` : ""}<span class="kind">${esc(L.name)}</span></div>
    <div class="p-head">
      <div><b>Date</b>${esc(parseIso(log.date).toLocaleDateString(undefined, { month: "2-digit", day: "2-digit", year: "numeric" }))}</div>
      <div><b>Employee Name</b>${esc(log.name)}</div>
      <div><b>Shift</b>${esc(log.shift)}</div>
      <div><b>Driver Number</b>${esc(log.driverNo)}</div>
    </div>
    <table class="logtable">${tableHTML(log, { forPrint: true })}</table>
    ${L.note ? `<p class="p-note">${esc(L.note)}</p>` : ""}
    <div class="p-comments"><b>Comments</b>${esc(log.comments)}</div>
    <div class="p-foot">Printed ${esc(new Date().toLocaleString())}</div>`;
}
/* ---------- PDF file (works on phones, including Home Screen apps where printing is blocked) ---------- */
// jsPDF is bundled in /lib and loaded ahead of time so the PDF can be made instantly
// inside the tap (phones only allow the share sheet right after a tap).
let pdfLibPromise = null;
function loadPdfLib() {
  if (window.jspdf) return Promise.resolve();
  if (!pdfLibPromise) pdfLibPromise = new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "lib/jspdf.umd.min.js";
    sc.onload = () => res(); sc.onerror = () => { pdfLibPromise = null; rej(new Error("PDF tool didn't load")); };
    document.head.appendChild(sc);
  });
  return pdfLibPromise;
}
// Standard PDF fonts only cover Western characters; swap the few that commonly differ.
const pdfText = v => String(v ?? "").replace(/[\u{10000}-\u{10FFFF}\uFE0F\u200D]/gu, "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, "...")
  .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2022\u20AC]/g, "?");
function makePdf(log) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
  const PW = 792, PH = 612, M = 28.8, W = PW - 2 * M;           // 0.4in margins → 10.2in wide, same as the screen sheet
  const L = LAYOUTS[log.type] || LAYOUTS.light;
  const cols = L.cols.map(([k, w]) => ({ k, w: W * w / 100, num: FIELDS[k].input === "num" }));
  const PAD = 3, FS = 8, LH = FS * 1.2, HFS = 6.5, HLH = HFS * 1.2, MINROW = 20;
  const co = (settings.company || "").trim();
  const printed = "Printed " + new Date().toLocaleString();
  let y;

  function pageTop(first) {
    y = M;
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text("DRIVER DAILY LOG", M, y + 14);
    doc.setFontSize(11); if (co) doc.text(pdfText(co), PW / 2, y + 14, { align: "center" });
    doc.setFontSize(9); doc.text(L.name + (first ? "" : " (continued)"), PW - M, y + 14, { align: "right" });
    y += 20; doc.setLineWidth(1.5); doc.line(M, y, PW - M, y); y += 14;
    const parts = [["DATE", parseIso(log.date).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" }), 1.1],
                   ["EMPLOYEE NAME", log.name, 2.2], ["SHIFT", log.shift, 1.2], ["DRIVER NUMBER", log.driverNo, 1.2]];
    const tot = parts.reduce((a, p) => a + p[2], 0), gap = 12; let x = M;
    for (const [lab, val, f] of parts) {
      const w = (W - gap * 3) * f / tot;
      doc.setFont("helvetica", "bold"); doc.setFontSize(6.5); doc.text(lab, x, y + 8);
      const lw = doc.getTextWidth(lab) + 5;
      doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
      doc.text(doc.splitTextToSize(pdfText(val), w - lw)[0] || "", x + lw, y + 8);
      doc.setLineWidth(0.6); doc.line(x, y + 12, x + w, y + 12); x += w + gap;
    }
    y += 22;
    // column headings
    doc.setFont("helvetica", "bold"); doc.setFontSize(HFS);
    const heads = cols.map(c => doc.splitTextToSize(FIELDS[c.k].short.toUpperCase(), c.w - 2 * PAD));
    const hh = Math.max(...heads.map(h => h.length)) * HLH + 2 * PAD;
    doc.setFillColor(230, 230, 230); doc.rect(M, y, W, hh, "F");
    let cx = M;
    cols.forEach((c, i) => {
      const lines = heads[i], ty = y + hh - PAD - (lines.length - 1) * HLH - 1.5;
      doc.text(lines, c.num ? cx + c.w - PAD : cx + PAD, ty, { align: c.num ? "right" : "left", lineHeightFactor: 1.2 });
      cx += c.w;
    });
    drawGrid(y, hh); y += hh;
  }
  function drawGrid(top, h) {
    doc.setLineWidth(0.6); doc.rect(M, top, W, h);
    let cx = M; cols.slice(0, -1).forEach(c => { cx += c.w; doc.line(cx, top, cx, top + h); });
  }
  function rowCells(vals, bold) {
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(FS);
    return cols.map((c, i) => doc.splitTextToSize(pdfText(vals[i]), c.w - 2 * PAD));
  }
  function drawRow(cells, h, fill) {
    doc.setFont("helvetica", fill ? "bold" : "normal"); doc.setFontSize(FS);
    if (fill) { doc.setFillColor(242, 242, 242); doc.rect(M, y, W, h, "F"); }
    let cx = M;
    cols.forEach((c, i) => {
      if (cells[i].length) doc.text(cells[i], c.num ? cx + c.w - PAD : cx + PAD, y + PAD + FS * 0.85, { align: c.num ? "right" : "left", lineHeightFactor: 1.2 });
      cx += c.w;
    });
    drawGrid(y, h); y += h;
  }
  const bottomLimit = PH - M - 14;
  pageTop(true);
  const rows = log.rows.map(r => cols.map(c => cellVal(r, c.k)));
  const target = Math.max(16, rows.length);
  for (let i = 0; i < target; i++) {
    const cells = rowCells(rows[i] || cols.map(() => ""));
    const h = Math.max(MINROW, Math.max(...cells.map(l => l.length)) * LH + 2 * PAD);
    if (i >= rows.length) { if (y + h > bottomLimit - 110) break; }   // blank lines only while totals + comments still fit
    else if (y + h > bottomLimit) { doc.addPage(); pageTop(false); }
    drawRow(cells, h);
  }
  // totals
  const t = totalsOf(log);
  const tv = cols.map((c, i) => i === 0 ? `Calls: ${t.calls}` : c.k === "enMiles" ? fmtNum(t.en) : c.k === "towMiles" ? fmtNum(t.tow) : "");
  const tc = rowCells(tv, true);
  if (y + MINROW > bottomLimit) { doc.addPage(); pageTop(false); }
  drawRow(tc, MINROW, true);
  // note
  if (L.note) { doc.setFont("helvetica", "bold"); doc.setFontSize(9); y += 12; doc.text(L.note, M, y); }
  // comments box
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
  const cl = doc.splitTextToSize(pdfText(log.comments), W - 12);
  const need = cl.length * 9.5 * 1.25 + 20;
  let ch = Math.max(65, need);
  y += 8;
  if (y + ch > bottomLimit) {
    if (bottomLimit - y >= Math.max(40, need)) ch = bottomLimit - y;   // a shorter box still holds it all
    else { doc.addPage(); y = M; }
  }
  ch = Math.min(ch, bottomLimit - y);
  doc.setLineWidth(0.6); doc.rect(M, y, W, ch);
  doc.setFont("helvetica", "bold"); doc.setFontSize(6.5); doc.text("COMMENTS", M + 6, y + 10);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
  const fit = Math.floor((ch - 20) / (9.5 * 1.25)) + 1;
  if (cl.length) doc.text(cl.slice(0, fit), M + 6, y + 22, { lineHeightFactor: 1.25 });
  // footers
  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); doc.setTextColor(80);
    doc.text(pdfText(printed) + (n > 1 ? `   ·   Page ${p} of ${n}` : ""), PW - M, PH - M + 6, { align: "right" });
    doc.setTextColor(0);
  }
  return doc.output("blob");
}
/* ---------- Email the day's log ----------
   No server: the app hands the log to the phone's own Mail app, either as a PDF
   through the share sheet or as text in a new email with the address filled in. */
function emailSubject(log) {
  const d = parseIso(log.date).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
  return `Driver log ${d}` + (log.name ? ` - ${log.name}` : "") + (log.driverNo ? ` #${log.driverNo}` : "");
}
function emailText(log) {
  const L = LAYOUTS[log.type] || LAYOUTS.light, t = totalsOf(log);
  const d = parseIso(log.date).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
  const out = [`DRIVER DAILY LOG - ${L.name}`, `Date: ${d}   Employee: ${log.name || ""}   Shift: ${log.shift || ""}   Driver #: ${log.driverNo || ""}`, ""];
  log.rows.forEach((r, i) => {
    const parts = L.cols.map(([k]) => { const v = String(cellVal(r, k)).replace(/\s*\n\s*/g, ", ").trim(); return v ? `${FIELDS[k].short}: ${v}` : ""; }).filter(Boolean);
    out.push(`${i + 1}. ${parts.join(" | ")}`);
  });
  if (!log.rows.length) out.push("(no calls)");
  out.push("", `Totals: ${t.calls} call${t.calls === 1 ? "" : "s"}, ${fmtNum(t.en)} enroute miles` + (log.type === "tow" ? `, ${fmtNum(t.tow)} tow miles` : ""));
  if ((log.comments || "").trim()) out.push("", "Comments:", log.comments.trim());
  if (L.note) out.push("", L.note);
  return out.join("\n");
}
function emailMenu() {
  const to = (settings.email || "").trim();
  openMenu(`<h3>Email this day's log</h3>
    <button type="button" class="btn primary" data-act="email-pdf">📎 Email with the PDF attached</button>
    <p class="hint" style="margin:-4px 0 10px">${isPhoneLike() ? "Opens the share sheet — pick <b>Mail</b> (or Gmail / Outlook)." : "Saves the PDF, then opens a new email — attach the PDF from Downloads."}</p>
    <button type="button" class="btn" data-act="email-text">✉ Email as text</button>
    <p class="hint" style="margin:-4px 0 4px">Opens a new email with the log typed into it${to ? ` and <b>${esc(to)}</b> filled in` : ""}.</p>
    ${to ? "" : `<p class="hint">Tip: set the address you send logs to in <b>Settings</b> so it's filled in for you.</p>`}`);
}
function openMailto(body) {
  const log = curLog();
  const to = (settings.email || "").replace(/[\s;]+/g, ",").replace(/[^\w.@+,\-]/g, "");
  const url = `mailto:${to}?subject=${encodeURIComponent(emailSubject(log))}&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`;
  const a = document.createElement("a"); a.href = url; document.body.appendChild(a); a.click(); a.remove();
}
async function emailPdf() {
  flushSave.flush();
  if (!window.jspdf) { try { await loadPdfLib(); } catch (e) { return alert("Couldn't load the PDF tool. Open the app once while online, then try again."); } }
  const log = curLog(); let blob;
  try { blob = makePdf(log); } catch (e) { return alert("Couldn't make the PDF: " + e.message); }
  const name = `driver-log-${curDate}.pdf`, file = new File([blob], name, { type: "application/pdf" });
  if (isPhoneLike() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: emailSubject(log), text: emailSubject(log) }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  await deliverFile(blob, name);
  openMailto(emailText(log) + "\n\n(PDF attached: " + name + ")");
}
async function savePdf() {
  flushSave.flush();
  if (!window.jspdf) {
    try { await loadPdfLib(); } catch (e) { return alert("Couldn't load the PDF tool. Open the app once while online, then try again."); }
  }
  let blob;
  try { blob = makePdf(curLog()); } catch (e) { console.error(e); return alert("Couldn't make the PDF: " + e.message); }
  const name = `driver-log-${curDate}.pdf`;
  const file = new File([blob], name, { type: "application/pdf" });
  if (isPhoneLike() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) {
      if (e.name === "AbortError") return;
      // The phone wants a fresh tap before it shows the share sheet.
      openMenu(`<h3>PDF ready</h3><p class="hint">${esc(name)}</p>
        <button type="button" class="btn primary" data-act="pdf-share" style="justify-content:center">Share / Print / Save to Files</button>`);
      savePdf.pending = file; return;
    }
  }
  const r = await deliverFile(blob, name);
  if (r === "downloaded") toast("PDF saved to Downloads");
}
// Computers print through the browser (with its own "Save as PDF"). Phones get a PDF file
// and the share sheet, which has Print, Save to Files and Mail.
function printDay() {
  if (isPhoneLike()) return savePdf();
  flushSave.flush(); buildPrint(curLog()); window.print();
}
window.addEventListener("beforeprint", () => buildPrint(curLog()));

/* ---------- Optional auto-saved backup file (File System Access API, desktop) ---------- */
const AutoFile = (() => {
  const supported = "showSaveFilePicker" in window && !isPhoneLike();
  let handle = null, state = "off", lastWrite = null;
  const write = debounce(async () => {
    if (!handle || state !== "on") return;
    try {
      const w = await handle.createWritable();
      await w.write(JSON.stringify(backupObject(), null, 1)); await w.close();
      lastWrite = Date.now(); settings.lastBackup = lastWrite; await Store.set("settings", settings); render(); renderBackupStatus(); renderBanners();
    } catch (e) { console.warn(e); state = "paused"; render(); }
  }, 3000);
  async function init() {
    if (!supported) return;
    handle = await Store.get("autoFileHandle").catch(() => null);
    if (!handle) return;
    const p = await handle.queryPermission({ mode: "readwrite" }).catch(() => "denied");
    state = p === "granted" ? "on" : "paused";
  }
  async function pick() {
    try {
      handle = await window.showSaveFilePicker({ suggestedName: "driver-log-autobackup.json", types: [{ description: "Driver Log backup", accept: { "application/json": [".json"] } }] });
      await Store.set("autoFileHandle", handle); state = "on"; write.flush(); toast("Auto-backup file set");
    } catch (e) { if (e.name !== "AbortError") alert("Couldn't use that file: " + e.message); }
    render();
  }
  async function resume() {
    if (!handle) return pick();
    const p = await handle.requestPermission({ mode: "readwrite" }).catch(() => "denied");
    state = p === "granted" ? "on" : "paused"; if (state === "on") write.flush(); render();
  }
  async function stop() { handle = null; state = "off"; await Store.set("autoFileHandle", null); render(); }
  function render() {
    $("#fsaBox").hidden = !supported; if (!supported) return;
    $("#fsaStatus").textContent = state === "on" ? `✓ Auto-backup on: ${handle.name}${lastWrite ? " · last written " + new Date(lastWrite).toLocaleTimeString() : ""}`
      : state === "paused" ? `Auto-backup paused for ${handle?.name || "file"} — the browser needs your OK again.` : "Auto-backup file: off";
    $("#fsaResume").hidden = state !== "paused"; $("#fsaStop").hidden = state === "off";
  }
  return { init, pick, resume, stop, render, changed: () => { if (state === "on") write(); } };
})();

/* ---------- Views / routing ---------- */
function route() {
  const v = location.hash.replace("#", "") || "sheet";
  const view = ["history", "settings"].includes(v) ? v : "sheet";
  $$(".view").forEach(s => s.hidden = s.id !== "view-" + view);
  if (view === "history") renderHistory();
  if (view === "settings") renderSettings();
  if (view === "sheet") renderSheet();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);

/* ---------- Clicks ---------- */
document.addEventListener("click", async e => {
  const tr = e.target.closest("#logTable tbody tr[data-id]");
  if (tr) return openEditor(tr.dataset.id);
  const b = e.target.closest("[data-act]"); if (!b) return;
  const act = b.dataset.act;
  switch (act) {
    case "add-call": addCall(); break;
    case "prev-day": goDay(addDays(curDate, -1)); break;
    case "next-day": goDay(addDays(curDate, 1)); break;
    case "today": goDay(todayIso()); break;
    case "copy-header": copyHeader(); break;
    case "print": printDay(); break;
    case "pdf-file": $("#menu").close(); savePdf(); break;
    case "email": emailMenu(); break;
    case "email-pdf": $("#menu").close(); emailPdf(); break;
    case "email-text": $("#menu").close(); flushSave.flush(); openMailto(emailText(curLog())); break;
    case "pdf-share": {
      const f = savePdf.pending; $("#menu").close(); if (!f) break;
      try { await navigator.share({ files: [f], title: f.name }); } catch (e) { if (e.name !== "AbortError") deliverFile(f, f.name); }
      break;
    }
    case "csv-day": exportCsv(curDate, curDate); break;
    case "sheet-menu": sheetMenu(); break;
    case "editor-done": break; // form method=dialog closes it
    case "reorder": openReorder(); break;
    case "ro-move": moveRowAt(+b.dataset.i, +b.dataset.d); break;
    case "row-delete": deleteRow(); break;
    case "now": {
      const k = b.dataset.for, d = new Date(), inp = $("#f-" + k);
      inp.value = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; inp.dispatchEvent(new Event("input", { bubbles: true })); break;
    }
    case "chip": {
      const k = b.closest(".chips").dataset.for, inp = $("#f-" + k);
      inp.value = inp.value === b.dataset.val ? "" : b.dataset.val; inp.dispatchEvent(new Event("input", { bubbles: true })); break;
    }
    case "switch-type": {
      const log = curLog(); log.type = log.type === "tow" ? "light" : "tow"; touchLog(log);
      $("#menu").close(); renderSheet(); toast(`This day is now a ${LAYOUTS[log.type].name} sheet`); break;
    }
    case "move-day": {
      $("#menu").close();
      const to = prompt("Move this day's sheet to which date? (YYYY-MM-DD)", curDate);
      if (!to || to === curDate) break;
      if (!isValidIso(to)) { alert("Please enter the date as YYYY-MM-DD."); break; }
      if (hasContent(logs.get(to))) { alert(`${prettyDate(to)} already has a sheet. Open it to merge by hand, or delete it first.`); break; }
      const log = curLog(); flushSave.flush();
      logs.delete(curDate); await Store.deleteLog(curDate);
      log.date = to; touchLog(log); goDay(to); toast("Moved"); break;
    }
    case "delete-day": {
      $("#menu").close();
      const log = logs.get(curDate);
      if (!log) { toast("Nothing saved for this day."); break; }
      if (!confirm(`Delete the whole sheet for ${prettyDate(curDate)} (${log.rows.length} calls)? This can't be undone unless you have a backup.`)) break;
      logs.delete(curDate); dirty.delete(curDate); await Store.deleteLog(curDate); AutoFile.changed(); renderSheet(); toast("Day deleted"); break;
    }
    case "open-day": location.hash = ""; goDay(b.dataset.date); break;
    case "csv-range": csvRangeDialog(); break;
    case "csv-range-go": {
      let f = $("#rngFrom").value, t = $("#rngTo").value;
      if (!isValidIso(f) || !isValidIso(t)) return toast("Pick both dates.");
      if (f > t) [f, t] = [t, f];
      $("#menu").close(); exportCsv(f, t); break;
    }
    case "backup": exportBackup(); break;
    case "import": $("#importFile").click(); break;
    case "reset-lists":
      if (confirm("Replace your pick lists with the starter lists?")) { settings.lists = JSON.parse(JSON.stringify(STARTER_LISTS)); saveSettings(); fillDatalists(); renderSettings(); }
      break;
    case "persist-again": { const ok = await askPersist(); renderStorageStatus(); toast(ok ? "Permanent storage granted" : "The browser didn't grant it" + (isIOS() ? " — add to Home Screen instead" : "")); break; }
    case "erase-all": {
      const s = prompt('This erases every day and all settings on this device. Type ERASE to confirm.');
      if (s !== "ERASE") break;
      await Store.eraseAll(); logs.clear(); settings = DEFAULT_SETTINGS(); await Store.set("settings", settings);
      fillDatalists(); location.hash = ""; route(); renderBanners(); toast("Everything erased"); break;
    }
    case "fsa-pick": AutoFile.pick(); break;
    case "fsa-resume": AutoFile.resume(); break;
    case "fsa-stop": AutoFile.stop(); break;
    case "dismiss-ios": settings.iosTipDone = true; saveSettings(); renderBanners(); break;
  }
});
$("#backupRemind").addEventListener("click", e => { if (!e.target.closest("button")) { sessionStorage.setItem("driverlog.remindHidden", "1"); renderBanners(); } });
$("#importFile").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) importBackup(f); });
$("#dayPicker").addEventListener("change", e => { if (e.target.value) goDay(e.target.value); });
$("#histSearch").addEventListener("input", debounce(renderHistory, 150));

/* ---------- Service worker & update banner ---------- */
function setupSW() {
  if (!("serviceWorker" in navigator)) return;
  let reloading = false; const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (reloading || !hadController) return; reloading = true; location.reload(); });
  navigator.serviceWorker.register("sw.js").then(reg => {
    const show = () => { if (reg.waiting && navigator.serviceWorker.controller) $("#updateBanner").hidden = false; };
    show();
    const watch = nw => nw?.addEventListener("statechange", () => { if (nw.state === "installed") show(); });
    watch(reg.installing);
    reg.addEventListener("updatefound", () => watch(reg.installing));
    $("#updateBanner").addEventListener("click", () => {
      flushSave.flush();
      if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" }); else location.reload();
    });
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 60 * 60 * 1000);
  }).catch(e => console.warn("Service worker not registered", e));
}

/* ---------- Start ---------- */
(async function start() {
  await Store.open();
  const saved = await Store.get("settings").catch(() => null);
  if (saved && typeof saved === "object") settings = { ...DEFAULT_SETTINGS(), ...saved, lists: { ...STARTER_LISTS, ...(saved.lists || {}) } };
  (await Store.allLogs().catch(() => [])).forEach(l => { if (l && isValidIso(l.date)) logs.set(l.date, l); });

  bindHeaderField("#h-name", "name"); bindHeaderField("#h-driver", "driverNo");
  bindHeaderField("#h-shift", "shift"); bindHeaderField("#h-comments", "comments");
  bindSetting("#s-name", "name"); bindSetting("#s-driver", "driverNo"); bindSetting("#s-shift", "shift"); bindSetting("#s-company", "company"); bindSetting("#s-email", "email");
  $$('input[name="s-type"]').forEach(r => r.addEventListener("change", () => { settings.logType = r.value; saveSettings();
    const l = logs.get(curDate); if (l && !l.rows.length && l.type !== r.value) { l.type = r.value; touchLog(l); } }));
  bindList("#s-codes", "code"); bindList("#s-res", "resolution"); bindList("#s-pay", "payment"); bindList("#s-bat", "battery");

  fillDatalists(); setSaveState(false);
  await AutoFile.init();
  route(); renderBanners();
  setupSW();
  // Load the PDF tool in the background so Print / PDF is instant (and allowed) on phones.
  setTimeout(() => loadPdfLib().catch(() => {}), 1500);
  // Ask the browser to keep our data. The result is shown in Settings.
  if (!(await navigator.storage?.persisted?.().catch(() => false))) await askPersist();
})();
