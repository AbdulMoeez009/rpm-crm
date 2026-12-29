"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signOut, signInWithEmailAndPassword } from "firebase/auth";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { getFirebaseClient } from "@/lib/firebase-client";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState({ user: null, profile: null, loading: true, pendingEmail: "", error: "" });
  const [firebaseError, setFirebaseError] = useState("");
  const suppressAuthHandler = useRef(false);

  useEffect(() => {
    let stopProfile = null;
    let stopAuth = () => {};
    let mounted = true;
    let auth;
    let db;
    try {
      ({ auth, db } = getFirebaseClient());
      stopAuth = onAuthStateChanged(auth, (user) => {
        if (suppressAuthHandler.current) return;
        if (stopProfile) {
          stopProfile();
          stopProfile = null;
        }
        if (!user) {
          if (mounted) setSession((current) => ({ ...current, user: null, profile: null, loading: false, error: "" }));
          return;
        }
        stopProfile = onSnapshot(doc(db, "users", user.uid), async (snapshot) => {
          const profile = snapshot.exists() ? snapshot.data() : null;
          if (!profile || profile.approved !== true) {
            if (mounted) setSession({ user: null, profile: null, loading: false, pendingEmail: user.email || "", error: "" });
            await signOut(auth).catch(() => {});
            return;
          }
          if (mounted) setSession({ user, profile, loading: false, pendingEmail: "", error: "" });
        }, (error) => {
          if (mounted) setSession((current) => ({ ...current, loading: false, error: error.message || "Profile sync failed." }));
        });
      }, (error) => {
        if (mounted) {
          setFirebaseError(error.message || "Firebase authentication could not initialize.");
          setSession((current) => ({ ...current, loading: false }));
        }
      });
    } catch (error) {
      setFirebaseError(error.message || "Firebase client configuration is missing.");
      setSession((current) => ({ ...current, loading: false }));
    }
    return () => {
      mounted = false;
      if (stopProfile) stopProfile();
      stopAuth();
    };
  }, []);

  async function login(email, password) {
    try {
      const { auth } = getFirebaseClient();
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setSession((current) => ({ ...current, error: "" }));
    } catch (error) {
      setSession((current) => ({ ...current, error: friendlyAuthError(error) }));
      throw error;
    }
  }

  async function signup(name, email, password) {
    const { auth, db } = getFirebaseClient();
    let createdUser = null;
    suppressAuthHandler.current = true;
    try {
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      createdUser = credential.user;
      await setDoc(doc(db, "users", credential.user.uid), {
        name: name.trim(),
        email: email.trim(),
        roles: [],
        approved: false,
        createdAt: new Date().toISOString(),
      });
      await signOut(auth);
      setSession({ user: null, profile: null, loading: false, pendingEmail: email.trim(), error: "" });
    } catch (error) {
      if (createdUser) await signOut(auth).catch(() => {});
      setSession((current) => ({ ...current, error: friendlyAuthError(error) }));
      throw error;
    } finally {
      suppressAuthHandler.current = false;
    }
  }

  async function resetPassword(email) {
    const { auth } = getFirebaseClient();
    await sendPasswordResetEmail(auth, email.trim());
  }

  async function logout() {
    const { auth } = getFirebaseClient();
    await signOut(auth);
  }

  const value = useMemo(() => ({ ...session, firebaseError, login, signup, resetPassword, logout }), [session, firebaseError]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}

function friendlyAuthError(error) {
  const messages = {
    "auth/invalid-email": "Enter a valid email address.",
    "auth/user-not-found": "No account was found for this email.",
    "auth/wrong-password": "The password is incorrect.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/email-already-in-use": "An account already uses this email.",
    "auth/weak-password": "Choose a password with at least six characters.",
    "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
  };
  return messages[error?.code] || error?.message || "Authentication failed.";
}
