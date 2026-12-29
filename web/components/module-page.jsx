"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { addDoc, collection, deleteDoc, doc, getDoc, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";
import { useCrmData } from "@/hooks/use-crm-data";
import { getFirebaseClient } from "@/lib/firebase-client";
import { syncWonLeadToClientAndRevenue } from "@/lib/crm-sync";
import { callAuthenticatedApi } from "@/lib/api-client";
import WorkspaceFrame from "@/components/workspace-frame";
import WorkspaceGate from "@/components/workspace-gate";

const stages = ["New Lead", "Contacted", "Follow-Up", "Interested", "Closed Won", "Closed Lost"];
const taskStatuses = ["Pending", "Working", "Review", "Completed", "Cancelled"];

async function syncClosedWonDeal(db, leadId, lead, user) {
  const closedDate = lead.closedDate || todayKey();
  await setDoc(doc(db, "revenue", leadId), {
    price: Number(lead.price) || 0,
    closedDate,
    bizName: lead.bizName || "",
    dialer: lead.dialer || "",
    closer: lead.closer || "",
    ownerUid: lead.ownerUid || user.uid,
    ownerEmail: lead.ownerEmail || user.email || "",
    closerUid: lead.closerUid || "",
  }, { merge: true });

  const clientRef = doc(db, "clients", leadId);
  const existingClient = await getDoc(clientRef);
  const clientIdentity = {
    businessName: lead.bizName || "",
    ownerName: lead.ownerName || "",
    industry: lead.industry || "",
    city: lead.city || "",
    phone1: lead.phone1 || "",
    phone2: lead.phone2 || "",
    email1: lead.email1 || "",
    email2: lead.email2 || "",
    closerUid: lead.closerUid || "",
    supportUid: lead.supportUid || "",
    supportEmail: lead.supportName || "",
  };
  if (existingClient.exists()) {
    await updateDoc(clientRef, clientIdentity);
    return;
  }
  let cadence = "weekly";
  try { cadence = JSON.parse(localStorage.getItem("rpm_investigation_preferences") || "{}").defaultCadence || "weekly"; } catch {}
  await setDoc(clientRef, {
    ...clientIdentity,
    website: lead.website || "",
    googleBusinessProfileUrl: lead.gmb || "",
    targetLocation: lead.city || "",
    targetKeywords: "",
    businessGoals: "",
    servicePackage: lead.services || "",
    monthlyFee: Number(lead.price) || 0,
    renewalDate: "",
    status: "Active",
    onboarding: Object.fromEntries(["websiteAccess", "hostingAccess", "domainAccess", "googleAds", "facebookAds", "googleAnalytics", "searchConsole", "googleBusinessProfile", "logo", "brandAssets", "documents"].map((key) => [key, false])),
    reviewCadence: cadence,
    reviewStatus: "Not Started",
    nextReviewDate: todayKey(),
    source: "auto",
    leadId,
    ownerUid: lead.ownerUid || user.uid,
    createdAt: todayKey(),
  });
}
const moduleTitles = {
  pipeline: "Pipeline board", "follow-ups": "Follow-ups", "company-brain": "Company Brain", radar: "Intelligence Radar",
  reports: "Investigation Reports", "external-research": "External Research", actions: "Human Action Desk",
  tasks: "Tasks", revenue: "Revenue", settings: "Settings", team: "Team management", dashboard: "Workspace overview",
};

function todayKey() { return new Date().toISOString().slice(0, 10); }
function dateLabel(value) { return value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString() : "—"; }
function money(value) { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number(value) || 0); }
function downloadCalendar(leads, onMessage) {
  const scheduled = leads.filter((lead) => lead.followupDate);
  if (!scheduled.length) return onMessage("No active follow-ups to add to your calendar.");
  const escapeIcs = (value) => String(value || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  const events = scheduled.map((lead) => {
    const date = lead.followupDate.replace(/-/g, "");
    const nextDay = new Date(`${lead.followupDate}T00:00:00`);
    nextDay.setDate(nextDay.getDate() + 1);
    const end = `${nextDay.getFullYear()}${String(nextDay.getMonth() + 1).padStart(2, "0")}${String(nextDay.getDate()).padStart(2, "0")}`;
    return ["BEGIN:VEVENT", `UID:${lead.id}@rpm-crm`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`, `DTSTART;VALUE=DATE:${date}`, `DTEND;VALUE=DATE:${end}`, `SUMMARY:${escapeIcs(`Follow up: ${lead.bizName}`)}`, `DESCRIPTION:${escapeIcs(`${lead.ownerName || ""} | ${lead.phone1 || ""} | ${lead.email1 || ""}`)}`, "END:VEVENT"].join("\r\n");
  });
  const content = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RPM CRM//Follow-ups//EN", ...events, "END:VCALENDAR"].join("\r\n");
  const url = URL.createObjectURL(new Blob([content], { type: "text/calendar;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `RPM_Followups_${todayKey()}.ics`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  onMessage(`Calendar file downloaded with ${scheduled.length} follow-up${scheduled.length === 1 ? "" : "s"}.`);
}

export default function ModulePage() {
  const { module } = useParams();
  const router = useRouter();
  const { user, profile } = useAuth();
  const { leads, clients, tasks, revenue, error } = useCrmData();
  const roles = Array.isArray(profile?.roles) && profile.roles.length ? profile.roles : profile?.role === "admin" ? ["admin"] : [];
  const isAdmin = roles.includes("admin");
  const [reports, setReports] = useState([]);
  const [requests, setRequests] = useState([]);
  const [resultsEditor, setResultsEditor] = useState(null);
  const [resultsDraft, setResultsDraft] = useState("");
  const [team, setTeam] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [clientId, setClientId] = useState("");
  const [reportDraft, setReportDraft] = useState({ title: "", summary: "", finding: "", evidence: "", recommendation: "" });
  const [externalDraft, setExternalDraft] = useState({ businessType: "", location: "", searchTerms: "", requestedCount: 15, purpose: "" });
  const [taskDraft, setTaskDraft] = useState({ clientId: "", title: "", dueDate: "", priority: "Medium", assignedUid: "" });
  const [taskFilters, setTaskFilters] = useState({ status: "open", priority: "" });
  const [reportFilters, setReportFilters] = useState({ type: "", status: "" });
  const [queueFilter, setQueueFilter] = useState("today");
  const [reviewCapacity, setReviewCapacity] = useState(15);
  const [theme, setTheme] = useState("light");
  const [roleDrafts, setRoleDrafts] = useState({});
  const currentTitle = moduleTitles[module] || "Module not found";
  const currentClient = clients.find((client) => client.id === clientId) || clients[0] || null;

  useEffect(() => {
    if (!user || !["reports", "company-brain", "external-research", "team"].includes(module)) return undefined;
    const { db } = getFirebaseClient();
    const stops = [];
    if (module === "reports" || module === "company-brain") {
      const ref = isAdmin ? collection(db, "investigationReports") : query(collection(db, "investigationReports"), where("createdBy", "==", user.uid));
      stops.push(onSnapshot(ref, (snapshot) => setReports(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))), (syncError) => setMessage(syncError.message)));
    }
    if (module === "external-research") {
      const ref = isAdmin ? collection(db, "externalResearch") : query(collection(db, "externalResearch"), where("createdBy", "==", user.uid));
      stops.push(onSnapshot(ref, (snapshot) => setRequests(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))), (syncError) => setMessage(syncError.message)));
    }
    if (module === "team" && isAdmin) {
      stops.push(onSnapshot(collection(db, "users"), (snapshot) => setTeam(snapshot.docs.map((item) => ({ uid: item.id, ...item.data() }))), (syncError) => setMessage(syncError.message)));
    }
    return () => stops.forEach((stop) => stop());
  }, [user, isAdmin, module]);

  useEffect(() => {
    if (module !== "tasks" || new URLSearchParams(window.location.search).get("new") !== "1") return;
    window.history.replaceState(null, "", window.location.pathname);
    requestAnimationFrame(() => document.querySelector(".inline-create-form input[placeholder='Task title']")?.focus());
  }, [module]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const currentTheme = localStorage.getItem("lf_theme") || "light";
      setTheme(currentTheme);
      document.documentElement.dataset.theme = currentTheme;
      try {
        const preferences = JSON.parse(localStorage.getItem("rpm_investigation_preferences") || "{}");
        if (Number.isInteger(preferences.dailyCapacity) && preferences.dailyCapacity >= 10 && preferences.dailyCapacity <= 15) setReviewCapacity(preferences.dailyCapacity);
      } catch {}
    }
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const { db } = getFirebaseClient();
    return onSnapshot(collection(db, "users"), (snapshot) => setTeam(snapshot.docs.map((item) => ({ uid: item.id, ...item.data() }))), (syncError) => console.error("Team directory sync failed", syncError));
  }, [user]);

  const filteredReports = useMemo(() => reports.filter((report) => {
    const content = [report.title, report.businessName, report.clientName, report.summary, ...(report.findings || []).map((finding) => finding.title)].join(" ").toLowerCase();
    return (!search || content.includes(search.toLowerCase())) && (!reportFilters.type || report.type === reportFilters.type) && (!reportFilters.status || report.status === reportFilters.status);
  }), [reports, search, reportFilters]);

  const filteredClients = clients.filter((client) => [client.businessName, client.ownerName, client.industry, client.city].join(" ").toLowerCase().includes(search.toLowerCase()));
  const openTasks = tasks.filter((task) => task.status !== "Completed" && task.status !== "Cancelled");
  const actionTasks = tasks.filter((task) => task.sourceReportId);
  const visibleTasks = (module === "actions" ? actionTasks : tasks).filter((task) => {
    const matchesStatus = taskFilters.status === "open" ? !["Completed", "Cancelled"].includes(task.status) : !taskFilters.status || task.status === taskFilters.status;
    return matchesStatus && (!taskFilters.priority || task.priority === taskFilters.priority);
  }).sort((a, b) => {
    if (module !== "actions") return String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999"));
    const today = todayKey();
    const aOverdue = a.dueDate && a.dueDate < today && !["Completed", "Cancelled"].includes(a.status);
    const bOverdue = b.dueDate && b.dueDate < today && !["Completed", "Cancelled"].includes(b.status);
    return Number(bOverdue) - Number(aOverdue) || String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999"));
  });
  const activeLeads = leads.filter((lead) => !lead.archivedAt);
  const dueLeads = activeLeads.filter((lead) => lead.followupDate && lead.followupDate <= todayKey() && !["Closed Won", "Closed Lost"].includes(lead.stage));
  const scheduledLeads = activeLeads.filter((lead) => lead.followupDate).sort((a, b) => a.followupDate.localeCompare(b.followupDate));
  const renewalClients = clients.filter((client) => client.renewalDate && client.renewalDate <= new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  const monthKey = todayKey().slice(0, 7);
  const monthRevenue = revenue.filter((entry) => entry.closedDate?.slice(0, 7) === monthKey);

  async function updateTask(taskId, changes) {
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "tasks", taskId), changes);
      setMessage("Task updated.");
    } catch (writeError) { setMessage(writeError.message || "Task update failed."); }
  }

  async function deleteTask(task) {
    if (!window.confirm(`Delete "${task.title}"? This cannot be undone.`)) return;
    try {
      const { db } = getFirebaseClient();
      await deleteDoc(doc(db, "tasks", task.id));
      setMessage("Task deleted.");
    } catch (writeError) { setMessage(writeError.message || "Task could not be deleted."); }
  }

  async function changeLeadStage(lead, stage) {
    try {
      const { db } = getFirebaseClient();
      const closedDate = lead.closedDate || todayKey();
      const changes = { stage, updatedAt: new Date().toISOString() };
      if (stage === "Closed Won") changes.closedDate = closedDate;
      await updateDoc(doc(db, "leads", lead.id), changes);
      if (stage === "Closed Won") {
        await syncWonLeadToClientAndRevenue(db, lead.id, { ...lead, ...changes }, user);
      } else if (lead.stage === "Closed Won") {
        await deleteDoc(doc(db, "revenue", lead.id));
      }
      setMessage("Lead stage updated.");
    } catch (writeError) { setMessage(writeError.message || "Lead stage could not be updated."); }
  }

  async function startClientReview(client) {
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "clients", client.id), { reviewStatus: "In Progress", reviewStartedAt: new Date().toISOString(), reviewStartedBy: user.uid });
      setMessage(`Review started for ${client.businessName}.`);
    } catch (writeError) { setMessage(writeError.message || "Review could not be started."); }
  }

  async function completeClientReview(client) {
    const completedDate = todayKey();
    const next = new Date(`${completedDate}T00:00:00`);
    if (client.reviewCadence === "monthly" || client.reviewCadence === "quarterly") {
      const day = next.getDate();
      next.setDate(1);
      next.setMonth(next.getMonth() + (client.reviewCadence === "quarterly" ? 3 : 1));
      const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
      next.setDate(Math.min(day, lastDay));
    } else next.setDate(next.getDate() + 7);
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "clients", client.id), { reviewStatus: "Completed", lastReviewedAt: completedDate, nextReviewDate: next.toISOString().slice(0, 10), reviewCompletedAt: new Date().toISOString(), reviewCompletedBy: user.uid });
      setMessage(`Review completed for ${client.businessName}.`);
    } catch (writeError) { setMessage(writeError.message || "Review could not be completed."); }
  }

  async function updateTeamMember(uid, changes) {
    if (!isAdmin) return setMessage("Administrator access is required.");
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "users", uid), changes);
      setMessage("Team access updated.");
    } catch (writeError) { setMessage(writeError.message || "Team access could not be updated."); }
  }

  async function assignTask(task, assignedUid) {
    const assignee = team.find((member) => member.uid === assignedUid);
    await updateTask(task.id, { assignedUid: assignedUid || "", assignedName: assignee ? (assignee.name || assignee.email) : "" });
  }

  async function createTask(event) {
    event.preventDefault();
    if (!taskDraft.clientId || !taskDraft.title.trim()) return setMessage("Choose a client and enter a task title.");
    setBusy(true);
    try {
      const { db } = getFirebaseClient();
      const assignee = team.find((member) => member.uid === taskDraft.assignedUid);
      await addDoc(collection(db, "tasks"), { ...taskDraft, assignedName: assignee ? (assignee.name || assignee.email) : "", status: "Pending", createdBy: user.uid, createdAt: todayKey() });
      setTaskDraft({ clientId: "", title: "", dueDate: "", priority: "Medium", assignedUid: "" });
      setMessage("Task created.");
    } catch (writeError) { setMessage(writeError.message || "Task could not be created."); }
    finally { setBusy(false); }
  }

  async function createExternalRequest(event) {
    event.preventDefault();
    if (!externalDraft.businessType.trim() || !externalDraft.location.trim() || !externalDraft.searchTerms.trim()) return setMessage("Business type, location, and search terms are required.");
    setBusy(true);
    try {
      const { db } = getFirebaseClient();
      await addDoc(collection(db, "externalResearch"), { ...externalDraft, requestedCount: Number(externalDraft.requestedCount), status: "Queued", results: [], createdAt: new Date().toISOString(), createdBy: user.uid, createdByName: profile?.name || user.email || "" });
      setExternalDraft({ businessType: "", location: "", searchTerms: "", requestedCount: 15, purpose: "" });
      setMessage("Research request saved.");
    } catch (writeError) { setMessage(writeError.message || "Research request could not be saved."); }
    finally { setBusy(false); }
  }

  function openResultsEditor(request) {
    setResultsEditor(request);
    setResultsDraft((request.results || []).map((result) => [result.name, result.website, result.location, result.sourceUrl].join(" | ")).join("\n"));
  }

  async function saveExternalResults() {
    if (!resultsEditor) return;
    const parsed = resultsDraft.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const [name = "", website = "", location = "", sourceUrl = ""] = line.split("|").map((value) => value.trim());
      return { name, website, location, sourceUrl };
    });
    if (!parsed.length || parsed.some((result) => !result.name)) {
      setMessage("Add at least one result with a business name.");
      return;
    }
    const previous = new Map((resultsEditor.results || []).map((result) => [`${result.name.toLowerCase()}|${(result.website || "").toLowerCase()}|${(result.location || "").toLowerCase()}`, result]));
    const results = [...new Map(parsed.map((result) => {
      const key = `${result.name.toLowerCase()}|${result.website.toLowerCase()}|${result.location.toLowerCase()}`;
      const existing = previous.get(key);
      return [key, { ...existing, ...result, resultId: existing?.resultId || `result_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}` }];
    })).values()].slice(0, 50);
    setBusy(true);
    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, "externalResearch", resultsEditor.id), {
        results,
        status: results.some((result) => result.auditReportId) ? "Audits Ready" : "Results Added",
        resultsUpdatedAt: new Date().toISOString(),
        resultsUpdatedBy: user.uid,
      });
      setResultsEditor(null);
      setResultsDraft("");
      setMessage(`${results.length} business result(s) saved.`);
    } catch (writeError) {
      setMessage(writeError.message || "Research results could not be saved.");
    } finally { setBusy(false); }
  }

  async function runExternalSearch(requestId) {
    setBusy(true);
    try {
      const result = await callAuthenticatedApi("/api/external-search", { requestId });
      setMessage(`${result.data.count} business result(s) found.`);
    } catch (callError) { setMessage(callError.message || "Business search failed."); }
    finally { setBusy(false); }
  }

  async function runExternalAudit(requestId, resultId) {
    setBusy(true);
    try {
      const result = await callAuthenticatedApi("/api/business-audit", { requestId, resultId });
      setMessage(`External audit ready with ${result.data.findingCount} evidence-backed finding(s).`);
      router.push("/reports");
    } catch (callError) { setMessage(callError.message || "External audit failed."); }
    finally { setBusy(false); }
  }

  async function runAudit(client) {
    setBusy(true);
    try {
      const result = await callAuthenticatedApi("/api/business-audit", { clientId: client.id });
      setMessage(`Audit created with ${result.data.findingCount} evidence-backed finding(s).`);
      router.push("/reports");
    } catch (callError) { setMessage(callError.message || "Audit failed."); }
    finally { setBusy(false); }
  }

  async function saveReportDraft(event) {
    event.preventDefault();
    if (!currentClient || !reportDraft.title.trim() || !reportDraft.finding.trim() || !reportDraft.evidence.trim()) return setMessage("Select a client and provide a title, finding, and evidence.");
    setBusy(true);
    try {
      const { db } = getFirebaseClient();
      await addDoc(collection(db, "investigationReports"), {
        subjectType: "client", clientId: currentClient.id, clientName: currentClient.businessName, businessName: currentClient.businessName,
        title: reportDraft.title.trim(), type: "Baseline", status: "Draft", summary: reportDraft.summary.trim(), accountBrief: "", meetingPlan: "",
        findings: [{ title: reportDraft.finding.trim(), category: "General", severity: "Medium", confidence: "Medium", evidence: reportDraft.evidence.trim(), sourceUrl: currentClient.website || "", recommendation: reportDraft.recommendation.trim() }],
        createdAt: new Date().toISOString(), createdBy: user.uid, createdByName: profile?.name || user.email || "", updatedBy: user.uid,
      });
      setReportDraft({ title: "", summary: "", finding: "", evidence: "", recommendation: "" });
      setMessage("Investigation draft saved.");
    } catch (writeError) { setMessage(writeError.message || "Report could not be saved."); }
    finally { setBusy(false); }
  }

  function printReport(report) {
    const details = [report.summary, ...(report.findings || []).map((finding) => `${finding.severity || "Medium"} · ${finding.title}\nEvidence: ${finding.evidence}\nRecommendation: ${finding.recommendation || "—"}`)].filter(Boolean).join("\n\n");
    const popup = window.open("", "_blank");
    if (!popup) return setMessage("Allow pop-ups to print this report.");
    const escaped = details.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
    popup.document.write(`<title>${String(report.title || "Report").replace(/[<>]/g, "")}</title><pre style="font:15px/1.6 sans-serif;white-space:pre-wrap;max-width:800px;margin:40px auto">${escaped}</pre>`);
    popup.document.close();
    popup.print();
  }

  function updateTheme(value) {
    setTheme(value);
    localStorage.setItem("lf_theme", value);
    document.documentElement.dataset.theme = value;
  }

  let content;
  if (module === "dashboard") content = <DashboardModule leads={activeLeads} clients={clients} dueLeads={dueLeads} overdueTasks={tasks.filter((task) => task.dueDate && task.dueDate < todayKey() && !["Completed", "Cancelled"].includes(task.status))} monthRevenue={monthRevenue} />;
  else if (module === "leads" || module === "clients") content = <section className="module-page-content"><p>Use the migrated <a href={module === "leads" ? "/leads" : "/clients"}>dedicated {module} route</a> for full filters and editing.</p></section>;
  else if (module === "pipeline") content = <PipelineBoardModule leads={activeLeads} onStageChange={changeLeadStage} />;
  else if (module === "follow-ups") content = <FollowupModule leads={scheduledLeads} onExport={() => downloadCalendar(scheduledLeads, setMessage)} />;
  else if (module === "company-brain") content = <CompanyBrainModule clients={clients} tasks={tasks} reports={reports} clientId={clientId} onSelect={setClientId} onAudit={runAudit} onStartDraft={() => setMessage("Create a report draft below after choosing a client.")} />;
  else if (module === "radar") content = <RadarModule clients={clients} tasks={tasks} leads={leads} queueFilter={queueFilter} setQueueFilter={setQueueFilter} reviewCapacity={reviewCapacity} onStart={startClientReview} onComplete={completeClientReview} />;
  else if (module === "reports") content = <ReportsModule reports={filteredReports} search={search} setSearch={setSearch} reportFilters={reportFilters} setReportFilters={setReportFilters} onPrint={printReport} />;
  else if (module === "external-research") content = <ExternalResearchModule requests={requests} draft={externalDraft} setDraft={setExternalDraft} onSubmit={createExternalRequest} onSearch={runExternalSearch} onAudit={runExternalAudit} onEditResults={openResultsEditor} busy={busy} />;
  else if (module === "actions" || module === "tasks") content = <TasksWorkspace tasks={visibleTasks} actionTasks={actionTasks} clients={clients} team={team} isActionDesk={module === "actions"} filters={taskFilters} setFilters={setTaskFilters} draft={taskDraft} setDraft={setTaskDraft} onSubmit={createTask} onUpdate={updateTask} onAssign={assignTask} onDelete={deleteTask} busy={busy} />;
  else if (module === "revenue") content = <RevenueModule revenue={revenue} />;
  else if (module === "settings") content = <SettingsWorkspace theme={theme} onTheme={updateTheme} />;
  else if (module === "team") content = <TeamAdministration team={team} isAdmin={isAdmin} currentUid={user?.uid || ""} roleDrafts={roleDrafts} setRoleDrafts={setRoleDrafts} onUpdate={updateTeamMember} />;
  else content = <section className="module-page-content"><h2>Module not found</h2><p>The route “{module}” is not part of RPM NEXUS.</p></section>;

  return <WorkspaceGate><WorkspaceFrame activeHref={`/${module}`} title={currentTitle} eyebrow="RPM NEXUS · INVESTIGATION WORKSPACE" searchData={{ leads, clients, tasks }}>{error && <div className="sync-warning">{error}</div>}{message && <div className="form-feedback" role="status">{message}</div>}{content}{module === "company-brain" && currentClient && <ReportDraftForm client={currentClient} draft={reportDraft} setDraft={setReportDraft} onSubmit={saveReportDraft} busy={busy} />}{resultsEditor && <ExternalResultsEditor request={resultsEditor} value={resultsDraft} onChange={setResultsDraft} onSave={saveExternalResults} onClose={() => setResultsEditor(null)} busy={busy} message={message} />}</WorkspaceFrame></WorkspaceGate>;
}

function DashboardModule({ leads, clients, dueLeads, overdueTasks, monthRevenue }) {
  const total = monthRevenue.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
  return <div className="module-page-content"><div className="metric-grid"><Metric label="Active pipeline" value={leads.length} detail={`${leads.filter((lead) => lead.status === "Hot").length} hot leads`} /><Metric label="Active clients" value={clients.filter((client) => client.status !== "Churned").length} detail="Current accounts" /><Metric label="Revenue this month" value={money(total)} detail={`${monthRevenue.length} deals closed`} /><Metric label="Needs attention" value={dueLeads.length + overdueTasks.length} detail={`${dueLeads.length} follow-ups · ${overdueTasks.length} overdue tasks`} /></div><div className="dashboard-columns"><section className="workspace-section"><div className="content-heading"><div><span className="eyebrow">NEXT UP</span><h2>Follow-ups to review</h2></div></div>{dueLeads.slice(0, 8).map((lead) => <div className="followup-row" key={lead.id}><div><strong>{lead.bizName || "Unnamed business"}</strong><small>{lead.stage || "New Lead"}</small></div><time>{dateLabel(lead.followupDate)}</time></div>)}</section><section className="workspace-section"><div className="content-heading"><div><span className="eyebrow">SALES FLOW</span><h2>Pipeline stages</h2></div></div>{stages.map((stage, index) => <div className="stage-row" key={stage}><span className={`stage-mark stage-${index}`} /><span>{stage}</span><strong>{leads.filter((lead) => lead.stage === stage).length}</strong></div>)}</section></div></div>;
}

function Metric({ label, value, detail }) { return <article className="metric-card"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>; }
function PipelineModule({ leads }) { return <div className="module-page-content pipeline-board">{stages.map((stage, index) => <section className={`pipeline-lane stage-${index}`} key={stage}><header><strong>{stage}</strong><span>{leads.filter((lead) => lead.stage === stage).length}</span></header>{leads.filter((lead) => lead.stage === stage).map((lead) => <article className="pipeline-item" key={lead.id}><strong>{lead.bizName || "Unnamed business"}</strong><small>{lead.ownerName || "No owner"} · {lead.status || "Cold"}</small></article>)}</section>)}</div>; }
function PipelineBoardModule({ leads, onStageChange }) {
  return <div className="module-page-content pipeline-board">{stages.map((stage, index) => <section className={`pipeline-lane stage-${index}`} key={stage}><header><strong>{stage}</strong><span>{leads.filter((lead) => lead.stage === stage).length}</span></header>{leads.filter((lead) => lead.stage === stage).map((lead) => <article className="pipeline-item" key={lead.id}><Link href={`/leads?leadId=${encodeURIComponent(lead.id)}`} className="pipeline-item-link">{lead.bizName || "Unnamed business"}</Link><small>{lead.ownerName || "No owner"} · {lead.status || "Cold"}</small><select className="inline-select" value={lead.stage || "New Lead"} onChange={(event) => onStageChange(lead, event.target.value)} aria-label={`Pipeline stage for ${lead.bizName}`}>{stages.map((option) => <option key={option}>{option}</option>)}</select></article>)}</section>)}</div>;
}

function TasksWorkspace({ tasks, actionTasks, clients, team, isActionDesk, filters, setFilters, draft, setDraft, onSubmit, onUpdate, onAssign, onDelete, busy }) {
  const today = todayKey();
  const openActions = actionTasks.filter((task) => !["Completed", "Cancelled"].includes(task.status));
  const overdueActions = openActions.filter((task) => task.dueDate && task.dueDate < today);
  const highPriorityActions = openActions.filter((task) => ["High", "Urgent"].includes(task.priority));
  const completedActions = actionTasks.filter((task) => task.status === "Completed");
  return <div className="module-page-content">
    {isActionDesk && <div className="metric-grid"><Metric label="Open Actions" value={openActions.length} detail="From investigation reports" /><Metric label="Overdue" value={overdueActions.length} detail="Open actions past due date" /><Metric label="High Priority" value={highPriorityActions.length} detail="High or urgent open actions" /><Metric label="Completed" value={completedActions.length} detail="Actions marked complete" /></div>}
    <div className="toolbar-row"><select className="filter-control" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="open">Open actions</option><option value="">All statuses</option>{taskStatuses.map((status) => <option key={status}>{status}</option>)}</select><select className="filter-control" value={filters.priority} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value }))}><option value="">All priorities</option><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select></div>
    {!isActionDesk && <form className="inline-create-form" onSubmit={onSubmit}><select className="filter-control" value={draft.clientId} onChange={(event) => setDraft((current) => ({ ...current, clientId: event.target.value }))} required><option value="">Choose client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.businessName}</option>)}</select><input className="search-control" value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Task title" required /><select className="filter-control" value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value }))}><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select><select className="filter-control" value={draft.assignedUid} onChange={(event) => setDraft((current) => ({ ...current, assignedUid: event.target.value }))}><option value="">Unassigned</option>{team.filter((member) => member.approved).map((member) => <option key={member.uid} value={member.uid}>{member.name || member.email}</option>)}</select><input type="date" className="filter-control" value={draft.dueDate} onChange={(event) => setDraft((current) => ({ ...current, dueDate: event.target.value }))} /><button className="primary-action" disabled={busy}>Add task</button></form>}
    <div className="table-scroll"><table className="data-table"><thead><tr><th>{isActionDesk ? "Recommended action" : "Task"}</th><th>Client</th><th>Owner</th><th>Priority</th><th>Due</th><th>Status</th><th>Source</th>{!isActionDesk && <th>Actions</th>}</tr></thead><tbody>{tasks.map((task) => { const client = clients.find((item) => item.id === task.clientId); return <tr key={task.id}><td><strong>{task.sourceRecommendation || task.title}</strong><small>{task.sourceFindingTitle || ""}</small></td><td>{client?.businessName || task.clientName || "—"}{isActionDesk && client && <small><Link href={`/clients?clientId=${encodeURIComponent(client.id)}`}>Open client ↗</Link></small>}</td><td><select className="inline-select" value={task.assignedUid || ""} onChange={(event) => onAssign(task, event.target.value)} aria-label={`Owner for ${task.title}`}><option value="">Unassigned</option>{team.filter((member) => member.approved || member.uid === task.assignedUid).map((member) => <option key={member.uid} value={member.uid}>{member.name || member.email}</option>)}</select></td><td>{task.priority || "Medium"}</td><td><input aria-label={`Due date for ${task.title}`} className="inline-select" type="date" value={task.dueDate || ""} onChange={(event) => onUpdate(task.id, { dueDate: event.target.value })} /></td><td><select className="inline-select" value={task.status || "Pending"} onChange={(event) => onUpdate(task.id, { status: event.target.value })}>{taskStatuses.map((status) => <option key={status}>{status}</option>)}</select></td><td>{task.sourceReportTitle || (task.sourceReportId ? "Investigation report" : "CRM task")}</td>{!isActionDesk && <td><button type="button" className="danger-action" onClick={() => onDelete(task)}>Delete</button></td>}</tr>; })}</tbody></table>{!tasks.length && <Empty>{isActionDesk && !actionTasks.length ? "No report actions yet. Create a task from a report recommendation to track it here." : "No matching tasks."}</Empty>}</div>
  </div>;
}

const availableRoles = ["admin", "dialer", "closer", "support_manager"];
const roleTitles = { admin: "Admin", dialer: "Dialer", closer: "Closer", support_manager: "Support Manager" };

function TeamAdministration({ team, isAdmin, currentUid, roleDrafts, setRoleDrafts, onUpdate }) {
  const [feedback, setFeedback] = useState("");
  if (!isAdmin) return <div className="module-page-content"><Empty>Team management is restricted to administrators.</Empty></div>;
  function changeDraft(uid, role, checked, currentRoles) {
    const roles = new Set(roleDrafts[uid] || currentRoles || []);
    if (checked) roles.add(role); else roles.delete(role);
    setRoleDrafts((current) => ({ ...current, [uid]: [...roles] }));
  }
  async function approve(member) {
    const roles = roleDrafts[member.uid] || member.roles || [];
    if (!roles.length) { setFeedback("Assign at least one role before approving an account."); return; }
    await onUpdate(member.uid, { approved: true, roles });
    setFeedback("");
  }
  async function saveRoles(member) {
    await onUpdate(member.uid, { roles: roleDrafts[member.uid] || [] });
    setFeedback("");
  }
  return <div className="module-page-content"><p className="empty-description">Approve requests and assign multiple roles. Your own administrator access is protected.</p>{feedback && <div className="form-feedback" role="alert">{feedback}</div>}<div className="table-scroll"><table className="data-table"><thead><tr><th>Member</th><th>Email</th><th>Access</th><th>Roles</th><th>Actions</th></tr></thead><tbody>{team.map((member) => { const roles = roleDrafts[member.uid] || member.roles || []; return <tr key={member.uid}><td>{member.name || "—"}</td><td>{member.email}</td><td>{member.approved ? "Approved" : "Pending"}</td><td><div className="role-checkboxes">{availableRoles.map((role) => <label key={role}><input type="checkbox" checked={roles.includes(role)} disabled={member.uid === currentUid} onChange={(event) => changeDraft(member.uid, role, event.target.checked, member.roles)} />{roleTitles[role]}</label>)}</div></td><td><div className="row-actions">{!member.approved ? <button type="button" onClick={() => approve(member)}>Approve</button> : <button type="button" disabled={member.uid === currentUid} onClick={() => saveRoles(member)}>Save roles</button>}{member.uid !== currentUid && <button className="danger-action" type="button" onClick={() => onUpdate(member.uid, { approved: false })}>Revoke</button>}</div></td></tr>; })}</tbody></table>{!team.length && <Empty>No team accounts found.</Empty>}</div></div>;
}

function SettingsWorkspace({ theme, onTheme }) {
  const [capacity, setCapacity] = useState(15);
  const [cadence, setCadence] = useState("weekly");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    try {
      const settings = JSON.parse(localStorage.getItem("rpm_investigation_preferences") || "{}");
      if (settings.dailyCapacity) setCapacity(settings.dailyCapacity);
      if (settings.defaultCadence) setCadence(settings.defaultCadence);
    } catch {}
  }, []);
  function save() {
    const dailyCapacity = Number(capacity);
    if (!Number.isInteger(dailyCapacity) || dailyCapacity < 10 || dailyCapacity > 15) {
      setNotice("Daily review capacity must be between 10 and 15.");
      return;
    }
    localStorage.setItem("rpm_investigation_preferences", JSON.stringify({ dailyCapacity, defaultCadence: cadence }));
    setNotice("Review preferences saved in this browser.");
  }
  return <div className="module-page-content settings-grid">
    <section className="workspace-section"><div className="content-heading"><h2>Appearance</h2></div><label className="form-field"><span>Theme</span><select className="filter-control" value={theme} onChange={(event) => onTheme(event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label></section>
    <section className="workspace-section"><div className="content-heading"><h2>Investigation schedule</h2></div><label className="form-field"><span>Daily client review capacity (10–15)</span><input type="number" min="10" max="15" value={capacity} onChange={(event) => setCapacity(event.target.value)} /></label><label className="form-field"><span>Default cadence</span><select className="filter-control" value={cadence} onChange={(event) => setCadence(event.target.value)}><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label><button className="primary-action" onClick={save}>Save preferences</button>{notice && <p className="empty-description" role="status">{notice}</p>}</section>
  </div>;
}

function FollowupModule({ leads, onExport }) {
  return <div className="module-page-content"><div className="toolbar-row"><button type="button" className="secondary-action" onClick={onExport}>Export Calendar (.ics)</button></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Business</th><th>Owner</th><th>Stage</th><th>Dialer</th><th>Phone</th><th>Follow-up</th><th>Last contact</th></tr></thead><tbody>{leads.map((lead) => <tr key={lead.id}><td>{lead.bizName}</td><td>{lead.ownerName || "—"}</td><td>{lead.stage}</td><td>{lead.dialer || "—"}</td><td>{lead.phone1 || "—"}</td><td>{dateLabel(lead.followupDate)}</td><td>{dateLabel(lead.lastContact)}</td></tr>)}</tbody></table>{!leads.length && <Empty>No scheduled follow-ups.</Empty>}</div></div>;
}

function CompanyBrainModule({ clients, tasks, reports, clientId, onSelect, onAudit }) {
  const selected = clients.find((client) => client.id === clientId) || clients[0];
  useEffect(() => { if (selected && !clientId) onSelect(selected.id); }, [selected, clientId, onSelect]);
  if (!selected) return <div className="module-page-content"><Empty>No clients are available in your account.</Empty></div>;
  const open = tasks.filter((task) => task.clientId === selected.id && !["Completed", "Cancelled"].includes(task.status));
  const clientReports = reports.filter((report) => report.clientId === selected.id).slice(0, 4);
  return <div className="module-page-content"><div className="company-brain-toolbar"><label htmlFor="brain-client">Client context</label><select id="brain-client" className="filter-control" value={selected.id} onChange={(event) => onSelect(event.target.value)}>{clients.map((client) => <option key={client.id} value={client.id}>{client.businessName}</option>)}</select><button className="primary-action" disabled={!selected.website} onClick={() => onAudit(selected)}>Run website audit</button></div><section className="company-brain-header"><div><span className="eyebrow">CONNECTED CLIENT CONTEXT</span><h2>{selected.businessName}</h2><p>{[selected.industry, selected.targetLocation || selected.city].filter(Boolean).join(" · ")}</p></div><span className="status-tag">{selected.status || "Active"}</span></section><div className="company-brain-columns"><article className="workspace-section"><div className="content-heading"><h2>Business context</h2></div><dl className="details-grid">{[["Website", selected.website], ["GBP", selected.googleBusinessProfileUrl], ["Service area", selected.targetLocation || selected.city], ["Keywords", selected.targetKeywords], ["Services", selected.servicePackage], ["Goals", selected.businessGoals], ["Renewal", selected.renewalDate]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl></article><article className="workspace-section"><div className="content-heading"><h2>Open work</h2><span>{open.length}</span></div>{open.map((task) => <div className="followup-row" key={task.id}><div><strong>{task.title}</strong><small>{task.priority || "Medium"} priority</small></div><time>{dateLabel(task.dueDate)}</time></div>)}{!open.length && <Empty>No open tasks found.</Empty>}</article><article className="workspace-section"><div className="content-heading"><h2>Recent reports</h2></div>{clientReports.map((report) => <div className="followup-row" key={report.id}><div><strong>{report.title}</strong><small>{report.type} · {report.status}</small></div><time>{dateLabel(report.createdAt)}</time></div>)}{!clientReports.length && <Empty>No reports available.</Empty>}</article></div></div>;
}

function RadarModule({ clients, tasks, leads, queueFilter, setQueueFilter, reviewCapacity, onStart, onComplete }) {
  const today = todayKey();
  const endOfWeek = new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
  const dueClients = clients.filter((client) => client.status !== "Churned" && (!client.nextReviewDate || client.nextReviewDate <= today));
  const reviewClients = clients.filter((client) => {
    if (client.status === "Churned") return false;
    if (queueFilter === "today") return !client.nextReviewDate || client.nextReviewDate <= today;
    if (queueFilter === "week") return !client.nextReviewDate || client.nextReviewDate <= endOfWeek;
    if (queueFilter === "progress") return client.reviewStatus === "In Progress";
    if (queueFilter === "upcoming") return client.nextReviewDate > endOfWeek;
    return true;
  }).sort((a, b) => (a.nextReviewDate || "").localeCompare(b.nextReviewDate || ""));
  const visibleReviews = queueFilter === "today" ? reviewClients.slice(0, reviewCapacity) : reviewClients;
  const signals = clients.flatMap((client) => {
    const items = [];
    if (client.renewalDate && client.renewalDate <= new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)) items.push({ client, label: "Renewal approaching", evidence: `Renewal date ${dateLabel(client.renewalDate)}`, severity: "High" });
    const overdue = tasks.filter((task) => task.clientId === client.id && task.dueDate && task.dueDate < todayKey() && !["Completed", "Cancelled"].includes(task.status));
    if (overdue.length) items.push({ client, label: "Overdue client tasks", evidence: `${overdue.length} open task(s) have passed their due date`, severity: "High" });
    const lead = leads.find((item) => item.id === client.leadId);
    if (lead?.followupDate && lead.followupDate <= todayKey() && !["Closed Won", "Closed Lost"].includes(lead.stage)) items.push({ client, label: "Lead follow-up due", evidence: `Follow-up ${dateLabel(lead.followupDate)}`, severity: "Medium" });
    if ((!client.nextReviewDate || client.nextReviewDate <= todayKey()) && client.reviewStatus !== "In Progress" && client.status !== "Churned") items.push({ client, label: client.lastReviewedAt ? "Client review due" : "Baseline review needed", evidence: client.nextReviewDate ? `Review scheduled ${dateLabel(client.nextReviewDate)}` : "No completed baseline review recorded", severity: client.nextReviewDate && client.nextReviewDate < todayKey() ? "High" : "Medium" });
    if (client.onboarding) { const remaining = Object.values(client.onboarding).filter((value) => !value).length; if (remaining) items.push({ client, label: "Onboarding incomplete", evidence: `${remaining} onboarding item(s) remain`, severity: "Low" }); }
    return items;
  });
  return <div className="module-page-content"><section className="workspace-section"><div className="content-heading"><div><span className="eyebrow">INTERNAL REVIEW QUEUE</span><h2>Scheduled client reviews</h2></div><span className="status-tag">{dueClients.length} due now</span></div><div className="toolbar-row">{[["today", "Due now"], ["week", "This week"], ["progress", "In progress"], ["upcoming", "Upcoming"], ["all", "All clients"]].map(([key, label]) => <button key={key} type="button" className={queueFilter === key ? "secondary-action selected-filter" : "secondary-action"} onClick={() => setQueueFilter(key)}>{label}</button>)}</div><div className="table-scroll"><table className="data-table"><thead><tr><th>Client</th><th>Service area</th><th>Last review</th><th>Next review</th><th>Cadence</th><th>Status</th><th>Action</th></tr></thead><tbody>{visibleReviews.map((client) => <tr key={client.id}><td>{client.businessName}</td><td>{client.targetLocation || client.city || "—"}</td><td>{dateLabel(client.lastReviewedAt)}</td><td>{dateLabel(client.nextReviewDate)}</td><td>{client.reviewCadence || "weekly"}</td><td>{client.reviewStatus || "Baseline needed"}</td><td>{client.reviewStatus === "In Progress" ? <button className="primary-action" onClick={() => onComplete(client)}>Complete</button> : <button className="secondary-action" onClick={() => onStart(client)}>Start review</button>}</td></tr>)}</tbody></table>{!visibleReviews.length && <Empty>No scheduled reviews in this view.</Empty>}{queueFilter === "today" && reviewClients.length > reviewCapacity && <p className="empty-description">Showing {reviewCapacity} of {reviewClients.length} due clients. Increase daily capacity in Settings if needed.</p>}</div></section><section className="workspace-section radar-signals"><div className="content-heading"><div><span className="eyebrow">EARLY WARNINGS</span><h2>CRM signals</h2></div><span className="status-tag">{signals.length} signals</span></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Client</th><th>Signal</th><th>Evidence</th><th>Severity</th></tr></thead><tbody>{signals.map((signal, index) => <tr key={`${signal.client.id}-${index}`}><td>{signal.client.businessName}</td><td>{signal.label}</td><td>{signal.evidence}</td><td><span className={`status-tag status-${signal.severity.toLowerCase()}`}>{signal.severity}</span></td></tr>)}</tbody></table>{!signals.length && <Empty>No current CRM signals need review.</Empty>}</div></section></div>;
}

function ReportsModule({ reports, search, setSearch, reportFilters, setReportFilters, onPrint }) {
  return <div className="module-page-content"><div className="toolbar-row"><input className="search-control" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reports and findings…" /><select className="filter-control" value={reportFilters.type} onChange={(event) => setReportFilters((current) => ({ ...current, type: event.target.value }))}><option value="">All types</option><option>Baseline</option><option>Weekly Review</option><option>Website Audit</option><option>SEO Audit</option><option>Other</option></select><select className="filter-control" value={reportFilters.status} onChange={(event) => setReportFilters((current) => ({ ...current, status: event.target.value }))}><option value="">All statuses</option><option>Draft</option><option>Reviewed</option></select></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Report</th><th>Business</th><th>Type</th><th>Findings</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>{reports.map((report) => <tr key={report.id}><td><strong>{report.title}</strong><small>{report.summary || "No summary"}</small>{(report.summary || report.accountBrief || report.meetingPlan || report.findings?.length || report.measuredData) && <details className="report-library-details"><summary>Summary, metrics, and findings</summary>{report.summary && <p>{report.summary}</p>}{report.accountBrief && <p><strong>Account brief:</strong> {report.accountBrief}</p>}{report.meetingPlan && <p><strong>Meeting plan:</strong> {report.meetingPlan}</p>}{report.measuredData && <dl className="details-grid">{[["Performance", report.measuredData.performance], ["SEO", report.measuredData.seo], ["Accessibility", report.measuredData.accessibility]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{Number.isFinite(value) ? `${value}/100` : "—"}</dd></div>)}</dl>}{(report.findings || []).map((finding, index) => <div key={`${report.id}-${index}`}><strong>{finding.title}</strong><span>{finding.severity || "Medium"} · {finding.evidence || ""}{finding.recommendation ? ` · Next step: ${finding.recommendation}` : ""}</span></div>)}</details>}</td><td>{report.businessName || report.clientName || "External business"}</td><td>{report.type || "Review"}</td><td>{report.findings?.length || 0}</td><td>{report.status || "Draft"}</td><td>{dateLabel(report.createdAt)}</td><td><button className="secondary-action" onClick={() => onPrint(report)}>Print</button></td></tr>)}</tbody></table>{!reports.length && <Empty>No reports match your filters.</Empty>}</div></div>;
}

function ExternalResearchModule({ requests, draft, setDraft, onSubmit, onSearch, onAudit, onEditResults, busy }) {
  return <div className="module-page-content"><form className="inline-create-form" onSubmit={onSubmit}><label className="form-field"><span>Business type</span><input value={draft.businessType} onChange={(event) => setDraft((current) => ({ ...current, businessType: event.target.value }))} required /></label><label className="form-field"><span>Location</span><input value={draft.location} onChange={(event) => setDraft((current) => ({ ...current, location: event.target.value }))} required /></label><label className="form-field"><span>Search terms</span><input value={draft.searchTerms} onChange={(event) => setDraft((current) => ({ ...current, searchTerms: event.target.value }))} required /></label><label className="form-field"><span>Count</span><input type="number" min="1" max="50" value={draft.requestedCount} onChange={(event) => setDraft((current) => ({ ...current, requestedCount: event.target.value }))} /></label><label className="form-field"><span>Purpose</span><input value={draft.purpose} onChange={(event) => setDraft((current) => ({ ...current, purpose: event.target.value }))} /></label><button className="primary-action" disabled={busy}>Save request</button></form><div className="table-scroll"><table className="data-table"><thead><tr><th>Business type</th><th>Location</th><th>Search terms</th><th>Results</th><th>Status</th><th>Actions</th></tr></thead><tbody>{requests.map((request) => <tr key={request.id}><td>{request.businessType}</td><td>{request.location}</td><td>{request.searchTerms}<small>{request.purpose || ""}</small></td><td>{(request.results || []).length}{request.results?.length > 0 && <details className="report-library-details"><summary>View results</summary>{request.results.map((result) => <div key={result.resultId}><strong>{result.name}</strong><span>{[result.website, result.location, result.sourceUrl, result.rating ? `${result.rating}★ (${result.reviewCount || 0})` : ""].filter(Boolean).join(" · ")}</span>{result.auditReportId ? <a href="/reports">Saved audit · Open reports ↗</a> : <button className="secondary-action" disabled={busy} onClick={() => onAudit(request.id, result.resultId)}>Run audit</button>}</div>)}</details>}</td><td><span className="status-tag">{request.status || "Queued"}</span></td><td><div className="row-actions"><button className="primary-action" disabled={busy || request.status === "Searching"} onClick={() => onSearch(request.id)}>{request.results?.length ? "Refresh search" : "Search businesses"}</button><button type="button" className="secondary-action" onClick={() => onEditResults(request)}>{request.results?.length ? "Edit results" : "Add results"}</button></div></td></tr>)}</tbody></table>{!requests.length && <Empty>No external searches yet.</Empty>}</div></div>;
}

function ExternalResultsEditor({ request, value, onChange, onSave, onClose, busy, message }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><section className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="external-results-title"><header><div><span className="eyebrow">GOOGLE SEARCH GROUNDING</span><h2 id="external-results-title">{request.results?.length ? "Edit search results" : "Add search results"}</h2><p>{request.businessType} · {request.location}</p></div><button type="button" className="close-control" onClick={onClose} disabled={busy} aria-label="Close">×</button></header><label className="form-field"><span>One business per line: Name | Website | Location | Source URL</span><textarea rows="9" value={value} onChange={(event) => onChange(event.target.value)} /></label><p className="empty-description">Manually supplied results keep their existing audit links when the business name, website, and location match.</p>{message && <div className="form-feedback" role="alert">{message}</div>}<footer><button type="button" className="secondary-action" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="primary-action" onClick={onSave} disabled={busy}>{busy ? "Saving…" : "Save results"}</button></footer></section></div>;
}

function TasksModule({ tasks, clients, isActionDesk, filters, setFilters, draft, setDraft, onSubmit, onUpdate, busy }) { return <div className="module-page-content"><div className="toolbar-row"><select className="filter-control" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="open">Open</option><option value="">All statuses</option>{taskStatuses.map((status) => <option key={status}>{status}</option>)}</select><select className="filter-control" value={filters.priority} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value }))}><option value="">All priorities</option><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select></div>{!isActionDesk && <form className="inline-create-form" onSubmit={onSubmit}><select className="filter-control" value={draft.clientId} onChange={(event) => setDraft((current) => ({ ...current, clientId: event.target.value }))} required><option value="">Choose client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.businessName}</option>)}</select><input className="search-control" value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Task title" required /><select className="filter-control" value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value }))}><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select><input type="date" className="filter-control" value={draft.dueDate} onChange={(event) => setDraft((current) => ({ ...current, dueDate: event.target.value }))} /><button className="primary-action" disabled={busy}>Add task</button></form>}<div className="table-scroll"><table className="data-table"><thead><tr><th>{isActionDesk ? "Recommended action" : "Task"}</th><th>Client</th><th>Owner</th><th>Priority</th><th>Due</th><th>Status</th></tr></thead><tbody>{tasks.map((task) => <tr key={task.id}><td><strong>{task.sourceRecommendation || task.title}</strong><small>{task.sourceFindingTitle || task.sourceReportTitle || ""}</small></td><td>{clients.find((client) => client.id === task.clientId)?.businessName || task.clientName || "—"}</td><td>{task.assignedName || "Unassigned"}</td><td>{task.priority || "Medium"}</td><td>{dateLabel(task.dueDate)}</td><td><select className="inline-select" value={task.status || "Pending"} onChange={(event) => onUpdate(task.id, { status: event.target.value })}>{taskStatuses.map((status) => <option key={status}>{status}</option>)}</select></td></tr>)}</tbody></table>{!tasks.length && <Empty>No matching tasks.</Empty>}</div></div>; }

function RevenueModule({ revenue }) {
  const [offset, setOffset] = useState(0);
  const target = new Date();
  target.setDate(1);
  target.setMonth(target.getMonth() + offset);
  const month = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}`;
  const rows = revenue.filter((item) => item.closedDate?.slice(0, 7) === month).sort((a, b) => String(b.closedDate || "").localeCompare(String(a.closedDate || "")));
  const total = rows.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
  return <div className="module-page-content"><div className="revenue-month-toolbar"><button className="secondary-action" onClick={() => setOffset((value) => value - 1)}>← Previous month</button><strong>{target.toLocaleDateString("en-US", { month: "long", year: "numeric" })}{offset === 0 ? " · Current" : ""}</strong><button className="secondary-action" disabled={offset >= 0} onClick={() => setOffset((value) => Math.min(0, value + 1))}>Next month →</button></div><div className="metric-grid"><Metric label="Team revenue" value={money(total)} detail={`${rows.length} deals closed`} /></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Business</th><th>Dialer</th><th>Closer</th><th>Closed</th><th>Value</th></tr></thead><tbody>{rows.map((entry) => <tr key={entry.id}><td>{entry.bizName}</td><td>{entry.dialer || "—"}</td><td>{entry.closer || "—"}</td><td>{dateLabel(entry.closedDate)}</td><td>{money(entry.price)}</td></tr>)}</tbody></table>{!rows.length && <Empty>No closed deals for this month.</Empty>}</div></div>;
}

function SettingsModule({ theme, onTheme }) { const [capacity, setCapacity] = useState(15); const [cadence, setCadence] = useState("weekly"); useEffect(() => { try { const settings = JSON.parse(localStorage.getItem("rpm_investigation_preferences") || "{}"); if (settings.dailyCapacity) setCapacity(settings.dailyCapacity); if (settings.defaultCadence) setCadence(settings.defaultCadence); } catch {} }, []); function save() { localStorage.setItem("rpm_investigation_preferences", JSON.stringify({ dailyCapacity: Number(capacity), defaultCadence: cadence })); } return <div className="module-page-content settings-grid"><section className="workspace-section"><div className="content-heading"><h2>Appearance</h2></div><label className="form-field"><span>Theme</span><select className="filter-control" value={theme} onChange={(event) => onTheme(event.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></label></section><section className="workspace-section"><div className="content-heading"><h2>Investigation schedule</h2></div><label className="form-field"><span>Daily client review capacity (10–15)</span><input type="number" min="10" max="15" value={capacity} onChange={(event) => setCapacity(event.target.value)} /></label><label className="form-field"><span>Default cadence</span><select className="filter-control" value={cadence} onChange={(event) => setCadence(event.target.value)}><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label><button className="primary-action" onClick={save}>Save preferences</button></section></div>; }

function TeamModule({ team, isAdmin }) { if (!isAdmin) return <div className="module-page-content"><Empty>Team management is restricted to administrators.</Empty></div>; return <div className="module-page-content"><div className="table-scroll"><table className="data-table"><thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Roles</th></tr></thead><tbody>{team.map((member) => <tr key={member.uid}><td>{member.name || "—"}</td><td>{member.email}</td><td>{member.approved ? "Approved" : "Pending"}</td><td>{(member.roles || []).join(", ") || "No roles"}</td></tr>)}</tbody></table></div></div>; }
function ReportDraftForm({ client, draft, setDraft, onSubmit, busy }) { return <form className="inline-create-form" onSubmit={onSubmit}><h2>New report for {client.businessName}</h2>{[["title", "Report title"], ["summary", "Summary"], ["finding", "Finding"], ["evidence", "Evidence"], ["recommendation", "Recommendation"]].map(([key, label]) => <label className="form-field" key={key}><span>{label}</span><input value={draft[key]} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))} required={key === "title" || key === "finding" || key === "evidence"} /></label>)}<button className="primary-action" disabled={busy}>Save draft</button></form>; }
function Empty({ children }) { return <div className="empty-panel"><strong>{children}</strong></div>; }
