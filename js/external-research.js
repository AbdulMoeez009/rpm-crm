function startExternalResearchListener() {
  if (unsubscribeExternalResearch) return;
  const query = isAdmin
    ? externalResearchCol.orderBy('createdAt', 'desc')
    : externalResearchCol.where('createdBy', '==', currentUid);
  unsubscribeExternalResearch = query.onSnapshot(
    snapshot => {
      externalResearchRequests = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      externalResearchRequests.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      if (document.getElementById('page-externalresearch')?.classList.contains('active')) renderExternalResearchPage();
    },
    error => {
      console.error(error);
      showToast('Could not load external research requests.', 'error');
    }
  );
}

function renderExternalResearchPage() {
  startExternalResearchListener();
  const tbody = document.getElementById('external-research-tbody');
  if (!tbody) return;
  const empty = document.getElementById('external-research-empty');
  document.getElementById('external-request-count').textContent = `${externalResearchRequests.length} request${externalResearchRequests.length === 1 ? '' : 's'}`;
  if (!externalResearchRequests.length) {
    tbody.innerHTML = '';
    empty.style.display = 'flex';
    return;
  }
  empty.style.display = 'none';
  tbody.innerHTML = externalResearchRequests.map(request => {
    const results = Array.isArray(request.results) ? request.results : [];
    const statusClass = request.status === 'Audits Ready' || request.status === 'Results Added' ? 'badge-green' : request.status === 'Search Failed' ? 'badge-hot' : 'badge-warm';
    return `
      <tr>
        <td>${escapeHtml(request.businessType)}</td>
        <td>${escapeHtml(request.location)}</td>
        <td>${escapeHtml(request.searchTerms)}</td>
        <td>${request.requestedCount}</td>
        <td>${renderExternalResearchResults(request, results)}</td>
        <td><span class="badge ${statusClass}">${escapeHtml(request.status || 'Queued')}</span></td>
        <td><div class="action-btns"><button class="btn btn-sm btn-primary" type="button" ${request.status === 'Searching' ? 'disabled' : ''} onclick="runExternalBusinessSearch('${request.id}', this)">${request.status === 'Searching' ? 'Searching…' : results.length ? 'Refresh Search' : 'Search Businesses'}</button><button class="btn btn-sm btn-ghost" type="button" onclick="openExternalResultsModal('${request.id}')">${results.length ? 'Edit Results' : 'Add Results'}</button></div></td>
      </tr>
    `;
  }).join('');
}

function renderExternalResearchResults(request, results) {
  if (!results.length) return '0';
  return `${results.length}<details class="external-result-list"><summary>View results</summary>${results.map(result => `
    <div><strong>${escapeHtml(result.name)}</strong><span>${escapeHtml([result.website, result.location, result.sourceUrl].filter(Boolean).join(' · '))}</span>
      ${result.auditReportId
        ? `<button class="btn btn-sm btn-ghost" type="button" onclick="openExternalInvestigationReport('${request.id}', '${result.resultId}')">Open Audit</button><button class="btn btn-sm btn-ghost" type="button" onclick="printExternalInvestigationReport('${result.auditReportId}')">Print</button>`
        : `<button class="btn btn-sm btn-ghost" type="button" onclick="runExternalBusinessAudit('${request.id}', '${result.resultId}', this)">Run Audit</button>`}
    </div>
  `).join('')}</details>`;
}

async function runExternalBusinessSearch(requestId, button) {
  const original = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Searching…';
  try {
    const callable = functions.httpsCallable('searchExternalBusinesses');
    const response = await callable({ requestId });
    showToast(`${response.data.count} business result(s) found.`, 'success');
  } catch (error) {
    console.error(error);
    showToast(error.message || 'External business search failed.', 'error');
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = original;
  }
}

async function runExternalBusinessAudit(requestId, resultId, button) {
  const original = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Auditing…';
  try {
    const callable = functions.httpsCallable('runBusinessAudit');
    const response = await callable({ requestId, resultId });
    showToast(`Audit ready with ${response.data.findingCount} evidence-backed finding(s).`, 'success');
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Business audit failed.', 'error');
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = original;
  }
}

async function saveExternalResearchRequest(event) {
  event.preventDefault();
  const businessType = document.getElementById('external-business-type').value.trim();
  const location = document.getElementById('external-search-location').value.trim();
  const searchTerms = document.getElementById('external-search-terms').value.trim();
  const requestedCount = Number(document.getElementById('external-search-count').value);
  if (!businessType || !location || !searchTerms || !Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 50) {
    showToast('Enter a business type, location, search terms, and a count from 1 to 50.', 'error');
    return;
  }

  const saved = await withButtonLoading('save-external-search', 'Saving…', async () => {
    try {
      await externalResearchCol.add({
        businessType,
        location,
        searchTerms,
        requestedCount,
        purpose: document.getElementById('external-search-purpose').value.trim(),
        status: 'Queued',
        results: [],
        createdAt: new Date().toISOString(),
        createdBy: currentUid,
        createdByName: currentUserName,
      });
      showToast('External research request saved.', 'success');
      return true;
    } catch (error) {
      console.error(error);
      showToast('Could not save request. Check your access and try again.', 'error');
      return false;
    }
  });
  if (saved) {
    event.target.reset();
    document.getElementById('external-search-count').value = '15';
  }
}

function openExternalResultsModal(requestId) {
  const request = externalResearchRequests.find(item => item.id === requestId);
  if (!request) return;
  activeExternalRequestId = requestId;
  document.getElementById('external-results-scope').textContent = `${request.businessType} · ${request.location}`;
  document.getElementById('external-results-input').value = (request.results || []).map(result => [result.name, result.website, result.location, result.sourceUrl].join(' | ')).join('\n');
  openDialog('external-results-overlay');
}

function closeExternalResultsModal() {
  closeDialog('external-results-overlay');
  activeExternalRequestId = null;
}

function closeExternalResultsOnOverlay(event) {
  if (event.target === document.getElementById('external-results-overlay')) closeExternalResultsModal();
}

async function saveExternalResearchResults() {
  const request = externalResearchRequests.find(item => item.id === activeExternalRequestId);
  if (!request) return;
  const lines = document.getElementById('external-results-input').value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const parsed = lines.map(line => {
    const [name = '', website = '', location = '', sourceUrl = ''] = line.split('|').map(value => value.trim());
    return { name, website, location, sourceUrl };
  });
  if (!parsed.length || parsed.some(result => !result.name)) {
    showToast('Add at least one result with a business name.', 'error');
    return;
  }
  const previousResults = new Map((request.results || []).map(result => [`${result.name.toLowerCase()}|${(result.website || '').toLowerCase()}|${(result.location || '').toLowerCase()}`, result]));
  const results = [...new Map(parsed.map(result => {
    const key = `${result.name.toLowerCase()}|${result.website.toLowerCase()}|${result.location.toLowerCase()}`;
    const previous = previousResults.get(key);
    return [key, { ...previous, ...result, resultId: previous?.resultId || createExternalResultId() }];
  })).values()];
  const saved = await withButtonLoading('save-external-results', 'Saving…', async () => {
    try {
      const status = results.some(result => result.auditReportId) ? 'Audits Ready' : 'Results Added';
      await externalResearchCol.doc(request.id).update({
        results,
        status,
        resultsUpdatedAt: new Date().toISOString(),
        resultsUpdatedBy: currentUid,
      });
      showToast(`${results.length} business result(s) saved.`, 'success');
      return true;
    } catch (error) {
      console.error(error);
      showToast('Could not save results. Check your access and try again.', 'error');
      return false;
    }
  });
  if (saved) closeExternalResultsModal();
}

function createExternalResultId() {
  return `result_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
