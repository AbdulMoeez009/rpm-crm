"use client";

import { useMemo, useState } from "react";
import { useEffect } from "react";
import { addDoc, collection, deleteDoc, deleteField, doc, getDocs, onSnapshot, orderBy, query, updateDoc, writeBatch } from "firebase/firestore";
import WorkspaceFrame from "@/components/workspace-frame";
import WorkspaceGate from "@/components/workspace-gate";
import { useAuth } from "@/components/auth-provider";
import { useCrmData } from "@/hooks/use-crm-data";
import { getFirebaseClient } from "@/lib/firebase-client";
import { syncWonLeadToClientAndRevenue } from "@/lib/crm-sync";
import { guessLeadImportMapping, leadImportFields, mapAndValidateLeadRows, parseLeadCsv } from "@/lib/lead-import.mjs";

const initialLead = { bizName: "", ownerName: "", industry: "", city: "", dialer: "", closer: "", closerUid: "", supportUid: "", supportName: "", phone1: "", phone2: "", email1: "", email2: "", website: "", yelp: "", gmb: "", services: "", price: "", status: "Cold", stage: "New Lead", followupDate: "", lastContact: "" };
const stages = ["New Lead", "Contacted", "Follow-Up", "Interested", "Closed Won", "Closed Lost"];

function downloadFile(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function LeadsPage() {
  const { user, profile } = useAuth();
  const { leads, clients, tasks, revenue, error } = useCrmData();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [industryFilter, setIndustryFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState({ field: "", direction: "asc" });
  const [editing, setEditing] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [activity, setActivity] = useState([]);
  const [activityDraft, setActivityDraft] = useState({ type: "note", text: "" });
  const [activityError, setActivityError] = useState("");
  const [team, setTeam] = useState([]);
  const [importDraft, setImportDraft] = useState(null);
  const [selectedImportRows, setSelectedImportRows] = useState([]);
  const [importBusy, setImportBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [form, setForm] = useState(initialLead);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    if (!user) return undefined;
    const { db } = getFirebaseClient();
    return onSnapshot(collection(db, "users"), (snapshot) => {
      setTeam(snapshot.docs.map((item) => ({ uid: item.id, ...item.data() })).filter((member) => member.approved));
    }, (syncError) => setFeedback(syncError.message || "Team directory could not be loaded."));
  }, [user]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") {
      setEditing(null);
      setCreateOpen(true);
      setFeedback("");
      setForm({ ...initialLead, dialer: profile?.name || "" });
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }
    const leadId = params.get("leadId");
    const lead = leadId && leads.find((item) => item.id === leadId);
    if (lead) {
      setViewing(lead);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [leads, profile?.name]);

  useEffect(() => {
    if (!viewing || !user) return undefined;
    setActivity([]);
    setActivityError("");
    const { db } = getFirebaseClient();
    return onSnapshot(query(collection(db, "leads", viewing.id, "activity"), orderBy("createdAt", "desc")), (snapshot) => {
      setActivity(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }, (syncError) => setActivityError(syncError.message || "Lead activity could not be loaded."));
  }, [viewing, user]);

  const cities = useMemo(() => [...new Set(leads.filter((lead) => !lead.archivedAt).map((lead) => lead.city).filter(Boolean))].sort(), [leads]);
  const industries = useMemo(() => [...new Set(leads.filter((lead) => !lead.archivedAt).map((lead) => lead.industry).filter(Boolean))].sort(), [leads]);
  const filtered = useMemo(() => leads.filter((lead) => {
    if (Boolean(lead.archivedAt) !== showArchived) return false;
    if (statusFilter && lead.status !== statusFilter) return false;
    if (stageFilter && lead.stage !== stageFilter) return false;
    if (cityFilter && lead.city !== cityFilter) return false;
    if (industryFilter && lead.industry !== industryFilter) return false;
    const searchText = [lead.bizName, lead.ownerName, lead.phone1, lead.phone2, lead.email1, lead.email2, lead.dialer, lead.city, lead.industry, lead.services, lead.notes, lead.activitySearch].join(" ").toLowerCase();
    return !search || searchText.includes(search.toLowerCase());
  }), [leads, search, statusFilter, stageFilter, cityFilter, industryFilter, showArchived]);
  const sorted = useMemo(() => {
    if (!sort.field) return filtered;
    const multiplier = sort.direction === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sort.field === "price") return ((Number(a.price) || 0) - (Number(b.price) || 0)) * multiplier;
      const left = String(a[sort.field] || "").toLowerCase();
      const right = String(b[sort.field] || "").toLowerCase();
      if (!left && right) return 1;
      if (left && !right) return -1;
      return left.localeCompare(right) * multiplier;
    });
  }, [filtered, sort]);
  const pageSize = 20;
  const visible = sorted.slice(page * pageSize, (page + 1) * pageSize);
  const importRows = useMemo(() => importDraft
    ? mapAndValidateLeadRows(importDraft.headers, importDraft.rows, importDraft.mapping, leads)
    : [], [importDraft, leads]);
  const selectedLead = viewing ? leads.find((lead) => lead.id === viewing.id) || viewing : null;

  function openCreate() {
    setEditing(null);
    setCreateOpen(true);
    setFeedback("");
    setForm({ ...initialLead, dialer: profile?.name || "" });
  }

  function openEdit(lead) {
    setEditing(lead);
    setCreateOpen(false);
    setFeedback("");
    setForm({ ...initialLead, ...lead, price: lead.price ?? "" });
  }

  function setSortField(field) {
    setSort((current) => ({ field, direction: current.field === field && current.direction === "asc" ? "desc" : "asc" }));
    setPage(0);
  }

  async function saveLead(event) {
    event.preventDefault();
    if (!form.dialer.trim() || !form.bizName.trim() || !form.phone1.trim() || !form.email1.trim()) {
      setFeedback("Dialer, business name, primary phone, and primary email are required.");
      return;
    }
    if (form.phone1.replace(/\D/g, "").length < 7) {
      setFeedback("Primary phone must contain at least 7 digits.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email1.trim())) {
      setFeedback("Enter a valid primary email address.");
      return;
    }
    const duplicates = leads.filter((lead) => lead.id !== editing?.id && !lead.archivedAt && (
      [form.phone1, form.phone2].some((phone) => phone.replace(/\D/g, "").length >= 7 && [lead.phone1, lead.phone2].some((existing) => existing?.replace(/\D/g, "") === phone.replace(/\D/g, "")))
      || [form.email1, form.email2].some((email) => email.trim() && [lead.email1, lead.email2].some((existing) => existing?.trim().toLowerCase() === email.trim().toLowerCase()))
    ));
    if (duplicates.length && !window.confirm(`This phone or email already appears on ${duplicates.length} lead(s), including ${duplicates[0].bizName || duplicates[0].phone1}. Save anyway?`)) return;
    setSaving(true);
    setFeedback("");
    const data = {
      bizName: form.bizName.trim(), ownerName: form.ownerName.trim(), industry: form.industry.trim(), city: form.city.trim(),
      dialer: form.dialer.trim(), closer: form.closer.trim(), closerUid: form.closerUid || "", supportUid: form.supportUid || "",
      supportName: team.find((member) => member.uid === form.supportUid)?.name || team.find((member) => member.uid === form.supportUid)?.email || "",
      phone1: form.phone1.trim(), phone2: form.phone2.trim(), email1: form.email1.trim(), email2: form.email2.trim(),
      yelp: form.yelp.trim(), website: form.website.trim(), gmb: form.gmb.trim(), services: form.services.trim(),
      price: Number(form.price) || 0, status: form.status, stage: form.stage,
      followupDate: form.followupDate || "", lastContact: form.lastContact || "", updatedAt: new Date().toISOString(),
    };
    try {
      const { db } = getFirebaseClient();
      if (editing) {
        const stageChanged = editing.stage !== data.stage;
        if (data.stage === "Closed Won" && editing.stage !== "Closed Won") data.closedDate = new Date().toISOString().slice(0, 10);
        else if (data.stage !== "Closed Won") data.closedDate = "";
        if (stageChanged) {
          const text = `Stage changed from ${editing.stage || "New Lead"} to ${data.stage}`;
          data.activitySearch = `${editing.activitySearch || ""}\n${text}`.slice(-4000);
          const batch = writeBatch(db);
          batch.update(doc(db, "leads", editing.id), data);
          batch.set(doc(collection(db, "leads", editing.id, "activity")), {
            type: "stage", text, fromStage: editing.stage || "New Lead", toStage: data.stage,
            authorUid: user.uid, authorEmail: user.email || "", createdAt: new Date().toISOString(),
          });
          await batch.commit();
        } else {
          await updateDoc(doc(db, "leads", editing.id), data);
        }
        const updatedLead = { ...editing, ...data };
        if (data.stage === "Closed Won") await syncWonLeadToClientAndRevenue(db, editing.id, updatedLead, user);
        else if (editing.stage === "Closed Won") await deleteDoc(doc(db, "revenue", editing.id));
      } else {
        const payload = { ...data, ...(data.stage === "Closed Won" ? { closedDate: new Date().toISOString().slice(0, 10) } : {}), ownerUid: user.uid, ownerEmail: user.email || "", dateAdded: new Date().toISOString().slice(0, 10), createdAt: new Date().toISOString() };
        const newLead = await addDoc(collection(db, "leads"), payload);
        if (data.stage === "Closed Won") await syncWonLeadToClientAndRevenue(db, newLead.id, payload, user);
      }
      setEditing(null);
      setCreateOpen(false);
    } catch (saveError) {
      setFeedback(saveError.message || "Lead could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function archiveLead(lead, restore = false) {
    if (!restore && !window.confirm(`Archive ${lead.bizName || "this lead"}? You can restore it later.`)) return;
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "leads", lead.id), restore
        ? { archivedAt: deleteField(), archivedBy: deleteField(), updatedAt: new Date().toISOString() }
        : { archivedAt: new Date().toISOString(), archivedBy: user.uid, updatedAt: new Date().toISOString() });
      if (viewing?.id === lead.id) setViewing(null);
    } catch (archiveError) {
      setFeedback(archiveError.message || "Lead could not be updated.");
    }
  }

  async function changeStage(lead, stage) {
    try {
      const { db } = getFirebaseClient();
      const update = { stage, updatedAt: new Date().toISOString() };
      if (stage === "Closed Won" && !lead.closedDate) update.closedDate = new Date().toISOString().slice(0, 10);
      if (stage !== "Closed Won" && lead.stage === "Closed Won") update.closedDate = "";
      const text = `Stage changed from ${lead.stage || "New Lead"} to ${stage}`;
      update.activitySearch = `${lead.activitySearch || ""}\n${text}`.slice(-4000);
      const batch = writeBatch(db);
      batch.update(doc(db, "leads", lead.id), update);
      batch.set(doc(collection(db, "leads", lead.id, "activity")), {
        type: "stage", text, fromStage: lead.stage || "New Lead", toStage: stage,
        authorUid: user.uid, authorEmail: user.email || "", createdAt: new Date().toISOString(),
      });
      await batch.commit();
      if (stage === "Closed Won") await syncWonLeadToClientAndRevenue(db, lead.id, { ...lead, ...update }, user);
      else if (lead.stage === "Closed Won") await deleteDoc(doc(db, "revenue", lead.id));
    } catch (stageError) {
      setFeedback(stageError.message || "Lead stage could not be updated.");
    }
  }

  async function addActivity(event) {
    event.preventDefault();
    const text = activityDraft.text.trim();
    if (!selectedLead || !text) return;
    const now = new Date().toISOString();
    try {
      const { db } = getFirebaseClient();
      const batch = writeBatch(db);
      batch.set(doc(collection(db, "leads", selectedLead.id, "activity")), {
        type: activityDraft.type, text, authorUid: user.uid, authorEmail: user.email || "", createdAt: now,
      });
      const changes = { activitySearch: `${selectedLead.activitySearch || ""}\n${activityDraft.type}: ${text}`.slice(-4000) };
      if (activityDraft.type === "call") changes.lastContact = now.slice(0, 10);
      batch.update(doc(db, "leads", selectedLead.id), changes);
      await batch.commit();
      setActivityDraft({ type: "note", text: "" });
      setActivityError("");
    } catch (writeError) {
      setActivityError(writeError.message || "Activity could not be saved.");
    }
  }

  async function handleLeadImportFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFeedback("CSV is too large. Limit imports to 5 MB.");
      return;
    }
    try {
      const { headers, rows } = parseLeadCsv(await file.text());
      const mapping = guessLeadImportMapping(headers);
      const preview = mapAndValidateLeadRows(headers, rows, mapping, leads);
      setImportDraft({ headers, rows, mapping });
      setSelectedImportRows(preview.filter((row) => row.issues.length === 0).map((row) => row.index));
      setFeedback("");
    } catch (importError) {
      setFeedback(`CSV could not be read: ${importError.message}`);
    }
  }

  async function importSelectedRows() {
    const selected = new Set(selectedImportRows);
    const records = importRows.filter((row) => selected.has(row.index) && row.issues.length === 0);
    if (!records.length) return;
    setImportBusy(true);
    let imported = 0;
    try {
      const { db } = getFirebaseClient();
      for (const { lead } of records) {
        const payload = {
          ...lead,
          price: Number(lead.price) || 0,
          status: lead.status || "Cold",
          stage: lead.stage || "New Lead",
          dateAdded: new Date().toISOString().slice(0, 10),
          ownerUid: user.uid,
          ownerEmail: user.email || "",
          ...(lead.stage === "Closed Won" ? { closedDate: new Date().toISOString().slice(0, 10) } : {}),
        };
        const newLead = await addDoc(collection(db, "leads"), payload);
        imported += 1;
        if (payload.stage === "Closed Won") await syncWonLeadToClientAndRevenue(db, newLead.id, payload, user);
      }
      setImportDraft(null);
      setSelectedImportRows([]);
      setFeedback(`${imported} lead${imported === 1 ? "" : "s"} imported.`);
    } catch (importError) {
      setFeedback(`Import stopped after ${imported} row(s): ${importError.message || "Check access and try again."}`);
    } finally {
      setImportBusy(false);
    }
  }

  function exportLeadsCsv() {
    const active = leads.filter((lead) => !lead.archivedAt);
    if (!active.length) {
      setFeedback("No active leads to export.");
      return;
    }
    const headers = ["ID", "Dialer Name", "Closer Name", "Business Name", "Owner Name", "Industry", "City", "Price", "Services", "Phone (Primary)", "Phone (Secondary)", "Email (Primary)", "Email (Secondary)", "Yelp URL", "GMB URL", "Website URL", "Lead Status", "Pipeline Stage", "Next Follow-Up Date", "Last Contact Date", "Closed Date", "Notes", "Date Added"];
    const keys = ["id", "dialer", "closer", "bizName", "ownerName", "industry", "city", "price", "services", "phone1", "phone2", "email1", "email2", "yelp", "gmb", "website", "status", "stage", "followupDate", "lastContact", "closedDate", "notes", "dateAdded"];
    const escapeCell = (value) => {
      let text = String(value ?? "");
      if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    downloadFile(`\uFEFF${[headers.join(","), ...active.map((lead) => keys.map((key) => escapeCell(lead[key])).join(","))].join("\n")}`, "text/csv;charset=utf-8", `RPM_CRM_${new Date().toISOString().slice(0, 10)}.csv`);
    setFeedback("Active leads exported to CSV.");
  }

  async function downloadCrmBackup() {
    setBackupBusy(true);
    setFeedback("");
    try {
      const { db } = getFirebaseClient();
      const leadRecords = [];
      for (let offset = 0; offset < leads.length; offset += 20) {
        const chunk = leads.slice(offset, offset + 20);
        const records = await Promise.all(chunk.map(async (lead) => {
          const activitySnapshot = await getDocs(collection(db, "leads", lead.id, "activity"));
          return { ...lead, activity: activitySnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })) };
        }));
        leadRecords.push(...records);
      }
      const backup = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        records: { leads: leadRecords, clients, tasks, revenue },
        counts: { leads: leadRecords.length, clients: clients.length, tasks: tasks.length, revenue: revenue.length },
      };
      downloadFile(JSON.stringify(backup, null, 2), "application/json", `RPM_CRM_Backup_${new Date().toISOString().slice(0, 10)}.json`);
      setFeedback("CRM backup downloaded.");
    } catch (backupError) {
      setFeedback(`Backup failed: ${backupError.message || "Check access and try again."}`);
    } finally {
      setBackupBusy(false);
    }
  }

  const sortableHeader = (label, field) => (
    <th><button type="button" className="sortable-header" onClick={() => setSortField(field)}>{label}{sort.field === field ? (sort.direction === "asc" ? " ▲" : " ▼") : ""}</button></th>
  );

  function closeForm() {
    setEditing(null);
    setCreateOpen(false);
    setFeedback("");
  }

  return (
    <WorkspaceGate>
      <WorkspaceFrame activeHref="/leads" title="All leads" eyebrow="SALES PIPELINE" searchData={{ leads, clients, tasks }} actions={<button className="primary-action" type="button" onClick={openCreate}>+ Add lead</button>}>
        <section className="module-page-content">
          <div className="toolbar-row lead-tools-row">
            <label className="form-field"><span>Lead records</span><select className="filter-control" value={showArchived ? "archived" : "active"} onChange={(event) => { setShowArchived(event.target.value === "archived"); setPage(0); }}><option value="active">Active leads</option><option value="archived">Archived leads</option></select></label>
            <input id="lead-import-file" type="file" accept=".csv,text/csv" hidden onChange={handleLeadImportFile} />
            <button type="button" className="secondary-action" onClick={() => document.getElementById("lead-import-file")?.click()}>Import CSV</button>
            <button type="button" className="secondary-action" disabled={backupBusy} onClick={downloadCrmBackup}>{backupBusy ? "Preparing backup…" : "Backup JSON"}</button>
            <button type="button" className="secondary-action" onClick={exportLeadsCsv}>Export CSV</button>
          </div>
          <div className="toolbar-row">
            <input className="search-control" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search business, owner, phone, email…" aria-label="Search leads" />
            <select className="filter-control" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(0); }} aria-label="Filter by lead status"><option value="">All statuses</option><option>Cold</option><option>Warm</option><option>Hot</option></select>
            <select className="filter-control" value={stageFilter} onChange={(event) => { setStageFilter(event.target.value); setPage(0); }} aria-label="Filter by pipeline stage"><option value="">All stages</option>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select>
            <select className="filter-control" value={cityFilter} onChange={(event) => { setCityFilter(event.target.value); setPage(0); }} aria-label="Filter by city"><option value="">All cities</option>{cities.map((city) => <option key={city}>{city}</option>)}</select>
            <select className="filter-control" value={industryFilter} onChange={(event) => { setIndustryFilter(event.target.value); setPage(0); }} aria-label="Filter by industry"><option value="">All industries</option>{industries.map((industry) => <option key={industry}>{industry}</option>)}</select>
            <label className="archive-toggle"><input type="checkbox" checked={showArchived} onChange={(event) => { setShowArchived(event.target.checked); setPage(0); }} /> Archived</label>
            <button type="button" className="secondary-action" onClick={() => { setSearch(""); setStatusFilter(""); setStageFilter(""); setCityFilter(""); setIndustryFilter(""); setPage(0); }}>Clear filters</button>
          </div>
          {error && <div className="sync-warning" role="status">{error}</div>}
          {feedback && !editing && !createOpen && <div className="form-feedback" role="status">{feedback}</div>}
          <div className="table-scroll"><table className="data-table"><thead><tr>{sortableHeader("Lead", "ownerName")}{sortableHeader("Dialer", "dialer")}<th>Phone</th><th>Services</th>{sortableHeader("Price", "price")}{sortableHeader("Status", "status")}{sortableHeader("Stage", "stage")}{sortableHeader("Follow-up", "followupDate")}<th>Actions</th></tr></thead><tbody>
            {visible.map((lead) => <tr key={lead.id} className={lead.status === "Hot" ? "table-row-hot" : ""}><td><strong>{lead.ownerName || "—"}</strong><small>{[lead.bizName, lead.city].filter(Boolean).join(" · ")}</small></td><td>{lead.dialer || "—"}</td><td>{lead.phone1 || "—"}{lead.phone2 && <small>{lead.phone2}</small>}</td><td className="truncate-cell">{lead.services || "—"}</td><td>{lead.price ? `$${lead.price}` : "—"}</td><td><span className={`status-tag status-${(lead.status || "cold").toLowerCase()}`}>{lead.status || "Cold"}</span></td><td><select className="inline-select" value={lead.stage || "New Lead"} disabled={showArchived} onChange={(event) => changeStage(lead, event.target.value)} aria-label={`Stage for ${lead.bizName}`}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></td><td>{lead.followupDate || "—"}</td><td><div className="row-actions"><button type="button" onClick={() => setViewing(lead)}>View</button>{showArchived ? <button type="button" onClick={() => archiveLead(lead, true)}>Restore</button> : <><button type="button" onClick={() => openEdit(lead)}>Edit</button><button type="button" className="danger-action" onClick={() => archiveLead(lead)}>Archive</button></>}</div></td></tr>)}
            {!visible.length && <tr><td className="table-empty" colSpan={9}>{sorted.length ? "No leads on this page." : showArchived ? "No archived leads match." : "No leads match these filters."}</td></tr>}
          </tbody></table></div>
          <div className="table-pager"><span>{sorted.length ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, sorted.length)} of ${sorted.length}` : "0 leads"}</span><div><button type="button" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</button><button type="button" disabled={(page + 1) * pageSize >= sorted.length} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>
        </section>
        {(editing || createOpen) && <LeadForm title={editing ? "Edit lead" : "Add a lead"} form={form} setForm={setForm} team={team} saving={saving} feedback={feedback} onClose={closeForm} onSubmit={saveLead} />}
        {selectedLead && <LeadDetails lead={selectedLead} activity={activity} activityDraft={activityDraft} setActivityDraft={setActivityDraft} activityError={activityError} onAddActivity={addActivity} onClose={() => setViewing(null)} onEdit={() => { setViewing(null); openEdit(selectedLead); }} onArchive={archiveLead} onStageChange={changeStage} />}
        {importDraft && <LeadImportDialog draft={importDraft} setDraft={setImportDraft} rows={importRows} selectedRows={selectedImportRows} setSelectedRows={setSelectedImportRows} busy={importBusy} feedback={feedback} onImport={importSelectedRows} onClose={() => { setImportDraft(null); setSelectedImportRows([]); setFeedback(""); }} />}
      </WorkspaceFrame>
    </WorkspaceGate>
  );
}

function LeadForm({ title, form, setForm, team, saving, feedback, onClose, onSubmit }) {
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const closers = team.filter((member) => (member.roles || []).includes("closer"));
  const supportManagers = team.filter((member) => (member.roles || []).includes("support_manager"));
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="edit-modal" onSubmit={onSubmit}><header><div><span className="eyebrow">PIPELINE RECORD</span><h2>{title}</h2></div><button type="button" className="close-control" onClick={onClose} aria-label="Close">×</button></header><div className="form-grid">
    <label className="form-field"><span>Business name *</span><input value={form.bizName} onChange={(event) => update("bizName", event.target.value)} required /></label>
    <label className="form-field"><span>Owner name</span><input value={form.ownerName} onChange={(event) => update("ownerName", event.target.value)} /></label>
    <label className="form-field"><span>Industry</span><input value={form.industry} onChange={(event) => update("industry", event.target.value)} /></label>
    <label className="form-field"><span>City</span><input value={form.city} onChange={(event) => update("city", event.target.value)} /></label>
    <label className="form-field"><span>Dialer *</span><input value={form.dialer} onChange={(event) => update("dialer", event.target.value)} required /></label>
    <label className="form-field"><span>Closer</span><select value={form.closerUid || ""} onChange={(event) => { const member = closers.find((item) => item.uid === event.target.value); setForm((current) => ({ ...current, closerUid: event.target.value, closer: member ? (member.name || member.email) : "" })); }}><option value="">Unassigned</option>{closers.map((member) => <option key={member.uid} value={member.uid}>{member.name || member.email}</option>)}{form.closerUid && !closers.some((member) => member.uid === form.closerUid) && <option value={form.closerUid}>{form.closer || "Current closer"}</option>}</select></label>
    <label className="form-field"><span>Support manager</span><select value={form.supportUid || ""} onChange={(event) => update("supportUid", event.target.value)}><option value="">Unassigned</option>{supportManagers.map((member) => <option key={member.uid} value={member.uid}>{member.name || member.email}</option>)}{form.supportUid && !supportManagers.some((member) => member.uid === form.supportUid) && <option value={form.supportUid}>{form.supportName || "Current support manager"}</option>}</select></label>
    <label className="form-field"><span>Primary phone *</span><input type="tel" value={form.phone1} onChange={(event) => update("phone1", event.target.value)} required /></label>
    <label className="form-field"><span>Secondary phone</span><input type="tel" value={form.phone2} onChange={(event) => update("phone2", event.target.value)} /></label>
    <label className="form-field"><span>Primary email *</span><input type="email" value={form.email1} onChange={(event) => update("email1", event.target.value)} required /></label>
    <label className="form-field"><span>Secondary email</span><input type="email" value={form.email2} onChange={(event) => update("email2", event.target.value)} /></label>
    <label className="form-field"><span>Yelp URL</span><input type="url" value={form.yelp} onChange={(event) => update("yelp", event.target.value)} /></label>
    <label className="form-field"><span>Website</span><input type="url" value={form.website} onChange={(event) => update("website", event.target.value)} /></label>
    <label className="form-field"><span>Google Business Profile</span><input type="url" value={form.gmb} onChange={(event) => update("gmb", event.target.value)} /></label>
    <label className="form-field"><span>Services / pitch</span><input value={form.services} onChange={(event) => update("services", event.target.value)} /></label>
    <label className="form-field"><span>Price</span><input type="number" min="0" step="0.01" value={form.price} onChange={(event) => update("price", event.target.value)} /></label>
    <label className="form-field"><span>Lead status</span><select value={form.status} onChange={(event) => update("status", event.target.value)}><option>Cold</option><option>Warm</option><option>Hot</option></select></label>
    <label className="form-field"><span>Pipeline stage</span><select value={form.stage} onChange={(event) => update("stage", event.target.value)}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
    <label className="form-field"><span>Next follow-up</span><input type="date" value={form.followupDate} onChange={(event) => update("followupDate", event.target.value)} /></label>
    <label className="form-field"><span>Last contact</span><input type="date" value={form.lastContact || ""} onChange={(event) => update("lastContact", event.target.value)} /></label>
  </div>{feedback && <div className="form-feedback" role="alert">{feedback}</div>}<footer><button className="secondary-action" type="button" onClick={onClose}>Cancel</button><button className="primary-action" disabled={saving}>{saving ? "Saving…" : "Save lead"}</button></footer></form></div>;
}

function LeadDetails({ lead, activity, activityDraft, setActivityDraft, activityError, onAddActivity, onClose, onEdit, onArchive, onStageChange }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="edit-modal details-modal" role="dialog" aria-modal="true" aria-labelledby="lead-details-title"><header><div><span className="eyebrow">LEAD DETAILS</span><h2 id="lead-details-title">{lead.bizName || "Unnamed business"}</h2><p>{lead.ownerName || ""}</p></div><button type="button" className="close-control" onClick={onClose} aria-label="Close">×</button></header><dl className="details-grid">{[["Owner", lead.ownerName], ["Industry", lead.industry], ["City", lead.city], ["Dialer", lead.dialer], ["Closer", lead.closer], ["Support manager", lead.supportName], ["Phone", lead.phone1], ["Secondary phone", lead.phone2], ["Email", lead.email1], ["Secondary email", lead.email2], ["Yelp", lead.yelp], ["Website", lead.website], ["Google Business Profile", lead.gmb], ["Services", lead.services], ["Price", lead.price ? `$${lead.price}` : ""], ["Status", lead.status], ["Follow-up", lead.followupDate], ["Last contact", lead.lastContact], ["Closed date", lead.closedDate], ["Legacy notes", lead.notes]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl>
    <section className="lead-activity"><div className="content-heading"><h2>Activity / call log</h2></div>{activityError && <div className="form-feedback" role="alert">{activityError}</div>}{activity.length ? activity.map((entry) => <article className="activity-entry" key={entry.id}><small>{(entry.type || "note").toUpperCase()} · {entry.authorEmail || "Team member"} · {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small><p>{entry.text}</p></article>) : <p className="empty-description">No activity logged yet.</p>}<form className="activity-form" onSubmit={onAddActivity}><select className="filter-control" value={activityDraft.type} onChange={(event) => setActivityDraft((current) => ({ ...current, type: event.target.value }))} aria-label="Activity type"><option value="note">Note</option><option value="call">Call</option><option value="message">Message</option></select><textarea value={activityDraft.text} onChange={(event) => setActivityDraft((current) => ({ ...current, text: event.target.value }))} placeholder="Log a call, update, or note…" aria-label="Activity note" required /><button className="primary-action">Add entry</button></form></section>
    <footer><label className="form-field"><span>Pipeline stage</span><select className="filter-control" value={lead.stage || "New Lead"} disabled={Boolean(lead.archivedAt)} onChange={(event) => onStageChange(lead, event.target.value)}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label><div className="lead-detail-actions">{lead.archivedAt ? <button type="button" className="secondary-action" onClick={() => onArchive(lead, true)}>Restore lead</button> : <><button type="button" className="secondary-action" onClick={onEdit}>Edit lead</button><button type="button" className="danger-action" onClick={() => onArchive(lead)}>Archive</button></>}</div><button className="secondary-action" type="button" onClick={onClose}>Close</button></footer></section></div>;
}

function LeadImportDialog({ draft, setDraft, rows, selectedRows, setSelectedRows, busy, feedback, onImport, onClose }) {
  function updateMapping(field, value) {
    const updated = { ...draft, mapping: { ...draft.mapping, [field]: value } };
    setDraft(updated);
    setSelectedRows(mapAndValidateLeadRows(updated.headers, updated.rows, updated.mapping, []).filter((row) => row.issues.length === 0).map((row) => row.index));
  }
  const readyRows = rows.filter((row) => row.issues.length === 0).map((row) => row.index);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><section className="edit-modal import-modal" role="dialog" aria-modal="true" aria-labelledby="lead-import-title"><header><div><span className="eyebrow">LEAD DATA</span><h2 id="lead-import-title">Import CSV leads</h2></div><button type="button" className="close-control" onClick={onClose} disabled={busy} aria-label="Close">×</button></header><p className="empty-description">{rows.length} rows · {readyRows.length} ready · {rows.length - readyRows.length} need review. Fix column mappings before importing invalid rows.</p><div className="import-mapping-grid">{leadImportFields.map(([key, label]) => <label className="form-field" key={key}><span>{label}</span><select value={draft.mapping[key]} onChange={(event) => updateMapping(key, event.target.value)}><option value="">Skip</option>{draft.headers.map((header, index) => <option key={`${header}-${index}`} value={String(index)}>{header || `Column ${index + 1}`}</option>)}</select></label>)}</div><div className="toolbar-row"><button type="button" className="secondary-action" onClick={() => setSelectedRows(readyRows)}>Select all valid rows</button><button type="button" className="secondary-action" onClick={() => setSelectedRows([])}>Clear selection</button></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Import</th><th>Business</th><th>Phone</th><th>Email</th><th>Validation</th></tr></thead><tbody>{rows.map(({ index, lead, issues }) => <tr key={index}><td><input type="checkbox" checked={selectedRows.includes(index)} disabled={Boolean(issues.length) || busy} onChange={(event) => setSelectedRows((current) => event.target.checked ? [...current, index] : current.filter((value) => value !== index))} aria-label={`Import row ${index + 1}`} /></td><td>{lead.bizName || "—"}</td><td>{lead.phone1 || "—"}</td><td>{lead.email1 || "—"}</td><td>{issues.length ? issues.join("; ") : "Ready"}</td></tr>)}</tbody></table></div>{feedback && <div className="form-feedback" role="alert">{feedback}</div>}<footer><button type="button" className="secondary-action" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="primary-action" disabled={busy || !selectedRows.some((index) => rows[index]?.issues.length === 0)} onClick={onImport}>{busy ? "Importing…" : "Import valid rows"}</button></footer></section></div>;
}
