"use client";

import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, deleteDoc, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import WorkspaceFrame from "@/components/workspace-frame";
import WorkspaceGate from "@/components/workspace-gate";
import { useAuth } from "@/components/auth-provider";
import { useCrmData } from "@/hooks/use-crm-data";
import { getFirebaseClient } from "@/lib/firebase-client";

const onboardingItems = [
  ["websiteAccess", "Website access"],
  ["hostingAccess", "Hosting access"],
  ["domainAccess", "Domain access"],
  ["googleAds", "Google Ads"],
  ["facebookAds", "Facebook Ads"],
  ["googleAnalytics", "Google Analytics"],
  ["searchConsole", "Google Search Console"],
  ["googleBusinessProfile", "Google Business Profile"],
  ["logo", "Logo"],
  ["brandAssets", "Brand assets"],
  ["documents", "Business documents"],
];
const fileCategories = ["Contracts", "Invoices", "Logo", "Website Files", "Reports", "Screenshots", "Videos", "Credentials", "Documents"];
const taskStatuses = ["Pending", "Working", "Review", "Completed", "Cancelled"];
const emptyClient = {
  businessName: "", ownerName: "", industry: "", city: "", phone1: "", phone2: "", email1: "", email2: "",
  servicePackage: "", monthlyFee: "", renewalDate: "", supportEmail: "", website: "", googleBusinessProfileUrl: "",
  targetLocation: "", targetKeywords: "", businessGoals: "", reviewCadence: "weekly", status: "Active",
};
const emptyReport = {
  title: "", type: "Baseline", status: "Draft", summary: "", accountBrief: "", meetingPlan: "",
  findingTitle: "", category: "General", severity: "Medium", confidence: "Medium", evidence: "", sourceUrl: "", recommendation: "",
};

function todayKey() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function displayDate(value) {
  if (!value) return "—";
  return new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString();
}

function fileSize(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ClientsPage() {
  const { user, profile } = useAuth();
  const { leads, clients, tasks: searchTasks, error } = useCrmData();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [renewalOnly, setRenewalOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [editing, setEditing] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyClient);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [detailFeedback, setDetailFeedback] = useState("");
  const [tasks, setTasks] = useState([]);
  const [files, setFiles] = useState([]);
  const [reports, setReports] = useState([]);
  const [reportEditorOpen, setReportEditorOpen] = useState(false);
  const [reportEditing, setReportEditing] = useState(null);
  const [reportForm, setReportForm] = useState(emptyReport);
  const [reportSaving, setReportSaving] = useState(false);
  const [team, setTeam] = useState([]);
  const [taskDraft, setTaskDraft] = useState({ title: "", assignedUid: "", priority: "Medium", dueDate: "" });
  const [fileCategory, setFileCategory] = useState("Documents");
  const [uploading, setUploading] = useState(false);

  const selectedClient = clients.find((client) => client.id === selectedId);
  const filtered = useMemo(() => {
    const today = todayKey();
    const renewalLimit = new Date(`${today}T00:00:00`);
    renewalLimit.setDate(renewalLimit.getDate() + 30);
    const limitKey = `${renewalLimit.getFullYear()}-${String(renewalLimit.getMonth() + 1).padStart(2, "0")}-${String(renewalLimit.getDate()).padStart(2, "0")}`;
    return clients.filter((client) => {
      const text = [client.businessName, client.ownerName, client.phone1, client.email1].join(" ").toLowerCase();
      return (!search || text.includes(search.toLowerCase()))
        && (!statusFilter || client.status === statusFilter)
        && (!renewalOnly || (client.renewalDate && client.renewalDate <= limitKey));
    });
  }, [clients, search, statusFilter, renewalOnly]);
  const pageSize = 20;
  const visible = filtered.slice(page * pageSize, (page + 1) * pageSize);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") {
      setEditing(null);
      setCreateOpen(true);
      setForm(emptyClient);
      setFeedback("");
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }
    const clientId = params.get("clientId");
    if (clientId && clients.some((client) => client.id === clientId)) {
      setSelectedId(clientId);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [clients]);

  useEffect(() => {
    if (!selectedId || !user) return undefined;
    let db;
    try {
      ({ db } = getFirebaseClient());
    } catch (firebaseError) {
      setDetailFeedback(firebaseError.message);
      return undefined;
    }
    setDetailFeedback("");
    const stops = [
      onSnapshot(query(collection(db, "tasks"), where("clientId", "==", selectedId)), (snapshot) => {
        setTasks(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999")));
      }, (syncError) => setDetailFeedback(syncError.message || "Client tasks could not be loaded.")),
      onSnapshot(query(collection(db, "files"), where("clientId", "==", selectedId)), (snapshot) => {
        setFiles(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || ""))));
      }, (syncError) => setDetailFeedback(syncError.message || "Client files could not be loaded.")),
      onSnapshot(query(collection(db, "investigationReports"), where("clientId", "==", selectedId)), (snapshot) => {
        setReports(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))));
      }, (syncError) => setDetailFeedback(syncError.message || "Client reports could not be loaded.")),
      onSnapshot(collection(db, "users"), (snapshot) => {
        setTeam(snapshot.docs.map((item) => ({ uid: item.id, ...item.data() })).filter((member) => member.approved));
      }, (syncError) => setDetailFeedback(syncError.message || "Team directory could not be loaded.")),
    ];
    return () => stops.forEach((stop) => stop());
  }, [selectedId, user]);

  function openCreate() {
    setEditing(null);
    setCreateOpen(true);
    setForm({ ...emptyClient, targetLocation: "" });
    setFeedback("");
  }

  function openEdit(client) {
    setSelectedId("");
    setCreateOpen(false);
    setEditing(client);
    setForm({ ...emptyClient, ...client, monthlyFee: client.monthlyFee ?? "" });
    setFeedback("");
  }

  async function saveClient(event) {
    event.preventDefault();
    if (!form.businessName.trim() || !form.phone1.trim()) {
      setFeedback("Business name and primary phone are required.");
      return;
    }
    setSaving(true);
    setFeedback("");
    const data = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
    data.targetLocation = data.targetLocation || data.city;
    try {
      const { db } = getFirebaseClient();
      if (editing) {
        await updateDoc(doc(db, "clients", editing.id), data);
      } else {
        const onboarding = Object.fromEntries(onboardingItems.map(([key]) => [key, false]));
        await addDoc(collection(db, "clients"), {
          ...data,
          source: "manual",
          leadId: null,
          ownerUid: user.uid,
          createdAt: todayKey(),
          onboarding,
          reviewStatus: "Not Started",
          nextReviewDate: todayKey(),
        });
      }
      setEditing(null);
      setCreateOpen(false);
    } catch (saveError) {
      setFeedback(saveError.message || "Client could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function updateOnboarding(client, key, checked) {
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "clients", client.id), { [`onboarding.${key}`]: checked });
    } catch (writeError) {
      setDetailFeedback(writeError.message || "Onboarding checklist could not be updated.");
    }
  }

  async function addTask(event) {
    event.preventDefault();
    if (!taskDraft.title.trim()) {
      setDetailFeedback("Task title is required.");
      return;
    }
    const assignee = team.find((member) => member.uid === taskDraft.assignedUid);
    try {
      const { db } = getFirebaseClient();
      await addDoc(collection(db, "tasks"), {
        ...taskDraft,
        title: taskDraft.title.trim(),
        assignedName: assignee ? (assignee.name || assignee.email) : "",
        status: "Pending",
        clientId: selectedId,
        createdBy: user.uid,
        createdAt: todayKey(),
      });
      setTaskDraft({ title: "", assignedUid: "", priority: "Medium", dueDate: "" });
      setDetailFeedback("");
    } catch (writeError) {
      setDetailFeedback(writeError.message || "Task could not be added.");
    }
  }

  async function updateTask(taskId, changes) {
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "tasks", taskId), changes);
    } catch (writeError) {
      setDetailFeedback(writeError.message || "Task could not be updated.");
    }
  }

  async function removeTask(taskId) {
    if (!window.confirm("Delete this task?")) return;
    try {
      const { db } = getFirebaseClient();
      await deleteDoc(doc(db, "tasks", taskId));
    } catch (writeError) {
      setDetailFeedback(writeError.message || "Task could not be deleted.");
    }
  }

  async function uploadFile(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const file = formElement.elements.namedItem("client-file")?.files?.[0];
    if (!file) {
      setDetailFeedback("Choose a file to upload.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setDetailFeedback("File is too large. Maximum size is 25 MB.");
      return;
    }
    setUploading(true);
    setDetailFeedback("");
    const storagePath = `clients/${selectedId}/${fileCategory}/${Date.now()}_${file.name}`;
    let uploadedRef = null;
    let uploadCompleted = false;
    try {
      const { db, storage } = getFirebaseClient();
      const storageRef = ref(storage, storagePath);
      uploadedRef = storageRef;
      await uploadBytes(storageRef, file);
      uploadCompleted = true;
      const url = await getDownloadURL(storageRef);
      await addDoc(collection(db, "files"), {
        clientId: selectedId,
        category: fileCategory,
        fileName: file.name,
        size: file.size,
        url,
        storagePath,
        uploadedBy: user.uid,
        uploadedByName: profile?.name || user.email || "",
        uploadedAt: new Date().toISOString(),
      });
      formElement.reset();
    } catch (uploadError) {
      let message = uploadError.message || "File upload failed.";
      if (uploadCompleted && uploadedRef) {
        try {
          await deleteObject(uploadedRef);
        } catch (cleanupError) {
          message = `${message} Uploaded file cleanup failed: ${cleanupError.message || "unknown storage error"}`;
        }
      }
      setDetailFeedback(message);
    } finally {
      setUploading(false);
    }
  }

  async function removeFile(file) {
    if (!window.confirm("Delete this file? This cannot be undone.")) return;
    try {
      const { db, storage } = getFirebaseClient();
      if (file.storagePath) await deleteObject(ref(storage, file.storagePath));
      await deleteDoc(doc(db, "files", file.id));
    } catch (deleteError) {
      setDetailFeedback(deleteError.message || "File could not be deleted.");
    }
  }

  async function removeClient(client) {
    if (!window.confirm(`Delete ${client.businessName || "this client"}? This cannot be undone.`)) return;
    try {
      const { db } = getFirebaseClient();
      await deleteDoc(doc(db, "clients", client.id));
      setSelectedId("");
    } catch (deleteError) {
      setDetailFeedback(deleteError.message || "Client could not be deleted.");
    }
  }

  function openReportEditor(report = null) {
    const firstFinding = report?.findings?.[0] || {};
    setReportEditorOpen(true);
    setReportEditing(report);
    setReportForm({
      ...emptyReport,
      title: report?.title || `${selectedClient?.businessName || "Client"} - Review - ${todayKey()}`,
      type: report?.type || "Baseline",
      status: report?.status || "Draft",
      summary: report?.summary || "",
      accountBrief: report?.accountBrief || "",
      meetingPlan: report?.meetingPlan || "",
      findingTitle: firstFinding.title || "",
      category: firstFinding.category || "General",
      severity: firstFinding.severity || "Medium",
      confidence: firstFinding.confidence || "Medium",
      evidence: firstFinding.evidence || "",
      sourceUrl: firstFinding.sourceUrl || selectedClient?.website || "",
      recommendation: firstFinding.recommendation || "",
    });
    setDetailFeedback("");
  }

  async function saveClientReport(event) {
    event.preventDefault();
    if (!selectedClient || !reportForm.title.trim() || !reportForm.findingTitle.trim() || !reportForm.evidence.trim()) {
      setDetailFeedback("Report title, finding, and evidence are required.");
      return;
    }
    setReportSaving(true);
    setDetailFeedback("");
    const now = new Date().toISOString();
    const firstFinding = {
      title: reportForm.findingTitle.trim(),
      category: reportForm.category.trim() || "General",
      severity: reportForm.severity,
      confidence: reportForm.confidence,
      evidence: reportForm.evidence.trim(),
      sourceUrl: reportForm.sourceUrl.trim(),
      recommendation: reportForm.recommendation.trim(),
    };
    const report = {
      subjectType: "client",
      clientId: selectedClient.id,
      clientName: selectedClient.businessName || "",
      businessName: selectedClient.businessName || "",
      title: reportForm.title.trim(),
      type: reportForm.type,
      status: reportForm.status,
      summary: reportForm.summary.trim(),
      accountBrief: reportForm.accountBrief.trim(),
      meetingPlan: reportForm.meetingPlan.trim(),
      findings: reportEditing?.findings?.length ? [firstFinding, ...reportEditing.findings.slice(1)] : [firstFinding],
      createdAt: reportEditing?.createdAt || now,
      createdBy: reportEditing?.createdBy || user.uid,
      createdByName: reportEditing?.createdByName || profile?.name || user.email || "",
      updatedAt: now,
      updatedBy: user.uid,
      ...(reportForm.status === "Reviewed" ? { reviewedAt: now, reviewedBy: user.uid } : {}),
    };
    try {
      const { db } = getFirebaseClient();
      if (reportEditing) await updateDoc(doc(db, "investigationReports", reportEditing.id), report);
      else await addDoc(collection(db, "investigationReports"), report);
      setReportEditorOpen(false);
      setReportEditing(null);
    } catch (writeError) {
      setDetailFeedback(writeError.message || "Investigation report could not be saved.");
    } finally {
      setReportSaving(false);
    }
  }

  async function markReportReviewed(report) {
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "investigationReports", report.id), { status: "Reviewed", reviewedAt: new Date().toISOString(), reviewedBy: user.uid });
    } catch (writeError) {
      setDetailFeedback(writeError.message || "Report could not be marked reviewed.");
    }
  }

  function printClientReport(report) {
    const popup = window.open("", "_blank");
    if (!popup) {
      setDetailFeedback("Allow pop-ups to print this report.");
      return;
    }
    const escapeHtml = (value) => String(value || "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]);
    const findings = (report.findings || []).map((finding) => `<article><h2>${escapeHtml(finding.title)} · ${escapeHtml(finding.severity || "Medium")}</h2><p>${escapeHtml(finding.category || "General")} · ${escapeHtml(finding.confidence || "Medium")} confidence</p><h3>Evidence</h3><p>${escapeHtml(finding.evidence)}</p>${finding.sourceUrl ? `<h3>Source</h3><p>${escapeHtml(finding.sourceUrl)}</p>` : ""}${finding.recommendation ? `<h3>Recommended next step</h3><p>${escapeHtml(finding.recommendation)}</p>` : ""}</article>`).join("");
    popup.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(report.title || "Investigation Report")}</title><style>body{font:15px/1.6 Arial,sans-serif;color:#172a2a;max-width:820px;margin:40px auto;padding:0 24px}h1{font-size:28px}article{padding:18px 0;border-top:1px solid #dce5df;break-inside:avoid}p{white-space:pre-wrap;overflow-wrap:anywhere}h3{font-size:13px}</style></head><body><h1>${escapeHtml(report.title || "Investigation Report")}</h1><p>${escapeHtml(report.businessName || report.clientName || selectedClient?.businessName)} · ${escapeHtml(report.type || "Review")} · ${escapeHtml(report.status || "Draft")}</p>${report.summary ? `<section><h2>Summary</h2><p>${escapeHtml(report.summary)}</p></section>` : ""}${report.accountBrief ? `<section><h2>Account Review Brief</h2><p>${escapeHtml(report.accountBrief)}</p></section>` : ""}${report.meetingPlan ? `<section><h2>Meeting Plan</h2><p>${escapeHtml(report.meetingPlan)}</p></section>` : ""}<section><h2>Findings</h2>${findings}</section></body></html>`);
    popup.document.close();
    popup.focus();
    setTimeout(() => popup.print(), 250);
  }

  return (
    <WorkspaceGate>
      <WorkspaceFrame activeHref="/clients" title="Clients" eyebrow="CLIENT OPERATIONS" searchData={{ leads, clients, tasks: searchTasks }} actions={<button className="primary-action" type="button" onClick={openCreate}>+ Add client</button>}>
        <section className="module-page-content">
          <div className="toolbar-row">
            <input className="search-control" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search business, owner, phone, email…" aria-label="Search clients" />
            <select className="filter-control" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(0); }} aria-label="Filter by client status">
              <option value="">All statuses</option><option>Active</option><option>Paused</option><option>Churned</option>
            </select>
            <label className="archive-toggle"><input type="checkbox" checked={renewalOnly} onChange={(event) => { setRenewalOnly(event.target.checked); setPage(0); }} /> Renewal ≤ 30 days</label>
          </div>
          {error && <div className="sync-warning" role="status">{error}</div>}
          {feedback && !editing && <div className="form-feedback" role="alert">{feedback}</div>}
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Client</th><th>Package</th><th>Monthly fee</th><th>Phone</th><th>Renewal</th><th>Onboarding</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            {visible.map((client) => {
              const complete = onboardingItems.filter(([key]) => client.onboarding?.[key]).length;
              return <tr key={client.id}><td><strong>{client.businessName || "—"}</strong><small>{client.ownerName || ""}</small></td><td>{client.servicePackage || "—"}</td><td>{client.monthlyFee ? `$${client.monthlyFee}` : "—"}</td><td>{client.phone1 || "—"}</td><td>{client.renewalDate || "—"}</td><td>{complete}/{onboardingItems.length}</td><td><span className={`status-tag status-${(client.status || "active").toLowerCase()}`}>{client.status || "Active"}</span></td><td><div className="row-actions"><button type="button" onClick={() => { setSelectedId(client.id); setDetailFeedback(""); }}>View</button><button type="button" onClick={() => openEdit(client)}>Edit</button></div></td></tr>;
            })}
            {!visible.length && <tr><td className="table-empty" colSpan={8}>{clients.length ? "No clients match these filters." : "No clients yet. Add a client or close a lead as won to begin managing delivery."}</td></tr>}
          </tbody></table></div>
          <div className="table-pager"><span>{filtered.length ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, filtered.length)} of ${filtered.length}` : "0 clients"}</span><div><button type="button" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</button><button type="button" disabled={(page + 1) * pageSize >= filtered.length} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>
        </section>
        {(editing !== null || createOpen) && <ClientForm editing={editing} form={form} setForm={setForm} saving={saving} feedback={feedback} onClose={() => { setEditing(null); setCreateOpen(false); }} onSubmit={saveClient} />}
        {selectedClient && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedId(""); }}>
          <section className="edit-modal client-workspace-modal" role="dialog" aria-modal="true" aria-labelledby="client-detail-title">
            <header><div><span className="eyebrow">CLIENT PROFILE</span><h2 id="client-detail-title">{selectedClient.businessName || "Untitled client"}</h2><p>{[selectedClient.ownerName, selectedClient.industry, selectedClient.city].filter(Boolean).join(" · ")}</p></div><button type="button" className="close-control" onClick={() => setSelectedId("")} aria-label="Close">×</button></header>
            {detailFeedback && <div className="form-feedback" role="alert">{detailFeedback}</div>}
            <section className="client-detail-section"><div className="content-heading"><h2>Profile</h2><span className={`status-tag status-${(selectedClient.status || "active").toLowerCase()}`}>{selectedClient.status || "Active"}</span></div><dl className="details-grid">{[
              ["Service package", selectedClient.servicePackage], ["Monthly fee", selectedClient.monthlyFee ? `$${selectedClient.monthlyFee}` : ""], ["Renewal date", selectedClient.renewalDate],
              ["Support manager", selectedClient.supportEmail], ["Phone", selectedClient.phone1], ["Email", selectedClient.email1], ["Secondary phone", selectedClient.phone2], ["Secondary email", selectedClient.email2],
              ["Website", selectedClient.website], ["Google Business Profile", selectedClient.googleBusinessProfileUrl], ["Source", selectedClient.source === "auto" ? "Converted from lead" : "Manually added"],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl></section>
            <section className="client-detail-section"><div className="content-heading"><h2>Investigation context</h2></div><dl className="details-grid">{[
              ["Target service area", selectedClient.targetLocation || selectedClient.city], ["Review frequency", selectedClient.reviewCadence || "weekly"], ["Target keywords", selectedClient.targetKeywords], ["Business goals", selectedClient.businessGoals],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl></section>
            <section className="client-detail-section"><div className="content-heading"><h2>Onboarding checklist</h2><span>{onboardingItems.filter(([key]) => selectedClient.onboarding?.[key]).length}/{onboardingItems.length} complete</span></div><div className="onboarding-list">{onboardingItems.map(([key, label]) => <label key={key}><input type="checkbox" checked={Boolean(selectedClient.onboarding?.[key])} onChange={(event) => updateOnboarding(selectedClient, key, event.target.checked)} />{label}</label>)}</div></section>
            <section className="client-detail-section"><div className="content-heading"><h2>Investigation reports</h2><div className="row-actions"><button type="button" onClick={() => openReportEditor()}>+ New report</button><a href="/reports">Open report library ↗</a></div></div>
              {reports.length ? reports.map((report) => <article className="client-report-card" key={report.id}><div className="client-report-head"><div><strong>{report.title || "Investigation report"}</strong><small>{report.type || "Review"} · {displayDate(report.createdAt)} · {report.createdByName || "Team member"}</small></div><span className="status-tag">{report.status || "Draft"}</span></div>{report.summary && <p>{report.summary}</p>}{report.accountBrief && <p><strong>Account brief:</strong> {report.accountBrief}</p>}{report.meetingPlan && <p><strong>Meeting plan:</strong> {report.meetingPlan}</p>}<details><summary>{report.findings?.length || 0} findings</summary>{(report.findings || []).map((finding, index) => <div className="client-report-finding" key={`${report.id}-${index}`}><strong>{finding.title}</strong><small>{finding.severity || "Medium"} · {finding.category || "General"} · {finding.confidence || "Medium"} confidence</small><p><strong>Evidence:</strong> {finding.evidence}</p>{finding.recommendation && <p><strong>Next step:</strong> {finding.recommendation}</p>}</div>)}</details><div className="row-actions"><button type="button" onClick={() => openReportEditor(report)}>Edit</button><button type="button" onClick={() => printClientReport(report)}>Print</button>{report.status !== "Reviewed" && <button type="button" onClick={() => markReportReviewed(report)}>Mark reviewed</button>}</div></article>) : <p className="empty-description">No reports saved for this client yet.</p>}
            </section>
            <section className="client-detail-section"><div className="content-heading"><h2>Tasks</h2></div>
              <form className="inline-create-form" onSubmit={addTask}><input className="search-control" value={taskDraft.title} onChange={(event) => setTaskDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Task title" aria-label="Task title" required /><select className="filter-control" value={taskDraft.assignedUid} onChange={(event) => setTaskDraft((current) => ({ ...current, assignedUid: event.target.value }))} aria-label="Assign task"><option value="">Unassigned</option>{team.map((member) => <option key={member.uid} value={member.uid}>{member.name || member.email}</option>)}</select><select className="filter-control" value={taskDraft.priority} onChange={(event) => setTaskDraft((current) => ({ ...current, priority: event.target.value }))} aria-label="Task priority"><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select><input type="date" className="filter-control" value={taskDraft.dueDate} onChange={(event) => setTaskDraft((current) => ({ ...current, dueDate: event.target.value }))} aria-label="Task due date" /><button className="primary-action">Add task</button></form>
              {tasks.length ? tasks.map((task) => <div className="client-record-row" key={task.id}><div><strong>{task.title}</strong><small>{task.assignedName || team.find((member) => member.uid === task.assignedUid)?.name || "Unassigned"}{task.dueDate ? ` · Due ${task.dueDate}` : ""}</small></div><select className="inline-select" value={task.status || "Pending"} onChange={(event) => updateTask(task.id, { status: event.target.value })} aria-label={`Status for ${task.title}`}>{taskStatuses.map((status) => <option key={status}>{status}</option>)}</select><button className="row-remove" type="button" onClick={() => removeTask(task.id)} aria-label={`Delete ${task.title}`}>×</button></div>) : <p className="empty-description">No tasks yet for this client.</p>}
            </section>
            <section className="client-detail-section"><div className="content-heading"><h2>Files</h2></div>
              <form className="inline-create-form" onSubmit={uploadFile}><select className="filter-control" value={fileCategory} onChange={(event) => setFileCategory(event.target.value)} aria-label="File category">{fileCategories.map((category) => <option key={category}>{category}</option>)}</select><input className="search-control" type="file" name="client-file" aria-label="Choose file" /><button className="primary-action" disabled={uploading}>{uploading ? "Uploading…" : "Upload file"}</button></form>
              {files.length ? files.map((file) => <div className="client-record-row" key={file.id}><div><a href={file.url} target="_blank" rel="noopener noreferrer"><strong>{file.fileName || "File"}</strong></a><small>{file.category || "Documents"} · {fileSize(file.size)} · {file.uploadedByName || "Team member"}</small></div><button className="row-remove" type="button" onClick={() => removeFile(file)} aria-label={`Delete ${file.fileName || "file"}`}>×</button></div>) : <p className="empty-description">No files uploaded yet.</p>}
            </section>
            <footer><button className="danger-action" type="button" onClick={() => removeClient(selectedClient)}>Delete client</button><button className="secondary-action" type="button" onClick={() => openEdit(selectedClient)}>Edit client</button></footer>
          </section>
        </div>}
        {reportEditorOpen && selectedClient && <ClientReportForm report={reportEditing} form={reportForm} setForm={setReportForm} saving={reportSaving} feedback={detailFeedback} onClose={() => { setReportEditorOpen(false); setReportEditing(null); }} onSubmit={saveClientReport} />}
      </WorkspaceFrame>
    </WorkspaceGate>
  );
}

function ClientForm({ editing, form, setForm, saving, feedback, onClose, onSubmit }) {
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const field = (label, key, type = "text") => <label className="form-field" key={key}><span>{label}</span><input type={type} value={form[key] || ""} onChange={(event) => update(key, event.target.value)} /></label>;
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="edit-modal" onSubmit={onSubmit}>
    <header><div><span className="eyebrow">CLIENT RECORD</span><h2>{editing ? "Edit client" : "Add a client"}</h2></div><button type="button" className="close-control" onClick={onClose} aria-label="Close">×</button></header>
    <div className="client-form-section"><h3>Business information</h3><div className="form-grid">{field("Business name *", "businessName")}{field("Owner name", "ownerName")}{field("Industry / niche", "industry")}{field("City", "city")}</div></div>
    <div className="client-form-section"><h3>Investigation context</h3><div className="form-grid">{field("Website URL", "website", "url")}{field("Google Business Profile URL", "googleBusinessProfileUrl", "url")}{field("Target service area", "targetLocation")}{field("Target keywords", "targetKeywords")}<label className="form-field full-field"><span>Business goals</span><textarea rows="3" value={form.businessGoals} onChange={(event) => update("businessGoals", event.target.value)} /></label><label className="form-field"><span>Review frequency</span><select value={form.reviewCadence} onChange={(event) => update("reviewCadence", event.target.value)}><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label></div></div>
    <div className="client-form-section"><h3>Contact details</h3><div className="form-grid">{field("Primary phone *", "phone1", "tel")}{field("Secondary phone", "phone2", "tel")}{field("Primary email", "email1", "email")}{field("Secondary email", "email2", "email")}</div></div>
    <div className="client-form-section"><h3>Service & billing</h3><div className="form-grid">{field("Service package", "servicePackage")}{field("Monthly fee", "monthlyFee", "number")}{field("Renewal date", "renewalDate", "date")}{field("Support manager email", "supportEmail", "email")}<label className="form-field"><span>Status</span><select value={form.status} onChange={(event) => update("status", event.target.value)}><option>Active</option><option>Paused</option><option>Churned</option></select></label></div></div>
    {feedback && <div className="form-feedback" role="alert">{feedback}</div>}<footer><button className="secondary-action" type="button" onClick={onClose}>Cancel</button><button className="primary-action" disabled={saving}>{saving ? "Saving…" : "Save client"}</button></footer>
  </form></div>;
}

function ClientReportForm({ report, form, setForm, saving, feedback, onClose, onSubmit }) {
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  return <div className="modal-backdrop report-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}><form className="edit-modal client-report-editor" onSubmit={onSubmit} role="dialog" aria-modal="true" aria-labelledby="client-report-title"><header><div><span className="eyebrow">CLIENT INVESTIGATION</span><h2 id="client-report-title">{report ? "Edit investigation report" : "New investigation report"}</h2></div><button type="button" className="close-control" onClick={onClose} disabled={saving} aria-label="Close">×</button></header><div className="form-grid">
    <label className="form-field"><span>Report title *</span><input value={form.title} onChange={(event) => update("title", event.target.value)} required /></label>
    <label className="form-field"><span>Report type</span><select value={form.type} onChange={(event) => update("type", event.target.value)}><option>Baseline</option><option>Weekly Review</option><option>Website Audit</option><option>SEO Audit</option><option>Other</option></select></label>
    <label className="form-field"><span>Status</span><select value={form.status} onChange={(event) => update("status", event.target.value)}><option>Draft</option><option>Reviewed</option></select></label>
    <label className="form-field full-field"><span>Summary</span><textarea rows="3" value={form.summary} onChange={(event) => update("summary", event.target.value)} /></label>
    <label className="form-field full-field"><span>Account review brief</span><textarea rows="3" value={form.accountBrief} onChange={(event) => update("accountBrief", event.target.value)} /></label>
    <label className="form-field full-field"><span>Meeting plan</span><textarea rows="3" value={form.meetingPlan} onChange={(event) => update("meetingPlan", event.target.value)} /></label>
    <label className="form-field full-field"><span>Finding *</span><input value={form.findingTitle} onChange={(event) => update("findingTitle", event.target.value)} required /></label>
    <label className="form-field"><span>Area</span><input value={form.category} onChange={(event) => update("category", event.target.value)} /></label>
    <label className="form-field"><span>Severity</span><select value={form.severity} onChange={(event) => update("severity", event.target.value)}><option>Critical</option><option>High</option><option>Medium</option><option>Low</option></select></label>
    <label className="form-field"><span>Confidence</span><select value={form.confidence} onChange={(event) => update("confidence", event.target.value)}><option>High</option><option>Medium</option><option>Low</option></select></label>
    <label className="form-field full-field"><span>Evidence *</span><textarea rows="3" value={form.evidence} onChange={(event) => update("evidence", event.target.value)} required /></label>
    <label className="form-field full-field"><span>Source URL</span><input type="url" value={form.sourceUrl} onChange={(event) => update("sourceUrl", event.target.value)} /></label>
    <label className="form-field full-field"><span>Recommended next step</span><textarea rows="3" value={form.recommendation} onChange={(event) => update("recommendation", event.target.value)} /></label>
  </div>{feedback && <div className="form-feedback" role="alert">{feedback}</div>}<footer><button type="button" className="secondary-action" onClick={onClose} disabled={saving}>Cancel</button><button className="primary-action" disabled={saving}>{saving ? "Saving…" : "Save report"}</button></footer></form></div>;
}
