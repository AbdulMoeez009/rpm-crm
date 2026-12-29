"use client";

import Link from "next/link";
import { useEffect, useMemo } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCrmData } from "@/hooks/use-crm-data";
import WorkspaceTools from "@/components/workspace-tools";

const pipelineStages = ["New Lead", "Contacted", "Follow-Up", "Interested", "Closed Won", "Closed Lost"];
const navigation = [
  { href: "/dashboard", label: "Overview", short: "01" },
  { href: "/leads", label: "Leads", short: "02" },
  { href: "/pipeline", label: "Pipeline", short: "03" },
  { href: "/follow-ups", label: "Follow-ups", short: "04" },
  { href: "/clients", label: "Clients", short: "05" },
  { href: "/company-brain", label: "Company Brain", short: "06" },
  { href: "/radar", label: "Intelligence Radar", short: "07" },
  { href: "/reports", label: "Reports", short: "08" },
  { href: "/external-research", label: "External Research", short: "09" },
  { href: "/actions", label: "Action Desk", short: "10" },
  { href: "/tasks", label: "Tasks", short: "11" },
  { href: "/team", label: "Team", short: "12" },
  { href: "/revenue", label: "Revenue", short: "13" },
  { href: "/settings", label: "Settings", short: "14" },
];

function dateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function money(value) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number(value) || 0);
}

export default function DashboardShell() {
  const { user, profile, logout } = useAuth();
  const { leads, clients, revenue, tasks, error: syncError, isAdmin } = useCrmData();
  const roles = Array.isArray(profile?.roles) && profile.roles.length ? profile.roles : profile?.role === "admin" ? ["admin"] : [];

  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem("lf_theme") || "light";
  }, []);

  const stats = useMemo(() => {
    const activeLeads = leads.filter((lead) => !lead.archivedAt);
    const today = dateKey();
    const dueFollowups = activeLeads.filter((lead) => lead.followupDate && lead.followupDate <= today && !["Closed Won", "Closed Lost"].includes(lead.stage));
    const monthKey = today.slice(0, 7);
    const monthRevenue = revenue.filter((item) => item.closedDate?.slice(0, 7) === monthKey);
    const overdueTasks = tasks.filter((task) => task.dueDate && task.dueDate < today && !["Completed", "Cancelled"].includes(task.status));
    return {
      activeLeads: activeLeads.length,
      hotLeads: activeLeads.filter((lead) => lead.status === "Hot").length,
      activeClients: clients.filter((client) => client.status !== "Churned").length,
      followups: dueFollowups.length,
      revenue: monthRevenue.reduce((total, item) => total + (Number(item.price) || 0), 0),
      overdueTasks: overdueTasks.length,
      dueFollowups,
      monthDeals: monthRevenue.length,
    };
  }, [leads, clients, revenue, tasks]);

  return (
    <div className="crm-layout">
      <aside className="crm-sidebar">
        <Link className="brand-mark" href="/dashboard">RPM<span>NEXUS</span></Link>
        <p className="sidebar-caption">WORKSPACE</p>
        <nav className="crm-nav" aria-label="CRM modules">
          {navigation.filter((item) => item.href !== "/team" || isAdmin).map((item, index) => <Link className={index === 0 ? "crm-nav-link active" : "crm-nav-link"} href={item.href} key={item.href}><span>{item.short}</span>{item.label}</Link>)}
        </nav>
        <div className="sidebar-bottom"><span className="account-initial">{(profile?.name || user?.email || "U").slice(0, 1).toUpperCase()}</span><div><strong>{profile?.name || user?.email}</strong><small>{isAdmin ? "Administrator" : roles.join(", ") || "Team member"}</small></div><button type="button" className="logout-button" onClick={logout} aria-label="Sign out">↗</button></div>
      </aside>
      <main className="crm-main">
        <header className="crm-topbar"><div><p className="eyebrow">MONDAY · CLIENT OPERATIONS</p><h1>Workspace overview</h1></div><div className="topbar-actions"><WorkspaceTools user={user} isAdmin={isAdmin} searchData={{ leads, clients, tasks }} /><span className="live-indicator"><i /> LIVE</span><button type="button" className="user-chip" onClick={logout}>{profile?.name || user?.email}<small>Sign out</small></button></div></header>
        {syncError && <div className="sync-warning" role="status">{syncError}</div>}
        <section className="dashboard-intro"><div><span className="eyebrow">YOUR BUSINESS, CONNECTED</span><h2>Good to see you, {(profile?.name || "there").split(/\s+/)[0]}.</h2><p>Here is what needs attention across the accounts and pipeline you can access.</p></div><span className="intro-date">{new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(new Date())}</span></section>
        <section className="metric-grid" aria-label="Workspace metrics">
          <Metric label="Active pipeline" value={stats.activeLeads} detail={`${stats.hotLeads} hot leads`} tone="teal" />
          <Metric label="Active clients" value={stats.activeClients} detail="Current accounts" tone="lime" />
          <Metric label="Revenue this month" value={money(stats.revenue)} detail={`${stats.monthDeals} deals closed`} tone="coral" />
          <Metric label="Needs attention" value={stats.followups + stats.overdueTasks} detail={`${stats.followups} follow-ups · ${stats.overdueTasks} overdue tasks`} tone="gold" />
        </section>
        <section className="dashboard-columns">
          <div className="workspace-section">
            <div className="content-heading"><div><span className="eyebrow">NEXT UP</span><h2>Follow-ups to review</h2></div><Link href="/follow-ups">View queue ↗</Link></div>
            {stats.dueFollowups.length ? <div className="followup-list">{stats.dueFollowups.slice(0, 6).map((lead) => <div className="followup-row" key={lead.id}><div><strong>{lead.bizName || lead.ownerName || "Unnamed lead"}</strong><small>{lead.stage || "New Lead"} · {lead.dialer || "Unassigned"}</small></div><time>{lead.followupDate}</time></div>)}</div> : <div className="empty-panel"><strong>Nothing due right now</strong><span>Scheduled lead follow-ups will appear here.</span></div>}
          </div>
          <div className="workspace-section pipeline-section">
            <div className="content-heading"><div><span className="eyebrow">SALES FLOW</span><h2>Pipeline stages</h2></div><Link href="/pipeline">Open board ↗</Link></div>
            <div className="stage-list">{pipelineStages.map((stage, index) => <div className="stage-row" key={stage}><span className={`stage-mark stage-${index}`} /><span>{stage}</span><strong>{leads.filter((lead) => !lead.archivedAt && lead.stage === stage).length}</strong></div>)}</div>
          </div>
        </section>
        <footer className="dashboard-footer"><span>RPM NEXUS · CONNECTED OPERATIONS</span><span>Human judgment stays in the loop.</span></footer>
      </main>
    </div>
  );
}

function Metric({ label, value, detail, tone }) {
  return <article className={`metric-card tone-${tone}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
}
