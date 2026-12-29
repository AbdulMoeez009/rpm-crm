"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { getFirebaseClient } from "@/lib/firebase-client";
import { useAuth } from "@/components/auth-provider";

function listenMerged(refs, setter, onError, sortField) {
  const sources = refs.map(() => ({}));
  const unsubscribers = refs.map((reference, index) => onSnapshot(reference, (snapshot) => {
    sources[index] = Object.fromEntries(snapshot.docs.map((item) => [item.id, { id: item.id, ...item.data() }]));
    const records = Object.values(Object.assign({}, ...sources));
    if (sortField) records.sort((a, b) => String(b[sortField] || "").localeCompare(String(a[sortField] || "")));
    setter(records);
  }, onError));
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

export function useCrmData() {
  const { user, profile } = useAuth();
  const [leads, setLeads] = useState([]);
  const [clients, setClients] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [revenue, setRevenue] = useState([]);
  const [error, setError] = useState("");
  const roles = Array.isArray(profile?.roles) && profile.roles.length ? profile.roles : profile?.role === "admin" ? ["admin"] : [];
  const isAdmin = roles.includes("admin");

  useEffect(() => {
    if (!user) {
      setLeads([]);
      setClients([]);
      setTasks([]);
      setRevenue([]);
      return undefined;
    }
    let db;
    try {
      ({ db } = getFirebaseClient());
    } catch (configurationError) {
      setError(configurationError.message);
      return undefined;
    }
    setError("");
    const stops = [];
    const reportError = (syncError) => {
      console.error("CRM listener failed", syncError);
      setError("Some workspace data could not sync. Check your connection or access.");
    };
    const leadCollection = collection(db, "leads");
    const clientCollection = collection(db, "clients");
    const taskCollection = collection(db, "tasks");

    if (isAdmin) {
      stops.push(onSnapshot(query(leadCollection, orderBy("dateAdded", "desc")), (snapshot) => setLeads(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), reportError));
      stops.push(onSnapshot(query(clientCollection, orderBy("businessName")), (snapshot) => setClients(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), reportError));
      stops.push(onSnapshot(taskCollection, (snapshot) => setTasks(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), reportError));
    } else {
      stops.push(listenMerged([
        query(leadCollection, where("ownerUid", "==", user.uid)),
        query(leadCollection, where("closerUid", "==", user.uid)),
      ], setLeads, reportError, "dateAdded"));
      stops.push(listenMerged([
        query(clientCollection, where("ownerUid", "==", user.uid)),
        query(clientCollection, where("closerUid", "==", user.uid)),
        query(clientCollection, where("supportUid", "==", user.uid)),
      ], setClients, reportError, "businessName"));
      stops.push(listenMerged([
        query(taskCollection, where("assignedUid", "==", user.uid)),
        query(taskCollection, where("createdBy", "==", user.uid)),
      ], setTasks, reportError));
    }
    stops.push(onSnapshot(collection(db, "revenue"), (snapshot) => setRevenue(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), reportError));
    return () => stops.forEach((stop) => stop());
  }, [user, isAdmin]);

  return useMemo(() => ({ leads, clients, tasks, revenue, error, isAdmin }), [leads, clients, tasks, revenue, error, isAdmin]);
}
