"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";

export default function LoginScreen() {
  const { login, signup, resetPassword, error, firebaseError } = useAuth();
  const [view, setView] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setFeedback("");
    setBusy(true);
    try {
      if (view === "signup") {
        if (password.length < 6) throw new Error("Password must contain at least six characters.");
        if (password !== confirmPassword) throw new Error("Passwords do not match.");
        await signup(name, email, password);
      } else if (view === "reset") {
        await resetPassword(email);
        setFeedback("Password reset link sent. Check your inbox.");
      } else {
        await login(email, password);
      }
    } catch (submitError) {
      setFeedback(submitError.message || "Request could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  function switchView(nextView) {
    setView(nextView);
    setFeedback("");
    setPassword("");
    setConfirmPassword("");
  }

  return (
    <main className="auth-page">
      <section className="auth-story">
        <p className="eyebrow">RPM NEXUS · AGENCY INTELLIGENCE</p>
        <div className="auth-story-mark">R<span /></div>
        <h1>Better context.<br /><em>Sharper decisions.</em></h1>
        <p>Client relationships, investigation evidence, and next actions in one focused workspace.</p>
        <div className="auth-story-footer"><span>PRIVATE WORKSPACE</span><span>HUMAN-LED, EVIDENCE-FIRST</span></div>
      </section>
      <section className="auth-panel-wrap">
        <form className="auth-panel" onSubmit={submit}>
          <div className="auth-panel-heading">
            <div className="brand-mark">RPM<span>NEXUS</span></div>
            <p className="eyebrow">{view === "signup" ? "REQUEST ACCESS" : view === "reset" ? "ACCOUNT RECOVERY" : "WELCOME BACK"}</p>
            <h2>{view === "signup" ? "Create your account" : view === "reset" ? "Reset your password" : "Sign in to your workspace"}</h2>
          </div>
          {view === "signup" && <label className="form-field"><span>Full name</span><input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required /></label>}
          <label className="form-field"><span>Email address</span><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          {view !== "reset" && <label className="form-field"><span>Password</span><div className="password-control"><input type={showPassword ? "text" : "password"} autoComplete={view === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={6} /><button type="button" className="text-control" aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>{showPassword ? "Hide" : "Show"}</button></div></label>}
          {view === "signup" && <label className="form-field"><span>Confirm password</span><input type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={6} /></label>}
          {view === "login" && <button type="button" className="text-control forgot-link" onClick={() => switchView("reset")}>Forgot password?</button>}
          {(feedback || error || firebaseError) && <div className="form-feedback" role="alert">{feedback || error || firebaseError}</div>}
          <button className="submit-button" type="submit" disabled={busy}>{busy ? "Please wait…" : view === "signup" ? "Request account" : view === "reset" ? "Send reset link" : "Sign in"}</button>
          <div className="auth-switch">
            {view === "signup" ? <>Already approved? <button type="button" className="text-control" onClick={() => switchView("login")}>Sign in</button></> : view === "reset" ? <button type="button" className="text-control" onClick={() => switchView("login")}>Back to sign in</button> : <>Need an account? <button type="button" className="text-control" onClick={() => switchView("signup")}>Request access</button></>}
          </div>
          {view === "signup" && <p className="approval-note">New accounts require administrator approval before accessing client data.</p>}
        </form>
      </section>
    </main>
  );
}
