const INVESTIGATION_PREFERENCES_KEY = 'rpm_investigation_preferences';
let DAILY_REVIEW_CAPACITY = 15;
let defaultInvestigationCadence = 'weekly';
let investigationQueueFilter = 'today';
let clientInvestigationReports = [];
let unsubscribeClientInvestigationReports = null;
let editingInvestigationReportId = null;
let editingInvestigationReportRecord = null;
let activeExternalReportSubject = null;
let investigationFindingDrafts = [];

try {
  const savedPreferences = JSON.parse(localStorage.getItem(INVESTIGATION_PREFERENCES_KEY) || '{}');
  const savedCapacity = Number(savedPreferences.dailyCapacity);
  if (Number.isInteger(savedCapacity) && savedCapacity >= 10 && savedCapacity <= 15) DAILY_REVIEW_CAPACITY = savedCapacity;
  if (['weekly', 'monthly', 'quarterly'].includes(savedPreferences.defaultCadence)) defaultInvestigationCadence = savedPreferences.defaultCadence;
} catch (error) {
  console.warn('Investigation preferences could not be loaded.', error);
}

function renderInvestigationSettings() {
  const capacity = document.getElementById('investigation-daily-capacity');
  const cadence = document.getElementById('investigation-default-cadence');
  if (capacity) capacity.value = String(DAILY_REVIEW_CAPACITY);
  if (cadence) cadence.value = defaultInvestigationCadence;
}

function saveInvestigationPreferences() {
  const capacity = Number(document.getElementById('investigation-daily-capacity').value);
  const cadence = document.getElementById('investigation-default-cadence').value;
  if (!Number.isInteger(capacity) || capacity < 10 || capacity > 15) {
    showToast('Daily review capacity must be between 10 and 15.', 'error');
    return;
  }
  if (!['weekly', 'monthly', 'quarterly'].includes(cadence)) {
    showToast('Choose a valid default review cadence.', 'error');
    return;
  }
  try {
    localStorage.setItem(INVESTIGATION_PREFERENCES_KEY, JSON.stringify({ dailyCapacity: capacity, defaultCadence: cadence }));
    DAILY_REVIEW_CAPACITY = capacity;
    defaultInvestigationCadence = cadence;
    if (document.getElementById('page-investigations')?.classList.contains('active')) renderInvestigationQueue();
    showToast('Investigation preferences saved in this browser.', 'success');
  } catch (error) {
    console.error(error);
    showToast('Could not save investigation preferences.', 'error');
  }
}

function reviewDateWithOffset(dateValue, days) {
  const date = new Date(`${dateValue}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function nextReviewDate(cadence, baseDate = today()) {
  const date = new Date(`${baseDate}T00:00:00Z`);
  if (cadence === 'monthly' || cadence === 'quarterly') {
    const originalDay = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + (cadence === 'quarterly' ? 3 : 1));
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(originalDay, lastDay));
  } else {
    date.setUTCDate(date.getUTCDate() + 7);
  }
  return date.toISOString().slice(0, 10);
}

function isClientReviewDue(client) {
  return !client.nextReviewDate || client.nextReviewDate <= today();
}

function updateInvestigationBadge() {
  const badge = document.getElementById('sb-investigation-count');
  if (!badge) return;
  const dueCount = clients.filter(client => client.status !== 'Churned' && isClientReviewDue(client)).length;
  badge.textContent = dueCount > 99 ? '99+' : String(dueCount);
  badge.style.display = dueCount ? 'inline-block' : 'none';
}

function clientRiskSignals(client) {
  const signals = [];
  if (client.renewalDate) {
    const daysLeft = daysUntil(client.renewalDate);
    if (daysLeft <= 30) {
      signals.push({
        title: daysLeft < 0 ? 'Renewal overdue' : 'Renewal approaching',
        evidence: daysLeft < 0 ? `Renewal date ${fmtDate(client.renewalDate)} was ${Math.abs(daysLeft)} day(s) ago.` : `Renewal date ${fmtDate(client.renewalDate)} is in ${daysLeft} day(s).`,
        severity: daysLeft <= 7 ? 'High' : 'Medium',
      });
    }
  }

  const overdueTasks = allTasks.filter(task => task.clientId === client.id && task.dueDate && task.dueDate < today() && task.status !== 'Completed' && task.status !== 'Cancelled');
  if (overdueTasks.length) {
    const oldestDue = overdueTasks.map(task => task.dueDate).sort()[0];
    signals.push({
      title: 'Overdue client tasks',
      evidence: `${overdueTasks.length} open task(s); earliest due date ${fmtDate(oldestDue)}.`,
      severity: 'High',
    });
  }

  const linkedLead = leads.find(lead => lead.id === client.leadId);
  if (linkedLead && linkedLead.followupDate && daysUntil(linkedLead.followupDate) <= 0 && linkedLead.stage !== 'Closed Won' && linkedLead.stage !== 'Closed Lost') {
    signals.push({
      title: 'Lead follow-up due',
      evidence: `Linked lead follow-up date is ${fmtDate(linkedLead.followupDate)}.`,
      severity: 'Medium',
    });
  }

  if (client.onboarding) {
    const progress = onboardingProgress(client);
    if (progress.done < progress.total) {
      signals.push({
        title: 'Onboarding incomplete',
        evidence: `${progress.total - progress.done} of ${progress.total} onboarding items remain.`,
        severity: 'Low',
      });
    }
  }

  if (isClientReviewDue(client) && client.reviewStatus !== 'In Progress') {
    signals.push({
      title: client.lastReviewedAt ? 'Client review due' : 'Baseline review needed',
      evidence: client.nextReviewDate ? `Scheduled review date is ${fmtDate(client.nextReviewDate)}.` : 'No review date or completed baseline is recorded.',
      severity: client.nextReviewDate && client.nextReviewDate < today() ? 'High' : 'Medium',
    });
  }
  return signals;
}

function renderIntelligenceRadar() {
  const tbody = document.getElementById('investigation-radar-tbody');
  if (!tbody) return;
  const items = clients
    .filter(client => client.status !== 'Churned')
    .flatMap(client => clientRiskSignals(client).map(signal => ({ client, signal })))
    .sort((a, b) => ({ High: 0, Medium: 1, Low: 2 }[a.signal.severity] - ({ High: 0, Medium: 1, Low: 2 }[b.signal.severity])) || (a.client.businessName || '').localeCompare(b.client.businessName || ''));
  const empty = document.getElementById('investigation-radar-empty');
  document.getElementById('investigation-radar-count').textContent = `${items.length} signal${items.length === 1 ? '' : 's'}`;
  if (!items.length) {
    tbody.innerHTML = '';
    empty.style.display = 'flex';
    return;
  }
  empty.style.display = 'none';
  const severityClass = { High: 'badge-hot', Medium: 'badge-warm', Low: 'badge-cold' };
  tbody.innerHTML = items.map(({ client, signal }) => `
    <tr>
      <td><div class="lead-name">${escapeHtml(client.businessName || 'Untitled client')}</div></td>
      <td>${escapeHtml(signal.title)}</td>
      <td>${escapeHtml(signal.evidence)}</td>
      <td><span class="badge ${severityClass[signal.severity]}">${signal.severity}</span></td>
      <td><button class="btn btn-sm btn-ghost" onclick="openClientDetail('${client.id}')">Review Client</button></td>
    </tr>
  `).join('');
}

function setInvestigationQueueFilter(filter, button) {
  investigationQueueFilter = filter;
  document.querySelectorAll('[data-investigation-filter]').forEach(item => {
    item.setAttribute('aria-pressed', String(item === button));
  });
  renderInvestigationQueue();
}

function renderInvestigationQueue() {
  const tbody = document.getElementById('investigation-queue-tbody');
  if (!tbody) return;
  renderIntelligenceRadar();

  const eligible = clients.filter(client => client.status !== 'Churned');
  const todayDate = today();
  const weekEnd = reviewDateWithOffset(todayDate, 6);
  const dueNow = eligible.filter(isClientReviewDue);
  const inProgress = eligible.filter(client => client.reviewStatus === 'In Progress');
  const dueThisWeek = eligible.filter(client => !client.nextReviewDate || client.nextReviewDate <= weekEnd);
  const weekStart = reviewDateWithOffset(todayDate, -6);
  const reviewedThisWeek = eligible.filter(client => client.lastReviewedAt && client.lastReviewedAt >= weekStart && client.lastReviewedAt <= todayDate);

  document.getElementById('investigation-stats').innerHTML = `
    <div class="stat-card stat-orange"><div class="stat-label">Due Now</div><div class="stat-val">${dueNow.length}</div><div class="stat-desc">Includes clients needing a baseline review</div></div>
    <div class="stat-card stat-blue"><div class="stat-label">In Progress</div><div class="stat-val">${inProgress.length}</div><div class="stat-desc">Reviews started by the team</div></div>
    <div class="stat-card stat-red"><div class="stat-label">Due This Week</div><div class="stat-val">${dueThisWeek.length}</div><div class="stat-desc">Scheduled through ${fmtDate(weekEnd)}</div></div>
    <div class="stat-card stat-green"><div class="stat-label">Reviewed This Week</div><div class="stat-val">${reviewedThisWeek.length}</div><div class="stat-desc">Completed in the last seven days</div></div>
  `;

  let rows = eligible.filter(client => {
    if (investigationQueueFilter === 'today') return isClientReviewDue(client);
    if (investigationQueueFilter === 'week') return !client.nextReviewDate || client.nextReviewDate <= weekEnd;
    if (investigationQueueFilter === 'progress') return client.reviewStatus === 'In Progress';
    if (investigationQueueFilter === 'upcoming') return client.nextReviewDate > weekEnd;
    return true;
  });

  rows.sort((a, b) => {
    const aRank = a.reviewStatus === 'In Progress' ? 0 : isClientReviewDue(a) ? 1 : 2;
    const bRank = b.reviewStatus === 'In Progress' ? 0 : isClientReviewDue(b) ? 1 : 2;
    return aRank - bRank || (a.nextReviewDate || '').localeCompare(b.nextReviewDate || '') || (a.businessName || '').localeCompare(b.businessName || '');
  });

  const totalRows = rows.length;
  if (investigationQueueFilter === 'today') rows = rows.slice(0, DAILY_REVIEW_CAPACITY);
  const empty = document.getElementById('investigation-queue-empty');
  const note = document.getElementById('investigation-queue-note');
  if (!totalRows) {
    tbody.innerHTML = '';
    empty.style.display = 'flex';
    note.textContent = '';
    updateInvestigationBadge();
    return;
  }
  empty.style.display = 'none';
  note.textContent = investigationQueueFilter === 'today' && totalRows > DAILY_REVIEW_CAPACITY
    ? `Showing ${DAILY_REVIEW_CAPACITY} of ${totalRows} due clients. Complete today’s queue before taking on more reviews.`
    : '';

  tbody.innerHTML = rows.map(client => {
    const due = isClientReviewDue(client);
    const inProgressNow = client.reviewStatus === 'In Progress';
    const status = inProgressNow ? 'In Progress' : due ? (client.lastReviewedAt ? 'Review Due' : 'Baseline Needed') : 'Scheduled';
    const statusClass = inProgressNow ? 'badge-warm' : due ? 'badge-hot' : 'badge-green';
    const action = inProgressNow
      ? `<button class="btn btn-sm btn-success" onclick="completeClientReview('${client.id}')">Complete Review</button>`
      : `<button class="btn btn-sm btn-primary" onclick="startClientReview('${client.id}')">Start Review</button>`;
    return `
      <tr>
        <td><div class="lead-name">${escapeHtml(client.businessName || 'Untitled client')}</div><div class="lead-biz">${escapeHtml(client.industry || '')}</div></td>
        <td>${escapeHtml(client.targetLocation || client.city || '—')}</td>
        <td>${client.lastReviewedAt ? fmtDate(client.lastReviewedAt) : 'Never'}</td>
        <td>${client.nextReviewDate ? fmtDate(client.nextReviewDate) : 'Baseline needed'}</td>
        <td>${escapeHtml((client.reviewCadence || 'weekly').charAt(0).toUpperCase() + (client.reviewCadence || 'weekly').slice(1))}</td>
        <td><span class="badge ${statusClass}">${status}</span></td>
        <td><div class="action-btns">${action}<button class="btn btn-sm btn-ghost" onclick="showPage('clients', document.getElementById('nav-clients')); openClientDetail('${client.id}')">Client</button></div></td>
      </tr>
    `;
  }).join('');
  updateInvestigationBadge();
}

async function startClientReview(clientId) {
  try {
    await clientsCol.doc(clientId).update({
      reviewStatus: 'In Progress',
      reviewStartedAt: new Date().toISOString(),
      reviewStartedBy: currentUid,
    });
    showToast('Client review started.', 'success');
    showPage('clients', document.getElementById('nav-clients'));
    openClientDetail(clientId);
    openInvestigationReportModal();
  } catch (error) {
    showToast('Could not start this review.', 'error');
    console.error(error);
  }
}

async function completeClientReview(clientId) {
  const client = clients.find(item => item.id === clientId);
  if (!client) return;
  const completedDate = today();
  try {
    await clientsCol.doc(clientId).update({
      reviewStatus: 'Completed',
      lastReviewedAt: completedDate,
      nextReviewDate: nextReviewDate(client.reviewCadence || 'weekly', completedDate),
      reviewCompletedAt: new Date().toISOString(),
      reviewCompletedBy: currentUid,
    });
    showToast('Internal review marked complete.', 'success');
  } catch (error) {
    showToast('Could not complete this review.', 'error');
    console.error(error);
  }
}

function startClientInvestigationReports(clientId) {
  if (unsubscribeClientInvestigationReports) unsubscribeClientInvestigationReports();
  clientInvestigationReports = [];
  unsubscribeClientInvestigationReports = investigationReportsCol.where('clientId', '==', clientId).onSnapshot(
    snapshot => {
      clientInvestigationReports = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      clientInvestigationReports.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      renderClientInvestigationReports();
    },
    error => {
      console.error(error);
      showToast('Could not load investigation reports.', 'error');
    }
  );
}

function renderClientInvestigationReports() {
  const wrap = document.getElementById('client-investigation-reports');
  if (!wrap) return;
  if (!clientInvestigationReports.length) {
    wrap.innerHTML = '<div class="empty-description">No reports saved for this client yet.</div>';
    return;
  }

  wrap.innerHTML = clientInvestigationReports.map(report => `
    <article class="investigation-report-card">
      <div class="investigation-report-card-head">
        <div><strong>${escapeHtml(report.title || 'Investigation report')}</strong><div class="empty-description">${escapeHtml(report.type || 'Review')} · ${fmtDate((report.createdAt || '').slice(0, 10))} · ${escapeHtml(report.createdByName || 'Team member')}</div></div>
        <div class="action-btns">
          <span class="badge ${report.status === 'Reviewed' ? 'badge-green' : 'badge-warm'}">${escapeHtml(report.status || 'Draft')}</span>
          <button class="btn btn-sm btn-ghost" type="button" onclick="openInvestigationReportModal('${report.id}')">Edit</button>
          <button class="btn btn-sm btn-ghost" type="button" onclick="printInvestigationReport('${report.id}')">Print</button>
          ${report.status !== 'Reviewed' ? `<button class="btn btn-sm btn-ghost" type="button" onclick="markInvestigationReportReviewed('${report.id}')">Mark reviewed</button>` : ''}
        </div>
      </div>
      ${report.summary ? `<p class="investigation-report-summary">${escapeHtml(report.summary)}</p>` : ''}
      ${report.accountBrief ? `<p class="investigation-report-summary"><strong>Account Brief:</strong> ${escapeHtml(report.accountBrief)}</p>` : ''}
      ${report.meetingPlan ? `<p class="investigation-report-summary"><strong>Meeting Plan:</strong> ${escapeHtml(report.meetingPlan)}</p>` : ''}
      ${renderAuditMetrics(report.measuredData)}
      <details class="investigation-report-findings">
        <summary>${report.findings.length} finding${report.findings.length === 1 ? '' : 's'}</summary>
        ${report.findings.map((finding, findingIndex) => `
          <div class="investigation-report-finding">
            <div class="investigation-report-finding-head"><strong>${escapeHtml(finding.title)}</strong><span class="badge ${{Critical:'badge-hot',High:'badge-hot',Medium:'badge-warm',Low:'badge-cold'}[finding.severity] || 'badge-cold'}">${escapeHtml(finding.severity || 'Medium')}</span></div>
            <div class="empty-description">${escapeHtml(finding.category || 'General')} · ${escapeHtml(finding.confidence || 'Medium')} confidence</div>
            <p><strong>Evidence:</strong> ${escapeHtml(finding.evidence)}</p>
            ${finding.sourceUrl ? `<p><strong>Source:</strong> ${renderExternalLink(finding.sourceUrl, escapeHtml(finding.sourceUrl))}</p>` : ''}
            ${finding.recommendation ? `<p><strong>Recommendation:</strong> ${escapeHtml(finding.recommendation)}</p>` : ''}
            ${report.subjectType === 'external' ? '' : finding.actionTaskId ? '<span class="badge badge-green">Task linked</span>' : `<button class="btn btn-sm btn-ghost" type="button" onclick="createTaskFromFinding('${report.id}', ${findingIndex})">Create Task</button>`}
          </div>
        `).join('')}
      </details>
    </article>
  `).join('');
}

function blankInvestigationFinding() {
  return { title: '', category: 'General', severity: 'Medium', confidence: 'Medium', evidence: '', sourceUrl: '', recommendation: '' };
}

function renderAuditMetrics(metrics, printMode = false) {
  if (!metrics) return '';
  const values = [
    ['Mobile Performance', Number.isFinite(metrics.performance) ? `${metrics.performance}/100` : 'Not measured'],
    ['Technical SEO', Number.isFinite(metrics.seo) ? `${metrics.seo}/100` : 'Not measured'],
    ['Accessibility', Number.isFinite(metrics.accessibility) ? `${metrics.accessibility}/100` : 'Not measured'],
    ['Largest Contentful Paint', metrics.largestContentfulPaint?.displayValue || 'Not measured'],
    ['Cumulative Layout Shift', metrics.cumulativeLayoutShift?.displayValue || 'Not measured'],
  ];
  if (printMode) return `<section class="section"><h2>Measured Website Data</h2><dl>${values.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl></section>`;
  return `<section class="audit-metrics"><h4>Measured Website Data</h4><div>${values.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')}</div></section>`;
}

function openInvestigationReportModal(reportId = null) {
  activeExternalReportSubject = null;
  const client = clients.find(item => item.id === activeClientId);
  if (!client) return;
  const report = reportId ? clientInvestigationReports.find(item => item.id === reportId) : null;
  prepareInvestigationReportModal(client.businessName || 'Client', report, report?.type || (client.reviewStatus === 'In Progress' ? 'Weekly Review' : 'Baseline'), report?.title || `${client.businessName || 'Client'} - ${client.lastReviewedAt ? 'Review' : 'Baseline'} - ${today()}`);
}

async function openExternalInvestigationReport(requestId, resultId) {
  const request = externalResearchRequests.find(item => item.id === requestId);
  const result = request?.results?.find(item => item.resultId === resultId);
  if (!request || !result) return;
  let report = null;
  if (result.auditReportId) {
    try {
      const snapshot = await investigationReportsCol.doc(result.auditReportId).get();
      if (snapshot.exists) report = { id: snapshot.id, ...snapshot.data() };
    } catch (error) {
      console.error(error);
      showToast('Could not load the saved audit report.', 'error');
      return;
    }
  }
  activeClientId = null;
  activeExternalReportSubject = { requestId, resultId, name: result.name, website: result.website || '', location: result.location || request.location, sourceUrl: result.sourceUrl || '' };
  const subjectLabel = [result.name, result.location || request.location, result.website].filter(Boolean).join(' · ');
  const defaultType = result.website ? 'Website Audit' : 'Other';
  prepareInvestigationReportModal(subjectLabel, report, defaultType, `${result.name} - External Audit - ${today()}`);
}

function prepareInvestigationReportModal(subjectLabel, report, defaultType, defaultTitle) {
  editingInvestigationReportId = report ? report.id : null;
  editingInvestigationReportRecord = report;
  investigationFindingDrafts = report?.findings?.length ? report.findings.map(item => ({ ...item })) : [blankInvestigationFinding()];

  document.getElementById('investigation-report-title').textContent = report ? 'Edit Investigation Report' : 'New Investigation Report';
  document.getElementById('investigation-report-client').textContent = subjectLabel;
  document.getElementById('investigation-report-type').value = report?.type || defaultType;
  document.getElementById('investigation-report-status').value = report?.status || 'Draft';
  document.getElementById('investigation-report-name').value = report?.title || defaultTitle;
  document.getElementById('investigation-report-summary').value = report?.summary || '';
  document.getElementById('investigation-report-brief').value = report?.accountBrief || '';
  document.getElementById('investigation-report-meeting-plan').value = report?.meetingPlan || '';
  renderInvestigationFindingEditor();
  openDialog('investigation-report-overlay');
}

function closeInvestigationReportModal() {
  closeDialog('investigation-report-overlay');
  editingInvestigationReportId = null;
  editingInvestigationReportRecord = null;
  activeExternalReportSubject = null;
  investigationFindingDrafts = [];
}

function closeInvestigationReportOnOverlay(event) {
  if (event.target === document.getElementById('investigation-report-overlay')) closeInvestigationReportModal();
}

function escapeReportAttribute(value) {
  return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function collectInvestigationFindings() {
  return [...document.querySelectorAll('[data-report-finding]')].map(row => {
    const value = name => row.querySelector(`[data-finding-field="${name}"]`).value.trim();
    return {
      title: value('title'),
      category: value('category'),
      severity: value('severity'),
      confidence: value('confidence'),
      evidence: value('evidence'),
      sourceUrl: value('sourceUrl'),
      recommendation: value('recommendation'),
    };
  });
}

function renderInvestigationFindingEditor() {
  const editor = document.getElementById('investigation-findings-editor');
  editor.innerHTML = investigationFindingDrafts.map((finding, index) => `
    <section class="investigation-finding-editor" data-report-finding>
      <div class="investigation-finding-editor-head"><strong>Finding ${index + 1}</strong><button class="btn btn-sm btn-ghost" type="button" onclick="removeInvestigationFinding(${index})" aria-label="Remove finding ${index + 1}">Remove</button></div>
      <div class="form-grid">
        <div class="field full"><label>Issue *</label><input data-finding-field="title" value="${escapeReportAttribute(finding.title)}" placeholder="Describe the issue or opportunity"></div>
        <div class="field"><label>Area</label><input data-finding-field="category" value="${escapeReportAttribute(finding.category)}" placeholder="SEO, website, local presence"></div>
        <div class="field"><label>Severity</label><select data-finding-field="severity">${['Critical','High','Medium','Low'].map(option => `<option ${finding.severity === option ? 'selected' : ''}>${option}</option>`).join('')}</select></div>
        <div class="field"><label>Confidence</label><select data-finding-field="confidence">${['High','Medium','Low'].map(option => `<option ${finding.confidence === option ? 'selected' : ''}>${option}</option>`).join('')}</select></div>
        <div class="field full"><label>Evidence *</label><textarea data-finding-field="evidence" rows="2" placeholder="What did you observe, and how was it verified?">${escapeHtml(finding.evidence)}</textarea></div>
        <div class="field full"><label>Source URL</label><input data-finding-field="sourceUrl" type="url" value="${escapeReportAttribute(finding.sourceUrl)}" placeholder="https://..."></div>
        <div class="field full"><label>Recommended Next Step</label><textarea data-finding-field="recommendation" rows="2" placeholder="What should the team consider doing next?">${escapeHtml(finding.recommendation)}</textarea></div>
      </div>
    </section>
  `).join('');
}

function addInvestigationFinding() {
  investigationFindingDrafts = collectInvestigationFindings();
  investigationFindingDrafts.push(blankInvestigationFinding());
  renderInvestigationFindingEditor();
}

function removeInvestigationFinding(index) {
  investigationFindingDrafts = collectInvestigationFindings();
  if (investigationFindingDrafts.length <= 1) {
    showToast('A report needs at least one finding.', 'error');
    return;
  }
  investigationFindingDrafts.splice(index, 1);
  renderInvestigationFindingEditor();
}

async function saveInvestigationReport() {
  const client = activeExternalReportSubject ? null : clients.find(item => item.id === activeClientId);
  if (!client && !activeExternalReportSubject) return;
  const title = document.getElementById('investigation-report-name').value.trim();
  const findings = collectInvestigationFindings();
  if (!title) { showToast('Report title is required.', 'error'); return; }
  if (!findings.length || findings.some(finding => !finding.title || !finding.evidence)) {
    showToast('Each finding needs an issue and evidence.', 'error');
    return;
  }

  const existing = editingInvestigationReportRecord;
  const status = document.getElementById('investigation-report-status').value;
  const now = new Date().toISOString();
  const report = {
    subjectType: activeExternalReportSubject ? 'external' : 'client',
    clientId: client?.id || '',
    clientName: client?.businessName || '',
    businessName: activeExternalReportSubject?.name || client?.businessName || '',
    externalRequestId: activeExternalReportSubject?.requestId || '',
    externalResultId: activeExternalReportSubject?.resultId || '',
    website: activeExternalReportSubject?.website || client?.website || '',
    location: activeExternalReportSubject?.location || client?.targetLocation || client?.city || '',
    sourceUrl: activeExternalReportSubject?.sourceUrl || '',
    title,
    type: document.getElementById('investigation-report-type').value,
    status,
    summary: document.getElementById('investigation-report-summary').value.trim(),
    accountBrief: document.getElementById('investigation-report-brief').value.trim(),
    meetingPlan: document.getElementById('investigation-report-meeting-plan').value.trim(),
    findings,
    createdAt: existing?.createdAt || now,
    createdBy: existing?.createdBy || currentUid,
    createdByName: existing?.createdByName || currentUserName,
    updatedAt: now,
    updatedBy: currentUid,
    ...(status === 'Reviewed' ? { reviewedAt: now, reviewedBy: currentUid } : {}),
  };

  const saved = await withButtonLoading('save-investigation-report', 'Saving…', async () => {
    try {
      const reportRef = editingInvestigationReportId
        ? investigationReportsCol.doc(editingInvestigationReportId)
        : investigationReportsCol.doc();
      await reportRef.set(report);
      if (activeExternalReportSubject) {
        const request = externalResearchRequests.find(item => item.id === activeExternalReportSubject.requestId);
        if (request) {
          const results = request.results.map(result => result.resultId === activeExternalReportSubject.resultId ? { ...result, auditReportId: reportRef.id } : result);
          try {
            await externalResearchCol.doc(request.id).update({ results, status: 'Audits Ready', updatedAt: new Date().toISOString() });
            request.results = results;
            request.status = 'Audits Ready';
            renderExternalResearchPage();
          } catch (linkError) {
            console.error(linkError);
            showToast('Audit saved, but the result link could not be updated.', 'error');
            return true;
          }
        }
      }
      showToast('Investigation report saved.', 'success');
      return true;
    } catch (error) {
      console.error(error);
      showToast('Could not save report. Check your access and try again.', 'error');
      return false;
    }
  });
  if (saved) closeInvestigationReportModal();
}

async function markInvestigationReportReviewed(reportId) {
  try {
    await investigationReportsCol.doc(reportId).update({
      status: 'Reviewed',
      reviewedAt: new Date().toISOString(),
      reviewedBy: currentUid,
    });
    showToast('Report marked as reviewed.', 'success');
  } catch (error) {
    console.error(error);
    showToast('Could not update report status.', 'error');
  }
}

function createTaskFromFinding(reportId, findingIndex) {
  const report = clientInvestigationReports.find(item => item.id === reportId);
  const finding = report?.findings?.[findingIndex];
  const client = report && clients.find(item => item.id === report.clientId);
  if (!report || !finding || !client) return;
  if (finding.actionTaskId) {
    showToast('A task is already linked to this recommendation.', 'success');
    return;
  }
  const priority = { Critical: 'Urgent', High: 'High', Medium: 'Medium', Low: 'Low' }[finding.severity] || 'Medium';
  openAddTaskModal(client.id, finding.recommendation || `Review: ${finding.title}`, priority, {
    reportId,
    reportTitle: report.title,
    findingIndex,
    findingTitle: finding.title,
    recommendation: finding.recommendation || `Review: ${finding.title}`,
    severity: finding.severity || 'Medium',
    taskId: `investigation_${reportId}_${findingIndex}`,
  });
}

async function linkInvestigationTaskToReport(reportId, findingIndex, taskId) {
  const report = clientInvestigationReports.find(item => item.id === reportId);
  if (!report || !report.findings[findingIndex]) throw new Error('Source report finding is no longer available.');
  const findings = report.findings.map((finding, index) => index === findingIndex ? { ...finding, actionTaskId: taskId } : finding);
  await investigationReportsCol.doc(reportId).update({ findings, updatedAt: new Date().toISOString(), updatedBy: currentUid });
  report.findings = findings;
  renderClientInvestigationReports();
}

function printInvestigationReport(reportId) {
  const report = clientInvestigationReports.find(item => item.id === reportId) || investigationReportLibrary.find(item => item.id === reportId);
  if (report) printInvestigationReportRecord(report);
}

async function printExternalInvestigationReport(reportId) {
  try {
    const snapshot = await investigationReportsCol.doc(reportId).get();
    if (snapshot.exists) printInvestigationReportRecord({ id: snapshot.id, ...snapshot.data() });
  } catch (error) {
    console.error(error);
    showToast('Could not open this audit report.', 'error');
  }
}

function printInvestigationReportRecord(report) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showToast('Allow pop-ups to print this report.', 'error');
    return;
  }
  const findings = (report.findings || []).map(finding => `
    <article class="finding">
      <h2>${escapeHtml(finding.title)} <span>${escapeHtml(finding.severity || 'Medium')}</span></h2>
      <p class="meta">${escapeHtml(finding.category || 'General')} · ${escapeHtml(finding.confidence || 'Medium')} confidence</p>
      <h3>Evidence</h3><p>${escapeHtml(finding.evidence)}</p>
      ${finding.sourceUrl ? `<h3>Source</h3><p>${escapeHtml(finding.sourceUrl)}</p>` : ''}
      ${finding.recommendation ? `<h3>Recommended Next Step</h3><p>${escapeHtml(finding.recommendation)}</p>` : ''}
    </article>
  `).join('');
  printWindow.document.open();
  printWindow.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(report.title || 'Investigation Report')}</title><style>
    body{font:15px/1.6 Arial,sans-serif;color:#17212b;max-width:820px;margin:40px auto;padding:0 24px}h1{font-size:28px;margin:0}h2{font-size:18px}h3{font-size:13px;margin:18px 0 4px;color:#425466}.meta{color:#607080;font-size:13px}.header{border-bottom:2px solid #176b70;padding-bottom:18px;margin-bottom:24px}.section{margin:24px 0;white-space:pre-wrap}.finding{padding:18px 0;border-top:1px solid #d6dee4;break-inside:avoid}.finding h2 span{float:right;color:#9a4c22;font-size:12px}.finding p{white-space:pre-wrap;overflow-wrap:anywhere}@media print{body{margin:0 auto;padding:0 14mm}a{color:inherit}}
  </style></head><body><header class="header"><h1>${escapeHtml(report.title || 'Investigation Report')}</h1><p>${escapeHtml(report.businessName || report.clientName || 'Business')} · ${escapeHtml(report.type || 'Review')} · ${escapeHtml(report.status || 'Draft')}</p><p class="meta">Prepared ${fmtDate((report.createdAt || '').slice(0, 10))} by ${escapeHtml(report.createdByName || 'RPM CRM team')}</p></header>
  ${report.summary ? `<section class="section"><h2>Summary</h2><p>${escapeHtml(report.summary)}</p></section>` : ''}
  ${report.accountBrief ? `<section class="section"><h2>Account Review Brief</h2><p>${escapeHtml(report.accountBrief)}</p></section>` : ''}
  ${report.meetingPlan ? `<section class="section"><h2>Meeting Plan</h2><p>${escapeHtml(report.meetingPlan)}</p></section>` : ''}
  ${renderAuditMetrics(report.measuredData, true)}
  <section><h2>Findings</h2>${findings || '<p>No findings recorded.</p>'}</section></body></html>`);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => printWindow.print(), 250);
}

function startInvestigationReportLibraryListener() {
  if (unsubscribeReportLibrary) return;
  const query = isAdmin
    ? investigationReportsCol.orderBy('createdAt', 'desc')
    : investigationReportsCol.where('createdBy', '==', currentUid);
  unsubscribeReportLibrary = query.onSnapshot(
    snapshot => {
      investigationReportLibrary = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      investigationReportLibrary.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      if (document.getElementById('page-reports')?.classList.contains('active')) renderInvestigationReportLibrary();
      if (document.getElementById('page-companybrain')?.classList.contains('active')) renderCompanyBrain();
    },
    error => {
      console.error(error);
      showToast('Could not load investigation reports.', 'error');
    }
  );
}

function renderInvestigationReportLibrary() {
  startInvestigationReportLibraryListener();
  const tbody = document.getElementById('report-library-tbody');
  if (!tbody) return;
  const query = (document.getElementById('report-library-search').value || '').trim().toLowerCase();
  const typeFilter = document.getElementById('report-library-type').value;
  const statusFilter = document.getElementById('report-library-status').value;
  const scope = document.getElementById('report-library-scope');
  scope.textContent = isAdmin ? 'Showing reports available to your administrator account.' : 'Showing reports created by your account. Client-scoped team report access depends on Firebase rules.';

  const rows = investigationReportLibrary.filter(report => {
    const findings = Array.isArray(report.findings) ? report.findings : [];
    const searchable = [report.title, report.businessName, report.clientName, report.summary, ...findings.map(finding => finding.title)].join(' ').toLowerCase();
    return (!query || searchable.includes(query)) && (!typeFilter || report.type === typeFilter) && (!statusFilter || report.status === statusFilter);
  });
  document.getElementById('report-library-count').textContent = `${rows.length} report${rows.length === 1 ? '' : 's'}`;
  const empty = document.getElementById('report-library-empty');
  if (!rows.length) {
    tbody.innerHTML = '';
    paginateRows('report-library', [], 'report-library-pagination', 'renderInvestigationReportLibrary');
    empty.style.display = 'flex';
    empty.querySelector('p').textContent = investigationReportLibrary.length ? 'No reports match these filters' : 'No investigation reports yet';
    empty.querySelector('.empty-description').textContent = investigationReportLibrary.length
      ? 'Try another search term or report filter.'
      : 'Client reports and external audits will appear here as they are saved.';
    return;
  }
  empty.style.display = 'none';
  const visibleRows = paginateRows('report-library', rows, 'report-library-pagination', 'renderInvestigationReportLibrary');
  tbody.innerHTML = visibleRows.map(report => {
    const findings = Array.isArray(report.findings) ? report.findings : [];
    const businessName = report.businessName || report.clientName || 'External business';
    return `
      <tr>
        <td><strong>${escapeHtml(report.title || 'Investigation report')}</strong>${report.summary || report.measuredData || findings.length ? `<details class="report-library-details"><summary>Summary, metrics, and findings</summary>${report.summary ? `<p>${escapeHtml(report.summary)}</p>` : ''}${renderAuditMetrics(report.measuredData)}${findings.map(finding => `<div><strong>${escapeHtml(finding.title)}</strong><span>${escapeHtml(finding.severity || 'Medium')} · ${escapeHtml(finding.evidence || '')}</span></div>`).join('')}</details>` : ''}</td>
        <td>${escapeHtml(businessName)}</td>
        <td>${escapeHtml(report.type || 'Review')}</td>
        <td>${findings.length}</td>
        <td><span class="badge ${report.status === 'Reviewed' ? 'badge-green' : 'badge-warm'}">${escapeHtml(report.status || 'Draft')}</span></td>
        <td>${fmtDate((report.createdAt || '').slice(0, 10))}</td>
        <td><div class="action-btns"><button class="btn btn-sm btn-ghost" type="button" onclick="printInvestigationReport('${report.id}')">Print</button>${report.clientId ? `<button class="btn btn-sm btn-ghost" type="button" onclick="openReportClient('${report.clientId}')">Client</button>` : ''}</div></td>
      </tr>
    `;
  }).join('');
}

function openReportClient(clientId) {
  if (!clients.some(client => client.id === clientId)) {
    showToast('This client is not available in your account.', 'error');
    return;
  }
  showPage('clients', document.getElementById('nav-clients'));
  openClientDetail(clientId);
}