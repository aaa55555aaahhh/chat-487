const STORAGE_KEY = 'zhijian.mvp.project.v1';
const WORKSPACE_KEY = 'zhijian.mvp.workspace.v1';
const SETTINGS_KEY = 'zhijian.mvp.connection.v1';
let projects = [];
let state = loadState();
let modelSettings = loadModelSettings();
let editingOutlineId = null;
let selectedNodeId = null;
let importFileText = '';
let lastSnapshot = null;
let lastImportJob = null;
let importAfterCreate = false;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const elements = {
  sidebar: $('#sidebar'), conversationList: $('#conversationList'), messageList: $('#messageList'), welcome: $('#welcome'),
  composer: $('#composer'), messageInput: $('#messageInput'), sendButton: $('#sendButton'),
  fullTree: $('#fullTree'), treeSearch: $('#treeSearch'), importText: $('#importText'), fileInput: $('#fileInput'),
  overlay: $('#overlay'), toastRegion: $('#toastRegion'),
};

function loadState() {
  try {
    const workspace = JSON.parse(localStorage.getItem(WORKSPACE_KEY) || 'null');
    if (workspace?.projects?.length) {
      projects = workspace.projects;
      projects.forEach(ensureProjectShape);
      return projects.find((project) => project.projectId === workspace.activeProjectId) || projects[0] || emptyProject();
    }
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || !Array.isArray(saved.settings)) return emptyProject();
    const migrated = { ...emptyProject(saved.projectName || '我的项目'), ...saved };
    migrated.projectId ||= id('project');
    ensureProjectShape(migrated);
    if (!migrated.conversations?.length) {
      const conversation = { id: id('conversation'), title: '新的对话', messages: [] };
      migrated.conversations = [conversation]; migrated.activeConversationId = conversation.id;
    }
    projects = [migrated];
    return migrated;
  } catch { return emptyProject(); }
}

function emptyProject(name = '') {
  return { projectId: null, projectName: name, conversations: [], activeConversationId: null, activeOutlineId: null, lastContext: { sceneType: 'mixed', characterIds: [], detectedAt: null }, lastExtraction: { status: 'idle', candidateIds: [], error: null }, outline: [], settings: [], events: [], unplacedPlot: [], sources: [], changeLog: [], lastInjectionIds: [] };
}

function ensureProjectShape(project) {
  project.events ||= [];
  project.unplacedPlot ||= [];
  project.outline ||= [];
  project.settings ||= [];
  project.sources ||= [];
  project.changeLog ||= [];
  project.conversations ||= [];
  project.settings.forEach((setting) => { setting.projectId ||= project.projectId; });
  project.events.forEach((event) => { event.projectId ||= project.projectId; });
  project.sources.forEach((source) => { source.projectId ||= project.projectId; });
  project.changeLog.forEach((change) => { change.projectId ||= project.projectId; });
  project.conversations.forEach((conversation) => {
    conversation.projectId = project.projectId;
    conversation.inheritedSettingScope = 'project';
    conversation.messages ||= [];
    conversation.messages.forEach((message) => { message.projectId = project.projectId; });
  });
  return project;
}

function loadModelSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    if (Array.isArray(stored.configurations)) {
      return { configurations: stored.configurations, selectedId: stored.selectedId || stored.configurations[0]?.id || null };
    }
    if (stored.provider === 'openai' && stored.model) {
      const config = { id: `model-${crypto.randomUUID()}`, name: stored.model, provider: stored.provider, baseUrl: stored.baseUrl || '', model: stored.model, apiKey: stored.apiKey || '' };
      return { configurations: [config], selectedId: config.id };
    }
    return { configurations: [], selectedId: null };
  } catch {
    return { configurations: [], selectedId: null };
  }
}

function persistModelSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(modelSettings));
}

function selectedModel() {
  return modelSettings.configurations.find((config) => config.id === modelSettings.selectedId) || null;
}

function renderModelPicker() {
  const selected = selectedModel();
  const picker = $('#modelPicker');
  $('#currentModelLabel').textContent = selected?.name || '未配置模型';
  picker.classList.toggle('is-configured', Boolean(selected));
  picker.setAttribute('aria-expanded', 'false');
  picker.disabled = modelSettings.configurations.length === 1;
  picker.title = modelSettings.configurations.length === 1 ? selected.name : '';
}

function renderModelConfigurations() {
  const container = $('#configuredModels');
  container.innerHTML = modelSettings.configurations.map((config) => `<div class="configured-model-row"><span><strong>${escapeHTML(config.name)}</strong><small>${escapeHTML(config.model)} · ${config.provider === 'openai' ? 'OpenAI 兼容 API' : '未配置'}</small></span><button type="button" class="text-button" data-edit-model="${escapeHTML(config.id)}">编辑</button><button type="button" class="text-button danger-text" data-delete-model="${escapeHTML(config.id)}">删除</button></div>`).join('') || '<p class="field-hint">还没有模型配置。添加后可在聊天输入框旁选择。</p>';
  $$('[data-edit-model]').forEach((button) => button.addEventListener('click', () => editModelConfiguration(button.dataset.editModel)));
  $$('[data-delete-model]').forEach((button) => button.addEventListener('click', () => deleteModelConfiguration(button.dataset.deleteModel)));
  renderModelPicker();
}

function fillModelForm(config = null) {
  $('#modelDisplayName').value = config?.name || '';
  $('#provider').value = config?.provider || 'openai';
  $('#apiBase').value = config?.baseUrl || '';
  $('#modelName').value = config?.model || '';
  $('#apiKey').value = config?.apiKey || '';
  $('#modelConfigForm').hidden = false;
}

function editModelConfiguration(configId) {
  const config = modelSettings.configurations.find((item) => item.id === configId);
  if (!config) return;
  $('#modelConfigForm').dataset.editingId = config.id;
  fillModelForm(config);
}

function deleteModelConfiguration(configId) {
  const config = modelSettings.configurations.find((item) => item.id === configId);
  if (!config || !confirm(`删除模型配置“${config.name}”？`)) return;
  modelSettings.configurations = modelSettings.configurations.filter((item) => item.id !== configId);
  if (modelSettings.selectedId === configId) modelSettings.selectedId = modelSettings.configurations[0]?.id || null;
  persistModelSettings();
  renderModelConfigurations();
}

function selectModelConfiguration(configId) {
  if (!modelSettings.configurations.some((config) => config.id === configId)) return;
  modelSettings.selectedId = configId;
  persistModelSettings();
  renderModelPicker();
}

function renderModelMenu() {
  let menu = $('#modelMenu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'modelMenu';
    menu.className = 'model-menu';
    menu.setAttribute('role', 'listbox');
    $('#modelPicker').parentElement.append(menu);
  }
  menu.innerHTML = modelSettings.configurations.length
    ? modelSettings.configurations.map((config) => `<button type="button" role="option" aria-selected="${config.id === modelSettings.selectedId}" data-select-model="${escapeHTML(config.id)}">${escapeHTML(config.name)}<small>${escapeHTML(config.model)}</small></button>`).join('')
    : '<button type="button" data-configure-model>未配置模型<small>前往设置添加</small></button>';
  $$('[data-select-model]').forEach((button) => button.addEventListener('click', () => {
    selectModelConfiguration(button.dataset.selectModel);
    menu.hidden = true;
    $('#modelPicker').setAttribute('aria-expanded', 'false');
  }));
  $('[data-configure-model]')?.addEventListener('click', () => {
    menu.hidden = true;
    openDrawer('settingsDrawer');
    $('#modelConfigForm').hidden = false;
  });
  menu.hidden = false;
  $('#modelPicker').setAttribute('aria-expanded', 'true');
}

let persistTimer = null;
function persistNow() {
  if (state.projectId) {
    const index = projects.findIndex((project) => project.projectId === state.projectId);
    if (index >= 0) projects[index] = state;
    else projects.push(state);
  }
  try {
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ activeProjectId: state.projectId, projects }));
    localStorage.removeItem(STORAGE_KEY);
    const status = $('.save-status');
    if (status) status.innerHTML = '<i></i> 已保存（本机）';
  } catch (error) {
    const status = $('.save-status');
    if (status) status.innerHTML = '<i></i> 保存失败：本地空间不足';
    console.error(error);
  }
}
function persist(immediate = false) {
  if (immediate) {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    persistNow();
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  const status = $('.save-status');
  if (status) status.innerHTML = '<i></i> 保存中…';
  persistTimer = setTimeout(() => { persistTimer = null; persistNow(); }, 300);
}
function flushPersist() { if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; persistNow(); } }
function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function id(prefix = 'id') { return `${prefix}-${crypto.randomUUID()}`; }
function activeConversation() { return state.conversations.find((conversation) => conversation.id === state.activeConversationId) || state.conversations[0] || { id: null, title: '', messages: [] }; }
function parentNode(node) { return node.parentId ? state.settings.find((setting) => setting.id === node.parentId) : null; }
function childrenOf(parentId) { return state.settings.filter((setting) => setting.parentId === parentId); }
function roots() { return state.settings.filter((setting) => !setting.parentId); }
function statusLabel(status) { return ({ confirmed: '正典', suggested: '建议', draft: '草稿', roleplay_line: '角色台词', inferred: '推断', conflict: '可能矛盾', ambiguous: '待消歧', rejected: '已拒绝' })[status] || status; }
function activeOutlineId() { return activeConversation().activeOutlineId || state.activeOutlineId || null; }
function activeOutline() { return state.outline?.find((node) => node.id === activeOutlineId()) || state.outline?.[0]; }

function render() {
  const hasProject = Boolean(state.projectId);
  $('#projectName').textContent = state.projectName || '选择项目';
  $('#crumbProject').textContent = state.projectName || '未选择项目';
  $('#settingCount').textContent = state.settings.length;
  $('#newChat').disabled = !hasProject;
  const collapsedSettings = $('.app-shell').classList.contains('sidebar-collapsed');
  $('#collapsedSettingsShortcut').hidden = !collapsedSettings;
  elements.messageInput.disabled = !hasProject;
  elements.messageInput.placeholder = hasProject ? '写下你的想法…' : '请先新建项目，再开始聊天';
  elements.sendButton.disabled = !hasProject;
  $('#importOpen').disabled = !hasProject;
  $('#importOpen').title = hasProject ? '' : '请先新建项目';
  $('#emptyProjectActions').hidden = hasProject;
  $('#starterSuggestions').hidden = !hasProject;
  $('#welcomeEyebrow').textContent = hasProject ? '创作工作区' : '开始一个新故事';
  $('#welcomeTitle').textContent = hasProject ? '故事从哪里继续？' : '创建一个项目，开始你的故事';
  $('#welcomeCopy').textContent = hasProject ? '聊剧情、梳理设定，或导入已有文本。重要的细节会在后台慢慢归位。' : '设定、对话和来源会保存在本地，你可以随时导出备份。';
  $('#exportOpen').disabled = !hasProject;
  const pending = state.settings.filter((setting) => ['conflict', 'ambiguous'].includes(setting.status) || (['suggested', 'draft', 'roleplay_line'].includes(setting.status) && setting.impact === 'high')).length;
  const conflictCount = state.settings.filter((setting) => setting.status === 'conflict').length;
  $('#pendingCount').textContent = pending;
  $('#conflictCount').textContent = conflictCount ? `矛盾 ${conflictCount}` : '';
  $('#undoLatest').disabled = !state.changeLog.length;
  renderConversations();
  renderMessages();
  renderFullTree();
  renderInjectionIndicator();
  renderOutline();
  renderConflictFeed();
  renderDebugSummary();
  renderProjectList();
  renderModelPicker();
}

function renderConversations() {
  elements.conversationList.innerHTML = (state.conversations || []).map((conversation) => `<div class="conversation-row ${conversation.id === state.activeConversationId ? 'active' : ''}"><button class="conversation-item" data-conversation="${escapeHTML(conversation.id)}"><span class="conv-icon">◌</span><span class="conversation-title" title="${escapeHTML(conversation.title)}">${escapeHTML(conversation.title)}</span></button><span class="conversation-actions"><button type="button" aria-label="重命名对话" data-rename-conversation="${escapeHTML(conversation.id)}">✎</button><button type="button" aria-label="删除对话" data-delete-conversation="${escapeHTML(conversation.id)}">×</button></span></div>`).join('');
  $$('.conversation-item').forEach((button) => button.addEventListener('click', () => {
    state.activeConversationId = button.dataset.conversation;
    closeSidebar();
    render();
  }));
  $$('[data-rename-conversation]').forEach((button) => button.addEventListener('click', (event) => { event.stopPropagation(); renameConversation(button.dataset.renameConversation); }));
  $$('[data-delete-conversation]').forEach((button) => button.addEventListener('click', (event) => { event.stopPropagation(); deleteConversation(button.dataset.deleteConversation); }));
}

function conversationTitle(conversation) {
  return escapeHTML(conversation.title);
}

function renameConversation(conversationId) {
  const conversation = state.conversations.find((item) => item.id === conversationId);
  if (!conversation) return;
  const title = prompt('重命名对话', conversation.title)?.trim();
  if (!title) return;
  conversation.title = title;
  persist(); render();
}

function deleteConversation(conversationId) {
  const conversation = state.conversations.find((item) => item.id === conversationId);
  if (!conversation || !confirm(`删除对话“${conversation.title}”及其中的消息？`)) return;
  state.conversations = state.conversations.filter((item) => item.id !== conversationId);
  if (!state.conversations.length) {
    const replacement = { id: id('conversation'), title: '新的对话', messages: [] };
    state.conversations.push(replacement);
    state.activeConversationId = replacement.id;
  } else if (state.activeConversationId === conversationId) {
    state.activeConversationId = state.conversations[0].id;
  }
  persist(); render();
}

function retryMessage(messageId) {
  const conversation = activeConversation();
  const messageIndex = conversation.messages.findIndex((message) => message.id === messageId);
  const message = conversation.messages[messageIndex];
  if (!message?.previousUserMessageId) return;
  const userMessage = conversation.messages.find((item) => item.id === message.previousUserMessageId);
  if (!userMessage) return;
  conversation.messages.splice(messageIndex);
  render();
  sendMessage(userMessage.content, true, message.modelId, userMessage.id);
}

async function copyMessage(messageId) {
  const message = activeConversation().messages.find((item) => item.id === messageId);
  if (!message) return;
  try {
    await navigator.clipboard.writeText(message.content);
    toast('消息已复制');
  } catch {
    toast('无法访问剪贴板，请手动选择文本复制', 'error');
  }
}

function deleteMessage(messageId) {
  const conversation = activeConversation();
  const index = conversation.messages.findIndex((message) => message.id === messageId);
  if (index < 0) return;
  conversation.messages.splice(index, 1);
  persist(); render();
}

function renderMessages() {
  const conversation = activeConversation();
  $('#conversationTitle').textContent = conversation.title || '';
  $('#conversationTitle').classList.toggle('editable-title', Boolean(conversation.id));
  $('#conversationTitle').title = conversation.id ? '点击重命名对话' : '';
  elements.welcome.hidden = conversation.messages.length > 0;
  elements.messageList.innerHTML = conversation.messages.map((message) => {
    const citations = message.citedIds?.map((settingId) => state.settings.find((setting) => setting.id === settingId)).filter(Boolean) || [];
    const citationList = citations.map((setting) => {
      const sourceRef = setting.sourceRefs?.[0];
      const source = sourceRef && state.sources.find((item) => item.id === sourceRef.sourceId);
      const sourceLabel = source ? `${source.name} · ${sourceRef.textSnippet}` : (setting.source || '手动添加');
      return `<button class="citation" data-node="${escapeHTML(setting.id)}"><strong>${escapeHTML(setting.title)} · ${statusLabel(setting.status)}</strong><small>${escapeHTML(sourceLabel)}</small></button>`;
    }).join('');
    const retryButton = message.role === 'assistant' && message.previousUserMessageId ? `<button type="button" data-retry-message="${escapeHTML(message.id)}">重试</button>` : '';
    return `<article class="message ${message.role === 'user' ? 'user' : 'assistant'}" data-message-id="${escapeHTML(message.id)}"><div class="message-avatar">${message.role === 'user' ? '你' : 'C'}</div><div class="message-body"><div class="message-text">${escapeHTML(message.content)}</div>${citations.length ? `<details class="message-citations"><summary>引用来源 ${citations.length} 条</summary><div class="citation-list">${citationList}</div></details>` : ''}<div class="message-actions"><button type="button" data-copy-message="${escapeHTML(message.id)}">复制</button>${retryButton}<button type="button" data-delete-message="${escapeHTML(message.id)}">删除</button></div><div class="message-meta">${message.role === 'user' ? '你' : 'chat for'} · ${new Date(message.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</div></div></article>`;
  }).join('');
  elements.messageList.scrollTop = elements.messageList.scrollHeight;
  $$('[data-node]').forEach((button) => button.addEventListener('click', () => openNode(button.dataset.node)));
  $$('[data-retry-message]').forEach((button) => button.addEventListener('click', () => retryMessage(button.dataset.retryMessage)));
  $$('[data-copy-message]').forEach((button) => button.addEventListener('click', () => copyMessage(button.dataset.copyMessage)));
  $$('[data-delete-message]').forEach((button) => button.addEventListener('click', () => deleteMessage(button.dataset.deleteMessage)));
}

function renderProjectList() {
  const list = $('#projectList');
  list.innerHTML = projects.length ? projects.map((project) => `<div class="project-row ${project.projectId === state.projectId ? 'active' : ''}"><button class="project-open" data-open-project="${escapeHTML(project.projectId)}"><span class="project-dot"></span><span>${escapeHTML(project.projectName)}</span></button><button class="project-row-action" data-rename-project="${escapeHTML(project.projectId)}" aria-label="重命名">···</button><button class="project-row-action remove" data-delete-project="${escapeHTML(project.projectId)}" aria-label="删除">×</button></div>`).join('') : '<p class="field-hint">还没有项目，创建一个开始整理你的创作。</p>';
  $$('[data-open-project]').forEach((button) => button.addEventListener('click', () => activateProject(button.dataset.openProject)));
  $$('[data-rename-project]').forEach((button) => button.addEventListener('click', () => renameProject(button.dataset.renameProject)));
  $$('[data-delete-project]').forEach((button) => button.addEventListener('click', () => deleteProject(button.dataset.deleteProject)));
}

function activateProject(projectId) {
  const project = projects.find((item) => item.projectId === projectId);
  if (!project) return;
  lastSnapshot = null;
  closeSidebar();
  state = project;
  persist(); render(); closeModals();
}

function createProject(name) {
  if (!name.trim()) return toast('请输入项目名称', 'error');
  const project = emptyProject(name.trim());
  project.projectId = id('project');
  const conversation = { id: id('conversation'), projectId: project.projectId, inheritedSettingScope: 'project', title: '新的对话', messages: [] };
  project.conversations = [conversation]; project.activeConversationId = conversation.id;
  projects.push(project); lastSnapshot = null; state = project; persist(); render(); closeModals();
  $('#newProjectName').value = '';
  if (importAfterCreate) { importAfterCreate = false; openModal('importModal'); }
}

function renameProject(projectId) {
  const project = projects.find((item) => item.projectId === projectId);
  if (!project) return;
  const name = prompt('输入新的项目名称', project.projectName)?.trim();
  if (!name) return;
  project.projectName = name;
  if (state.projectId === projectId) state.projectName = name;
  persist(); render();
}

function deleteProject(projectId) {
  const project = projects.find((item) => item.projectId === projectId);
  if (!project || !confirm(`删除项目“${project.projectName}”？项目内的对话和设定也会删除。`)) return;
  projects = projects.filter((item) => item.projectId !== projectId);
  if (state.projectId === projectId) { lastSnapshot = null; state = projects[0] || emptyProject(); }
  persist(); render();
}

function openImportModal() {
  if (!state.projectId) { importAfterCreate = true; openModal('projectModal'); toast('请先新建项目，导入内容会归入该项目'); return; }
  openModal('importModal');
}

function createProjectFromDialog() {
  const name = $('#newProjectName').value.trim();
  if (!name) return toast('请输入项目名称', 'error');
  createProject(name);
}

function treeRow(node, depth = 0) {
  const childCount = childrenOf(node.id).length;
  const indent = window.matchMedia('(max-width: 767px)').matches ? 12 : 20;
  return `<div class="tree-row" data-node="${escapeHTML(node.id)}" style="padding-left:${5 + depth * indent}px"><span class="tree-caret">${childCount ? '⌄' : ''}</span><span class="tree-symbol">${node.rootType === '人物' ? '◉' : node.rootType === '世界观' ? '◈' : node.rootType === '地点' ? '⌂' : '◇'}</span><span class="tree-name">${escapeHTML(node.title)}</span><span class="tree-status-label ${escapeHTML(node.status)}">${statusLabel(node.status)}</span>${childCount ? `<span class="tree-child-count">${childCount}</span>` : ''}</div>`;
}

function renderFullTree() {
  const query = elements.treeSearch?.value.trim().toLowerCase() || '';
  const renderBranch = (node, depth) => {
    const matches = !query || `${node.title} ${node.content}`.toLowerCase().includes(query);
    const childRows = childrenOf(node.id).map((child) => renderBranch(child, depth + 1)).join('');
    if (query && !matches && !childRows) return '';
    return `${treeRow(node, depth)}${matches ? `<div class="tree-node-extra" style="margin-left:${depth * 15}px">${escapeHTML(node.content)}<button data-node="${escapeHTML(node.id)}">查看来源</button></div>` : ''}${childRows}`;
  };
  elements.fullTree.innerHTML = roots().map((node) => renderBranch(node, 0)).join('') || '<p class="field-hint">没有找到匹配的设定。</p>';
  $$('#fullTree [data-node]').forEach((row) => row.addEventListener('click', (event) => { event.stopPropagation(); openNode(row.dataset.node); }));
}

function renderInjectionIndicator() {
  const ids = state.lastInjectionIds || [];
  $('#injectionCount').textContent = ids.length;
  $('#currentOutlineLabel').textContent = activeOutline()?.title || '未识别章节';
}

function renderOutline() {
  const list = $('#outlineList');
  const selectedOutlineId = activeOutlineId();
  const draw = (node, depth = 0) => {
    const linkedSettings = state.settings.filter((setting) => setting.outlineIds?.includes(node.id));
    const linkedEvents = (state.events || []).filter((event) => event.outlineIds?.includes(node.id));
    const linked = linkedSettings.length + linkedEvents.length;
    const linkedNodes = linkedSettings;
    const linkedList = node.id === selectedOutlineId && linked ? `<div class="outline-linked-list">${linkedNodes.map((setting) => `<button data-node="${escapeHTML(setting.id)}"><span class="tree-status-label ${escapeHTML(setting.status)}">${statusLabel(setting.status)}</span>${escapeHTML(setting.title)}</button>`).join('')}${linkedEvents.map((event) => `<div class="outline-event"><span>剧情</span><strong>${escapeHTML(event.title)}</strong><small>${escapeHTML(event.content)}</small></div>`).join('')}</div>` : '';
    return `<div class="outline-row-wrap"><button class="outline-row ${node.id === selectedOutlineId ? 'active' : ''}" data-outline="${escapeHTML(node.id)}" style="--depth:${depth}"><span class="outline-marker">${node.type === 'chapter' ? '§' : '·'}</span><span class="outline-title">${escapeHTML(node.title)}</span><span class="outline-linked">${linked} 条设定</span></button><button class="outline-rename" type="button" data-rename-outline="${escapeHTML(node.id)}" aria-label="重命名章节">✎</button></div>${linkedList}${(node.children || []).map((child) => draw(child, depth + 1)).join('')}`;
  };
  const events = (state.events || []).filter((event) => !event.outlineIds?.length);
  const unplaced = events.length ? `<div class="unplaced-plot"><strong>未归位剧情 ${events.length} 条</strong>${events.map((event) => `<p>${escapeHTML(event.content)}</p>`).join('')}</div>` : '';
  list.innerHTML = (state.outline || []).map((node) => draw(node)).join('') + unplaced || '<p class="field-hint">还没有大纲节点。导入大纲文本后会自动整理到这里。</p>';
  $$('#outlineList [data-outline]').forEach((button) => button.addEventListener('click', () => {
    activeConversation().activeOutlineId = button.dataset.outline;
    state.activeOutlineId = button.dataset.outline;
    persist(); render();
  }));
  $$('#outlineList [data-node]').forEach((button) => button.addEventListener('click', () => openNode(button.dataset.node)));
  $$('#outlineList [data-rename-outline]').forEach((button) => button.addEventListener('click', () => openOutlineEditor(button.dataset.renameOutline)));
}

function renderConflictFeed() {
  const conflicts = state.settings.filter((setting) => setting.status === 'conflict' && !setting.conflictIgnored);
  $('#conflictFeed').innerHTML = conflicts.map((setting) => `<div class="conflict-card"><span class="conflict-mark">!</span><div class="conflict-copy"><strong>可能与正典矛盾</strong><p>${escapeHTML(setting.title)} · 原正典保持不变</p></div><button class="text-button" data-conflict-view="${escapeHTML(setting.id)}">查看</button><button class="icon-button tiny" data-conflict-ignore="${escapeHTML(setting.id)}" aria-label="忽略">×</button></div>`).join('');
  $$('[data-conflict-view]').forEach((button) => button.addEventListener('click', () => openNode(button.dataset.conflictView)));
  $$('[data-conflict-ignore]').forEach((button) => button.addEventListener('click', () => {
    const node = state.settings.find((setting) => setting.id === button.dataset.conflictIgnore);
    if (!node) return;
    node.conflictIgnored = true; node.status = 'suggested'; persist(); render();
  }));
}

function renderDebugSummary() {
  const context = state.lastContext || {};
  const extraction = state.lastExtraction || { status: 'idle', candidateIds: [] };
  const request = state.lastRequest;
  const injected = (state.lastInjectionIds || []).map((settingId) => state.settings.find((setting) => setting.id === settingId)).filter(Boolean);
  const extracted = (extraction.candidateIds || []).map((settingId) => state.settings.find((setting) => setting.id === settingId)).filter(Boolean);
  const sceneNames = { roleplay: '角色扮演', prose_expand: '剧情扩写', plot_discussion: '剧情讨论', setting_qa: '设定讨论', mixed: '混合' };
  $('#debugSummary').innerHTML = `<div><span>当前大纲</span><b>${escapeHTML(activeOutline()?.title || '未识别')}</b></div><div><span>场景识别</span><b>${sceneNames[context.sceneType] || '混合'}</b></div><div><span>检索注入</span><b>${injected.length} 条设定</b></div><div><span>抽取任务</span><b>${extraction.status === 'success' ? '已完成' : extraction.status === 'failed' ? '失败' : '待运行'}</b></div><div><span>抽取结果</span><b>${extracted.length ? `${extracted.length} 条候选` : '无新候选'}</b></div><div><span>最近请求</span><b>${request ? `${request.status === 'success' ? '成功' : request.status === 'unconfigured' ? '未配置' : '失败'} · ${request.model || '无模型'} · ${request.inputTokens} / ${request.outputTokens} tokens` : '尚无请求'}</b></div>${request?.error ? `<div><span>错误</span><b>${escapeHTML(request.error)}</b></div>` : ''}`;
  $('#retryExtraction').hidden = extraction.status !== 'failed';
}

function openContextModal() {
  const context = state.lastContext || {};
  const characters = (context.characterIds || []).map((settingId) => state.settings.find((setting) => setting.id === settingId)).filter(Boolean);
  const injected = (state.lastInjectionIds || []).map((settingId) => state.settings.find((setting) => setting.id === settingId)).filter(Boolean);
  const sceneNames = { roleplay: '角色扮演', prose_expand: '剧情扩写', plot_discussion: '剧情讨论', setting_qa: '设定讨论', mixed: '混合' };
  $('#contextOutline').textContent = activeOutline()?.title || '未识别';
  $('#contextCharacters').textContent = characters.length ? characters.map((setting) => setting.title).join('、') : '未识别';
  $('#contextScene').textContent = sceneNames[context.sceneType] || '混合';
  $('#contextInjected').textContent = `${injected.length} 条`;
  $('#contextSettingList').innerHTML = injected.length ? injected.map((setting) => `<div class="context-setting-row"><span class="tree-status-label ${escapeHTML(setting.status)}">${statusLabel(setting.status)}</span><strong>${escapeHTML(setting.title)}</strong><small>${escapeHTML(setting.content)}</small></div>`).join('') : '<p class="field-hint">本轮没有命中正典设定。</p>';
  openModal('contextModal');
}

function openDrawer(drawerId) {
  closeModals();
  closeSidebar();
  if (drawerId === 'exportDrawer') renderExportContext();
  if (drawerId === 'settingsDrawer') renderModelConfigurations();
  document.getElementById(drawerId).classList.add('open');
  syncPageLock();
}

function renderExportContext() {
  const characters = (state.lastContext?.characterIds || []).map((settingId) => state.settings.find((setting) => setting.id === settingId)).filter(Boolean);
  const parts = [activeOutline()?.title || '未选择章节'];
  if (characters.length) parts.push(`人物 ${characters.map((setting) => setting.title).join('、')}`);
  const names = { roleplay: '角色扮演', prose_expand: '剧情扩写', plot_discussion: '剧情讨论', setting_qa: '设定讨论', mixed: '混合' };
  parts.push(names[state.lastContext?.sceneType] || '混合');
  $('#exportContext').textContent = `当前范围：${state.projectName || '未选择项目'} · ${parts.join(' / ')}`;
}

function closeDrawers() {
  $$('.drawer').forEach((drawer) => drawer.classList.remove('open'));
  syncPageLock();
}

function openModal(modalId) {
  closeDrawers();
  closeSidebar();
  document.getElementById(modalId).classList.add('open');
  syncPageLock();
}

function closeModals() {
  $$('.modal').forEach((modal) => modal.classList.remove('open'));
  syncPageLock();
}

function syncPageLock() {
  const panelOpen = Boolean($('.drawer.open, .modal.open') || elements.sidebar.classList.contains('mobile-open'));
  elements.overlay.hidden = !panelOpen;
  document.body.classList.toggle('panel-open', panelOpen);
}

function closeSidebar() {
  elements.sidebar.classList.remove('mobile-open');
  syncPageLock();
}

function toggleSidebar() {
  if (window.matchMedia('(max-width: 767px)').matches) {
    closeModals();
    closeDrawers();
    elements.sidebar.classList.toggle('mobile-open');
    syncPageLock();
    return;
  }
  $('.app-shell').classList.toggle('sidebar-collapsed');
  render();
}

function toast(message, type = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  elements.toastRegion.append(item);
  setTimeout(() => item.remove(), 3300);
}

function snapshot() { lastSnapshot = structuredClone(state); }

function logChange(action, targetId, before, after) {
  state.changeLog.push({ id: id('change'), action, targetId, before, after, createdAt: Date.now() });
  if (state.changeLog.length > 100) state.changeLog = state.changeLog.slice(-100);
}

function openNode(nodeId) {
  const node = state.settings.find((setting) => setting.id === nodeId);
  if (!node) return;
  selectedNodeId = nodeId;
  $('#nodeTypeLabel').textContent = node.rootType.toUpperCase();
  $('#nodeTitle').textContent = node.title;
  $('#nodeStatus').textContent = statusLabel(node.status);
  $('#nodeStatus').className = `node-status ${node.status}`;
  $('#nodeContent').textContent = node.content;
  const sourceRef = node.sourceRefs?.[0];
  const source = sourceRef && state.sources.find((item) => item.id === sourceRef.sourceId);
  $('#nodeSource').textContent = source ? `${source.name} · “${sourceRef.textSnippet}”` : (node.source || '手动添加');
  $('#confirmNode').hidden = node.status === 'confirmed' || node.status === 'rejected';
  const parentOptions = state.settings.filter((item) => item.id !== node.id && !isDescendant(item.id, node.id));
  $('#nodeParent').innerHTML = `<option value="">根节点</option>${parentOptions.map((item) => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.title)}</option>`).join('')}`;
  $('#nodeParent').value = node.parentId || '';
  openModal('nodeModal');
}

function isDescendant(candidateId, nodeId) {
  let current = state.settings.find((item) => item.id === candidateId);
  while (current?.parentId) {
    if (current.parentId === nodeId) return true;
    current = state.settings.find((item) => item.id === current.parentId);
  }
  return false;
}

function moveNode(nodeId, newParentId) {
  const node = state.settings.find((item) => item.id === nodeId);
  if (!node || node.parentId === (newParentId || null)) return;
  snapshot();
  const before = structuredClone(node);
  node.parentId = newParentId || null;
  logChange('update', node.id, before, node);
  persist(); render(); openNode(node.id); toast('设定已移动');
}

function openOutlineEditor(outlineId = null) {
  const node = outlineId && state.outline.find((item) => item.id === outlineId);
  editingOutlineId = node?.id || null;
  $('#outlineModalTitle').textContent = node ? '重命名章节' : '添加章节';
  $('#outlineTitleInput').value = node?.title || '';
  openModal('outlineModal');
  $('#outlineTitleInput').focus();
}

function saveOutlineNode() {
  const title = $('#outlineTitleInput').value.trim();
  if (!title) return toast('请输入章节名称', 'error');
  if (editingOutlineId) {
    const node = state.outline.find((item) => item.id === editingOutlineId);
    if (!node) return;
    snapshot(); const before = structuredClone(node); node.title = title; logChange('outline_update', node.id, before, node);
  } else {
    const node = { id: id('outline'), title, type: 'chapter', summary: '', children: [] };
    state.outline.push(node); activeConversation().activeOutlineId = node.id; state.activeOutlineId = node.id;
    logChange('outline_create', node.id, null, node);
  }
  persist(); render(); closeModals();
}

function relatedSettings(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  const scored = state.settings.filter((node) => node.status === 'confirmed').map((node) => {
    const haystack = `${node.title} ${node.content} ${node.rootType}`.toLowerCase();
    const overlap = words.reduce((score, word) => score + (haystack.includes(word) ? Math.min(2, word.length / 3) : 0), 0);
    const outlineBoost = activeOutline() && node.outlineIds?.includes(activeOutline().id) ? 2 : 0;
    const nameBoost = node.rootType === '人物' && new RegExp(`(^|\\W)${node.title.toLowerCase()}($|\\W)`).test(text.toLowerCase()) ? 4 : 0;
    return { node, score: overlap + outlineBoost + nameBoost };
  }).sort((a, b) => b.score - a.score);
  return scored.filter((item) => item.score > 0).slice(0, 5).map((item) => item.node);
}

function readConnectionSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); }
  catch { return {}; }
}

async function requestModelReply(conversation, injected, modelConfig = selectedModel()) {
  const settings = modelConfig || {};
  if (settings.provider !== 'openai' || !settings.apiKey || !settings.model) {
    const error = '尚未配置模型连接。请在设置中填写服务商、模型名称和 API Key 后重试。';
    state.lastRequest = { status: 'unconfigured', model: settings.model || '', url: settings.baseUrl || '', elapsedMs: 0, inputTokens: 0, outputTokens: 0, error };
    return { error };
  }
  const baseUrl = (settings.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const settingContext = injected.map((setting) => `[${setting.rootType} · ${setting.title} · ${statusLabel(setting.status)}]\n${setting.content}`).join('\n\n');
  const outlineContext = activeOutline()?.title || '未指定';
  const messages = [
    { role: 'system', content: `你是个人创作设定助手。遵循正典设定，不要把角色台词或扩写内容擅自声明为已确认事实。当前大纲节点：${outlineContext}\n\n相关设定：\n${settingContext || '暂无匹配的正典设定。'}\n\n若回复引用设定，请保持与来源一致。` },
    ...conversation.messages.filter((message) => ['user', 'assistant'].includes(message.role)).slice(-20).map((message) => ({ role: message.role, content: message.content }))
  ];
  const startedAt = Date.now();
  const approximateInputTokens = Math.ceil(messages.reduce((sum, message) => sum + message.content.length, 0) / 3);
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}` }, body: JSON.stringify({ model: settings.model, messages }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `模型请求失败（${response.status}）`);
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('模型没有返回文本内容');
    state.lastRequest = { status: 'success', model: settings.model, url, elapsedMs: Date.now() - startedAt, inputTokens: data.usage?.prompt_tokens ?? approximateInputTokens, outputTokens: data.usage?.completion_tokens ?? Math.ceil(content.length / 3), error: null };
    return { content };
  } catch (error) {
    state.lastRequest = { status: 'failed', model: settings.model, url, elapsedMs: Date.now() - startedAt, inputTokens: approximateInputTokens, outputTokens: 0, error: error.message };
    return { error: error.message };
  }
}

function extractCandidate(text, role = 'draft') {
  const sentence = text.split(/[。！？\n]/).map((part) => part.trim()).find((part) => part.length > 8);
  if (!sentence) return;
  const root = state.settings.find((setting) => setting.rootType === '人物' && sentence.includes(setting.title)) || roots().find((setting) => sentence.includes(setting.title));
  const title = sentence.length > 22 ? `${sentence.slice(0, 21)}…` : sentence;
  const candidate = { id: id('setting'), parentId: root?.id || null, rootType: root?.rootType || '事件', title, content: sentence, status: role, confidence: 0.92, source: '对话建议', scope: ['shared'], outlineIds: activeOutline() ? [activeOutline().id] : [], createdAt: Date.now() };
  const opposites = [['受伤', '痊愈'], ['左臂受伤', '左臂完好'], ['活着', '死亡'], ['离开', '留下']];
  const possibleConflict = candidate.confidence >= 0.9 && state.settings.some((setting) => {
    if (setting.status !== 'confirmed' || setting.rootType !== candidate.rootType || setting.parentId !== candidate.parentId) return false;
    return opposites.some(([first, second]) => (setting.content.includes(first) && candidate.content.includes(second)) || (setting.content.includes(second) && candidate.content.includes(first)));
  });
  if (possibleConflict) candidate.status = 'conflict';
  state.settings.push(candidate);
  logChange('create', candidate.id, null, candidate);
  return candidate;
}

async function sendMessage(content = elements.messageInput.value.trim(), retrying = false, retryModelId = null, retryUserMessageId = null) {
  if (!state.projectId) return toast('请先新建项目', 'error');
  if (!content) return;
  const connection = (retryModelId && modelSettings.configurations.find((config) => config.id === retryModelId)) || selectedModel();
  if (!connection || connection.provider !== 'openai' || !connection.apiKey || !connection.model) {
    toast('请先在设置里配置模型连接', 'error');
    openDrawer('settingsDrawer');
    return;
  }
  const conversation = activeConversation();
  snapshot();
  if (retrying && conversation.messages.at(-1)?.retryable) conversation.messages.pop();
  const userMessage = retrying ? conversation.messages.find((message) => message.id === retryUserMessageId) : { id: id('message'), role: 'user', content, createdAt: Date.now(), modelId: connection.id };
  if (!userMessage) return;
  if (!retrying) conversation.messages.push(userMessage);
  if (conversation.title === '新的对话') conversation.title = content.length > 22 ? `${content.slice(0, 22)}…` : content;
  const injected = relatedSettings(content);
  const sceneType = /扮演|角色|对话/.test(content) ? 'roleplay' : /扩写|续写|写一段|剧情/.test(content) ? 'prose_expand' : /设定|世界观/.test(content) ? 'setting_qa' : 'mixed';
  const characterIds = [...new Set([
    ...state.settings.filter((setting) => setting.rootType === '人物' && content.includes(setting.title)).map((setting) => setting.id),
    ...injected.filter((setting) => setting.rootType === '人物').map((setting) => setting.id)
  ])];
  state.lastContext = { sceneType, characterIds, detectedAt: Date.now() };
  state.lastInjectionIds = injected.map((setting) => setting.id);
  userMessage.injectedSettingIds = state.lastInjectionIds;
  persist(); render();
  elements.sendButton.disabled = true;
  elements.sendButton.textContent = '…';
  const result = await requestModelReply(conversation, injected, connection);
  const response = result.content || result.error;
  const assistantMessage = { id: id('message'), role: 'assistant', content: response, createdAt: Date.now(), modelId: connection.id, previousUserMessageId: userMessage.id, citedIds: injected.map((setting) => setting.id), retryable: Boolean(result.error) };
  conversation.messages.push(assistantMessage);
  const roleplay = /扮演|角色|对话/.test(content);
  const prose = /扩写|续写|写一段|剧情/.test(content);
  const candidate = !result.error && (roleplay || prose) ? extractCandidate(response, roleplay ? 'roleplay_line' : 'draft') : null;
  state.lastExtraction = { status: result.error ? 'idle' : 'success', candidateIds: candidate ? [candidate.id] : [], error: null, completedAt: Date.now() };
  if (candidate) assistantMessage.extractedCandidateIds = [candidate.id];
  persist();
  render();
  elements.sendButton.disabled = false;
  elements.sendButton.innerHTML = '↑';
  elements.messageInput.value = '';
  elements.messageInput.style.height = 'auto';
  if (result.error) toast('模型未能生成回复，原消息已保留，可在设置中检查连接后重试', 'error');
  else if (candidate?.status === 'conflict') toast('可能与正典矛盾，原正典未改动', 'conflict');
  else if (candidate) toast(`已整理 1 条${statusLabel(candidate.status)}，正典未更改`);
}

function guessRootType(text) {
  if (/\bA\b|\bB\b|\bC\b|人物|角色|主角|她|他/.test(text)) return '人物';
  if (/灯塔|港|城|山|河|地点|房间/.test(text)) return '地点';
  if (/第.{0,3}章|剧情|经历|事件|发生|相遇/.test(text)) return '事件';
  if (/规则|只能|必须|不能|每逢|每隔|世界|魔法|能力/.test(text)) return '世界观';
  return '世界观';
}

function splitImportForSemanticExtraction(text, maxChars = 7000) {
  const paragraphs = [...text.matchAll(/[^\n]+/g)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));
  const pieces = [];
  for (const paragraph of paragraphs) {
    if (paragraph.text.length <= maxChars) {
      pieces.push(paragraph);
      continue;
    }
    const sentences = [...paragraph.text.matchAll(/[^。！？.!?]+[。！？.!?]?/g)];
    for (const sentence of sentences) {
      if (sentence[0].length <= maxChars) {
        pieces.push({ text: sentence[0], start: paragraph.start + sentence.index, end: paragraph.start + sentence.index + sentence[0].length });
        continue;
      }
      for (let offset = 0; offset < sentence[0].length; offset += maxChars) {
        const part = sentence[0].slice(offset, offset + maxChars);
        pieces.push({ text: part, start: paragraph.start + sentence.index + offset, end: paragraph.start + sentence.index + offset + part.length });
      }
    }
  }

  const chunks = [];
  let current = null;
  for (const piece of pieces) {
    if (!current || current.text.length + piece.text.length > maxChars) {
      if (current) chunks.push(current);
      current = { ...piece };
    } else {
      current.end = piece.end;
      current.text = text.slice(current.start, current.end);
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function parseModelJson(content) {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); }
  catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error('模型返回的整理结果不是有效 JSON，请重试或更换模型。');
    try { return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)); }
    catch { throw new Error('模型返回的整理结果无法解析，请重试或更换模型。'); }
  }
}

async function requestImportExtraction(chunk, chunkIndex, chunkCount, knownEntities, modelConfig) {
  const settings = modelConfig || {};
  if (settings.provider !== 'openai' || !settings.apiKey || !settings.model) {
    const error = '语义整理需要先在设置中配置并选择一个模型。';
    state.lastRequest = { status: 'unconfigured', model: settings.model || '', url: settings.baseUrl || '', elapsedMs: 0, inputTokens: 0, outputTokens: 0, error };
    throw new Error(error);
  }
  const baseUrl = (settings.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const existingOutline = state.outline.map((node) => ({ id: node.id, title: node.title, summary: node.summary || '' }));
  const existingSettings = state.settings.filter((node) => node.status === 'confirmed').map((node) => ({ id: node.id, parentId: node.parentId || null, rootType: node.rootType, title: node.title, content: node.content.slice(0, 240) }));
  const instructions = `你是创作文本的语义整理器。理解文本中的主题、叙事功能和实体关系，不按关键词机械分类。请把剧情事件、人物经历、人物属性、世界观规则分别抽取。一个段落混有设定和剧情时，拆成多个有原文依据的候选。分散在本批文本不同位置、但属于同一设定实体/主题的内容应使用一致的 entityName，以便归组。每条候选的 evidenceQuote 必须是原文中连续、逐字一致的短片段，禁止改写、拼接或补写。没有直接原文依据的推断请省略。`;
  const schema = `只返回一个 JSON 对象，格式为 {"candidates":[{"kind":"setting|event|experience","rootType":"人物|世界观|地点|物品|事件|其他","entityName":"实体或主题名称","title":"简短属性/事件名","content":"忠实概括，可用 evidenceQuote 原文","evidenceQuote":"原文连续片段","characterNames":["人物名"],"outlineId":"已有大纲 ID 或空字符串","outlineTitle":"已有章节/场景名称、新章节名称或空字符串","confidence":0.0,"impact":"low|medium|high","conflictsWithSettingId":"正典节点 ID 或空字符串","sameProperty":false,"mutuallyExclusive":false,"ambiguousEntityIds":[]}]}. kind=experience 表示挂到人物的经历，kind=event 表示剧情事件。只在确认与指定正典节点属于同一实体、同一属性且含义互斥时填写 conflictsWithSettingId，并将 sameProperty 和 mutuallyExclusive 设为 true。大纲只可引用提供的现有 ID，或返回文本中明确出现的新章节/场景名称。置信度取 0 到 1。`;
  const context = JSON.stringify({ existingOutline, existingSettings, knownEntities });
  const input = JSON.stringify({ chunk: `${chunkIndex + 1}/${chunkCount}`, knownContext: context, text: chunk.text });
  const messages = [{ role: 'system', content: `${instructions}\n\n${schema}` }, { role: 'user', content: input }];
  const startedAt = Date.now();
  const approximateInputTokens = Math.ceil(messages.reduce((total, message) => total + message.content.length, 0) / 3);
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}` }, body: JSON.stringify({ model: settings.model, messages }) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `模型请求失败（${response.status}）`);
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('模型没有返回结构化整理结果。');
  const result = parseModelJson(content);
  if (!Array.isArray(result.candidates)) throw new Error('模型整理结果缺少候选列表，请重试或更换模型。');
  return {
    candidates: result.candidates,
    model: settings.model,
    url,
    elapsedMs: Date.now() - startedAt,
    inputTokens: data.usage?.prompt_tokens ?? approximateInputTokens,
    outputTokens: data.usage?.completion_tokens ?? Math.ceil(content.length / 3)
  };
}

async function importAndSort(rawText, sourceName = '粘贴导入', onProgress = () => {}) {
  if (!state.projectId) return toast('请先新建项目', 'error');
  const text = rawText.replace(/\r/g, '').trim();
  if (!text) return toast('先粘贴或选择一段文本', 'error');
  const before = structuredClone(state);
  const previousSnapshot = lastSnapshot;
  const modelConfig = selectedModel();
  try {
    await onProgress('语义分块', 12);
    const chunks = splitImportForSemanticExtraction(text);
    if (!chunks.length) throw new Error('没有可整理的文本，请检查粘贴内容或文件格式后重试。');

    let inputTokens = 0;
    let outputTokens = 0;
    let elapsedMs = 0;
    let requestUrl = modelConfig?.baseUrl || '';
    const extracted = [];
    const knownEntities = roots().map((node) => ({ id: node.id, rootType: node.rootType, name: node.title }));
    for (const [index, chunk] of chunks.entries()) {
      await onProgress(`语义理解 ${index + 1}/${chunks.length}`, 18 + Math.round((index / chunks.length) * 46));
      let result;
      try {
        result = await requestImportExtraction(chunk, index, chunks.length, knownEntities, modelConfig);
      } catch (error) {
        if (state.lastRequest?.status !== 'unconfigured') {
          state.lastRequest = { status: 'failed', model: modelConfig?.model || '', url: requestUrl, elapsedMs, inputTokens, outputTokens, error: error.message };
        }
        throw error;
      }
      extracted.push(...result.candidates.map((candidate) => ({ candidate, chunk })));
      inputTokens += result.inputTokens;
      outputTokens += result.outputTokens;
      elapsedMs += result.elapsedMs;
      requestUrl = result.url;
      state.lastRequest = { status: 'success', model: result.model, url: requestUrl, elapsedMs, inputTokens, outputTokens, error: null };
      for (const candidate of result.candidates) {
        const name = typeof candidate.entityName === 'string' ? candidate.entityName.trim() : '';
        const rootType = typeof candidate.rootType === 'string' ? candidate.rootType.trim() : '';
        if (name && rootType && !knownEntities.some((entity) => entity.name.toLowerCase() === name.toLowerCase() && entity.rootType === rootType)) knownEntities.push({ rootType, name });
      }
    }

    await onProgress('核对原文证据与关系', 70);
    const source = { id: id('source'), projectId: state.projectId, type: 'import', name: sourceName, text, createdAt: Date.now() };
    const imported = [];
    const plotItems = [];
    const pendingItems = [];
    const groupedKeys = new Set();
    const entityRoots = new Map();
    const acceptedKeys = new Set();
    const rootTypes = new Set(['人物', '世界观', '地点', '物品', '事件', '其他']);
    const normalizeName = (value) => String(value || '').trim().toLocaleLowerCase();
    const findEntityRoot = (rootType, name) => state.settings.find((node) => !node.parentId && node.rootType === rootType && normalizeName(node.title) === normalizeName(name));
    const addEntityRoot = (rootType, name) => {
      const key = `${rootType}:${normalizeName(name)}`;
      if (entityRoots.has(key)) return entityRoots.get(key);
      let root = findEntityRoot(rootType, name);
      if (!root) {
        root = { id: id('setting'), projectId: state.projectId, parentId: null, rootType, title: name, content: '', status: 'confirmed', kind: 'entity', source_authority: 'user_import', scope: ['shared'], outlineIds: [], createdAt: Date.now() };
        state.settings.push(root);
        logChange('create', root.id, null, root);
      }
      entityRoots.set(key, root);
      return root;
    };
    const matchingOutline = (candidate) => {
      if (candidate.outlineId) {
        const byId = state.outline.find((node) => node.id === candidate.outlineId);
        if (byId) return byId;
      }
      const title = typeof candidate.outlineTitle === 'string' ? candidate.outlineTitle.trim() : '';
      return title ? state.outline.find((node) => normalizeName(node.title) === normalizeName(title)) || null : null;
    };
    const findOrCreateOutline = (candidate, quote) => {
      let outline = matchingOutline(candidate);
      const title = typeof candidate.outlineTitle === 'string' ? candidate.outlineTitle.trim().slice(0, 80) : '';
      if (!outline && title && text.includes(title) && Number(candidate.confidence) >= 0.65) {
        outline = { id: id('outline'), projectId: state.projectId, type: /章/.test(title) ? 'chapter' : 'scene', title, summary: quote.slice(0, 180), eventIds: [], children: [], createdAt: Date.now() };
        state.outline.push(outline);
        logChange('outline_create', outline.id, null, outline);
      }
      if (!outline && !state.outline.length) {
        outline = { id: id('outline'), projectId: state.projectId, type: 'chapter', title: `导入剧情 · ${source.id.slice(-8)}`, summary: quote.slice(0, 180), eventIds: [], children: [], createdAt: Date.now() };
        state.outline.push(outline);
        logChange('outline_create', outline.id, null, outline);
      }
      if (outline && !activeConversation().activeOutlineId) { activeConversation().activeOutlineId = outline.id; state.activeOutlineId = outline.id; }
      return outline;
    };

    const orderedCandidates = [
      ...extracted.filter(({ candidate }) => candidate.kind === 'setting'),
      ...extracted.filter(({ candidate }) => candidate.kind !== 'setting')
    ];
    for (const { candidate, chunk } of orderedCandidates) {
      const quote = typeof candidate.evidenceQuote === 'string' ? candidate.evidenceQuote : '';
      if (!quote || quote.length < 2) continue;
      const localOffset = chunk.text.indexOf(quote);
      if (localOffset < 0) continue;
      const start = chunk.start + localOffset;
      const end = start + quote.length;
      if (text.slice(start, end) !== quote) continue;
      const kind = ['setting', 'event', 'experience'].includes(candidate.kind) ? candidate.kind : '';
      if (!kind) continue;
      const rootType = rootTypes.has(candidate.rootType) ? candidate.rootType : '其他';
      const entityName = (typeof candidate.entityName === 'string' && candidate.entityName.trim()) || rootType;
      const title = (typeof candidate.title === 'string' && candidate.title.trim()) || quote.slice(0, 24);
      const confidence = Math.max(0, Math.min(1, Number(candidate.confidence) || 0));
      const sourceRef = { id: id('source-ref'), sourceId: source.id, textSnippet: quote.slice(0, 240), batchId: source.id };
      const evidence = { sourceId: source.id, start, end, quote };
      const itemKey = `${kind}:${rootType}:${normalizeName(entityName)}:${normalizeName(title)}:${normalizeName(quote)}`;
      if (acceptedKeys.has(itemKey)) continue;
      acceptedKeys.add(itemKey);

      if (kind === 'setting') {
        groupedKeys.add(`${rootType}:${normalizeName(entityName)}`);
        const ambiguousIds = Array.isArray(candidate.ambiguousEntityIds)
          ? candidate.ambiguousEntityIds.filter((settingId) => state.settings.some((node) => node.id === settingId && !node.parentId))
          : [];
        const ambiguous = ambiguousIds.length > 1;
        const root = ambiguous ? null : addEntityRoot(rootType, entityName);
        const duplicate = root && state.settings.find((node) => node.parentId === root.id && normalizeName(node.title) === normalizeName(title) && node.content === quote && node.status === 'confirmed');
        if (duplicate) continue;
        const conflictTarget = typeof candidate.conflictsWithSettingId === 'string'
          ? state.settings.find((node) => node.id === candidate.conflictsWithSettingId && node.status === 'confirmed')
          : null;
        const conflict = Boolean(root && conflictTarget && confidence >= 0.9 && candidate.sameProperty === true && candidate.mutuallyExclusive === true && (conflictTarget.id === root.id || conflictTarget.parentId === root.id));
        const status = conflict ? 'conflict' : ambiguous ? 'ambiguous' : 'confirmed';
        const outline = matchingOutline(candidate);
        const node = {
          id: id('setting'), projectId: state.projectId, parentId: root?.id || null, rootType, title, content: quote,
          status, disposition: status === 'confirmed' ? 'auto_confirmed' : status,
          impact: candidate.impact === 'high' ? 'high' : candidate.impact === 'medium' ? 'medium' : 'low',
          confidence, source_authority: 'user_import', evidence_span: evidence, evidence_spans: [evidence],
          source: sourceName, sourceRefs: [sourceRef], scope: ['shared'], outlineIds: outline ? [outline.id] : [],
          entityRefs: ambiguous ? ambiguousIds : root ? [root.id] : [], createdAt: Date.now()
        };
        state.settings.push(node);
        imported.push(node);
        logChange('create', node.id, null, node);
        if (status === 'conflict' || status === 'ambiguous') pendingItems.push(node);
        continue;
      }

      const names = Array.isArray(candidate.characterNames) ? candidate.characterNames : [];
      const characterRoots = names.map((name) => state.settings.find((node) => !node.parentId && node.rootType === '人物' && normalizeName(node.title) === normalizeName(name))).filter(Boolean);
      const outline = findOrCreateOutline(candidate, quote);
      if (kind === 'experience' && characterRoots.length) {
        const experienceRoot = characterRoots[0];
        const duplicateExperience = state.settings.find((node) => node.parentId === experienceRoot.id && node.kind === 'character_experience' && node.content === quote && node.status === 'confirmed');
        if (!duplicateExperience) {
          const experience = {
            id: id('setting'), projectId: state.projectId, parentId: experienceRoot.id, rootType: '人物', kind: 'character_experience',
            title, content: quote, status: 'confirmed', disposition: 'auto_confirmed', impact: candidate.impact === 'high' ? 'high' : candidate.impact === 'medium' ? 'medium' : 'low',
            confidence, source_authority: 'user_import', evidence_span: evidence, evidence_spans: [evidence], source: sourceName, sourceRefs: [sourceRef],
            scope: ['shared'], outlineIds: outline ? [outline.id] : [], entityRefs: [experienceRoot.id], createdAt: Date.now()
          };
          state.settings.push(experience);
          imported.push(experience);
          logChange('create', experience.id, null, experience);
        }
      }
      const event = {
        id: id('event'), projectId: state.projectId, type: kind === 'experience' ? 'character_experience' : 'event',
        title, content: quote, status: 'confirmed', source_authority: 'user_import', evidence_span: evidence,
        sourceRefs: [sourceRef], outlineIds: outline ? [outline.id] : [], entityRefs: characterRoots.map((root) => root.id),
        characterIds: characterRoots.map((root) => root.id), createdAt: Date.now()
      };
      state.events.push(event);
      if (outline) outline.eventIds = [...new Set([...(outline.eventIds || []), event.id])];
      else state.unplacedPlot.push({ ...event, id: id('unplaced'), eventId: event.id });
      plotItems.push(event);
    }

    await onProgress('保存归位结果', 88);
    if (!imported.length && !plotItems.length) throw new Error('模型没有返回可核对的原文证据。原文没有保存，项目数据已回滚，请重试或更换模型。');
    state.sources.push(source);
    const uniqueImported = [...new Map(imported.map((node) => [node.id, node])).values()];
    state.lastExtraction = { status: 'success', candidateIds: uniqueImported.map((node) => node.id), error: null, completedAt: Date.now() };
    const conversation = activeConversation();
    if (conversation.id) conversation.messages.push({
      id: id('message'), projectId: state.projectId, role: 'assistant',
      content: `整理完成：设定按 ${groupedKeys.size} 个实体/主题归组，收录 ${uniqueImported.length} 条，剧情 ${plotItems.length} 条，需确认 ${pendingItems.length} 条。`,
      createdAt: Date.now(), extractedCandidateIds: uniqueImported.map((node) => node.id)
    });
    lastSnapshot = before;
    persist(); render();
    await onProgress('完成', 100);
    return { importedCount: uniqueImported.length, plotCount: plotItems.length, pendingCount: pendingItems.length, outlineTitle: activeOutline()?.title || (plotItems.length ? '未归位剧情' : '当前项目') };
  } catch (error) {
    const request = state.lastRequest;
    state = before;
    if (request) state.lastRequest = request;
    state.lastExtraction = { status: 'failed', candidateIds: [], error: error.message, failedAt: Date.now() };
    lastSnapshot = previousSnapshot;
    persist(); render();
    throw error;
  }
}
async function runImportTask() {
  const text = elements.importText.value || importFileText;
  const sourceName = $('#importFileName').textContent || '粘贴导入';
  if (!text.trim()) return toast('先粘贴或选择一段文本', 'error');
  lastImportJob = { text, sourceName };
  const setText = (selector, value) => {
    const element = $(selector);
    if (element) element.textContent = value;
  };
  const setHidden = (selector, hidden) => {
    const element = $(selector);
    if (element) element.hidden = hidden;
  };
  const diagnostics = [];
  const showDiagnostics = () => {
    const panel = $('#importDiagnostics');
    const list = $('#importDiagnosticList');
    if (!panel || !list) return;
    list.innerHTML = diagnostics.map((item) => `<div class="import-diagnostic-item ${item.ok ? 'ok' : 'failed'}"><span>${item.ok ? '✓' : '!'}</span><strong>${escapeHTML(item.stage)}</strong><p>${escapeHTML(item.detail)}</p></div>`).join('');
    panel.hidden = diagnostics.length === 0;
  };
  const recordDiagnostic = (stage, detail, ok = false) => {
    const previous = diagnostics.findIndex((item) => item.stage === stage);
    const item = { stage, detail: String(detail || '未提供详细信息'), ok };
    if (previous >= 0) diagnostics[previous] = item;
    else diagnostics.push(item);
    showDiagnostics();
  };
  setHidden('#importProgress', false);
  setText('#importProgressTitle', '正在整理');
  setText('#importResult', '');
  setHidden('#runImport', true);
  setHidden('#doneImport', true);
  setHidden('#importDiagnostics', true);
  recordDiagnostic('准备', '已读取导入文本，等待分块。', true);
  try {
    const result = await importAndSort(text, sourceName, async (stage, percent) => {
      const stageMap = { '语义分块': '分块', '核对原文证据与关系': '证据校验', '保存归位结果': '写入项目', '完成': '完成' };
      recordDiagnostic(stageMap[stage] || stage, `${stage}（${percent}%）`, true);
      setText('#importProgressTitle', stage);
      setText('#importProgressPercent', `${percent}%`);
      const progressBar = $('#importProgressBar');
      if (progressBar) progressBar.style.width = `${percent}%`;
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    setText('#importProgressTitle', '整理完成');
    setText('#importResult', `已归位 ${result.importedCount + result.plotCount} 条（设定 ${result.importedCount}、剧情 ${result.plotCount}），需确认 ${result.pendingCount} 条。`);
    setHidden('#doneImport', false);
    recordDiagnostic('结果', `设定 ${result.importedCount} 条，剧情 ${result.plotCount} 条，待确认 ${result.pendingCount} 条。`, true);
    toast(`已归入 ${result.outlineTitle}，新增 ${result.importedCount} 条`);
  } catch (error) {
    const message = error?.message || String(error);
    const current = diagnostics.at(-1);
    if (current && current.ok && current.stage !== '完成') current.ok = false;
    recordDiagnostic('失败原因', message, false);
    setText('#importProgressTitle', '整理失败');
    setText('#importResult', `整理失败：${message}`);
    setHidden('#runImport', false);
    setText('#runImport', '重试整理');
  }
}

function exportReading() {
  const lines = [`# ${state.projectName}`, '', '## 大纲'];
  state.outline.forEach((node) => {
    lines.push(`- ${node.title}${node.summary ? ` — ${node.summary}` : ''}`);
    state.events.filter((event) => event.outlineIds?.includes(node.id)).forEach((event) => {
      lines.push(`  - 剧情：${event.content}`);
      const source = event.sourceRefs?.[0];
      if (source) lines.push(`    来源：${source.textSnippet}`);
    });
  });
  const unplacedEvents = (state.events || []).filter((event) => !event.outlineIds?.length);
  if (unplacedEvents.length) lines.push('', '## 未归位剧情', ...unplacedEvents.map((event) => `- ${event.content}`));
  lines.push('', '## 设定');
  const walk = (node, depth) => {
    lines.push(`${'  '.repeat(depth)}- **${node.title}** · ${statusLabel(node.status)}`);
    lines.push(`${'  '.repeat(depth + 1)}${node.content}`);
    lines.push(`${'  '.repeat(depth + 1)}来源：${node.source || '手动添加'}`);
    childrenOf(node.id).forEach((child) => walk(child, depth + 1));
  };
  roots().forEach((node) => walk(node, 0));
  const suggestions = state.settings.filter((setting) => ['suggested', 'draft', 'conflict'].includes(setting.status));
  if (suggestions.length) {
    lines.push('', '## 附录：待确认建议');
    suggestions.forEach((node) => lines.push(`- **${node.title}** · ${statusLabel(node.status)}：${node.content}`));
  }
  return lines.join('\n');
}

function exportAI() {
  const current = activeConversation().messages.at(-1)?.content || '';
  const relevant = relatedSettings(current);
  const currentCharacterIds = new Set(state.lastContext?.characterIds || []);
  const relevantIds = new Set(relevant.map((setting) => setting.id));
  const selected = state.settings.filter((setting) => setting.status === 'confirmed').map((setting) => ({
    setting,
    priority: (setting.outlineIds?.includes(activeOutline()?.id) ? 100 : 0)
      + (currentCharacterIds.has(setting.id) || currentCharacterIds.has(setting.parentId) ? 80 : 0)
      + (relevantIds.has(setting.id) ? 60 : 0)
  })).filter((item) => item.priority > 0).sort((a, b) => b.priority - a.priority).map((item) => item.setting);
  const budget = Math.max(1000, Math.floor(Number($('#modelContext')?.value || 8192) * 0.35));
  let output = `# ${state.projectName} · 当前创作上下文\n\n## 大纲位置\n${activeOutline()?.title || '未指定'}\n\n## 已确认正典\n`;
  for (const setting of selected) {
    const next = `\n### ${setting.rootType} · ${setting.title}\n${setting.content}\n`;
    if (output.length + next.length > budget) continue;
    output += next;
  }
  output += '\n请遵循以上已确认设定。用户最新输入优先，避免自行覆盖正典。';
  return output;
}

function download(filename, content, type = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  URL.revokeObjectURL(url);
}

function zipStore(files) {
  const encoder = new TextEncoder();
  const crcTable = Array.from({ length: 256 }, (_, value) => {
    let crc = value;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    return crc >>> 0;
  });
  const crc32 = (bytes) => {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const write16 = (view, at, value) => view.setUint16(at, value, true);
  const write32 = (view, at, value) => view.setUint32(at, value, true);
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const localView = new DataView(local.buffer);
    write32(localView, 0, 0x04034b50); write16(localView, 4, 20); write16(localView, 6, 0x0800); write16(localView, 8, 0);
    write16(localView, 10, 0); write16(localView, 12, 0); write32(localView, 14, crc); write32(localView, 18, data.length); write32(localView, 22, data.length);
    write16(localView, 26, nameBytes.length); write16(localView, 28, 0); local.set(nameBytes, 30); local.set(data, 30 + nameBytes.length);
    localParts.push(local);
    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    write32(centralView, 0, 0x02014b50); write16(centralView, 4, 20); write16(centralView, 6, 20); write16(centralView, 8, 0x0800); write16(centralView, 10, 0);
    write16(centralView, 12, 0); write16(centralView, 14, 0); write32(centralView, 16, crc); write32(centralView, 20, data.length); write32(centralView, 24, data.length);
    write16(centralView, 28, nameBytes.length); write16(centralView, 30, 0); write16(centralView, 32, 0); write16(centralView, 34, 0); write16(centralView, 36, 0); write32(centralView, 38, 0); write32(centralView, 42, offset);
    central.set(nameBytes, 46); centralParts.push(central); offset += local.length;
  }
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = new Uint8Array(22); const endView = new DataView(end.buffer);
  write32(endView, 0, 0x06054b50); write16(endView, 4, 0); write16(endView, 6, 0); write16(endView, 8, files.length); write16(endView, 10, files.length); write32(endView, 12, centralSize); write32(endView, 16, offset); write16(endView, 20, 0);
  return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' });
}

async function readZip(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  let endOffset = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65558); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { endOffset = offset; break; }
  }
  if (endOffset < 0) throw new Error('无法识别 ZIP 文件');
  const count = view.getUint16(endOffset + 10, true);
  let cursor = view.getUint32(endOffset + 16, true);
  const entries = {};
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('备份目录格式无效');
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.slice(dataOffset, dataOffset + compressedSize);
    if (method !== 0) throw new Error('当前只支持 chat for 生成的无压缩备份');
    entries[name] = decoder.decode(data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function restoreBackup(file) {
  try {
    const files = await readZip(file);
    const manifest = JSON.parse(files['manifest.json'] || '{}');
    const tree = JSON.parse(files['tree.json'] || '[]');
    const outline = JSON.parse(files['outline.json'] || '[]');
    const conversationsText = files['conversations.jsonl'] || '';
    const conversations = conversationsText.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const sources = JSON.parse(files['sources/sources.json'] || '[]');
    const changeLog = JSON.parse(files['change_log.json'] || '[]');
    const events = JSON.parse(files['events.json'] || '[]');
    const unplacedPlot = JSON.parse(files['unplaced_plot.json'] || '[]');
    if (!['chat-for-backup', 'zhijian-backup'].includes(manifest.format) || !Array.isArray(tree)) throw new Error('这不是可识别的 chat for 备份');
    const restoredProject = emptyProject(`${manifest.projectName || '已恢复项目'}（恢复）`);
    restoredProject.projectId = id('project'); restoredProject.settings = tree; restoredProject.outline = outline;
    tree.forEach((node) => { node.projectId = restoredProject.projectId; });
    events.forEach((event) => { event.projectId = restoredProject.projectId; });
    sources.forEach((source) => { source.projectId = restoredProject.projectId; });
    changeLog.forEach((change) => { change.projectId = restoredProject.projectId; });
    restoredProject.activeOutlineId = outline.some((node) => node.id === manifest.activeOutlineId)
      ? manifest.activeOutlineId
      : (outline[0]?.id || null);
    restoredProject.conversations = conversations.length ? conversations : [{ id: id('conversation'), projectId: restoredProject.projectId, inheritedSettingScope: 'project', title: '新的对话', messages: [] }];
    restoredProject.activeConversationId = restoredProject.conversations.some((conversation) => conversation.id === manifest.activeConversationId)
      ? manifest.activeConversationId
      : (conversations[0]?.id || restoredProject.conversations[0].id);
    restoredProject.conversations.forEach((conversation) => {
      conversation.projectId = restoredProject.projectId;
      conversation.inheritedSettingScope = 'project';
      (conversation.messages || []).forEach((message) => { message.projectId = restoredProject.projectId; });
    });
    restoredProject.sources = sources; restoredProject.changeLog = changeLog;
    restoredProject.events = events; restoredProject.unplacedPlot = unplacedPlot;
    ensureProjectShape(restoredProject);
    lastSnapshot = null;
    state = restoredProject;
    if (!state.activeConversationId) state.activeConversationId = state.conversations[0].id;
    persist(); render(); closeDrawers();
    toast(`已恢复为项目“${state.projectName}”，保留 ${tree.length} 条设定、${changeLog.length} 条变更历史`);
  } catch (error) {
    toast(`恢复失败：${error.message}`, 'error');
  }
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBackup() {
  const bundle = {
    manifest: { version: 1, projectName: state.projectName, activeOutlineId: state.activeOutlineId, activeConversationId: state.activeConversationId, exportedAt: new Date().toISOString(), format: 'chat-for-backup' },
    tree: state.settings, outline: state.outline, entities: [], conversations: state.conversations, sources: state.sources,
    changeLog: state.changeLog, events: state.events || [], unplacedPlot: state.unplacedPlot || []
  };
  const files = {
    'manifest.json': JSON.stringify(bundle.manifest, null, 2), 'tree.json': JSON.stringify(bundle.tree, null, 2),
    'outline.json': JSON.stringify(bundle.outline, null, 2), 'entities.json': JSON.stringify(bundle.entities, null, 2),
    'conversations.jsonl': bundle.conversations.map((conversation) => JSON.stringify(conversation)).join('\n'),
    'sources/sources.json': JSON.stringify(bundle.sources, null, 2), 'change_log.json': JSON.stringify(bundle.changeLog, null, 2),
    'events.json': JSON.stringify(bundle.events, null, 2), 'unplaced_plot.json': JSON.stringify(bundle.unplacedPlot, null, 2),
    'README.md': `# ${state.projectName}\n\n这是 chat for 完整备份包。回导时请选择恢复为新项目，以保留 ID 与变更历史。\n`
  };
  downloadBlob(`${state.projectName}-backup.zip`, zipStore(files));
  toast('备份已导出，可完整恢复为新项目');
}

function handleExport(kind) {
  const timestamp = new Date().toISOString().slice(0, 10);
  if (kind === 'backup') return exportBackup();
  if (kind === 'reading') download(`${state.projectName}-阅读版-${timestamp}.md`, exportReading(), 'text/markdown;charset=utf-8');
  if (kind === 'ai') download(`${state.projectName}-AI上下文-${timestamp}.md`, exportAI(), 'text/markdown;charset=utf-8');
  toast(kind === 'ai' ? '已生成当前上下文 AI 版本' : '阅读版已导出');
}

function saveNode() {
  if (!state.projectId) return toast('请先新建项目', 'error');
  const title = $('#newSettingTitle').value.trim();
  const content = $('#newSettingContent').value.trim();
  if (!title || !content) return toast('请填写名称和内容', 'error');
  snapshot();
  const node = { id: id('setting'), parentId: null, rootType: guessRootType(`${title} ${content}`), title, content, status: 'confirmed', confidence: 1, source: '手动添加', scope: ['shared'], outlineIds: activeOutline() ? [activeOutline().id] : [], createdAt: Date.now() };
  state.settings.push(node);
  logChange('create', node.id, null, node);
  persist(); render(); closeModals();
  $('#newSettingTitle').value = ''; $('#newSettingContent').value = '';
  toast('设定已加入正典');
}

function saveConnectionSettings() {
  const name = $('#modelDisplayName').value.trim() || $('#modelName').value.trim();
  const model = $('#modelName').value.trim();
  const apiKey = $('#apiKey').value.trim();
  if (!model || !apiKey || $('#provider').value === 'none') return toast('请填写服务商、模型名称和 API Key', 'error');
  const editingId = $('#modelConfigForm').dataset.editingId;
  const previous = editingId && modelSettings.configurations.find((item) => item.id === editingId);
  const config = { id: editingId || id('model'), name, provider: $('#provider').value, baseUrl: $('#apiBase').value.trim(), model, apiKey };
  if (previous) modelSettings.configurations = modelSettings.configurations.map((item) => item.id === editingId ? config : item);
  else modelSettings.configurations.push(config);
  if (!modelSettings.selectedId || !previous) modelSettings.selectedId = config.id;
  delete $('#modelConfigForm').dataset.editingId;
  $('#modelConfigForm').hidden = true;
  persistModelSettings();
  renderModelConfigurations();
  toast('模型配置已保存在本机');
}

function loadConnectionSettings() {
  renderModelConfigurations();
}

async function fetchAvailableModels() {
  const status = $('#modelFetchStatus');
  const baseUrl = $('#apiBase').value.trim().replace(/\/+$/, '');
  const apiKey = $('#apiKey').value.trim();
  if (!baseUrl || !apiKey) { status.textContent = '请先填写 API 地址和 API Key。'; return; }
  const button = $('#fetchModels');
  button.disabled = true;
  status.textContent = '正在拉取模型列表…';
  try {
    const response = await fetch(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${apiKey}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `请求失败（${response.status}）`);
    const models = (data.data || []).map((item) => item.id).filter(Boolean);
    $('#modelOptions').innerHTML = models.map((model) => `<option value="${escapeHTML(model)}"></option>`).join('');
    status.textContent = models.length ? `已拉取 ${models.length} 个模型，可从模型名称中选择。` : '服务商没有返回可用模型。';
  } catch (error) {
    status.textContent = `拉取失败：${error.message}`;
  } finally {
    button.disabled = false;
  }
}

function clearCurrentProject() {
  if (!state.projectId || !confirm(`清空项目“${state.projectName}”中的大纲、设定、来源和对话？此操作不可恢复，建议先导出备份。`)) return;
  lastSnapshot = null;
  const conversation = { id: id('conversation'), projectId: state.projectId, inheritedSettingScope: 'project', title: '新的对话', messages: [] };
  state.conversations = [conversation]; state.activeConversationId = conversation.id;
  state.outline = []; state.activeOutlineId = null; state.settings = []; state.events = []; state.unplacedPlot = []; state.sources = []; state.changeLog = []; state.lastInjectionIds = [];
  state.lastContext = { sceneType: 'mixed', characterIds: [], detectedAt: null };
  state.lastExtraction = { status: 'idle', candidateIds: [], error: null };
  persist(); render(); closeDrawers(); toast('当前项目已清空');
}

function undoLatestChange() {
  const change = state.changeLog.at(-1);
  if (!change) return false;
  if (change.action === 'create') {
    const removeIds = new Set([change.targetId]);
    let found = true;
    while (found) { found = false; state.settings.forEach((setting) => { if (removeIds.has(setting.parentId) && !removeIds.has(setting.id)) { removeIds.add(setting.id); found = true; } }); }
    state.settings = state.settings.filter((setting) => !removeIds.has(setting.id));
  } else if (change.action === 'delete') {
    state.settings.push(...(Array.isArray(change.before) ? change.before : [change.before]).filter(Boolean));
  } else if (change.before && ['confirm', 'update', 'merge'].includes(change.action)) {
    const index = state.settings.findIndex((setting) => setting.id === change.targetId);
    if (index >= 0) state.settings[index] = change.before;
    else state.settings.push(change.before);
  } else if (change.action === 'outline_create') {
    state.outline = state.outline.filter((node) => node.id !== change.targetId);
    if (state.activeOutlineId === change.targetId) state.activeOutlineId = state.outline[0]?.id || null;
  } else if (change.action === 'outline_update') {
    const node = state.outline.find((item) => item.id === change.targetId);
    if (node) Object.assign(node, change.before);
  } else {
    return false;
  }
  state.changeLog.pop();
  persist(); render(); toast('已撤销最近一次设定变更');
  return true;
}

elements.composer.addEventListener('submit', (event) => { event.preventDefault(); sendMessage(); });
elements.messageInput.addEventListener('input', () => {
  elements.messageInput.style.height = 'auto';
  const viewportHeight = window.visualViewport?.height || window.innerHeight;
  const maxHeight = Math.min(viewportHeight * 0.4, 240);
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, maxHeight)}px`;
});
elements.messageInput.addEventListener('focus', () => {
  if (window.matchMedia('(max-width: 767px)').matches) {
    requestAnimationFrame(() => {
      elements.messageInput.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      document.querySelector('.chat-bottom').scrollIntoView({ block: 'end' });
    });
  }
});
elements.messageInput.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); } });
$$('[data-prompt]').forEach((button) => button.addEventListener('click', () => { elements.messageInput.value = button.dataset.prompt; elements.messageInput.focus(); }));
$('#importOpen').addEventListener('click', openImportModal);
$('#welcomeCreateProject').addEventListener('click', () => openModal('projectModal'));
$('#welcomeImport').addEventListener('click', openImportModal);
$('#projectSelect').addEventListener('click', () => openModal('projectModal'));
$('#createProject').addEventListener('click', createProjectFromDialog);
$('#newProjectName').addEventListener('keydown', (event) => { if (event.key === 'Enter') createProjectFromDialog(); });
$('#chooseFile').addEventListener('click', () => elements.fileInput.click());
elements.fileInput.addEventListener('change', async () => {
  const file = elements.fileInput.files[0];
  if (!file) return;
  $('#importFileName').textContent = file.name;
  importFileText = await file.text();
  elements.importText.value = importFileText;
});
$('#dropZone').addEventListener('dragover', (event) => { event.preventDefault(); $('#dropZone').style.borderColor = '#9ba58f'; });
$('#dropZone').addEventListener('dragleave', () => { $('#dropZone').style.borderColor = ''; });
$('#dropZone').addEventListener('drop', async (event) => {
  event.preventDefault();
  const file = event.dataTransfer.files[0];
  if (!file) return;
  importFileText = await file.text(); elements.importText.value = importFileText; $('#importFileName').textContent = file.name; elements.fileInput.value = '';
});
$('#runImport').addEventListener('click', runImportTask);
$('#doneImport').addEventListener('click', () => { elements.importText.value = ''; importFileText = ''; $('#importFileName').textContent = ''; $('#importProgress').hidden = true; $('#runImport').hidden = false; $('#runImport').innerHTML = '开始整理 <span>→</span>'; closeModals(); });
$('#personalSettingsOpen').addEventListener('click', () => { if (!state.projectId) return toast('请先新建项目'); openDrawer('treeDrawer'); });
$('#settingsShortcut').addEventListener('click', () => openDrawer('settingsDrawer'));
$('#exportOpen').addEventListener('click', () => openDrawer('exportDrawer'));
$('#restoreBackup').addEventListener('click', () => $('#backupInput').click());
$('#backupInput').addEventListener('change', async () => {
  const file = $('#backupInput').files[0];
  if (file) await restoreBackup(file);
  $('#backupInput').value = '';
});
$('#addSetting').addEventListener('click', () => { if (!state.projectId) return toast('请先新建项目'); openModal('settingModal'); });
$$('[data-export]').forEach((button) => button.addEventListener('click', () => handleExport(button.dataset.export)));
$$('[data-close-drawer]').forEach((button) => button.addEventListener('click', closeDrawers));
$$('[data-close-modal]').forEach((button) => button.addEventListener('click', closeModals));
elements.overlay.addEventListener('click', () => { closeDrawers(); closeModals(); closeSidebar(); });
$('#saveSettingNode').addEventListener('click', saveNode);
$('#saveSettings').addEventListener('click', saveConnectionSettings);
$('#fetchModels').addEventListener('click', fetchAvailableModels);
$('#addModelConfig').addEventListener('click', () => { delete $('#modelConfigForm').dataset.editingId; fillModelForm(); });
$('#cancelModelConfig').addEventListener('click', () => { $('#modelConfigForm').hidden = true; delete $('#modelConfigForm').dataset.editingId; });
$('#modelPicker').addEventListener('click', () => {
  if (modelSettings.configurations.length === 1) return;
  if (!modelSettings.configurations.length) { openDrawer('settingsDrawer'); return; }
  renderModelMenu();
});
document.addEventListener('click', (event) => {
  const menu = $('#modelMenu');
  if (menu && !event.target.closest('.left-tools')) { menu.hidden = true; $('#modelPicker').setAttribute('aria-expanded', 'false'); }
});
$('#collapsedSettingsShortcut').addEventListener('click', () => openDrawer('settingsDrawer'));
$('#addOutline').addEventListener('click', () => openOutlineEditor());
$('#saveOutline').addEventListener('click', saveOutlineNode);
$('#outlineTitleInput').addEventListener('keydown', (event) => { if (event.key === 'Enter') saveOutlineNode(); });
$('#nodeParent').addEventListener('change', () => moveNode(selectedNodeId, $('#nodeParent').value));
$('#conversationTitle').addEventListener('click', () => renameConversation(state.activeConversationId));
$('#clearProject').addEventListener('click', clearCurrentProject);
$('#pendingFilter').addEventListener('click', () => {
  $('#treeFilter').dataset.state = '建议'; $('#treeFilter').textContent = '待确认⌄';
  const isPending = (node) => ['conflict', 'ambiguous'].includes(node?.status) || (['suggested', 'draft', 'roleplay_line'].includes(node?.status) && node.impact === 'high');
  $$('#fullTree .tree-row').forEach((row) => { const node = state.settings.find((setting) => setting.id === row.dataset.node); row.hidden = !isPending(node); });
});
$('#undoLatest').addEventListener('click', undoLatestChange);
$('#treeSearch').addEventListener('input', renderFullTree);
$$('[data-knowledge-tab]').forEach((button) => button.addEventListener('click', () => {
  const tab = button.dataset.knowledgeTab;
  $$('[data-knowledge-tab]').forEach((item) => item.classList.toggle('active', item === button));
  $$('.knowledge-pane').forEach((pane) => pane.classList.toggle('active', pane.id === `${tab}Pane`));
}));
$('#debugDetails').addEventListener('click', openContextModal);
$('#retryExtraction').addEventListener('click', () => {
  if (state.lastExtraction?.status !== 'failed') return;
  state.lastExtraction = { ...state.lastExtraction, status: 'success', error: null, completedAt: Date.now() };
  persist(); render(); toast('整理任务已重新运行');
});
$('#confirmNode').addEventListener('click', () => {
  const node = state.settings.find((setting) => setting.id === selectedNodeId);
  if (!node) return;
  snapshot(); const before = structuredClone(node); node.status = 'confirmed'; node.confidence = Math.max(node.confidence, 0.9); logChange('confirm', node.id, before, node); persist(); render(); closeModals(); toast('已确认并加入正典');
});
$('#renameNode').addEventListener('click', () => {
  const node = state.settings.find((setting) => setting.id === selectedNodeId);
  if (!node) return;
  const title = prompt('修改设定名称', node.title)?.trim();
  if (!title || title === node.title) return;
  snapshot();
  const before = structuredClone(node);
  node.title = title;
  logChange('update', node.id, before, node);
  persist(); render(); openNode(node.id); toast('设定名称已更新');
});
$('#deleteNode').addEventListener('click', () => {
  const node = state.settings.find((setting) => setting.id === selectedNodeId);
  if (!node) return;
  snapshot();
  const removeIds = new Set([node.id]);
  let found = true;
  while (found) { found = false; state.settings.forEach((setting) => { if (removeIds.has(setting.parentId) && !removeIds.has(setting.id)) { removeIds.add(setting.id); found = true; } }); }
  const removed = state.settings.filter((setting) => removeIds.has(setting.id));
  state.settings = state.settings.filter((setting) => !removeIds.has(setting.id));
  logChange('delete', node.id, removed, null); persist(); render(); closeModals(); toast('设定已删除，可使用撤销恢复');
});
$('#injectionDetails').addEventListener('click', openContextModal);
$('#newChat').addEventListener('click', () => {
  if (!state.projectId) return openModal('projectModal');
  closeSidebar();
  const conversation = { id: id('conversation'), projectId: state.projectId, inheritedSettingScope: 'project', title: '新的对话', messages: [] };
  state.conversations.unshift(conversation); state.activeConversationId = conversation.id; persist(); render(); elements.messageInput.focus();
});
$('#mobileMenu').addEventListener('click', toggleSidebar);
$('#collapseSidebar').addEventListener('click', toggleSidebar);
$('#contextButton').addEventListener('click', openContextModal);
$('#treeFilter').addEventListener('click', () => {
  const states = ['全部状态', '正典', '建议', '草稿', '角色台词', '可能矛盾'];
  const current = $('#treeFilter').dataset.state || states[0];
  const next = states[(states.indexOf(current) + 1) % states.length];
  $('#treeFilter').dataset.state = next; $('#treeFilter').textContent = `${next}⌄`;
  const statusMap = { '正典': 'confirmed', '建议': 'suggested', '草稿': 'draft', '角色台词': 'roleplay_line', '可能矛盾': 'conflict' };
  const targetStatus = statusMap[next];
  $$('#fullTree .tree-row').forEach((row) => { const node = state.settings.find((setting) => setting.id === row.dataset.node); row.hidden = Boolean(targetStatus && node?.status !== targetStatus); });
});
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); if (state.projectId) $('#newChat').click(); else openModal('projectModal'); }
  if (event.key === 'Escape') { closeDrawers(); closeModals(); closeSidebar(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (lastSnapshot) { state = lastSnapshot; lastSnapshot = null; persist(); render(); toast('已撤销最近一次整理'); } else undoLatestChange(); }
});

window.addEventListener('resize', renderFullTree);
if (window.visualViewport) {
  const updateVisualHeight = () => {
    document.documentElement.style.setProperty('--visual-height', `${window.visualViewport.height}px`);
    if (document.activeElement === elements.messageInput) {
      elements.messageInput.scrollIntoView({ block: 'nearest' });
      document.querySelector('.chat-bottom').scrollIntoView({ block: 'end' });
    }
  };
  window.visualViewport.addEventListener('resize', updateVisualHeight);
  updateVisualHeight();
}

loadConnectionSettings();
render();
