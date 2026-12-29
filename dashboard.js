/* =================================================================
   BRAND-ON — Leadbeheer (dashboard)
   ================================================================= */
import { auth, db, isAllowedUser } from "./firebase-init.js";
import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  onSnapshot, query, orderBy, serverTimestamp, arrayUnion,
  getDoc, setDoc
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

/* ---------- Pipeline statussen ---------- */
const STATUSES = [
  { key: "nieuw",              label: "Onbenaderd" },
  { key: "demo_klaar",         label: "Demo website klaar" },
  { key: "benaderd",           label: "Benaderd" },
  { key: "offerte",            label: "Offerte" },
  { key: "klant",              label: "Klant" },
  { key: "verloren",           label: "Verloren" },
  { key: "nietgeinteresseerd", label: "Niet geïnteresseerd" }
];
const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));

/* ---------- Team (toewijzen aan) ---------- */
const TEAM = [
  { id: "senna", name: "Senna", email: "sennahogendoorn2005@gmail.com" },
  { id: "jaimy", name: "Jaimy", email: "producedbyjaimy@gmail.com" }
];
function ownerName(id) { const m = TEAM.find((t) => t.id === id); return m ? m.name : ""; }
function nameFromEmail(email) {
  const m = TEAM.find((t) => t.email.toLowerCase() === (email || "").toLowerCase());
  return m ? m.name : (email || "Onbekend");
}
function meName() { return nameFromEmail(auth.currentUser && auth.currentUser.email); }
function myDefaultOwner() {
  const m = TEAM.find((t) => t.email.toLowerCase() === ((auth.currentUser && auth.currentUser.email) || "").toLowerCase());
  return m ? m.id : "";
}

/* ---------- Soorten acties (handmatig toe te voegen) ---------- */
const ACTION_TYPES = [
  { key: "notitie",      label: "Notitie" },
  { key: "gebeld",       label: "Gebeld" },
  { key: "bezoek",       label: "Locatie bezoek" },
  { key: "email",        label: "E-mail gestuurd" },
  { key: "afspraak",     label: "Afspraak" },
  { key: "demo_gemaakt", label: "Demo website gemaakt" }
];
/* Labels voor alle activiteitstypes (incl. automatische) */
const ACT_LABEL = {
  aangemaakt: "Aangemaakt", bewerkt: "Bijgewerkt", status: "Status gewijzigd",
  toewijzing: "Toegewezen", notitie: "Notitie", gebeld: "Gebeld",
  bezoek: "Locatie bezoek", email: "E-mail gestuurd", afspraak: "Afspraak",
  demo_gemaakt: "Demo website gemaakt"
};
/* Icoon-paths per type */
const ACT_ICON = {
  aangemaakt: '<path d="M12 5v14M5 12h14"/>',
  bewerkt:    '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  status:     '<path d="M4 4v16"/><path d="M4 5h11l-1.5 3L15 11H4"/>',
  toewijzing: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  notitie:    '<path d="M5 4h11l3 3v13H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  gebeld:     '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  bezoek:     '<path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  email:      '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 7l9 6 9-6"/>',
  afspraak:   '<rect x="3" y="4" width="18" height="17" rx="1"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  demo_gemaakt: '<rect x="2" y="3" width="20" height="14" rx="1"/><path d="M8 21h8M12 17v4"/>'
};

/* Statussen waar niets meer mee hoeft; die staan niet onder "Open leads" */
const CLOSED = ["klant", "verloren", "nietgeinteresseerd"];

/* ---------- State ---------- */
let leads = [];
let activeFilter = "open";
let ownerFilter = "";
let sortBy = "recent";
let searchTerm = "";
let unsubscribe = null;
let openLeadId = null;   // id van lead die in de modal bewerkt wordt
let editingActId = null; // id van activiteit die bewerkt wordt (of null)

/* ---------- Snel gecachte thema toepassen (voorkomt flits bij laden) ---------- */
if (localStorage.getItem("brandon_theme") === "dark") {
  document.documentElement.dataset.theme = "dark";
}

/* ---------- Elements ---------- */
const $ = (id) => document.getElementById(id);
const appLoading = $("appLoading");
const appMain = $("appMain");
const appUser = $("appUser");
const tabsEl = $("tabs");
const leadsEl = $("leads");
const emptyState = $("emptyState");
const emptyText = $("emptyText");
const searchInput = $("searchInput");
const toast = $("toast");

const modal = $("modal");
const leadForm = $("leadForm");
const modalTitle = $("modalTitle");
const deleteLeadBtn = $("deleteLeadBtn");
const activitySection = $("activitySection");
const timelineEl = $("timeline");
const actDateEl = $("actDate");
const actCancelBtn = $("actCancel");

/* ===================================================================
   THEMA (dark mode)
   =================================================================== */
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "";
  localStorage.setItem("brandon_theme", dark ? "dark" : "light");
  const btn = $("themeBtn");
  if (btn) {
    btn.title = dark ? "Licht thema" : "Donker thema";
    btn.setAttribute("aria-label", dark ? "Licht thema aan/uit" : "Donker thema aan/uit");
  }
}

async function loadAndApplyTheme(user) {
  try {
    const snap = await getDoc(doc(db, "userPrefs", user.uid));
    const dark = snap.exists() && snap.data().darkMode === true;
    applyTheme(dark);
  } catch (e) {
    applyTheme(localStorage.getItem("brandon_theme") === "dark");
  }
}

$("themeBtn").addEventListener("click", async () => {
  const dark = document.documentElement.dataset.theme === "dark";
  applyTheme(!dark);
  try {
    await setDoc(doc(db, "userPrefs", auth.currentUser.uid), { darkMode: !dark }, { merge: true });
  } catch (e) {
    console.error("Thema opslaan mislukt:", e);
  }
});

/* ===================================================================
   AUTH GUARD
   =================================================================== */
onAuthStateChanged(auth, async (user) => {
  if (!user || !isAllowedUser(user)) {
    window.location.replace("login.html");
    return;
  }
  appUser.textContent = user.email;
  await loadAndApplyTheme(user);
  appLoading.classList.add("hide");
  appMain.hidden = false;
  startLeadsListener();
});

$("logoutBtn").addEventListener("click", async () => {
  if (unsubscribe) unsubscribe();
  await signOut(auth);
  window.location.replace("login.html");
});

/* ===================================================================
   FIRESTORE — live leads
   =================================================================== */
function startLeadsListener() {
  const q = query(collection(db, "leads"), orderBy("updatedAt", "desc"));
  unsubscribe = onSnapshot(q, (snap) => {
    leads = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => {
    console.error(err);
    showToast("Kon leads niet laden — check de Firestore-regels.", true);
  });
}

/* ===================================================================
   RENDER
   =================================================================== */
function render() {
  renderTabs();
  renderLeads();
  // Tijdlijn live bijwerken als de modal openstaat
  if (openLeadId) {
    const lead = leads.find((l) => l.id === openLeadId);
    if (lead) renderTimeline(lead);
  }
}

function inTab(l, key) {
  const status = l.status || "nieuw";
  if (key === "alles") return true;
  if (key === "open") return !CLOSED.includes(status);
  return status === key;
}
function matchesOwner(l) {
  if (!ownerFilter) return true;
  return ownerFilter === "geen" ? !l.owner : l.owner === ownerFilter;
}
function matchesSearch(l) {
  const term = searchTerm.toLowerCase().trim();
  if (!term) return true;
  return [l.company, l.contactName, l.email, l.phone, l.website, demoLink(l), l.notes, ownerName(l.owner)]
    .filter(Boolean).join(" ").toLowerCase().includes(term);
}

function renderTabs() {
  const mine = leads.filter(matchesOwner);
  const all = [{ key: "open", label: "Open leads" }, { key: "alles", label: "Alles" }, ...STATUSES];
  tabsEl.innerHTML = all.map((t) => `
    <button type="button" class="tab ${activeFilter === t.key ? "active" : ""}" data-tab="${t.key}" aria-pressed="${activeFilter === t.key}">
      ${t.label}<span class="tab-count">${mine.filter((l) => inTab(l, t.key)).length}</span>
    </button>`).join("");
}

function filteredLeads() {
  const list = leads.filter((l) => inTab(l, activeFilter) && matchesOwner(l) && matchesSearch(l));
  // leads komen al binnen op 'laatst bijgewerkt'
  if (sortBy === "oud") list.reverse();
  if (sortBy === "naam") list.sort((a, b) => (a.company || "").localeCompare(b.company || "", "nl"));
  return list;
}

function renderLeads() {
  const list = filteredLeads();
  if (!list.length) {
    leadsEl.innerHTML = "";
    emptyState.hidden = false;
    // Staat de gezochte lead onder een andere status of eigenaar? Bied dat aan.
    $("emptyShowAll").hidden = !(searchTerm.trim() && leads.some(matchesSearch));
    emptyText.textContent = leads.length
      ? "Geen leads gevonden voor deze filter of zoekopdracht."
      : "Nog geen leads. Voeg je eerste lead toe.";
    return;
  }
  emptyState.hidden = true;
  leadsEl.innerHTML = list.map(leadCard).join("");
}

function lastActivity(l) {
  if (Array.isArray(l.activities) && l.activities.length) {
    return l.activities.reduce((a, b) => (b.at > a.at ? b : a));
  }
  return null;
}

function leadCard(l) {
  const status = l.status || "nieuw";
  const la = lastActivity(l);
  const meta = la
    ? `${ACT_LABEL[la.type] || "Activiteit"} · ${esc(la.by || "")} · ${fmtDate(la.at)}`
    : (l.updatedAt ? "Bijgewerkt · " + fmtDate(l.updatedAt) : "");
  const contact = [
    contactRow("phone", "telefoonnummer", l.phone, "tel:" + String(l.phone || "").replace(/[^\d+]/g, "")),
    contactRow("email", "e-mailadres", l.email, "mailto:" + (l.email || ""))
  ].join("");
  const notes = notesWithoutDemo(l);

  return `
  <article class="lead-card" data-id="${esc(l.id)}">
    <div class="lead-main">
      <h3 class="lead-company"><button type="button" data-edit>${esc(l.company || "Naamloos")}</button></h3>
      ${l.contactName ? `<div class="lead-contact">${esc(l.contactName)}</div>` : ""}
      ${notes ? `<p class="lead-notes" title="${esc(notes)}">${esc(notes)}</p>` : ""}
    </div>

    <div class="lead-links">${demoButton(l)}${siteButton(l)}</div>

    <div class="lead-contacts">${contact || `<span class="lead-empty-row">Geen contactgegevens</span>`}</div>

    <div class="lead-state">
      <select class="badge badge--${esc(status)}" data-status-select aria-label="Status wijzigen">
        ${STATUSES.map((s) => `<option value="${s.key}" ${s.key === status ? "selected" : ""}>${s.label}</option>`).join("")}
      </select>
      <span class="owner-chip is-${esc(l.owner || "none")}"><span class="who-dot"></span>${esc(ownerName(l.owner) || "Niet toegewezen")}</span>
      <span class="lead-foot-meta">${meta}</span>
    </div>
  </article>`;
}

const LINK_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>';

function demoButton(l) {
  const url = findUrl(demoLink(l));
  if (!url) return `<button type="button" class="link-btn link-btn--add" data-add-demo>+ Demo-link</button>`;
  return `<span class="link-pair">
    <a class="link-btn link-btn--demo" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(cleanWebsite(url))}">Demo ${LINK_ICON}</a>
    ${copyButton(url, "demo-link")}
  </span>`;
}
function siteButton(l) {
  const url = findUrl(l.website);
  if (!url) return `<span class="link-btn link-btn--none">Geen website</span>`;
  return `<span class="link-pair">
    <a class="link-btn" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(cleanWebsite(url))}">${/^geen\b/i.test(l.website.trim()) ? "Geen site, link" : "Huidige site"} ${LINK_ICON}</a>
    ${copyButton(url, "website")}
  </span>`;
}

function copyButton(value, label) {
  return `<button type="button" class="copy-btn" data-copy="${esc(value)}" title="Kopieer ${label}" aria-label="Kopieer ${label}">
        <svg class="ic-copy" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="1.5"/><path d="M5 15V4a1 1 0 0 1 1-1h11"/></svg>
        <svg class="ic-check" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5 9 17.5 20 6.5"/></svg>
      </button>`;
}

function contactRow(type, label, value, href) {
  if (!value) return "";
  const icons = {
    email: '<path d="M3 7l9 6 9-6"/><rect x="3" y="5" width="18" height="14" rx="1"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>'
  };
  return `
    <div class="c-row">
      <svg class="c-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[type]}</svg>
      <a class="c-value" href="${esc(href)}" title="${esc(value)}">${esc(value)}</a>
      ${copyButton(value, label)}
    </div>`;
}

/* ---------- Tijdlijn (in de modal) ---------- */
function renderTimeline(lead) {
  const acts = Array.isArray(lead.activities) ? lead.activities.slice() : [];
  acts.sort((a, b) => (b.at || 0) - (a.at || 0)); // nieuwste bovenaan
  if (!acts.length) {
    timelineEl.innerHTML = `<li class="tl-empty">Nog geen activiteiten.</li>`;
    return;
  }
  timelineEl.innerHTML = acts.map((a) => `
    <li class="tl-item ${editingActId === a.id ? "is-editing" : ""}" data-act-id="${esc(a.id)}">
      <span class="tl-dot" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ACT_ICON[a.type] || ACT_ICON.notitie}</svg>
      </span>
      <div class="tl-body">
        <span class="tl-type">${esc(ACT_LABEL[a.type] || "Activiteit")}</span>
        ${a.text ? `<div class="tl-text">${esc(a.text)}</div>` : ""}
        <div class="tl-meta">${esc(a.by || "")} · ${fmtDateTime(a.at)}</div>
      </div>
      <div class="tl-actions">
        <button type="button" data-act-edit title="Bewerk" aria-label="Activiteit bewerken">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
        </button>
        <button type="button" class="del" data-act-del title="Verwijder" aria-label="Activiteit verwijderen">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13"/></svg>
        </button>
      </div>
    </li>`).join("");
}

/* ===================================================================
   EVENTS — tabs, search, card actions (delegation)
   =================================================================== */
tabsEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  activeFilter = btn.dataset.tab;
  renderTabs();
  renderLeads();
});

$("ownerFilter").innerHTML = `<option value="">Iedereen</option>` +
  TEAM.map((t) => `<option value="${t.id}">${t.name}</option>`).join("") +
  `<option value="geen">Niet toegewezen</option>`;
$("ownerFilter").addEventListener("change", (e) => {
  ownerFilter = e.target.value;
  renderTabs();
  renderLeads();
});
$("sortSelect").addEventListener("change", (e) => {
  sortBy = e.target.value;
  renderLeads();
});
$("emptyShowAll").addEventListener("click", () => {
  activeFilter = "alles";
  ownerFilter = $("ownerFilter").value = "";
  renderTabs();
  renderLeads();
});

searchInput.addEventListener("input", (e) => {
  searchTerm = e.target.value;
  renderLeads();
});

leadsEl.addEventListener("click", (e) => {
  const copyBtn = e.target.closest("[data-copy]");
  if (copyBtn) { copyValue(copyBtn); return; }

  const editBtn = e.target.closest("[data-edit], [data-add-demo]");
  if (editBtn) {
    const id = editBtn.closest(".lead-card").dataset.id;
    openModal(leads.find((l) => l.id === id), editBtn.matches("[data-add-demo]") ? "f-demo" : "f-company");
  }
});

leadsEl.addEventListener("change", async (e) => {
  const sel = e.target.closest("[data-status-select]");
  if (!sel) return;
  const id = sel.closest(".lead-card").dataset.id;
  const lead = leads.find((l) => l.id === id);
  const oldStatus = lead ? lead.status : "";
  try {
    await updateDoc(doc(db, "leads", id), {
      status: sel.value,
      updatedAt: serverTimestamp(),
      activities: arrayUnion(mkActivity("status", `${STATUS_LABEL[oldStatus] || oldStatus || "?"} → ${STATUS_LABEL[sel.value]}`))
    });
    showToast("Status bijgewerkt.");
  } catch (err) {
    console.error(err);
    showToast("Bijwerken mislukt.", true);
  }
});

/* ===================================================================
   COPY met fallback
   =================================================================== */
async function copyValue(btn) {
  const text = btn.dataset.copy;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    btn.classList.add("copied");
    setTimeout(() => btn.classList.remove("copied"), 1200);
    showToast("Gekopieerd: " + text);
  } catch (err) {
    showToast("Kopiëren mislukt.", true);
  }
}

/* ===================================================================
   MODAL — toevoegen / bewerken
   =================================================================== */
(function buildSelects() {
  $("f-status").innerHTML = STATUSES.map((s) => `<option value="${s.key}">${s.label}</option>`).join("");
  $("f-owner").innerHTML = `<option value="">Niet toegewezen</option>` +
    TEAM.map((t) => `<option value="${t.id}">${t.name}</option>`).join("");
  $("actType").innerHTML = ACTION_TYPES.map((a) => `<option value="${a.key}">${a.label}</option>`).join("");
})();

function openModal(lead, focusId = "f-company") {
  const editing = !!lead;
  openLeadId = editing ? lead.id : null;
  modalTitle.textContent = editing ? (lead.company || "Lead bewerken") : "Nieuwe lead";
  $("leadId").value = editing ? lead.id : "";
  $("f-company").value = editing ? (lead.company || "") : "";
  $("f-contact").value = editing ? (lead.contactName || "") : "";
  $("f-email").value = editing ? (lead.email || "") : "";
  $("f-phone").value = editing ? (lead.phone || "") : "";
  $("f-demo").value = editing ? demoLink(lead) : "";
  $("f-website").value = editing ? (lead.website || "") : "";
  $("f-notes").value = editing ? (lead.notes || "") : "";
  $("f-status").value = editing ? (lead.status || "nieuw") : "nieuw";
  $("f-owner").value = editing ? (lead.owner || "") : myDefaultOwner();
  deleteLeadBtn.hidden = !editing;

  // Activiteiten alleen bij bestaande lead
  activitySection.hidden = !editing;
  if (editing) { resetActionBar(); renderTimeline(lead); }

  modal.hidden = false;
  document.body.classList.add("modal-lock");
  setTimeout(() => $(focusId).focus(), 50);
}

function closeModal() {
  modal.hidden = true;
  openLeadId = null;
  document.body.classList.remove("modal-lock");
  leadForm.reset();
}

$("newLeadBtn").addEventListener("click", () => openModal(null));
modal.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.hidden) closeModal(); });

/* ===================================================================
   BELSCRIPT MODAL
   =================================================================== */
const belscriptModal = $("belscriptModal");

function openBelscript() {
  belscriptModal.hidden = false;
  document.body.classList.add("modal-lock");
}
function closeBelscript() {
  belscriptModal.hidden = true;
  document.body.classList.remove("modal-lock");
}

$("belscriptBtn").addEventListener("click", openBelscript);
belscriptModal.querySelectorAll("[data-close-belscript]").forEach((el) => el.addEventListener("click", closeBelscript));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !belscriptModal.hidden) closeBelscript(); });

leadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = $("leadId").value;
  const fields = {
    company: $("f-company").value.trim(),
    contactName: $("f-contact").value.trim(),
    email: $("f-email").value.trim(),
    phone: $("f-phone").value.trim(),
    demoUrl: $("f-demo").value.trim(),
    website: $("f-website").value.trim(),
    notes: $("f-notes").value.trim(),
    status: $("f-status").value,
    owner: $("f-owner").value
  };
  if (!fields.company) { showToast("Vul minstens een bedrijfsnaam in.", true); return; }

  const saveBtn = $("saveLeadBtn");
  saveBtn.disabled = true;
  try {
    if (id) {
      const old = leads.find((l) => l.id === id) || {};
      const acts = changeActivities(old, fields);
      const payload = { ...fields, updatedAt: serverTimestamp() };
      if (acts.length) payload.activities = arrayUnion(...acts);
      await updateDoc(doc(db, "leads", id), payload);
      showToast("Opgeslagen.");
    } else {
      if (!fields.demoUrl) delete fields.demoUrl; // dan telt een demo-link in de notitie nog mee
      await addDoc(collection(db, "leads"), {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: meName(),
        activities: [mkActivity("aangemaakt", "Lead aangemaakt")]
      });
      showToast("Lead toegevoegd.");
    }
    closeModal();
  } catch (err) {
    console.error(err);
    showToast("Opslaan mislukt.", true);
  } finally {
    saveBtn.disabled = false;
  }
});

/* Bepaalt welke activiteiten een wijziging oplevert. */
function changeActivities(oldL, neu) {
  const acts = [];
  if ((oldL.status || "") !== neu.status) {
    acts.push(mkActivity("status", `${STATUS_LABEL[oldL.status] || oldL.status || "?"} → ${STATUS_LABEL[neu.status]}`));
  }
  if ((oldL.owner || "") !== neu.owner) {
    acts.push(mkActivity("toewijzing", neu.owner ? `Toegewezen aan ${ownerName(neu.owner)}` : "Toewijzing verwijderd"));
  }
  const fieldMap = { company: "bedrijfsnaam", contactName: "contactpersoon", email: "e-mail", phone: "telefoon", website: "website", notes: "notitie" };
  const changed = Object.keys(fieldMap).filter((k) => (oldL[k] || "") !== (neu[k] || ""));
  if (demoLink(oldL) !== neu.demoUrl) changed.push("demoUrl");
  if (changed.length) {
    acts.push(mkActivity("bewerkt", "Gewijzigd: " + changed.map((k) => k === "demoUrl" ? "demo-link" : fieldMap[k]).join(", ")));
  }
  return acts;
}

deleteLeadBtn.addEventListener("click", async () => {
  const id = $("leadId").value;
  if (!id) return;
  const lead = leads.find((l) => l.id === id);
  if (!confirm(`Lead "${lead ? lead.company : ""}" definitief verwijderen?`)) return;
  try {
    await deleteDoc(doc(db, "leads", id));
    showToast("Lead verwijderd.");
    closeModal();
  } catch (err) {
    console.error(err);
    showToast("Verwijderen mislukt.", true);
  }
});

/* ---------- Activiteiten: toevoegen / bewerken / verwijderen ---------- */
function resetActionBar() {
  editingActId = null;
  $("actType").value = ACTION_TYPES[0].key;
  $("actText").value = "";
  actDateEl.value = toLocalInput(Date.now());
  $("actAdd").querySelector("span").textContent = "Toevoegen";
  actCancelBtn.hidden = true;
}

function startEditActivity(actId) {
  const lead = leads.find((l) => l.id === openLeadId);
  if (!lead) return;
  const a = (lead.activities || []).find((x) => x.id === actId);
  if (!a) return;
  editingActId = actId;
  $("actType").value = a.type;
  $("actText").value = a.text || "";
  actDateEl.value = toLocalInput(a.at);
  $("actAdd").querySelector("span").textContent = "Bijwerken";
  actCancelBtn.hidden = false;
  renderTimeline(lead);
  $("actText").focus();
}

async function deleteActivity(actId) {
  const lead = leads.find((l) => l.id === openLeadId);
  if (!lead) return;
  if (!confirm("Deze activiteit verwijderen?")) return;
  const next = (lead.activities || []).filter((x) => x.id !== actId);
  try {
    await updateDoc(doc(db, "leads", openLeadId), { activities: next, updatedAt: serverTimestamp() });
    if (editingActId === actId) resetActionBar();
    showToast("Activiteit verwijderd.");
  } catch (err) {
    console.error(err);
    showToast("Verwijderen mislukt.", true);
  }
}

$("actAdd").addEventListener("click", async () => {
  const id = openLeadId;
  if (!id) return;
  const lead = leads.find((l) => l.id === id) || {};
  const type = $("actType").value;
  const text = $("actText").value.trim();
  const at = fromLocalInput(actDateEl.value);
  const btn = $("actAdd");
  btn.disabled = true;
  try {
    if (editingActId) {
      const next = (lead.activities || []).map((x) => x.id === editingActId ? { ...x, type, text, at } : x);
      await updateDoc(doc(db, "leads", id), { activities: next, updatedAt: serverTimestamp() });
      showToast("Activiteit bijgewerkt.");
      resetActionBar();
    } else {
      await updateDoc(doc(db, "leads", id), {
        updatedAt: serverTimestamp(),
        activities: arrayUnion(mkActivity(type, text, at))
      });
      showToast("Activiteit toegevoegd.");
      $("actText").value = "";
      actDateEl.value = toLocalInput(Date.now());
    }
  } catch (err) {
    console.error(err);
    showToast(editingActId ? "Bijwerken mislukt." : "Toevoegen mislukt.", true);
  } finally {
    btn.disabled = false;
  }
});
actCancelBtn.addEventListener("click", resetActionBar);
$("actText").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("actAdd").click(); } });

/* Bewerken / verwijderen via de tijdlijn */
timelineEl.addEventListener("click", (e) => {
  const item = e.target.closest("[data-act-id]");
  if (!item) return;
  const actId = item.dataset.actId;
  if (e.target.closest("[data-act-del]")) deleteActivity(actId);
  else if (e.target.closest("[data-act-edit]")) startEditActivity(actId);
});

/* ===================================================================
   HELPERS
   =================================================================== */
function mkActivity(type, text, at) {
  return { id: uid(), type, text: text || "", by: meName(), at: at || Date.now() };
}
function uid() {
  return (crypto.randomUUID && crypto.randomUUID()) || (Date.now() + "-" + Math.random().toString(16).slice(2));
}
function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function cleanWebsite(url) { return String(url).replace(/^https?:\/\//i, "").replace(/\/$/, ""); }
/* Haalt een bruikbaar webadres uit een veld, ook als er tekst omheen staat
   ("geen website https://maps..."). Geeft "" als er geen adres in staat. */
function findUrl(value) {
  const text = String(value || "").trim();
  const full = text.match(/https?:\/\/\S+/i);
  if (full) return full[0];
  const bare = text.match(/(?:^|\s)((?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?)/i);
  return bare ? "https://" + bare[1] : "";
}
/* Demo-link van een lead. Leads van voor het aparte veld hebben de link in de
   notitie staan; die gebruiken we zolang demoUrl nog nooit is opgeslagen. */
const DEMO_IN_NOTES = /(?:https?:\/\/)?demo\.brand-on\.org\/[^\s,;)]*/i;
function demoLink(l) {
  if (typeof l.demoUrl === "string") return l.demoUrl;
  const m = String(l.notes || "").match(DEMO_IN_NOTES);
  return m ? m[0].replace(/\.$/, "") : "";
}
/* Notitie voor in de lijst, zonder de demo-link die al als knop zichtbaar is. */
function notesWithoutDemo(l) {
  return String(l.notes || "")
    .replace(new RegExp("(?:demo(?:[- ]?(?:link|website|site))?\\s*:\\s*)?" + DEMO_IN_NOTES.source, "i"), "")
    .replace(/^[\s.,;|·-]+/, "").trim();
}
function fmtDate(val) {
  const d = typeof val === "number" ? new Date(val) : (val && val.toDate ? val.toDate() : null);
  return d ? d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }) : "";
}
function fmtDateTime(val) {
  let d;
  if (typeof val === "number") d = new Date(val);
  else if (val && val.toDate) d = val.toDate();
  else return "";
  try {
    return d.toLocaleString("nl-NL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}
/* Omzetten tussen ms en de waarde van <input type="datetime-local"> (lokale tijd). */
function toLocalInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(str) {
  const t = new Date(str).getTime();
  return isNaN(t) ? Date.now() : t;
}

let toastTimer = null;
function showToast(msg, isError) {
  toast.textContent = msg;
  toast.classList.toggle("error", !!isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2400);
}
