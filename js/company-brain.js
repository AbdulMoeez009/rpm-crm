let companyBrainSelectedClientId = '';

function selectCompanyBrainClient(clientId) {
  companyBrainSelectedClientId = clientId;
  renderCompanyBrain();
}

function renderCompanyBrain() {
  const selector = document.getElementById('company-brain-client');
  const content = document.getElementById('company-brain-content');
  const empty = document.getElementById('company-brain-empty');
  if (!selector || !content || !empty) return;

  const previousClientId = companyBrainSelectedClientId || selector.value;
  selector.innerHTML = '<option value="">Select a client</option>' + clients
    .map(client => `<option value="${client.id}">${escapeHtml(client.businessName || 'Untitled client')}${client.status === 'Churned' ? ' (Churned)' : ''}</option>`).join('');

  if (!clients.length) {
    companyBrainSelectedClientId = '';
    content.innerHTML = '';
    empty.style.display = 'flex';
    return;
  }
  const selectedClient = clients.find(client => client.id === previousClientId) || clients[0];
  companyBrainSelectedClientId = selectedClient.id;
  selector.value = selectedClient.id;
  empty.style.display = 'none';
  startInvestigationReportLibraryListener();

  const client = selectedClient;
  const progress = onboardingProgress(client);
  const lead = client.leadId ? leads.find(item => item.id === client.leadId) : null;
  const revenue = client.leadId ? revenueEntries.find(item => item.id === client.leadId) : null;
  const tasks = allTasks.filter(task => task.clientId === client.id);
  const openTasks = tasks.filter(task => task.status !== 'Completed' && task.status !== 'Cancelled');
  const reports = investigationReportLibrary.filter(report => report.clientId === client.id)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 3);
  const signals = clientRiskSignals(client);
  const renewalDays = client.renewalDate ? daysUntil(client.renewalDate) : null;
  const onboardingPercent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  content.innerHTML = `
    <header class="company-brain-header">
      <div>
        <p class="company-brain-eyebrow">CONNECTED CLIENT CONTEXT</p>
        <h2>${escapeHtml(client.businessName || 'Untitled client')}</h2>
        <p>${escapeHtml([client.industry, client.targetLocation || client.city].filter(Boolean).join(' · ') || 'Business details not provided')}</p>
      </div>
      <span class="badge ${{Active:'badge-green',Paused:'badge-warm',Churned:'badge-cold'}[client.status] || 'badge-cold'}">${escapeHtml(client.status || 'Active')}</span>
    </header>

    <section class="company-brain-metrics" aria-label="Client summary">
      <div class="company-brain-metric"><span>Open Tasks</span><strong>${openTasks.length}</strong><small>${tasks.length} visible task${tasks.length === 1 ? '' : 's'}</small></div>
      <div class="company-brain-metric"><span>Onboarding</span><strong>${onboardingPercent}%</strong><small>${progress.done} of ${progress.total} items complete</small></div>
      <div class="company-brain-metric"><span>Next Review</span><strong>${client.nextReviewDate ? fmtDate(client.nextReviewDate) : 'Not scheduled'}</strong><small>${escapeHtml(client.reviewCadence || 'Weekly')} cadence</small></div>
      <div class="company-brain-metric"><span>Renewal</span><strong>${client.renewalDate ? fmtDate(client.renewalDate) : 'Not set'}</strong><small>${renewalDays === null ? 'No renewal date' : renewalDays < 0 ? `${Math.abs(renewalDays)} days overdue` : `${renewalDays} days remaining`}</small></div>
    </section>

    <div class="company-brain-columns">
      <section class="company-brain-section">
        <div class="company-brain-section-head"><h3>Business Context</h3><button class="btn btn-sm btn-ghost" type="button" onclick="openCompanyBrainClientProfile()">Edit in Client Profile</button></div>
        <dl class="company-brain-facts">
          <div><dt>Website</dt><dd>${renderExternalLink(client.website, 'Open website')}</dd></div>
          <div><dt>Google Business Profile</dt><dd>${renderExternalLink(client.googleBusinessProfileUrl, 'Open profile')}</dd></div>
          <div><dt>Service Area</dt><dd>${escapeHtml(client.targetLocation || client.city || '—')}</dd></div>
          <div><dt>Target Keywords</dt><dd>${escapeHtml(client.targetKeywords || '—')}</dd></div>
          <div><dt>Services</dt><dd>${escapeHtml(client.servicePackage || '—')}</dd></div>
          <div><dt>Business Goals</dt><dd>${escapeHtml(client.businessGoals || '—')}</dd></div>
          <div><dt>Contact</dt><dd>${escapeHtml([client.phone1, client.email1].filter(Boolean).join(' · ') || '—')}</dd></div>
          <div><dt>Support Manager</dt><dd>${escapeHtml(client.supportEmail || 'Unassigned')}</dd></div>
        </dl>
      </section>

      <section class="company-brain-section">
        <div class="company-brain-section-head"><h3>CRM Record Links</h3></div>
        ${lead ? `<div class="company-brain-record"><strong>Source Lead</strong><span>${escapeHtml(lead.stage || '—')} · ${escapeHtml(lead.status || '—')} · ${lead.followupDate ? `Follow-up ${fmtDate(lead.followupDate)}` : 'No follow-up date'}</span></div>` : '<div class="company-brain-record"><strong>Source Lead</strong><span>No linked source lead</span></div>'}
        ${revenue ? `<div class="company-brain-record"><strong>Closed Deal</strong><span>${fmtPrice(revenue.price)} · ${revenue.closedDate ? fmtDate(revenue.closedDate) : 'Date unavailable'}</span></div>` : '<div class="company-brain-record"><strong>Closed Deal</strong><span>No linked revenue record</span></div>'}
        <div class="company-brain-record"><strong>Onboarding Checklist</strong><span>${progress.done}/${progress.total} complete</span><progress max="100" value="${onboardingPercent}">${onboardingPercent}%</progress></div>
        <div class="company-brain-record"><strong>Open Tasks</strong><span>${openTasks.slice(0, 4).map(task => escapeHtml(task.title)).join(' · ') || 'No open tasks in your visible task list'}</span></div>
      </section>

      <section class="company-brain-section">
        <div class="company-brain-section-head"><h3>Radar Signals</h3><span class="badge ${signals.length ? 'badge-warm' : 'badge-green'}">${signals.length} signal${signals.length === 1 ? '' : 's'}</span></div>
        ${signals.length ? `<ul class="company-brain-signals">${signals.map(signal => `<li><span class="badge ${{High:'badge-hot',Medium:'badge-warm',Low:'badge-cold'}[signal.severity] || 'badge-cold'}">${escapeHtml(signal.severity)}</span><div><strong>${escapeHtml(signal.title)}</strong><small>${escapeHtml(signal.evidence)}</small></div></li>`).join('')}</ul>` : '<p class="empty-description">No current CRM signals for this client.</p>'}
      </section>

      <section class="company-brain-section">
        <div class="company-brain-section-head"><h3>Recent Investigation Reports</h3><button class="btn btn-sm btn-ghost" type="button" onclick="showPage('reports', document.getElementById('nav-reports'))">All Reports</button></div>
        ${reports.length ? reports.map(report => `<div class="company-brain-record"><strong>${escapeHtml(report.title || 'Investigation report')}</strong><span>${escapeHtml(report.type || 'Review')} · ${fmtDate((report.createdAt || '').slice(0, 10))} · ${escapeHtml(report.status || 'Draft')}</span><button class="btn btn-sm btn-ghost" type="button" onclick="printInvestigationReport('${report.id}')">Print</button></div>`).join('') : '<p class="empty-description">No reports in your accessible report library yet.</p>'}
      </section>
    </div>
  `;
}

function openCompanyBrainClientProfile() {
  if (!companyBrainSelectedClientId) return;
  showPage('clients', document.getElementById('nav-clients'));
  openClientDetail(companyBrainSelectedClientId);
}

function startCompanyBrainReview() {
  if (!companyBrainSelectedClientId) return;
  openCompanyBrainClientProfile();
  openInvestigationReportModal();
}

async function runCompanyBrainAudit() {
  if (!companyBrainSelectedClientId) return;
  const client = clients.find(item => item.id === companyBrainSelectedClientId);
  if (!client?.website) {
    showToast('Add a public website URL to the client profile before running an audit.', 'error');
    return;
  }
  await withButtonLoading('company-brain-audit-button', 'Auditing…', async () => {
    try {
      const callable = functions.httpsCallable('runBusinessAudit');
      const response = await callable({ clientId: client.id });
      showToast(`Website audit ready with ${response.data.findingCount} measured finding(s).`, 'success');
      renderCompanyBrain();
      return true;
    } catch (error) {
      console.error(error);
      showToast(error.message || 'Website audit failed.', 'error');
      return false;
    }
  });
}
