"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { useRouter } from "next/navigation";
import { getFirebaseClient } from "@/lib/firebase-client";

const commandRoutes = [
  ["/dashboard", "Overview"], ["/leads", "Leads"], ["/pipeline", "Pipeline"], ["/follow-ups", "Follow-ups"],
  ["/clients", "Clients"], ["/company-brain", "Company Brain"], ["/radar", "Intelligence Radar"],
  ["/reports", "Investigation Reports"], ["/external-research", "External Research"],
  ["/actions", "Human Action Desk"], ["/tasks", "Tasks"], ["/revenue", "Revenue"], ["/settings", "Settings"],
];

export default function WorkspaceTools({ user, isAdmin, searchData = {} }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [notificationError, setNotificationError] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteSearch, setPaletteSearch] = useState("");

  useEffect(() => {
    if (!user) return undefined;
    let db;
    try {
      ({ db } = getFirebaseClient());
    } catch (error) {
      setNotificationError(error.message || "Notifications could not be initialized.");
      return undefined;
    }
    return onSnapshot(query(collection(db, "notifications"), where("userId", "==", user.uid)), (snapshot) => {
      setNotifications(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))));
      setNotificationError("");
    }, (error) => setNotificationError(error.message || "Notifications could not be loaded."));
  }, [user]);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setNotificationsOpen(false);
        setPaletteSearch("");
        setPaletteOpen(true);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
        setNotificationsOpen(false);
        setSearch("");
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const matched = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (term.length < 2) return [];
    const result = [];
    (searchData.leads || []).filter((lead) => !lead.archivedAt && [lead.bizName, lead.ownerName, lead.phone1, lead.phone2, lead.email1, lead.email2, lead.industry, lead.city, lead.services, lead.notes, lead.activitySearch].join(" ").toLowerCase().includes(term)).slice(0, 5)
      .forEach((lead) => result.push({ type: "Lead", name: lead.bizName || lead.ownerName || "Unnamed lead", detail: [lead.ownerName, lead.phone1, lead.email1].filter(Boolean).join(" · "), href: `/leads?leadId=${encodeURIComponent(lead.id)}` }));
    (searchData.clients || []).filter((client) => [client.businessName, client.ownerName, client.phone1, client.email1].join(" ").toLowerCase().includes(term)).slice(0, 5)
      .forEach((client) => result.push({ type: "Client", name: client.businessName || "Unnamed client", detail: [client.ownerName, client.phone1].filter(Boolean).join(" · "), href: `/clients?clientId=${encodeURIComponent(client.id)}` }));
    (searchData.tasks || []).filter((task) => String(task.title || "").toLowerCase().includes(term)).slice(0, 5)
      .forEach((task) => result.push({ type: "Task", name: task.title || "Untitled task", detail: task.status || "Pending", href: "/tasks" }));
    return result;
  }, [search, searchData]);

  const commands = useMemo(() => {
    const items = [...commandRoutes.map(([href, label]) => ({ href, label }))];
    if (isAdmin) items.push({ href: "/team", label: "Team" });
    items.push({ href: "/leads?new=1", label: "Add lead" }, { href: "/clients?new=1", label: "Add client" }, { href: "/tasks?new=1", label: "Add task" });
    return items.filter((item) => item.label.toLowerCase().includes(paletteSearch.trim().toLowerCase()));
  }, [isAdmin, paletteSearch]);

  async function markAllRead() {
    const unread = notifications.filter((notification) => !notification.read);
    try {
      const { db } = getFirebaseClient();
      await Promise.all(unread.map((notification) => updateDoc(doc(db, "notifications", notification.id), { read: true })));
    } catch (error) {
      setNotificationError(error.message || "Notifications could not be marked read.");
    }
  }

  async function openNotification(notification) {
    try {
      const { db } = getFirebaseClient();
      if (!notification.read) await updateDoc(doc(db, "notifications", notification.id), { read: true });
    } catch (error) {
      setNotificationError(error.message || "Notification could not be marked read.");
      return;
    }
    setNotificationsOpen(false);
    if (notification.clientId) router.push(`/clients?clientId=${encodeURIComponent(notification.clientId)}`);
    else if (notification.leadId) router.push(`/leads?leadId=${encodeURIComponent(notification.leadId)}`);
    else if (notification.taskId) router.push("/tasks");
  }

  return (
    <div className="workspace-tools">
      <div className="global-search-wrap">
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onFocus={() => setNotificationsOpen(false)} placeholder="Search leads, clients, tasks…" aria-label="Search workspace" />
        {search.trim().length >= 2 && <div className="workspace-search-results" role="listbox">{matched.length ? matched.map((item, index) => <Link href={item.href} key={`${item.type}-${index}`} onClick={() => setSearch("")}><small>{item.type}</small><strong>{item.name}</strong><span>{item.detail || "Open record"}</span></Link>) : <p>No matches found.</p>}</div>}
      </div>
      <button type="button" className="notification-trigger" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={() => { setNotificationsOpen((open) => !open); setSearch(""); }}><span aria-hidden="true">🔔</span>{notifications.some((item) => !item.read) && <i>{Math.min(9, notifications.filter((item) => !item.read).length)}{notifications.filter((item) => !item.read).length > 9 ? "+" : ""}</i>}</button>
      <button type="button" className="palette-trigger" onClick={() => { setPaletteSearch(""); setPaletteOpen(true); }}>⌘K</button>
      {notificationsOpen && <section className="notification-panel" aria-label="Notifications"><header><strong>Notifications</strong><button type="button" onClick={markAllRead}>Mark all read</button></header>{notificationError && <p className="notification-error" role="alert">{notificationError}</p>}{notifications.length ? notifications.slice(0, 30).map((notification) => <button type="button" key={notification.id} className={notification.read ? "notification-row" : "notification-row unread"} onClick={() => openNotification(notification)}><strong>{notification.message || "Workspace update"}</strong><small>{notification.createdAt ? new Date(notification.createdAt).toLocaleString() : ""}</small></button>) : <p className="notification-empty">No notifications yet. Assignments and reminders will appear here.</p>}</section>}
      {paletteOpen && <div className="modal-backdrop command-palette-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}><section className="command-palette-panel" role="dialog" aria-modal="true" aria-label="Command palette"><input autoFocus type="search" value={paletteSearch} onChange={(event) => setPaletteSearch(event.target.value)} placeholder="Search pages and actions…" aria-label="Search commands" />{commands.length ? commands.map((command) => <button type="button" key={`${command.href}-${command.label}`} onClick={() => { setPaletteOpen(false); router.push(command.href); }}>{command.label}<span>→</span></button>) : <p>No matching commands.</p>}</section></div>}
    </div>
  );
}
