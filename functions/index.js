const { createHash } = require('node:crypto');
const { initializeApp } = require('firebase-admin/app');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { cleanPublicWebsiteUrl } = require('./lib/audit-utils');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { HttpsError, onCall } = require('firebase-functions/v2/https');

initializeApp();
const db = getFirestore();
const placesApiKey = defineSecret('GOOGLE_PLACES_API_KEY');
const pageSpeedApiKey = defineSecret('PAGESPEED_API_KEY');
const geminiApiKey = defineSecret('GEMINI_API_KEY');

const REPORT_TYPES = ['Baseline', 'Weekly Review', 'Website Audit', 'SEO Audit', 'Other'];
const MAX_EXTERNAL_RESULTS = 50;
const DAILY_CALL_LIMITS = { businessSearch: 20, businessAudit: 40 };

function rolesOf(profile) {
  if (Array.isArray(profile.roles) && profile.roles.length) return profile.roles;
  return String(profile.role || '').trim().toLowerCase() === 'admin' ? ['admin'] : [];
}

async function requireApprovedUser(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  const profileSnapshot = await db.collection('users').doc(request.auth.uid).get();
  if (!profileSnapshot.exists || profileSnapshot.data().approved !== true) {
    throw new HttpsError('permission-denied', 'An approved RPM CRM account is required.');
  }
  const profile = profileSnapshot.data();
  return {
    uid: request.auth.uid,
    profile,
    isAdmin: rolesOf(profile).includes('admin'),
  };
}

async function enforceDailyCallLimit(uid, operation) {
  const maximum = DAILY_CALL_LIMITS[operation];
  if (!maximum) return;
  const reference = db.collection('functionUsage').doc(`${uid}_${operation}`);
  const now = Date.now();
  const windowMs = 24 * 60 * 60 * 1000;
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.exists ? snapshot.data() : {};
    const startedAt = Number(data.windowStartedAt) || now;
    const count = now - startedAt >= windowMs ? 0 : Number(data.count) || 0;
    if (count >= maximum) throw new HttpsError('resource-exhausted', 'Daily provider usage limit reached. Try again tomorrow.');
    transaction.set(reference, { windowStartedAt: count ? startedAt : now, count: count + 1, updatedAt: new Date(now).toISOString() });
  });
}

async function fetchJson(url, options = {}, timeoutMs = 18000) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error?.message || `Upstream service returned ${response.status}.`;
    throw new Error(message);
  }
  return body;
}

async function searchPlaces(query, limit, key, pageToken = '') {
  const results = [];
  let token = pageToken;
  while (results.length < limit && results.length < MAX_EXTERNAL_RESULTS) {
    const pageSize = Math.min(20, limit - results.length, MAX_EXTERNAL_RESULTS - results.length);
    const body = { textQuery: query, pageSize };
    if (token) body.pageToken = token;
    const response = await fetchJson('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.websiteUri,places.googleMapsUri,places.businessStatus,places.rating,places.userRatingCount,nextPageToken',
      },
      body: JSON.stringify(body),
    });
    results.push(...(response.places || []));
    token = response.nextPageToken || '';
    if (!token || !(response.places || []).length) break;
  }
  return results.slice(0, limit);
}

async function searchGroundedBusinesses(query, limit, key) {
  const prompt = `Find up to ${limit} real businesses that match this request: ${query}. Use Google Search results as the factual source. Do not invent businesses, websites, locations, ratings, or contact details. Return only JSON with this shape: {"businesses":[{"name":"","website":"","location":"","sourceUrl":""}]}. Use an official business website for website when a search result provides one. Put the cited source page in sourceUrl. If a field cannot be verified, return an empty string. Keep the businesses ordered by relevance.`;
  const response = await fetchJson('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 5000 },
    }),
  }, 45000);
  const candidate = response.candidates?.[0];
  const text = candidate?.content?.parts?.map(part => part.text || '').join('').trim() || '';
  const normalizedText = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed;
  try { parsed = JSON.parse(normalizedText); } catch (error) {
    throw new Error('Grounded business search did not return valid structured results.');
  }
  const citations = (candidate?.groundingMetadata?.groundingChunks || []).map(chunk => ({
    title: String(chunk.web?.title || '').slice(0, 180),
    url: String(chunk.web?.uri || '').slice(0, 1000),
  })).filter(source => source.url);
  const businesses = (Array.isArray(parsed.businesses) ? parsed.businesses : []).slice(0, limit).map((business, index) => {
    const sourceUrl = String(business.sourceUrl || citations[index]?.url || '').slice(0, 1000);
    return {
      name: String(business.name || '').trim().slice(0, 180),
      website: String(business.website || '').trim().slice(0, 1000),
      location: String(business.location || '').trim().slice(0, 240),
      sourceUrl,
      sourceTitle: citations.find(source => source.url === sourceUrl)?.title || '',
    };
  }).filter(business => business.name && business.sourceUrl);
  return {
    businesses: [...new Map(businesses.map(business => [`${business.name.toLowerCase()}|${business.website.toLowerCase()}`, business])).values()],
    citations,
    queries: (candidate?.groundingMetadata?.webSearchQueries || []).map(searchQuery => String(searchQuery).slice(0, 300)),
  };
}

function stableResultId(placeId) {
  return `place_${createHash('sha256').update(placeId).digest('hex').slice(0, 20)}`;
}

function mapPlace(place, previous = {}) {
  const placeId = place.id || previous.placeId || '';
  return {
    ...previous,
    resultId: previous.resultId || stableResultId(placeId || `${place.displayName?.text || ''}|${place.formattedAddress || ''}`),
    placeId,
    name: place.displayName?.text || previous.name || 'Unnamed business',
    website: place.websiteUri || previous.website || '',
    location: place.formattedAddress || previous.location || '',
    sourceUrl: place.googleMapsUri || previous.sourceUrl || '',
    rating: Number.isFinite(place.rating) ? place.rating : (previous.rating ?? null),
    reviewCount: Number.isFinite(place.userRatingCount) ? place.userRatingCount : (previous.reviewCount ?? null),
    businessStatus: place.businessStatus || previous.businessStatus || '',
  };
}

async function canAccessExternalRequest(uid, isAdmin, requestId) {
  const reference = db.collection('externalResearch').doc(requestId);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new HttpsError('not-found', 'External research request was not found.');
  const data = snapshot.data();
  if (!isAdmin && data.createdBy !== uid) throw new HttpsError('permission-denied', 'You cannot access this research request.');
  return { reference, data };
}

async function canAccessClient(uid, isAdmin, clientId) {
  const snapshot = await db.collection('clients').doc(clientId).get();
  if (!snapshot.exists) throw new HttpsError('not-found', 'Client was not found.');
  const client = snapshot.data();
  if (!isAdmin && ![client.ownerUid, client.closerUid, client.supportUid].includes(uid)) {
    throw new HttpsError('permission-denied', 'You cannot investigate this client.');
  }
  return client;
}

exports.searchExternalBusinesses = onCall({ secrets: [geminiApiKey], maxInstances: 4 }, async request => {
  const user = await requireApprovedUser(request);
  const requestId = String(request.data?.requestId || '');
  if (!requestId) throw new HttpsError('invalid-argument', 'A research request ID is required.');
  const { reference, data } = await canAccessExternalRequest(user.uid, user.isAdmin, requestId);
  const businessType = String(data.businessType || '').trim();
  const location = String(data.location || '').trim();
  const searchTerms = String(data.searchTerms || '').trim();
  const requestedCount = Number(data.requestedCount);
  if (!businessType || !location || !searchTerms || !Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > MAX_EXTERNAL_RESULTS) {
    throw new HttpsError('failed-precondition', 'The saved search request is incomplete or invalid.');
  }
  await enforceDailyCallLimit(user.uid, 'businessSearch');

  await reference.update({ status: 'Searching', searchStartedAt: new Date().toISOString(), searchStartedBy: user.uid });
  try {
    const query = `${businessType} ${searchTerms} in ${location}`.slice(0, 400);
    const grounded = await searchGroundedBusinesses(query, requestedCount, geminiApiKey.value());
    const oldResults = Array.isArray(data.results) ? data.results : [];
    const previousByKey = new Map(oldResults.map(result => [`${String(result.name || '').toLowerCase()}|${String(result.website || '').toLowerCase()}`, result]));
    const found = grounded.businesses.map(business => {
      const key = `${business.name.toLowerCase()}|${business.website.toLowerCase()}`;
      const previous = previousByKey.get(key);
      return { ...previous, ...business, resultId: previous?.resultId || `grounded_${createHash('sha256').update(key).digest('hex').slice(0, 20)}` };
    });
    const foundKeys = new Set(found.map(result => `${result.name.toLowerCase()}|${result.website.toLowerCase()}`));
    const preservedManual = oldResults.filter(result => !result.placeId && !foundKeys.has(`${String(result.name || '').toLowerCase()}|${String(result.website || '').toLowerCase()}`));
    const results = [...found, ...preservedManual].slice(0, MAX_EXTERNAL_RESULTS);
    await reference.update({
      results,
      status: results.length ? 'Results Added' : 'No Results',
      searchedAt: new Date().toISOString(),
      searchQuery: query,
      searchQueries: grounded.queries,
      searchSources: grounded.citations,
      searchError: FieldValue.delete(),
    });
    return { count: found.length, status: results.length ? 'Results Added' : 'No Results' };
  } catch (error) {
    logger.error('External business search failed', { requestId, error: error.message });
    await reference.update({ status: 'Search Failed', searchError: 'The search provider could not complete the request.' }).catch(() => {});
    if (error instanceof HttpsError) throw error;
    throw new HttpsError('unavailable', 'Business search is unavailable. Check the provider configuration and try again.');
  }
});

async function getPageSpeedData(website, key) {
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  endpoint.searchParams.set('url', website);
  endpoint.searchParams.set('strategy', 'mobile');
  endpoint.searchParams.append('category', 'PERFORMANCE');
  endpoint.searchParams.append('category', 'SEO');
  endpoint.searchParams.append('category', 'ACCESSIBILITY');
  endpoint.searchParams.set('key', key);
  const response = await fetchJson(endpoint.toString(), {}, 45000);
  const lighthouse = response.lighthouseResult || {};
  const categories = lighthouse.categories || {};
  const audits = lighthouse.audits || {};
  const score = name => Number.isFinite(categories[name]?.score) ? Math.round(categories[name].score * 100) : null;
  const audit = name => {
    const item = audits[name];
    return item ? { displayValue: item.displayValue || '', numericValue: Number.isFinite(item.numericValue) ? item.numericValue : null, score: Number.isFinite(item.score) ? item.score : null } : null;
  };
  return {
    strategy: 'mobile',
    performance: score('performance'),
    seo: score('seo'),
    accessibility: score('accessibility'),
    firstContentfulPaint: audit('first-contentful-paint'),
    largestContentfulPaint: audit('largest-contentful-paint'),
    cumulativeLayoutShift: audit('cumulative-layout-shift'),
    testedAt: new Date().toISOString(),
  };
}

function scoreSeverity(score) {
  if (score < 50) return 'High';
  if (score < 75) return 'Medium';
  return 'Low';
}

function makeTechnicalFindings(metrics, website) {
  const sourceUrl = `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(website)}`;
  const findings = [];
  for (const [key, label] of [['performance', 'Mobile performance'], ['seo', 'Technical SEO'], ['accessibility', 'Accessibility']]) {
    const score = metrics?.[key];
    if (Number.isFinite(score) && score < 90) {
      findings.push({
        title: `${label} score needs review`,
        category: key === 'performance' ? 'Performance' : key === 'seo' ? 'Technical SEO' : 'Accessibility',
        severity: scoreSeverity(score),
        confidence: 'High',
        evidence: `Google PageSpeed Insights reported a mobile ${label.toLowerCase()} score of ${score}/100. This is a lab audit score, not a search ranking position.`,
        sourceUrl,
        recommendation: `Review the PageSpeed Insights opportunities for ${label.toLowerCase()} and prioritize changes that affect real users.`,
      });
    }
  }
  const lcp = metrics?.largestContentfulPaint;
  if (Number.isFinite(lcp?.numericValue) && lcp.numericValue > 2500) {
    findings.push({
      title: 'Largest contentful paint is above the recommended threshold',
      category: 'Performance',
      severity: lcp.numericValue > 4000 ? 'High' : 'Medium',
      confidence: 'High',
      evidence: `Mobile Largest Contentful Paint was ${lcp.displayValue || `${Math.round(lcp.numericValue)} ms`}; the Core Web Vitals good threshold is 2.5 seconds.`,
      sourceUrl,
      recommendation: 'Inspect the largest above-the-fold image or text block, server response time, and render-blocking resources.',
    });
  }
  const cls = metrics?.cumulativeLayoutShift;
  if (Number.isFinite(cls?.numericValue) && cls.numericValue > 0.1) {
    findings.push({
      title: 'Unexpected layout movement detected',
      category: 'Performance',
      severity: cls.numericValue > 0.25 ? 'High' : 'Medium',
      confidence: 'High',
      evidence: `Mobile Cumulative Layout Shift was ${cls.displayValue || cls.numericValue.toFixed(2)}; the Core Web Vitals good threshold is 0.1.`,
      sourceUrl,
      recommendation: 'Reserve dimensions for images and embeds, and avoid inserting content above existing content after load.',
    });
  }
  return findings;
}

async function getGeminiNarrative(context, metrics, key) {
  const prompt = `You are preparing an evidence-led business review for a marketing agency. Return JSON with exactly three string fields: summary, accountBrief, meetingPlan. Use only the supplied facts. Do not invent search rankings, traffic, conversions, causes, or business performance. Explicitly say search ranking position was not measured. Keep each field concise and useful to a human account manager.\n\nBusiness and CRM context:\n${JSON.stringify(context)}\n\nMeasured PageSpeed Insights data (may be null):\n${JSON.stringify(metrics)}`;
  const response = await fetchJson('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 700 },
    }),
  }, 30000);
  const text = response.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
  if (!text) throw new Error('The language model returned an empty response.');
  let narrative;
  try { narrative = JSON.parse(text); } catch (error) { throw new Error('The language model response was not valid JSON.'); }
  return {
    summary: String(narrative.summary || ''),
    accountBrief: String(narrative.accountBrief || ''),
    meetingPlan: String(narrative.meetingPlan || ''),
  };
}

exports.runBusinessAudit = onCall({ secrets: [placesApiKey, pageSpeedApiKey, geminiApiKey], maxInstances: 4 }, async request => {
  const user = await requireApprovedUser(request);
  const clientId = String(request.data?.clientId || '');
  const requestId = String(request.data?.requestId || '');
  const resultId = String(request.data?.resultId || '');
  if (Boolean(clientId) === Boolean(requestId)) throw new HttpsError('invalid-argument', 'Choose either a client or an external business result.');

  let subject = {};
  let client = null;
  let externalRequest = null;
  let externalResult = null;
  let externalRequestRef = null;

  if (clientId) {
    client = await canAccessClient(user.uid, user.isAdmin, clientId);
    subject = {
      subjectType: 'client',
      clientId,
      clientName: String(client.businessName || ''),
      businessName: String(client.businessName || ''),
      industry: String(client.industry || ''),
      location: String(client.targetLocation || client.city || ''),
      website: cleanPublicWebsiteUrl(client.website || '', HttpsError),
      googleBusinessProfileUrl: String(client.googleBusinessProfileUrl || ''),
      targetKeywords: String(client.targetKeywords || ''),
      businessGoals: String(client.businessGoals || ''),
      servicePackage: String(client.servicePackage || ''),
      sourceUrl: String(client.googleBusinessProfileUrl || ''),
      reportType: 'Website Audit',
    };
  } else {
    if (!requestId || !resultId) throw new HttpsError('invalid-argument', 'An external request and result ID are required.');
    const external = await canAccessExternalRequest(user.uid, user.isAdmin, requestId);
    externalRequestRef = external.reference;
    externalRequest = external.data;
    externalResult = (Array.isArray(external.data.results) ? external.data.results : []).find(result => result.resultId === resultId);
    if (!externalResult) throw new HttpsError('not-found', 'External business result was not found.');
    if (externalResult.auditReportId) return { reportId: externalResult.auditReportId, alreadyAudited: true };
    subject = {
      subjectType: 'external',
      clientId: '',
      clientName: '',
      businessName: String(externalResult.name || ''),
      industry: String(external.data.businessType || ''),
      location: String(externalResult.location || external.data.location || ''),
      website: cleanPublicWebsiteUrl(externalResult.website || '', HttpsError),
      googleBusinessProfileUrl: String(externalResult.sourceUrl || ''),
      targetKeywords: String(external.data.searchTerms || ''),
      businessGoals: String(external.data.purpose || ''),
      servicePackage: '',
      sourceUrl: String(externalResult.sourceUrl || ''),
      reportType: externalResult.website ? 'Website Audit' : 'Other',
    };
  }
  await enforceDailyCallLimit(user.uid, 'businessAudit');

  let place = null;
  if (externalResult?.placeId) {
    place = externalResult;
  } else if (subject.businessName && subject.industry && subject.location) {
    try {
      const matches = await searchPlaces(`${subject.businessName} ${subject.industry} in ${subject.location}`, 1, placesApiKey.value());
      if (matches.length) place = mapPlace(matches[0]);
    } catch (error) {
      logger.warn('Business profile lookup was not available for audit', { error: error.message });
    }
  }

  let website = subject.website;
  if (!website && place?.website) website = cleanPublicWebsiteUrl(place.website, HttpsError);
  const context = {
    businessName: subject.businessName,
    industry: subject.industry,
    location: subject.location,
    website: website || 'Not provided or found',
    targetKeywords: subject.targetKeywords,
    businessGoals: subject.businessGoals,
    services: subject.servicePackage,
    businessProfile: place ? {
      name: place.name,
      address: place.location,
      rating: place.rating,
      reviewCount: place.reviewCount,
      sourceUrl: place.sourceUrl,
    } : null,
  };

  let metrics = null;
  let pageSpeedError = '';
  if (website) {
    try {
      metrics = await getPageSpeedData(website, pageSpeedApiKey.value());
    } catch (error) {
      pageSpeedError = 'PageSpeed Insights did not return usable measurements.';
      logger.warn('PageSpeed audit failed', { website, error: error.message });
    }
  }
  let narrative;
  try {
    narrative = await getGeminiNarrative(context, metrics, geminiApiKey.value());
  } catch (error) {
    logger.error('Investigation narrative failed', { error: error.message });
    throw new HttpsError('unavailable', 'AI report preparation failed. Check Gemini configuration and retry.');
  }

  const findings = metrics ? makeTechnicalFindings(metrics, website) : [];
  if (!website) {
    findings.push({
      title: 'Website audit could not run',
      category: 'Website',
      severity: 'Low',
      confidence: 'High',
      evidence: 'No public website URL was available in the client profile or selected business result, so PageSpeed Insights was not run.',
      sourceUrl: subject.sourceUrl,
      recommendation: 'Confirm the official website URL with the business before assessing site performance or technical SEO.',
    });
  } else if (!metrics && pageSpeedError) {
    findings.push({
      title: 'Website measurements are unavailable',
      category: 'Website',
      severity: 'Low',
      confidence: 'High',
      evidence: pageSpeedError,
      sourceUrl: website,
      recommendation: 'Retry the audit later or verify that the website is publicly accessible.',
    });
  }

  const now = new Date().toISOString();
  const report = {
    ...subject,
    website,
    title: `${subject.businessName || 'Business'} - ${subject.reportType} - ${now.slice(0, 10)}`,
    type: subject.reportType,
    status: 'Draft',
    summary: narrative.summary,
    accountBrief: narrative.accountBrief,
    meetingPlan: narrative.meetingPlan,
    findings,
    measuredData: metrics,
    rankingPosition: null,
    rankingNote: 'Search ranking position was not measured in this audit.',
    createdAt: now,
    createdBy: user.uid,
    createdByName: String(user.profile.name || user.profile.email || 'RPM CRM team'),
    updatedAt: now,
    updatedBy: user.uid,
    sourceUrl: subject.sourceUrl || website || '',
  };
  const reportRef = db.collection('investigationReports').doc();
  await reportRef.set(report);

  if (externalRequestRef && externalRequest && externalResult) {
    const results = externalRequest.results.map(result => result.resultId === resultId ? { ...result, website, auditReportId: reportRef.id } : result);
    await externalRequestRef.update({ results, status: 'Audits Ready', updatedAt: now });
  }
  return { reportId: reportRef.id, findingCount: findings.length, websiteAudited: Boolean(metrics) };
});
