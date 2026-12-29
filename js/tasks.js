/* ── Tasks (per-client, unlimited) ── */
let clientTasks = [];
let unsubscribeTasks = null;
let taskInvestigationSource = null;
const TASK_STATUSES = ['Pending','Working','Review','Completed','Cancelled'];
const TASK_PRIORITY_CLASS = { Low:'badge-cold', Medium:'badge-warm', High:'badge-hot', Urgent:'badge-hot' };

function startTasksListenerForClient(clientId) {
  if (unsubscribeTasks) { unsubscribeTasks(); unsubscribeTasks = null; }
  unsubscribeTasks = tasksCol.where('clientId', '==', clientId).onSnapshot(
    snapshot => {
      clientTasks = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      // newest due-date-less-urgent first, then by due date
      clientTasks.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
      renderTasksList();
    },
    scheduleLeadsRetry
  );
}

function renderTasksList() {
  const wrap = document.getElementById('cdp-tasks-list');
  if (!wrap) return; // drawer might have closed already

  if (clientTasks.length === 0) {
    wrap.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:10px 0;">No tasks yet for this client.</div>`;
    return;
  }

  wrap.innerHTML = clientTasks.map(t => {
    const assignee = teamUsers.find(u => u.uid === t.assignedUid);
    const overdue = t.dueDate && t.dueDate < today() && t.status !== 'Completed' && t.status !== 'Cancelled';
    return `
      <div style="display:flex;align-items:center;gap:8px;padding:9px 4px;border-bottom:1px solid var(--border);font-size:13px;">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:600;${t.status==='Completed'?'text-decoration:line-through;color:var(--muted);':''}">${escapeHtml(t.title)}</div>
          <div style="font-size:11px;color:var(--muted);">
            ${assignee ? escapeHtml(assignee.name || assignee.email) : 'Unassigned'}
            ${t.dueDate ? ' · Due ' + t.dueDate + (overdue ? ' ⚠️' : '') : ''}
          </div>
        </div>
        <span class="badge ${TASK_PRIORITY_CLASS[t.priority] || 'badge-cold'}">${t.priority || 'Medium'}</span>
        <select onchange="updateTaskStatus('${t.id}', this.value)" style="font-size:12px;padding:4px 6px;">
          ${TASK_STATUSES.map(s => `<option value="${s}" ${t.status===s?'selected':''}>${s}</option>`).join('')}
        </select>
        <button class="btn-icon" onclick="deleteTask('${t.id}')" title="Delete task">
          <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </div>
    `;
  }).join('');
}

async function addTask(clientId) {
  const title = document.getElementById('task-title').value.trim();
  const assignedUid = document.getElementById('task-assignee').value;
  const priority = document.getElementById('task-priority').value;
  const dueDate = document.getElementById('task-due').value;

  if (!title) { showToast('❌ Task title is required', 'error'); return; }
  const assignee = assignedUid ? teamUsers.find(u => u.uid === assignedUid) : null;

  try {
    await tasksCol.add({
      clientId,
      title,
      assignedUid: assignedUid || '',
      assignedName: assignee ? (assignee.name || assignee.email) : '',
      priority,
      status: 'Pending',
      dueDate: dueDate || '',
      createdBy: currentUid,
      createdAt: today(),
    });
    document.getElementById('task-title').value = '';
    document.getElementById('task-due').value = '';
    if (assignedUid) notifyUser(assignedUid, 'task_assigned', `New task assigned: ${title}`, { clientId });
    showToast('Task added!', 'success');
  } catch (e) {
    showToast('❌ Could not add task: ' + e.message, 'error');
  }
}

async function updateTaskStatus(taskId, status) {
  try {
    await tasksCol.doc(taskId).update({ status });
  } catch (e) {
    showToast('❌ Could not update task: ' + e.message, 'error');
  }
}

async function deleteTask(taskId) {
  if (!confirm('Delete this task?')) return;
  try {
    await tasksCol.doc(taskId).delete();
  } catch (e) {
    showToast('❌ Could not delete task: ' + e.message, 'error');
  }
}

/* ── Global Tasks page (every task this user can see, across all clients) ── */
// Admins see every task. Everyone else sees tasks assigned TO them, plus
// tasks they personally created (e.g. a support manager assigning work to
// their team still needs to see it on their own Tasks page).
function startGlobalTasksListener() {
  if (unsubscribeAllTasks) { unsubscribeAllTasks(); unsubscribeAllTasks = null; }

  if (isAdmin) {
    unsubscribeAllTasks = tasksCol.onSnapshot(
      snapshot => {
        allTasks = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        const activePage = document.querySelector('.page.active');
        if (activePage && activePage.id === 'page-tasks') renderGlobalTasksPage();
        if (activePage && activePage.id === 'page-actiondesk') renderActionDesk();
        if (activePage && activePage.id === 'page-companybrain') renderCompanyBrain();
      },
      scheduleLeadsRetry
    );
    return;
  }

  let byAssignee = {}, byCreator = {};
  const rebuild = () => {
    const merged = { ...byCreator, ...byAssignee };
    allTasks = Object.values(merged);
    const activePage = document.querySelector('.page.active');
    if (activePage && activePage.id === 'page-tasks') renderGlobalTasksPage();
    if (activePage && activePage.id === 'page-actiondesk') renderActionDesk();
    if (activePage && activePage.id === 'page-companybrain') renderCompanyBrain();
  };
  const unsub1 = tasksCol.where('assignedUid', '==', currentUid).onSnapshot(
    snap => { byAssignee = {}; snap.docs.forEach(d => { byAssignee[d.id] = { id: d.id, ...d.data() }; }); rebuild(); },
    scheduleLeadsRetry);
  const unsub2 = tasksCol.where('createdBy', '==', currentUid).onSnapshot(
    snap => { byCreator = {}; snap.docs.forEach(d => { byCreator[d.id] = { id: d.id, ...d.data() }; }); rebuild(); },
    scheduleLeadsRetry);

  unsubscribeAllTasks = () => { unsub1(); unsub2(); };
}

function renderGlobalTasksPage() {
  // keep the "Assigned To" filter dropdown fresh with current team members
  const assigneeSel = document.getElementById('task-filter-assignee');
  if (assigneeSel && assigneeSel.options.length <= 1) {
    assigneeSel.innerHTML = '<option value="">Everyone</option>' +
      teamUsers.filter(u => u.approved).map(u => `<option value="${u.uid}">${escapeHtml(u.name || u.email)}</option>`).join('');
  }

  const statusFilter = document.getElementById('task-filter-status')?.value || '';
  const priorityFilter = document.getElementById('task-filter-priority')?.value || '';
  const assigneeFilter = document.getElementById('task-filter-assignee')?.value || '';

  let rows = allTasks.filter(t =>
    (!statusFilter || t.status === statusFilter) &&
    (!priorityFilter || t.priority === priorityFilter) &&
    (!assigneeFilter || t.assignedUid === assigneeFilter)
  );
  rows.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));

  const tbody = document.getElementById('tasks-page-tbody');
  const emptyEl = document.getElementById('tasks-page-empty');
  if (!tbody) return;
  const visibleRows = paginateRows('tasks', rows, 'tasks-pagination', 'renderGlobalTasksPage');

  if (rows.length === 0) {
    tbody.innerHTML = '';
    if (emptyEl) {
      emptyEl.style.display = 'flex';
      emptyEl.querySelector('p').textContent = rows.length || allTasks.length ? 'No tasks match these filters' : 'No tasks yet';
      emptyEl.querySelector('.empty-description').textContent = rows.length || allTasks.length
        ? 'Try changing your task filters to see more results.'
        : clients.length
          ? 'Create a task to coordinate the next piece of client work.'
          : 'Add a client before creating a task for their work.';
      const action = emptyEl.querySelector('.empty-action');
      action.textContent = clients.length ? '+ Add Task' : '+ Add Client';
      action.onclick = clients.length ? openAddTaskModal : () => { showPage('clients', document.getElementById('nav-clients')); openClientModal(); };
      action.style.display = rows.length || allTasks.length ? 'none' : 'inline-flex';
    }
    return;
  }
  if (emptyEl) emptyEl.style.display = 'none';

  tbody.innerHTML = visibleRows.map(t => {
    const client = clients.find(c => c.id === t.clientId);
    const assignee = teamUsers.find(u => u.uid === t.assignedUid);
    const overdue = t.dueDate && t.dueDate < today() && t.status !== 'Completed' && t.status !== 'Cancelled';
    return `
      <tr>
        <td style="${t.status==='Completed'?'text-decoration:line-through;color:var(--muted);':''}">${escapeHtml(t.title)}</td>
        <td>${client ? escapeHtml(client.businessName) : '<span style="color:var(--muted)">—</span>'}</td>
        <td>${assignee ? escapeHtml(assignee.name || assignee.email) : '<span style="color:var(--muted)">Unassigned</span>'}</td>
        <td><span class="badge ${TASK_PRIORITY_CLASS[t.priority] || 'badge-cold'}">${t.priority || 'Medium'}</span></td>
        <td>${t.dueDate ? t.dueDate + (overdue ? ' ⚠️' : '') : '—'}</td>
        <td>
          <select onchange="updateTaskStatus('${t.id}', this.value)" style="font-size:12px;padding:4px 6px;">
            ${TASK_STATUSES.map(s => `<option value="${s}" ${t.status===s?'selected':''}>${s}</option>`).join('')}
          </select>
        </td>
        <td>
          <div class="action-btns">
            ${client ? `<button class="btn btn-sm btn-ghost" onclick="openClientDetail('${client.id}')">View Client</button>` : ''}
            <button class="btn btn-sm btn-danger" onclick="deleteTask('${t.id}')">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function renderActionDesk() {
  const tbody = document.getElementById('action-desk-tbody');
  if (!tbody) return;
  const actionTasks = allTasks.filter(task => task.sourceReportId);
  const openTasks = actionTasks.filter(task => task.status !== 'Completed' && task.status !== 'Cancelled');
  const overdueTasks = openTasks.filter(task => task.dueDate && task.dueDate < today());
  const highPriorityTasks = openTasks.filter(task => task.priority === 'High' || task.priority === 'Urgent');
  const completedTasks = actionTasks.filter(task => task.status === 'Completed');
  document.getElementById('action-desk-stats').innerHTML = `
    <div class="stat-card stat-blue"><div class="stat-label">Open Actions</div><div class="stat-val">${openTasks.length}</div><div class="stat-desc">From investigation reports</div></div>
    <div class="stat-card stat-red"><div class="stat-label">Overdue</div><div class="stat-val">${overdueTasks.length}</div><div class="stat-desc">Open actions past due date</div></div>
    <div class="stat-card stat-orange"><div class="stat-label">High Priority</div><div class="stat-val">${highPriorityTasks.length}</div><div class="stat-desc">High or urgent open actions</div></div>
    <div class="stat-card stat-green"><div class="stat-label">Completed</div><div class="stat-val">${completedTasks.length}</div><div class="stat-desc">Actions marked complete</div></div>
  `;

  const statusFilter = document.getElementById('action-desk-status').value;
  const priorityFilter = document.getElementById('action-desk-priority').value;
  let rows = actionTasks.filter(task => {
    const matchesStatus = statusFilter === 'open'
      ? task.status !== 'Completed' && task.status !== 'Cancelled'
      : !statusFilter || task.status === statusFilter;
    return matchesStatus && (!priorityFilter || task.priority === priorityFilter);
  });
  rows.sort((a, b) => {
    const aOverdue = a.dueDate && a.dueDate < today() && a.status !== 'Completed' && a.status !== 'Cancelled';
    const bOverdue = b.dueDate && b.dueDate < today() && b.status !== 'Completed' && b.status !== 'Cancelled';
    return Number(bOverdue) - Number(aOverdue) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
  });

  document.getElementById('sb-action-count').textContent = openTasks.length > 99 ? '99+' : String(openTasks.length);
  document.getElementById('sb-action-count').style.display = openTasks.length ? 'inline-block' : 'none';
  const empty = document.getElementById('action-desk-empty');
  if (!rows.length) {
    tbody.innerHTML = '';
    empty.style.display = 'flex';
    empty.querySelector('p').textContent = actionTasks.length ? 'No actions match these filters' : 'No report actions yet';
    empty.querySelector('.empty-description').textContent = actionTasks.length
      ? 'Try another status or priority filter.'
      : 'Create a task from a report recommendation to track it here.';
    return;
  }
  empty.style.display = 'none';

  tbody.innerHTML = rows.map(task => {
    const client = clients.find(item => item.id === task.clientId);
    const currentAssignee = teamUsers.find(user => user.uid === task.assignedUid);
    const assignees = teamUsers.filter(user => user.approved || user.uid === task.assignedUid);
    const priorityClass = TASK_PRIORITY_CLASS[task.priority] || 'badge-cold';
    const overdue = task.dueDate && task.dueDate < today() && task.status !== 'Completed' && task.status !== 'Cancelled';
    return `
      <tr class="${overdue ? 'hot-row' : ''}">
        <td><div class="lead-name">${escapeHtml(task.sourceRecommendation || task.title)}</div><div class="lead-biz">${escapeHtml(task.sourceFindingTitle || 'Report recommendation')}</div></td>
        <td>${client ? escapeHtml(client.businessName) : escapeHtml(task.clientName || '—')}</td>
        <td><select class="action-owner-select" aria-label="Assign ${escapeHtml(task.title)}" onchange="updateActionTaskAssignee('${task.id}', this.value)"><option value="">Unassigned</option>${assignees.map(user => `<option value="${user.uid}" ${task.assignedUid === user.uid ? 'selected' : ''}>${escapeHtml(user.name || user.email)}</option>`).join('')}${task.assignedUid && !currentAssignee ? `<option value="${task.assignedUid}" selected>Current assignee</option>` : ''}</select></td>
        <td><span class="badge ${priorityClass}">${escapeHtml(task.priority || 'Medium')}</span></td>
        <td><input class="action-due-input" type="date" aria-label="Due date for ${escapeHtml(task.title)}" value="${escapeHtml(task.dueDate || '')}" onchange="updateActionTaskDueDate('${task.id}', this.value)"></td>
        <td><select aria-label="Status for ${escapeHtml(task.title)}" onchange="updateTaskStatus('${task.id}', this.value)">${TASK_STATUSES.map(status => `<option value="${status}" ${task.status === status ? 'selected' : ''}>${status}</option>`).join('')}</select></td>
        <td><div class="action-btns">${task.sourceReportTitle ? `<span class="empty-description">${escapeHtml(task.sourceReportTitle)}</span>` : '<span class="empty-description">Investigation report</span>'}${client ? `<button class="btn btn-sm btn-ghost" type="button" onclick="openClientDetail('${client.id}')">Client</button>` : ''}</div></td>
      </tr>
    `;
  }).join('');
}

async function updateActionTaskAssignee(taskId, assignedUid) {
  const assignee = assignedUid ? teamUsers.find(user => user.uid === assignedUid) : null;
  try {
    await tasksCol.doc(taskId).update({
      assignedUid: assignedUid || '',
      assignedName: assignee ? (assignee.name || assignee.email) : '',
    });
    if (assignedUid) notifyUser(assignedUid, 'task_assigned', 'An investigation action was assigned to you.');
    showToast(assignedUid ? 'Action assigned.' : 'Action unassigned.', 'success');
  } catch (error) {
    console.error(error);
    showToast('Could not update action owner.', 'error');
  }
}

async function updateActionTaskDueDate(taskId, dueDate) {
  try {
    await tasksCol.doc(taskId).update({ dueDate: dueDate || '' });
    showToast('Action due date updated.', 'success');
  } catch (error) {
    console.error(error);
    showToast('Could not update due date.', 'error');
  }
}

/* ── Add Task modal (global page — lets you pick which client first) ── */
function openAddTaskModal(clientId = '', taskTitle = '', taskPriority = 'Medium', investigationSource = null) {
  const clientSel = document.getElementById('tf-client');
  const assigneeSel = document.getElementById('tf-assignee');

  if (clients.length === 0) {
    showToast('❌ No clients available yet — tasks need a client', 'error');
    return;
  }

  clientSel.innerHTML = clients.map(c => `<option value="${c.id}">${escapeHtml(c.businessName)}</option>`).join('');
  assigneeSel.innerHTML = '<option value="">— Unassigned —</option>' +
    teamUsers.filter(u => u.approved).map(u => `<option value="${u.uid}">${escapeHtml(u.name || u.email)}</option>`).join('');

  taskInvestigationSource = investigationSource;
  document.getElementById('tf-client').value = clientId || clients[0].id;
  document.getElementById('tf-title').value = taskTitle;
  document.getElementById('tf-priority').value = taskPriority;
  document.getElementById('tf-due').value = '';

  openDialog('task-modal-overlay');
}

function closeTaskModal() {
  closeDialog('task-modal-overlay');
  taskInvestigationSource = null;
}

function closeTaskModalOnOverlay(e) {
  if (e.target === document.getElementById('task-modal-overlay')) closeTaskModal();
}

async function saveTaskFromModal() {
  const clientId = document.getElementById('tf-client').value;
  const title = document.getElementById('tf-title').value.trim();
  const assignedUid = document.getElementById('tf-assignee').value;
  const priority = document.getElementById('tf-priority').value;
  const dueDate = document.getElementById('tf-due').value;

  if (!clientId) { showToast('❌ Please pick a client', 'error'); return; }
  if (!title)    { showToast('❌ Task title is required', 'error'); return; }

  const assignee = assignedUid ? teamUsers.find(u => u.uid === assignedUid) : null;

  const saved = await withButtonLoading('save-task-submit', 'Creating…', async () => {
    try {
      const taskData = {
        clientId,
        title,
        assignedUid: assignedUid || '',
        assignedName: assignee ? (assignee.name || assignee.email) : '',
        priority,
        status: 'Pending',
        dueDate: dueDate || '',
        createdBy: currentUid,
        createdAt: today(),
        ...(taskInvestigationSource ? {
          sourceReportId: taskInvestigationSource.reportId,
          sourceReportTitle: taskInvestigationSource.reportTitle,
          sourceFindingIndex: taskInvestigationSource.findingIndex,
          sourceFindingTitle: taskInvestigationSource.findingTitle,
          sourceRecommendation: taskInvestigationSource.recommendation,
          sourceSeverity: taskInvestigationSource.severity,
          clientName: clients.find(client => client.id === clientId)?.businessName || '',
        } : {}),
      };
      if (taskInvestigationSource) {
        const taskRef = tasksCol.doc(taskInvestigationSource.taskId);
        const existingTask = await taskRef.get();
        if (existingTask.exists) {
          await linkInvestigationTaskToReport(taskInvestigationSource.reportId, taskInvestigationSource.findingIndex, taskRef.id);
          showToast('This recommendation already has a linked task.', 'success');
          return true;
        }
        await taskRef.set(taskData);
        try {
          await linkInvestigationTaskToReport(taskInvestigationSource.reportId, taskInvestigationSource.findingIndex, taskRef.id);
        } catch (linkError) {
          console.error(linkError);
          showToast('Task created, but the report link could not be saved.', 'error');
          return true;
        }
      } else {
        await tasksCol.add(taskData);
      }
      showToast('Task created successfully', 'success');
      if (assignedUid) notifyUser(assignedUid, 'task_assigned', `New task assigned: ${title}`, { clientId });
      return true;
    } catch (e) {
      showToast('Unable to save task. Please try again.', 'error');
      console.error(e);
      return false;
    }
  });
  if (saved) closeTaskModal();
}

