import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export async function syncWonLeadToClientAndRevenue(db, leadId, lead, user) {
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
