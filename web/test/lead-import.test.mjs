import test from "node:test";
import assert from "node:assert/strict";
import { guessLeadImportMapping, mapAndValidateLeadRows, parseLeadCsv } from "../lib/lead-import.mjs";

test("parses quoted CSV fields and escaped quotes", () => {
  const parsed = parseLeadCsv('\uFEFF"Business Name",Email,Notes\r\n"Joe ""The Pro"" Plumbing",joe@example.com,"one, two"\r\n');
  assert.deepEqual(parsed.headers, ["Business Name", "Email", "Notes"]);
  assert.deepEqual(parsed.rows[0], ['Joe "The Pro" Plumbing', "joe@example.com", "one, two"]);
});

test("rejects malformed, oversized, and data-free CSV input", () => {
  assert.throws(() => parseLeadCsv('Business Name,Email\n"unfinished,joe@example.com'), /unclosed quoted/);
  assert.throws(() => parseLeadCsv("Business Name,Email\n"), /header and at least one data row/);
  const rows = Array.from({ length: 301 }, (_, index) => `Business ${index},Joe${index}@example.com`).join("\n");
  assert.throws(() => parseLeadCsv(`Business Name,Email\n${rows}`), /up to 300 leads/);
});

test("maps fields and flags duplicate phones within an import batch", () => {
  const headers = ["Business Name", "Dialer Name", "Phone", "Email", "Lead Status", "Pipeline Stage"];
  const mapping = guessLeadImportMapping(headers);
  const results = mapAndValidateLeadRows(headers, [
    ["First Shop", "A", "555-123-4567", "a@example.com", "Warm", "Contacted"],
    ["Second Shop", "B", "5551234567", "b@example.com", "Cold", "New Lead"],
  ], mapping, []);
  assert.equal(results[0].issues.length, 0);
  assert.match(results[1].issues.join(" "), /Duplicate in CSV row 2/);
});

test("flags duplicate existing lead data and invalid status/date values", () => {
  const headers = ["Business Name", "Dialer Name", "Phone", "Email", "Lead Status", "Next Follow-Up Date"];
  const mapping = guessLeadImportMapping(headers);
  const results = mapAndValidateLeadRows(headers, [
    ["New Shop", "A", "555-123-4567", "new@example.com", "Maybe", "2025-02-30"],
  ], mapping, [{ bizName: "Existing Shop", phone1: "(555) 123-4567" }]);
  assert.match(results[0].issues.join(" "), /Possible duplicate: Existing Shop/);
  assert.match(results[0].issues.join(" "), /Unknown status/);
  assert.match(results[0].issues.join(" "), /real date/);
});
