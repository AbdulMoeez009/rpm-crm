export const leadImportFields = [
  ["bizName", "Business Name"], ["ownerName", "Owner Name"], ["dialer", "Dialer Name"],
  ["phone1", "Phone (Primary)"], ["phone2", "Phone (Secondary)"],
  ["email1", "Email (Primary)"], ["email2", "Email (Secondary)"],
  ["industry", "Industry"], ["city", "City"], ["price", "Price"], ["services", "Services"],
  ["yelp", "Yelp URL"], ["gmb", "GMB URL"], ["website", "Website URL"],
  ["status", "Lead Status"], ["stage", "Pipeline Stage"],
  ["followupDate", "Next Follow-Up Date"], ["lastContact", "Last Contact Date"],
];

const aliases = {
  bizName: ["businessname", "business", "company", "companyname"],
  ownerName: ["ownername", "owner", "contactname"],
  dialer: ["dialername", "dialer"],
  phone1: ["phoneprimary", "primaryphone", "phone", "phone1"],
  phone2: ["phonesecondary", "secondaryphone", "phone2"],
  email1: ["emailprimary", "primaryemail", "email", "email1"],
  email2: ["emailsecondary", "secondaryemail", "email2"],
  industry: ["industry"],
  city: ["city"],
  price: ["price", "value"],
  services: ["services", "service"],
  yelp: ["yelpurl", "yelp"],
  gmb: ["gmburl", "gmb", "googlebusinessprofile"],
  website: ["websiteurl", "website", "url"],
  status: ["leadstatus", "status"],
  stage: ["pipelinestage", "stage"],
  followupDate: ["nextfollowupdate", "followupdate"],
  lastContact: ["lastcontactdate", "lastcontact"],
};

const validStatuses = ["Cold", "Warm", "Hot"];
const validStages = ["New Lead", "Contacted", "Follow-Up", "Interested", "Closed Won", "Closed Lost"];
const normalizeHeader = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const normalizePhone = (value) => String(value || "").replace(/\D/g, "");
const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

export function parseLeadCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = String(text).replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted && character === '"' && source[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }

  row.push(cell.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  if (quoted) throw new Error("CSV contains an unclosed quoted value.");
  if (rows.length < 2) throw new Error("CSV needs a header and at least one data row.");
  if (rows.length > 301) throw new Error("Import up to 300 leads at a time.");
  return { headers: rows[0], rows: rows.slice(1) };
}

export function guessLeadImportMapping(headers) {
  return Object.fromEntries(leadImportFields.map(([key, label]) => {
    const found = headers.findIndex((header) => aliases[key]?.includes(normalizeHeader(header)) || normalizeHeader(header) === normalizeHeader(label));
    return [key, found < 0 ? "" : String(found)];
  }));
}

function possibleDuplicate(candidate, lead) {
  if (lead.archivedAt) return false;
  const candidatePhones = [candidate.phone1, candidate.phone2].map(normalizePhone).filter((value) => value.length >= 7);
  const candidateEmails = [candidate.email1, candidate.email2].map(normalizeEmail).filter(Boolean);
  const leadPhones = [lead.phone1, lead.phone2].map(normalizePhone).filter(Boolean);
  const leadEmails = [lead.email1, lead.email2].map(normalizeEmail).filter(Boolean);
  return candidatePhones.some((value) => leadPhones.includes(value)) || candidateEmails.some((value) => leadEmails.includes(value));
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function mapAndValidateLeadRows(headers, rows, mapping, existingLeads) {
  const mapped = rows.map((cells, index) => {
    const lead = {};
    leadImportFields.forEach(([key]) => {
      const column = mapping[key];
      if (column !== "") lead[key] = cells[Number(column)] || "";
    });
    const issues = [];
    if (!lead.bizName?.trim()) issues.push("Business name missing");
    if (!lead.dialer?.trim()) issues.push("Dialer name missing");
    if (normalizePhone(lead.phone1).length < 7) issues.push("Primary phone invalid");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email1 || "")) issues.push("Primary email invalid");
    if (lead.status && !validStatuses.includes(lead.status)) issues.push("Unknown status");
    if (lead.stage && !validStages.includes(lead.stage)) issues.push("Unknown stage");
    if (lead.price && !Number.isFinite(Number(lead.price))) issues.push("Price must be numeric");
    [["followupDate", "Follow-up"], ["lastContact", "Last contact"]].forEach(([field, label]) => {
      if (lead[field] && !validDate(lead[field])) issues.push(`${label} date must be a real date in YYYY-MM-DD format`);
    });
    const duplicate = existingLeads.find((item) => possibleDuplicate(lead, item));
    if (duplicate) issues.push(`Possible duplicate: ${duplicate.bizName || duplicate.phone1}`);
    return { index, lead, issues, duplicate: Boolean(duplicate) };
  });

  mapped.forEach((record, index) => {
    if (record.duplicate) return;
    const duplicateIndex = mapped.slice(0, index).findIndex(({ lead }) => possibleDuplicate(record.lead, lead));
    if (duplicateIndex >= 0) {
      record.duplicate = true;
      record.issues.push(`Duplicate in CSV row ${duplicateIndex + 2}`);
    }
  });
  return mapped;
}
