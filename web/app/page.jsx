"use client";

import { useAuth } from "@/components/auth-provider";
import DashboardShell from "@/components/dashboard-shell";
import LoginScreen from "@/components/login-screen";

export default function HomePage() {
  const { user, loading, pendingEmail, firebaseError } = useAuth();
  if (loading) return <main className="session-loading"><span className="loading-pulse" /><p>Opening your workspace…</p></main>;
  if (pendingEmail) return <main className="pending-screen"><div className="brand-mark">RPM<span>NEXUS</span></div><p className="eyebrow">ACCOUNT CREATED</p><h1>Access is pending approval.</h1><p>Your request is saved for <strong>{pendingEmail}</strong>. An administrator must approve your account before you can enter the workspace.</p><a href="/" className="pending-link">Back to sign in</a></main>;
  if (!user) return <LoginScreen />;
  return <DashboardShell />;
}
