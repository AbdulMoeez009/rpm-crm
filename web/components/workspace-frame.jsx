"use client";

import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import WorkspaceTools from "@/components/workspace-tools";

const links = [
  ["/dashboard", "Overview", "01"],
  ["/leads", "Leads", "02"],
  ["/pipeline", "Pipeline", "03"],
  ["/follow-ups", "Follow-ups", "04"],
  ["/clients", "Clients", "05"],
  ["/company-brain", "Company Brain", "06"],
  ["/radar", "Intelligence Radar", "07"],
  ["/reports", "Investigation Reports", "08"],
  ["/external-research", "External Research", "09"],
  ["/actions", "Human Action Desk", "10"],
  ["/tasks", "Tasks", "11"],
  ["/team", "Team", "12"],
  ["/revenue", "Revenue", "13"],
  ["/settings", "Settings", "14"],
];

export default function WorkspaceFrame({ activeHref, title, eyebrow = "RPM NEXUS WORKSPACE", actions, searchData, children }) {
  const { user, profile, logout } = useAuth();
  const displayName = profile?.name || user?.email || "Team member";
  const roles = Array.isArray(profile?.roles) && profile.roles.length ? profile.roles : profile?.role === "admin" ? ["admin"] : [];
  const isAdmin = roles.includes("admin");

  return (
    <div className="crm-layout">
      <aside className="crm-sidebar">
        <Link className="brand-mark" href="/dashboard">RPM<span>NEXUS</span></Link>
        <p className="sidebar-caption">WORKSPACE</p>
        <nav className="crm-nav" aria-label="CRM modules">
          {links.filter(([href]) => href !== "/team" || isAdmin).map(([href, label, index]) => <Link className={activeHref === href ? "crm-nav-link active" : "crm-nav-link"} href={href} key={href}><span>{index}</span>{label}</Link>)}
        </nav>
        <div className="sidebar-bottom"><span className="account-initial">{displayName.slice(0, 1).toUpperCase()}</span><div><strong>{displayName}</strong><small>{isAdmin ? "Administrator" : roles.join(", ") || "Team member"}</small></div><button type="button" className="logout-button" onClick={logout} aria-label="Sign out">↗</button></div>
      </aside>
      <main className="crm-main">
        <header className="crm-topbar"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1></div><div className="topbar-actions"><WorkspaceTools user={user} isAdmin={isAdmin} searchData={searchData} /><span className="live-indicator"><i /> LIVE</span>{actions}<button type="button" className="user-chip" onClick={logout}>{displayName}<small>Sign out</small></button></div></header>
        {children}
        <footer className="dashboard-footer"><span>RPM NEXUS · CONNECTED OPERATIONS</span><span>Human judgment stays in the loop.</span></footer>
      </main>
    </div>
  );
}
