import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowDownToLine, BookOpen, Boxes, ChevronDown, CircleHelp,
  AlertTriangle, FileText, FolderOpen, LibraryBig, Pencil, Plus, Printer, Search,
  Settings2, Shapes, Sofa, Sparkles, Trash2, UsersRound, X, Activity,
} from 'lucide-react';
import recDirectory from './data/recs.json';
import ibtidaClassroomsEncoded from './data/ibtida-classrooms.json.gz.b64?raw';
import accessEnrollmentEncoded from './data/access-enrollment.json.gz.b64?raw';
import EnrolmentVisual from './EnrolmentVisual.jsx';
import { RecWiseView, LocalBoardWiseView, HistoryView, CLASS_GROUPS, classMatches } from './RecAnalysisViews.jsx';
import RedFlagsView from './RedFlagsView.jsx';
import AdminUsersView from './AdminUsersView.jsx';
import LoginActivityView from './LoginActivityView.jsx';
import './management.css';
import './receipts.css';

const RESOURCE_STORAGE_KEY = 'ecd-resource-hub.resources';
const SYSTEM_RESOURCE_ID = 'ibtida-guidebook';
const receiptCategories = ['Ibtida Guidebook', 'Curriculum', 'Activity Books', 'Plans', 'Furniture', 'Resource Kits'];

const categories = [
  { name: 'All resources', icon: LibraryBig },
  { name: 'Curriculum', icon: BookOpen },
  { name: 'Activity books', icon: FileText },
  { name: 'Kits', icon: Boxes },
  { name: 'Furniture', icon: Sofa },
];

const resourceIcons = {
  Curriculum: BookOpen,
  'Activity books': FileText,
  Kits: Boxes,
  Furniture: Sofa,
};

const colors = ['mint', 'peach', 'lavender', 'yellow', 'blue', 'pink'];
const regions = [...new Set(recDirectory.map((row) => row.region))].sort();

async function loadIbtidaClassroomRecords() {
  const binary = window.atob(ibtidaClassroomsEncoded.trim());
  const compressed = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const decompressed = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = await new Response(decompressed).json();
  return Array.isArray(data.records) ? data.records : [];
}

async function loadAccessEnrollmentData() {
  const binary = window.atob(accessEnrollmentEncoded.trim());
  const compressed = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const decompressed = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = await new Response(decompressed).json();
  const excludedRecCodes = new Set(['2208', '2521', '2522']);
  data.records = (Array.isArray(data.records) ? data.records : []).filter((record) => {
    const source = String(record.recCode ?? record.recName ?? '').trim();
    const code = source.split('|')[0].trim();
    return !excludedRecCodes.has(code);
  });
  data.unmatchedRECCount = 0;
  data.unmatchedRECNames = [];
  return data;
}

function displayCount(value) {
  return value === null || value === undefined ? '—' : Number(value).toLocaleString();
}
const ibtidaResource = {
  id: SYSTEM_RESOURCE_ID,
  title: 'Ibtida Guidebook',
  type: 'Curriculum',
  description: 'Create a staged dispatch and receipt record for ECD resources.',
  format: 'Receipt form',
  age: 'Distribution',
  color: 'mint',
  builtIn: true,
};

function readLocalList(key) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function localDateString() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

function App({ user, onLogout }) {
  const [resources, setResources] = useState(() => readLocalList(RESOURCE_STORAGE_KEY));
  const [receipts, setReceipts] = useState([]);
  const [requests, setRequests] = useState(() => readLocalList('ecd-resource-hub.requests'));
  const [ibtidaClassroomRecords, setIbtidaClassroomRecords] = useState([]);
  const [accessEnrollmentData, setAccessEnrollmentData] = useState(null);
  const [panel, setPanel] = useState(user?.role === 'ADMIN' ? 'home' : (user?.panels?.[0] || 'access'));
  const [active, setActive] = useState('All resources');
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState('All formats');
  const [notice, setNotice] = useState('');
  const [resourceDialogOpen, setResourceDialogOpen] = useState(false);
  const [editingResource, setEditingResource] = useState(null);
  const [receiptDialogOpen, setReceiptDialogOpen] = useState(false);
  const [receiptDialogInstance, setReceiptDialogInstance] = useState(0);
  const [editingReceipt, setEditingReceipt] = useState(null);
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  const panels = [
    { id: 'classrooms', title: 'Classroom Data', description: 'View and import ECED classroom records.', icon: BookOpen },
    { id: 'access', title: 'Enrolment Management', description: 'Monitor targets, enrolment trends, access, and REC-level follow-up.', icon: UsersRound },
    { id: 'materials', title: 'Materials Bank', description: 'Browse curriculum, activity books, plans, kits, and furniture.', icon: LibraryBig },
    { id: 'requests', title: 'Request Materials', description: 'Create and track requirement tickets for needed resources.', icon: Boxes },
    { id: 'receipts', title: 'Delivery Receipts', description: 'Record dispatches and acknowledgements through all four stages.', icon: FileText },
    { id: 'kgii-assessment', title: 'KG II Assessment App', description: 'Open the original KG II student and teacher assessment application.', icon: Activity, externalUrl: 'https://kgii-assessment-app.pages.dev/' },
    ...(user?.role === 'ADMIN' ? [
      { id: 'users', title: 'User Accounts', description: 'Assign regional access to users by email address.', icon: UsersRound },
      { id: 'login-activity', title: 'Login Activity', description: 'Review user sign-ins, last login times, and access history.', icon: Activity },
    ] : []),
  ].filter((item) => user?.role === 'ADMIN' || (user?.panels || ['access']).includes(item.id));
  const currentPanel = panels.find((item) => item.id === panel);

  useEffect(() => {
    window.localStorage.setItem(RESOURCE_STORAGE_KEY, JSON.stringify(resources));
  }, [resources]);

  useEffect(() => {
    window.localStorage.setItem('ecd-resource-hub.requests', JSON.stringify(requests));
  }, [requests]);

  useEffect(() => {
    let active = true;
    loadIbtidaClassroomRecords().then((records) => {
      if (active) setIbtidaClassroomRecords(records);
    }).catch(() => {});
    loadAccessEnrollmentData().then((data) => {
      if (active) setAccessEnrollmentData(data);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const syncReceipts = () => fetch('/api/receipts').then((response) => response.ok ? response.json() : null).then((data) => {
      if (!active || !Array.isArray(data?.receipts)) return;
      setReceipts([...data.receipts].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)));
    }).catch(() => {});
    syncReceipts();
    const timer = window.setInterval(syncReceipts, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const allResources = useMemo(() => [ibtidaResource, ...resources], [resources]);
  const filtered = useMemo(() => allResources.filter((item) => {
    const matchesCategory = active === 'All resources' || item.type === active;
    const matchesSearch = (item.title + ' ' + item.description + ' ' + item.type).toLowerCase().includes(query.toLowerCase());
    const matchesFormat = format === 'All formats' || item.format === format;
    return matchesCategory && matchesSearch && matchesFormat;
  }), [active, query, format, allResources]);

  function openAddResource() {
    setEditingResource(null);
    setResourceDialogOpen(true);
  }

  function saveResource(form) {
    if (editingResource) {
      setResources((current) => current.map((item) => item.id === editingResource.id ? { ...form, id: item.id } : item));
      setNotice('Material updated.');
    } else {
      setResources((current) => [...current, { ...form, id: crypto.randomUUID() }]);
      setNotice('Material added to the bank.');
    }
    setResourceDialogOpen(false);
    setEditingResource(null);
  }

  function deleteResource(resource) {
    if (!window.confirm('Delete "' + resource.title + '" from the materials bank?')) return;
    setResources((current) => current.filter((item) => item.id !== resource.id));
    setNotice('Material deleted.');
  }

  async function saveReceipt(form, existingId, createAnother = false) {
    const existing = receipts.find((item) => item.id === existingId);
    let receipt = {
      ...existing,
      ...form,
      publicToken: existing?.publicToken || (!(Array.isArray(form.recDispatches) && form.recDispatches.length) && Number(form.stage) >= 3 ? crypto.randomUUID() : ''),
      id: existingId || 'IBT-' + new Date().getFullYear() + '-' + String(Date.now()).slice(-6),
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    try {
      const response = await fetch('/api/receipts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receipt }) });
      if (!response.ok) throw new Error('Receipt service unavailable');
      const result = await response.json();
      receipt = result.receipt || receipt;
    } catch {
      setNotice('The delivery receipt could not be saved to the server. Please try again; no changes were confirmed.');
      return;
    }
    setReceipts((current) => existingId
      ? current.map((item) => item.id === existingId ? receipt : item)
      : [receipt, ...current]);
    setReceiptDialogOpen(false);
    setEditingReceipt(null);
    if (createAnother) {
      setReceiptDialogInstance((current) => current + 1);
      setSelectedReceipt(null);
      setReceiptDialogOpen(true);
      setNotice('Receipt ' + receipt.id + ' saved. You can continue its next stage later.');
    } else if (receipt.stage === 4) setSelectedReceipt(receipt);
    else setNotice('Stage ' + receipt.stage + ' saved.');
  }

  async function submitReceiptExplanation(receipt, kind, allocationId = '') {
    const promptTitle = kind === 'head-office' ? 'Head Office explanation for Stage 2 shortage' : 'Regional sender explanation for REC shortage';
    const reason = window.prompt(promptTitle + '. Enter the explanation (at least 5 characters):');
    if (!reason || reason.trim().length < 5) return;
    try {
      const response = await fetch('/api/receipts/explanation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiptId: receipt.id, kind, allocationId, reason: reason.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to save explanation.');
      setReceipts((current) => current.map((item) => item.id === receipt.id ? data.receipt : item));
      setNotice('Explanation recorded in the delivery timeline.');
    } catch (error) { setNotice(error.message || 'Unable to save explanation.'); }
  }


  async function resolveReceiptExplanation(receipt, kind, allocationId = '') {
    const resolutionNote = window.prompt('Describe how this discrepancy was resolved (at least 5 characters):');
    if (!resolutionNote || resolutionNote.trim().length < 5) {
      if (resolutionNote !== null) setNotice('Please enter at least five characters describing the resolution.');
      return;
    }
    try {
      const response = await fetch('/api/receipts/explanation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiptId: receipt.id, kind, allocationId, action: 'resolve', resolutionNote: resolutionNote.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to resolve explanation.');
      setReceipts((current) => current.map((item) => item.id === receipt.id ? data.receipt : item));
      setNotice('Discrepancy marked as resolved.');
    } catch (error) { setNotice(error.message || 'Unable to resolve explanation.'); }
  }

  function createRequest(form) {
    const request = {
      ...form,
      id: 'REQ-' + new Date().getFullYear() + '-' + String(Date.now()).slice(-6),
      status: 'Submitted',
      createdAt: new Date().toISOString(),
    };
    setRequests((current) => [request, ...current]);
    setNotice('Request ticket ' + request.id + ' created.');
  }

  function updateRequestStatus(requestId, status) {
    setRequests((current) => current.map((request) => request.id === requestId ? { ...request, status } : request));
  }

  return <div className="app-shell panel-app">
    <header className="panel-topbar">
      <button type="button" className="brand panel-brand" onClick={() => setPanel(user?.role === 'ADMIN' ? 'home' : (user?.panels?.[0] || 'access'))}>
        <span className="brand-mark"><Sparkles size={20} /></span>
        <span><strong>ECED</strong><small>RESOURCE HUB</small></span>
      </button>
      <div className="panel-account"><span>{user?.email}{user?.role !== 'ADMIN' && user?.region ? ' · ' + user.region.replace(/_\d+$/,'') : ''}</span><button type="button" className="all-panels-button" onClick={onLogout}>Sign out</button></div>
      {panel !== 'home' && user?.role === 'ADMIN' && <button type="button" className="all-panels-button" onClick={() => setPanel('home')}>All panels</button>}
    </header>

    <main className="panel-main">
      {panel === 'home' ? <>
        <section className="panel-welcome">
          <div className="eyebrow">EARLY CHILDHOOD EDUCATION</div>
          <h1>ECED Resource Hub</h1>
          <p>Choose an area to manage classroom information, materials, requests, and deliveries.</p>
        </section>
        <section className="panel-grid" aria-label="ECED work areas">
          {panels.map((item) => {
            const Icon = item.icon;
            const count = item.id === 'materials' ? allResources.length : item.id === 'requests' ? requests.length : item.id === 'receipts' ? receipts.length : null;
            return <button type="button" className={'panel-card panel-card-' + item.id} key={item.id} onClick={() => item.externalUrl ? window.open(item.externalUrl, '_blank', 'noopener,noreferrer') : setPanel(item.id)}>
              <span className="panel-card-icon"><Icon size={23} /></span>
              <span className="panel-card-title">{item.title}</span>
              <span className="panel-card-description">{item.description}</span>
              {count !== null && <span className="panel-card-count">{count} {item.id === 'materials' ? 'materials' : item.id === 'requests' ? 'tickets' : 'receipts'}</span>}
            </button>;
          })}
        </section>
      </> : <div className="panel-workspace">
        <aside className="panel-sidebar" aria-label="ECED panels">
          <div className="panel-sidebar-label">WORK AREAS</div>
          {panels.map((item) => {
            const Icon = item.icon;
            return <button type="button" key={item.id} className={'panel-nav-link ' + (panel === item.id ? 'active' : '')} aria-current={panel === item.id ? 'page' : undefined} onClick={() => item.externalUrl ? window.open(item.externalUrl, '_blank', 'noopener,noreferrer') : setPanel(item.id)}>
              <Icon size={17} /><span>{item.title}</span>
            </button>;
          })}
        </aside>
        <div className="panel-content"><>
        <section className="panel-page-heading">
          {user?.role === 'ADMIN' && <button type="button" className="back-to-panels" onClick={() => setPanel('home')}>← All panels</button>}
          <div className="eyebrow">ECED RESOURCE HUB</div>
          <h1>{currentPanel?.title}</h1>
          <p>{currentPanel?.description}</p>
        </section>

        {panel === 'classrooms' && <DataPanel title="Classroom Data" storageKey="ecd-resource-hub.classroom-data" showRecClassFilters sourceRecords={ibtidaClassroomRecords} accessRecords={accessEnrollmentData?.records || []} />}
        {panel === 'access' && <AccessEnrollmentPanel assignedRegion={user?.role === 'ADMIN' || user?.region === 'All' ? '' : user?.region || ''} data={accessEnrollmentData ? { ...accessEnrollmentData, records: accessEnrollmentData.records.filter((record) => user?.role === 'ADMIN' || user?.region === 'All' || record.region === user?.region), regions: user?.role === 'ADMIN' || user?.region === 'All' ? accessEnrollmentData.regions : accessEnrollmentData.regions.filter((item) => item.region === user?.region) } : accessEnrollmentData} />}
        {panel === 'users' && user?.role === 'ADMIN' && <AdminUsersView />}
        {panel === 'login-activity' && user?.role === 'ADMIN' && <LoginActivityView />}

        {panel === 'materials' && <section className="library-section panel-section">
          <div className="panel-action-row"><p>Manage the teaching and classroom materials available to RECs.</p><button className="add-resource-button" onClick={openAddResource}><Plus size={16} />Add material</button></div>
          <div className="material-category-row">{categories.map(({ name }) => <button key={name} className={'category-chip ' + (active === name ? 'selected' : '')} onClick={() => setActive(name)}>{name}</button>)}</div>
          <div className="toolbar"><label className="search-box"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search materials…" /></label><label className="format-select"><span>Type</span><select value={format} onChange={(event) => setFormat(event.target.value)}><option>All formats</option><option>PDF</option><option>Guide</option><option>Inventory</option><option>Receipt form</option><option>Other</option></select><ChevronDown size={14} /></label></div>
          <div className="results-line"><span>{filtered.length} materials</span><span>REC source · {regions.length} regions · {recDirectory.length.toLocaleString()} RECs</span></div>
          {filtered.length ? <div className="resource-grid">{filtered.map((item, index) => { const Icon = resourceIcons[item.type] || Shapes; const isBuiltIn = item.id === SYSTEM_RESOURCE_ID; return <article className={'resource-card ' + (isBuiltIn ? 'guidebook-card' : '')} key={item.id}><div className={'card-art ' + (item.color || colors[index % colors.length])}><div className="resource-symbol"><Icon size={27} strokeWidth={1.5} /></div><span className="age-pill">{item.age || 'ECD'}</span></div><div className="card-body"><div className="card-type">{item.type}</div><h3>{isBuiltIn ? <button className="card-title-button" onClick={() => { setEditingReceipt(null); setReceiptDialogOpen(true); }}>{item.title}</button> : item.title}</h3><p>{item.description || 'No description added'}</p><div className="card-footer"><span><FileText size={14} />{item.format}</span>{isBuiltIn ? <button className="receipt-link" onClick={() => { setEditingReceipt(null); setReceiptDialogOpen(true); }}>Create receipt <span>→</span></button> : <div className="resource-actions"><button onClick={() => { setEditingResource(item); setResourceDialogOpen(true); }} aria-label={'Edit ' + item.title}><Pencil size={13} />Edit</button><button className="delete-action" onClick={() => deleteResource(item)} aria-label={'Delete ' + item.title}><Trash2 size={13} />Delete</button></div>}</div></div></article>; })}</div> : <div className="empty-state"><Search size={24} /><b>No materials found</b><span>Try another search or choose a different collection.</span></div>}
          <div className="source-note"><span className="source-mark"><FolderOpen size={17} /></span><span><b>RECS directory</b><small>Region, local board, and REC choices continue to use the existing recs.json source file.</small></span></div>
        </section>}

        {panel === 'requests' && <RequestPanel requests={requests} onCreate={createRequest} onStatusChange={updateRequestStatus} />}

        {panel === 'receipts' && <section className="panel-section">
          <div className="panel-action-row"><p>Track dispatch quantities, REC allocations, acknowledgements and discrepancy explanations.</p>{user?.role === 'ADMIN' && <button className="receipt-launch-button" onClick={() => { setEditingReceipt(null); setReceiptDialogOpen(true); }}><Plus size={17} />Create a delivery receipt</button>}</div>
          {receipts.length > 0 ? <div className="history-list panel-receipt-list">{receipts.map((receipt) => <article className="delivery-workflow-item" key={receipt.id}><button className="history-row" onClick={() => { if ((receipt.stage ?? 4) >= 4) setSelectedReceipt(receipt); else { setEditingReceipt(receipt); setReceiptDialogOpen(true); } }}><span><b>{receipt.resourceName || receipt.resourceCategory || 'ECD resource'}</b><small>{receipt.region}{receipt.localBoard ? ' · ' + receipt.localBoard : ''}{receipt.recName ? ' · ' + receipt.recName : ''}</small></span><span className="history-quantity">{(receipt.stage ?? 4) >= 4 ? ((receipt.stage1Discrepancy && receipt.stage1Discrepancy.status !== 'resolved') || (receipt.stage2StockDiscrepancy && receipt.stage2StockDiscrepancy.status !== 'resolved') || (receipt.recDispatches || []).some(item => Number(item.recReceivedQuantity) < Number(item.forwardedQuantity) && item.senderExplanationStatus !== 'resolved') ? 'Acknowledged · discrepancy follow-up' : 'Reconciled') : Number(receipt.stage) === 3 ? 'REC dispatches · ' + (receipt.recDispatches || []).filter(item => item.recAcknowledgement).length + '/' + (receipt.recDispatches || []).length + ' acknowledged · ' + (Number(receipt.physicalRemainingQuantity) || 0) + ' stock remaining' : (user?.role === 'ADMIN' ? 'Open stage ' + ((receipt.stage ?? 0) + 1) + ' of 3' : 'Continue · stage ' + ((receipt.stage ?? 0) + 1) + ' of 3')}</span><span className="history-id">{receipt.id}</span></button><div className="receipt-admin-actions"><button type="button" className="receipt-launch-button" onClick={() => setSelectedReceipt(receipt)}><Printer size={14} /> View / Print current receipt</button></div>{receipt.stage2StockDiscrepancy && <div className="receipt-discrepancy"><b>Stage 3 stock discrepancy: {receipt.stage2StockDiscrepancy.difference} item(s)</b><span>Expected remaining {receipt.stage2StockDiscrepancy.expectedQuantity}; physical remaining {receipt.stage2StockDiscrepancy.actualQuantity}</span><span>{receipt.stage2StockDiscrepancy.reason ? 'Regional receiver explanation: ' + receipt.stage2StockDiscrepancy.reason : 'Awaiting explanation from the Stage 2 regional receiver.'}</span>{receipt.stage2StockDiscrepancy.reason && <span><b>Status: {receipt.stage2StockDiscrepancy.status === 'resolved' ? 'Resolved' : 'Explanation recorded · Open'}</b></span>}{receipt.stage2StockDiscrepancy.resolutionNote && <span>Resolution: {receipt.stage2StockDiscrepancy.resolutionNote}</span>}{user?.role !== 'ADMIN' && (!receipt.regionReceivedByEmail || receipt.regionReceivedByEmail === user.email) && receipt.stage2StockDiscrepancy.status !== 'resolved' && <div className="receipt-discrepancy-actions"><button type="button" className="receipt-launch-button" onClick={() => submitReceiptExplanation(receipt, 'regional-stock')}>Edit / provide explanation</button>{receipt.stage2StockDiscrepancy.reason && <button type="button" className="receipt-resolve-button" onClick={() => resolveReceiptExplanation(receipt, 'regional-stock')}>Mark resolved</button>}</div> }</div>}
          {receipt.stage1Discrepancy && <div className="receipt-discrepancy"><b>Stage 2 shortage: {receipt.stage1Discrepancy.difference} item(s)</b><span>Expected {receipt.stage1Discrepancy.expectedQuantity}; received {receipt.stage1Discrepancy.actualQuantity}</span><span>{receipt.stage1Discrepancy.reason ? 'Head Office explanation: ' + receipt.stage1Discrepancy.reason : 'Awaiting explanation from Head Office dispatcher.'}</span>{receipt.stage1Discrepancy.reason && <span><b>Status: {receipt.stage1Discrepancy.status === 'resolved' ? 'Resolved' : 'Explanation recorded · Open'}</b></span>}{receipt.stage1Discrepancy.resolutionNote && <span>Resolution: {receipt.stage1Discrepancy.resolutionNote}</span>}{user?.role === 'ADMIN' && (!receipt.headOfficeDispatchedByEmail || receipt.headOfficeDispatchedByEmail === user.email) && receipt.stage1Discrepancy.status !== 'resolved' && <div className="receipt-discrepancy-actions"><button type="button" className="receipt-launch-button" onClick={() => submitReceiptExplanation(receipt, 'head-office')}>Edit / provide explanation</button>{receipt.stage1Discrepancy.reason && <button type="button" className="receipt-resolve-button" onClick={() => resolveReceiptExplanation(receipt, 'head-office')}>Mark resolved</button>}</div>}</div>}
          {(receipt.recDispatches || []).map((dispatch) => <div className="receipt-public-link" key={dispatch.id}><span><b>{dispatch.recName}</b> · Expected {dispatch.forwardedQuantity} · {dispatch.recAcknowledgement === 'not-received' ? 'Not received · actual 0' : dispatch.recAcknowledgement ? 'Actual received ' + dispatch.recReceivedQuantity + ' by ' + (dispatch.recReceivedName || 'REC contact') : 'Awaiting REC acknowledgement'}</span>{dispatch.recAcknowledgement && Number(dispatch.recReceivedQuantity) !== Number(dispatch.forwardedQuantity) && <strong className="receipt-discrepancy-label">Shortage: {Number(dispatch.forwardedQuantity) - Number(dispatch.recReceivedQuantity)}</strong>}{dispatch.publicToken && !dispatch.recAcknowledgement && <><a href={'/acknowledge/' + dispatch.publicToken} target="_blank" rel="noreferrer">Open public form ↗</a><button type="button" onClick={() => { navigator.clipboard.writeText(window.location.origin + '/acknowledge/' + dispatch.publicToken); setNotice('REC acknowledgement link copied.'); }}>Copy link</button></>}{dispatch.recAcknowledgement && Number(dispatch.recReceivedQuantity) < Number(dispatch.forwardedQuantity) && <span>{dispatch.senderExplanation ? 'Regional sender explanation: ' + dispatch.senderExplanation : 'Awaiting explanation from the regional sender'}{dispatch.senderExplanationBy ? ' · Submitted by ' + dispatch.senderExplanationBy : ''}{dispatch.senderExplanation && <b> · Status: {dispatch.senderExplanationStatus === 'resolved' ? 'Resolved' : 'Explanation recorded · Open'}</b>}{dispatch.senderResolutionNote && <span> · Resolution: {dispatch.senderResolutionNote}</span>}</span>}{dispatch.recAcknowledgement && Number(dispatch.recReceivedQuantity) < Number(dispatch.forwardedQuantity) && (user?.role === 'ADMIN' || (!dispatch.regionDispatchedByEmail || String(dispatch.regionDispatchedByEmail).trim().toLowerCase() === String(user?.email || '').trim().toLowerCase())) && dispatch.senderExplanationStatus !== 'resolved' && <div className="receipt-discrepancy-actions"><button type="button" className="receipt-launch-button" onClick={() => submitReceiptExplanation(receipt, 'regional', dispatch.id)}>{dispatch.senderExplanation ? 'Edit explanation' : 'Provide explanation'}</button>{dispatch.senderExplanation && <button type="button" className="receipt-resolve-button" onClick={() => resolveReceiptExplanation(receipt, 'regional', dispatch.id)}>Mark resolved</button>}</div>}</div>)}
          {!receipt.recDispatches?.length && receipt.publicToken && <div className="receipt-public-link"><span>REC acknowledgement link</span><a href={'/acknowledge/' + receipt.publicToken} target="_blank" rel="noreferrer">Open public form ↗</a><button type="button" onClick={() => { navigator.clipboard.writeText(window.location.origin + '/acknowledge/' + receipt.publicToken); setNotice('REC acknowledgement link copied.'); }}>Copy link</button></div>}
          <ReceiptTimeline receipt={receipt} />{user?.role === 'ADMIN' && (receipt.stage ?? 4) < 4 && <div className="receipt-admin-actions"><button type="button" className="receipt-launch-button" onClick={() => { setEditingReceipt(receipt); setReceiptDialogOpen(true); }}>{Number(receipt.stage) === 3 ? 'Manage REC dispatches →' : 'Open stage ' + ((receipt.stage ?? 0) + 1) + ' of 3 →'}</button></div>}{user?.role === 'ADMIN' && <div className="receipt-admin-actions"><button type="button" className="delete-action" onClick={async () => { if (!window.confirm('Permanently delete delivery receipt ' + receipt.id + ' and its complete timeline? This cannot be undone.')) return; try { const response = await fetch('/api/receipts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: receipt.id }) }); if (!response.ok) throw new Error(); setReceipts(current => current.filter(item => item.id !== receipt.id)); setNotice('Delivery receipt and timeline deleted.'); } catch { setNotice('Could not delete the delivery receipt. Please try again.'); } }}><Trash2 size={14} />Delete receipt &amp; timeline</button></div>}</article>)}</div> : <div className="empty-state"><FileText size={24} /><b>No delivery receipts yet</b><span>Create a receipt to record dispatch and acknowledgement at each stage.</span></div>}
        </section>}
        </></div>
      </div>}

      {resourceDialogOpen && <ResourceDialog initial={editingResource} onClose={() => { setResourceDialogOpen(false); setEditingResource(null); }} onSave={saveResource} />}
      {receiptDialogOpen && <ReceiptDialog key={(editingReceipt?.id || 'new') + '-' + receiptDialogInstance} initial={editingReceipt} onClose={() => { setReceiptDialogOpen(false); setEditingReceipt(null); }} onSave={saveReceipt} />}
      {selectedReceipt && <ReceiptPreview receipt={selectedReceipt} onClose={() => setSelectedReceipt(null)} />}
      {notice && <div className="toast" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
    </main>
  </div>;
}

function parseCsvRows(text) {
  const source = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const character = source[i];
    if (character === '"') {
      if (quoted && source[i + 1] === '"') { field += '"'; i += 1; }
      else quoted = !quoted;
    } else if (character === ',' && !quoted) {
      row.push(field); field = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else field += character;
  }
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const headers = rows.shift().map((header, index) => header.trim() || 'Column ' + (index + 1));
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ''])));
}

function findRecordField(record, candidates) {
  const wanted = new Set(candidates.map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, '')));
  const key = Object.keys(record).find((name) => wanted.has(name.toLowerCase().replace(/[^a-z0-9]/g, '')));
  return key ? String(record[key] ?? '').trim() : '';
}


function openEnrollmentDatabase() {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open('ecd-resource-hub-enrolment', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('datasets');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function saveEnrollmentDataset(key, value) {
  const db = await openEnrollmentDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('datasets', 'readwrite');
    tx.objectStore('datasets').put(value, key);
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function loadEnrollmentDataset(key) {
  const db = await openEnrollmentDatabase();
  const value = await new Promise((resolve, reject) => {
    const request = db.transaction('datasets', 'readonly').objectStore('datasets').get(key);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  db.close(); return value;
}
async function parseHistoricalEnrollmentWorkbook(file) {
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const sheet = workbook.Sheets.Sheet1;
  if (!sheet) throw new Error('The historical workbook must contain Sheet1.');
  const rows = XLSX.utils.sheet_to_json(sheet, { range: 2, defval: '' });
  const classNames = { '01IB': 'Ibtida', '02NR': 'Nursery', '03K1': 'KG I', '04K2': 'KG II' };
  const numeric = (value) => {
    if (value === '' || value === null || value === undefined) return null;
    const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null;
  };
  return rows.filter((row) => row.RECName && row.Classes && row.Year && row.Quarter).map((row) => {
    const parts = String(row.Quarter).split('|'), recName = String(row.RECName).trim();
    return {
      region:String(row.RBName || '').trim(), localBoard:String(row.LBName || '').trim(), recName,
      recCode:recName.includes('|') ? recName.split('|')[0].trim() : recName,
      classCode:String(row.Classes).trim(), className:classNames[String(row.Classes).trim()] || String(row.Classes).trim(),
      year:String(row.Year).trim(), quarter:parts[0].trim(), quarterLabel:parts[1] || '',
      enrollment:numeric(row.ENR), adequate:numeric(row.ADQ), moderate:numeric(row.MOD),
      low:numeric(row.LOW), nonAccess:numeric(row.NON), isStep:String(row.IsSTEP || '').trim()
    };
  });
}

function buildEnrollmentVarianceFlags(records, threshold = 20) {
  const flags = [];
  const fields = ['q1', 'q2', 'q3', 'q4'];
  const labels = ['Q1', 'Q2', 'Q3', 'Q4'];
  const valid = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  const add = (r, type, severity, label, previous, current, changePct, comparison) => flags.push({
    key: ['variance', r.recCode, r.classCode, type].join('::'), type, severity, label,
    previous, current, changePct, comparison, region:r.region, localBoard:r.localBoard,
    recName:r.recName, className:r.className, recCode:r.recCode, classCode:r.classCode
  });
  records.forEach((r) => {
    const q = fields.map((f) => valid(r[f]) ? Number(r[f]) : null);
    const pct = (now, before) => before > 0 ? ((now-before)/before)*100 : null;
    if (q[3] === 0) add(r,'zero-q4','critical','Zero enrolment in Q4',null,0,null,'Q4 enrolment');
    for (let i=1;i<4;i++) {
      if (q[i-1] === null || q[i] === null || q[i-1] <= 0) continue;
      const change = pct(q[i],q[i-1]);
      if (change <= -threshold) add(r,'quarter-'+labels[i].toLowerCase(),'high',labels[i]+' decline vs '+labels[i-1],q[i-1],q[i],change,labels[i]+' vs '+labels[i-1]);
    }
    let consecutive = false;
    for (let i=2;i<4;i++) if (q[i-2] !== null && q[i-1] !== null && q[i] !== null && q[i-1] < q[i-2] && q[i] < q[i-1]) consecutive = true;
    if (consecutive) add(r,'consecutive-quarter-decline','high','Two consecutive quarterly declines',null,null,null,'Consecutive quarter trend');
    const validQ = q.map((value,index)=>({value,index})).filter((x)=>x.value!==null);
    if (validQ.length > 1) {
      const peak = validQ.reduce((best,x)=>x.value>best.value?x:best);
      validQ.filter((x)=>x.index>peak.index).forEach((x)=>{
        const change=pct(x.value,peak.value);
        if (change !== null && change <= -threshold) add(r,'peak-'+labels[x.index].toLowerCase(),'high',labels[x.index]+' decline from quarterly peak',peak.value,x.value,change,labels[x.index]+' vs peak '+labels[peak.index]);
      });
    }
    const baseline = valid(r.enrollment2025) ? Number(r.enrollment2025) : null;
    if (r.className !== 'Ibtida' && q[3] !== null && baseline !== null && baseline > 0) {
      const change=pct(q[3],baseline);
      if (change <= -threshold) add(r,'previous-class-baseline','high','Decline vs previous-year preceding class',baseline,q[3],change,'Q4 current class vs ENR25 previous class');
    }
  });
  return flags;
}

function MultiCheckFilter({ label, values, options, onChange }) {
  const selected = values || [];
  const [open, setOpen] = useState(false);
  const toggle = (value) => onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  return <div className="form-field multi-check-filter">
    <span>{label}</span>
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="multi-check-details">
      <summary>{selected.length ? selected.length + ' selected' : 'All ' + label.toLowerCase()}</summary>
      <div className="multi-check-options">
        <button type="button" className="multi-check-clear" onClick={() => onChange([])}>Clear selection</button>
        {options.map((option) => <label key={option} className="multi-check-option">
          <input type="checkbox" checked={selected.includes(option)} onChange={() => toggle(option)} />
          <span>{option}</span>
        </label>)}
      </div>
    </details>
  </div>;
}

function AccessEnrollmentPanel({ data, assignedRegion = '' }) {
  const records = data?.records || [];
  const [section, setSection] = useState('overview');
  const [historyRecords, setHistoryRecords] = useState([]);
  const [historyStatus, setHistoryStatus] = useState('Checking saved historical data…');
  const [historyYear, setHistoryYear] = useState('');
  const [historyRegion, setHistoryRegion] = useState('');
  const [historyClass, setHistoryClass] = useState('');
  const [historyLimit, setHistoryLimit] = useState(100);
  const [historySearch, setHistorySearch] = useState('');
  const regions = useMemo(() => [...new Set(records.map((record) => record.region))].sort(), [records]);
  const [region, setRegion] = useState([]);
  const [localBoard, setLocalBoard] = useState([]);
  const [recName, setRecName] = useState([]);
  const [classFilter, setClassFilter] = useState([]);
  const [summaryRegion, setSummaryRegion] = useState(assignedRegion);
  const [overviewGroup, setOverviewGroup] = useState('');
  const [summaryClasses, setSummaryClasses] = useState(['Ibtida', 'Nursery', 'KG I', 'KG II']);
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [varianceRegion, setVarianceRegion] = useState('');
  const [varianceClass, setVarianceClass] = useState('');
  const [varianceVisibleLimit, setVarianceVisibleLimit] = useState(100);
  useEffect(() => {
    let active = true;
    loadEnrollmentDataset('historical').then((saved) => {
      if (!active) return;
      if (Array.isArray(saved) && saved.length) {
        setHistoryRecords(saved);
        setHistoryStatus(saved.length.toLocaleString() + ' historical quarter records loaded from this browser.');
      } else setHistoryStatus('Upload the historical workbook to load 2022–23 to 2025–26.');
    }).catch(() => { if (active) setHistoryStatus('Upload the historical workbook to load historical data.'); });
    return () => { active = false; };
  }, []);
  const historicalRows = useMemo(() => {
    const grouped = new Map();
    historyRecords.forEach((record) => {
      const key = [record.region,record.localBoard,record.recCode,record.classCode,record.year].join('::');
      if (!grouped.has(key)) grouped.set(key,{key,region:record.region,localBoard:record.localBoard,recName:record.recName,recCode:record.recCode,classCode:record.classCode,className:record.className,year:record.year,q1:null,q2:null,q3:null,q4:null,q1Adequate:null,q1Moderate:null,q1Low:null,q1NonAccess:null,q2Adequate:null,q2Moderate:null,q2Low:null,q2NonAccess:null,q3Adequate:null,q3Moderate:null,q3Low:null,q3NonAccess:null,q4Adequate:null,q4Moderate:null,q4Low:null,q4NonAccess:null});
      const item=grouped.get(key), q=record.quarter.toLowerCase();
      if(['q1','q2','q3','q4'].includes(q)) {
        item[q]=record.enrollment;
        item[q+'Adequate']=record.adequate;item[q+'Moderate']=record.moderate;item[q+'Low']=record.low;item[q+'NonAccess']=record.nonAccess;
      }
    });
    return [...grouped.values()];
  },[historyRecords]);
  const historicalAnalysis = useMemo(() => {
    const years = [...new Set(historicalRows.map((row) => row.year))].sort();
    const previousClass = { Nursery: 'Ibtida', 'KG I': 'Nursery', 'KG II': 'KG I' };
    const rowIndex = new Map(historicalRows.map((row) => [[row.region, row.recCode, row.className, row.year].join('::'), row]));
    const recRows = historicalRows.map((row) => {
      const yearIndex = years.indexOf(row.year), priorYear = yearIndex > 0 ? years[yearIndex - 1] : null;
      const priorName = previousClass[row.className] || null;
      const prior = priorName && priorYear ? rowIndex.get([row.region, row.recCode, priorName, priorYear].join('::')) : null;
      const result = { ...row, previousClassName: priorName, previousClassYear: priorYear, matchedPreviousClass: Boolean(prior) };
      ['q1','q2','q3','q4'].forEach((q) => {
        const current = row[q], baseline = prior?.[q] ?? null;
        result['previous' + q.toUpperCase()] = baseline;
        result[q + 'PreviousClassVariance'] = current != null && baseline != null ? current - baseline : null;
        result[q + 'PreviousClassPct'] = baseline > 0 && result[q + 'PreviousClassVariance'] != null ? result[q + 'PreviousClassVariance'] / baseline * 100 : null;
        const prevQ = { q2: 'q1', q3: 'q2', q4: 'q3' }[q];
        result[q + 'QuarterVariance'] = prevQ && row[q] != null && row[prevQ] != null ? row[q] - row[prevQ] : null;
        result[q + 'QuarterPct'] = prevQ && row[prevQ] > 0 && result[q + 'QuarterVariance'] != null ? result[q + 'QuarterVariance'] / row[prevQ] * 100 : null;
      });
      return result;
    });
    const totals = new Map();
    recRows.forEach((row) => {
      const key = [row.region, row.className, row.year].join('::');
      if (!totals.has(key)) totals.set(key, { key, region: row.region, className: row.className, year: row.year, recs: 0, q1: 0, q2: 0, q3: 0, q4: 0, q1Count: 0, q2Count: 0, q3Count: 0, q4Count: 0, q1PreviousClass: 0, q2PreviousClass: 0, q3PreviousClass: 0, q4PreviousClass: 0, q1PreviousClassBase: 0, q2PreviousClassBase: 0, q3PreviousClassBase: 0, q4PreviousClassBase: 0, q1Matched: 0, q2Matched: 0, q3Matched: 0, q4Matched: 0 });
      const total = totals.get(key); total.recs += 1;
      ['q1','q2','q3','q4'].forEach((q) => {
        if (row[q] != null) { total[q] += Number(row[q]); total[q + 'Count'] += 1; }
        if (row[q + 'PreviousClassVariance'] != null) { total[q + 'PreviousClass'] += Number(row[q + 'PreviousClassVariance']); total[q + 'PreviousClassBase'] += Number(row['previous' + q.toUpperCase()]); total[q + 'Matched'] += 1; }
      });
    });
    const classSummaries = [...totals.values()].map((item) => {
      ['q1','q2','q3','q4'].forEach((q) => { if (!item[q + 'Count']) item[q] = null; if (!item[q + 'Matched']) item[q + 'PreviousClass'] = null; });
      return item;
    });
    const allRegionMap = new Map();
    classSummaries.forEach((item) => {
      const key = [item.className, item.year].join('::');
      if (!allRegionMap.has(key)) allRegionMap.set(key, { ...item, key: 'All Regions::' + key, region: 'All Regions', recs: 0, q1: 0, q2: 0, q3: 0, q4: 0, q1Count: 0, q2Count: 0, q3Count: 0, q4Count: 0, q1PreviousClass: 0, q2PreviousClass: 0, q3PreviousClass: 0, q4PreviousClass: 0, q1PreviousClassBase: 0, q2PreviousClassBase: 0, q3PreviousClassBase: 0, q4PreviousClassBase: 0, q1Matched: 0, q2Matched: 0, q3Matched: 0, q4Matched: 0 });
      const total = allRegionMap.get(key); total.recs += item.recs;
      ['q1','q2','q3','q4'].forEach((q) => { if (item[q] != null) { total[q] += item[q]; total[q + 'Count'] += item[q + 'Count']; } if (item[q + 'PreviousClass'] != null) { total[q + 'PreviousClass'] += item[q + 'PreviousClass']; total[q + 'PreviousClassBase'] += item[q + 'PreviousClassBase']; total[q + 'Matched'] += item[q + 'Matched']; } });
    });
    const allRegions = [...allRegionMap.values()].map((item) => { ['q1','q2','q3','q4'].forEach((q) => { if (!item[q + 'Count']) item[q] = null; if (!item[q + 'Matched']) item[q + 'PreviousClass'] = null; }); return item; });
    return { years, recRows, classSummaries: [...allRegions, ...classSummaries] };
  }, [historicalRows]);
  const historyYears=useMemo(()=>[...new Set(historyRecords.map(r=>r.year))].sort(),[historyRecords]);
  const historyRegions=useMemo(()=>[...new Set(historyRecords.map(r=>r.region))].sort(),[historyRecords]);
  const filteredHistory=useMemo(()=>{
    const term=historySearch.trim().toLowerCase();
    return historicalAnalysis.recRows.filter(row=>(!historyYear||row.year===historyYear)&&(!historyRegion||row.region===historyRegion)&&classMatches(historyClass,row.className)&&(!term||(row.recName+' '+row.localBoard+' '+row.region).toLowerCase().includes(term)));
  },[historicalAnalysis,historyYear,historyRegion,historyClass,historySearch]);
  async function importHistoricalWorkbook(file) {
    if(!file)return;
    setHistoryStatus('Reading historical enrolment data…');
    try {
      const parsed=await parseHistoricalEnrollmentWorkbook(file);
      await saveEnrollmentDataset('historical',parsed);
      setHistoryRecords(parsed);
      setHistoryStatus(parsed.length.toLocaleString()+' historical quarter records imported successfully. Saved in this browser.');
      setHistoryLimit(100);
    } catch(error) { setHistoryStatus(error.message||'Could not read this workbook. Please check its format.'); }
  }
  const boardOptions = useMemo(() => [...new Set(records.filter((record) => !region.length || region.includes(record.region)).map((record) => record.localBoard))].sort(), [records, region]);
  const recOptions = useMemo(() => records.filter((record) => (!region.length || region.includes(record.region)) && (!localBoard.length || localBoard.includes(record.localBoard))).reduce((list, record) => list.some((item) => item.recName === record.recName) ? list : [...list, record], []), [records, region, localBoard]);
  const filtered = useMemo(() => {
    const searchText = query.toLowerCase();
    return records.filter((record) => {
      const matchesSearch = !searchText || (record.recName + ' ' + record.localBoard + ' ' + record.region).toLowerCase().includes(searchText);
      return (!region.length || region.includes(record.region))
        && (!localBoard.length || localBoard.includes(record.localBoard))
        && (!recName.length || recName.includes(record.recName))
        && (!classFilter.length || classFilter.some((value) => classMatches(value, record.className)))
        && matchesSearch;
    });
  }, [records, region, localBoard, recName, classFilter, query]);
  const filteredBoards = useMemo(() => {
    const searchText = query.trim().toLowerCase();
    return records.filter((record) => {
      const matchesSearch = !searchText || (String(record.localBoard || '') + ' ' + String(record.region || '')).toLowerCase().includes(searchText);
      return (!region.length || region.includes(record.region))
        && (!localBoard.length || localBoard.includes(record.localBoard))
        && (!classFilter.length || classFilter.some((value) => classMatches(value, record.className)))
        && matchesSearch;
    });
  }, [records, region, localBoard, classFilter, query]);
  const classGroups = [
    { label: 'Ibtida', classes: ['Ibtida'] },
    { label: 'Nursery', classes: ['Nursery'] },
    { label: 'KG I', classes: ['KG I'] },
    { label: 'KG II', classes: ['KG II'] },
    { label: 'Ibtida–KG II', classes: ['Ibtida', 'Nursery', 'KG I', 'KG II'] },
    { label: 'Ibtida–KG I', classes: ['Ibtida', 'Nursery', 'KG I'] },
    { label: 'Nursery–KG I', classes: ['Nursery', 'KG I'] },
  ];
  const classNames = ['Ibtida', 'Nursery', 'KG I', 'KG II'];
  const varianceFlags = useMemo(() => buildEnrollmentVarianceFlags(records), [records]);
  const filteredVarianceFlags = varianceFlags.filter((flag) =>
    (!varianceRegion || flag.region === varianceRegion) && (!varianceClass || flag.className === varianceClass)
  );
  const visibleVarianceFlags = filteredVarianceFlags.slice(0, varianceVisibleLimit);
  const criticalVarianceCount = filteredVarianceFlags.filter((flag) => flag.severity === 'critical').length;
  const highVarianceCount = filteredVarianceFlags.filter((flag) => flag.severity === 'high').length;

  const summaryRows = useMemo(() => {
    const makeSummary = (regionName, group) => {
      const subset = records.filter((record) => record.region === regionName && group.classes.includes(record.className));
      const sum = (field) => {
        const values = subset.map((record) => record[field]).filter((value) => value !== null && value !== undefined && value !== '');
        return values.length ? values.reduce((total, value) => total + Number(value), 0) : null;
      };
      const enrollment2025 = sum('enrollment2025');
      const q1 = sum('q1');
      const q2 = sum('q2');
      const q3 = sum('q3');
      const q4 = sum('q4');
      const delta = (later, earlier) => later !== null && earlier !== null ? later - earlier : null;
      return {
        region: regionName, group: group.label,
        recs: new Set(subset.map((record) => record.recCode)).size,
        enrollment2025, q1, q2, q3, q4,
        q1Vs2025: delta(q1, enrollment2025), q2VsQ1: delta(q2, q1),
        q3VsQ2: delta(q3, q2), q4VsQ3: delta(q4, q3), q4Vs2025: delta(q4, enrollment2025),
        adequateQ1: sum('adequateQ1'), moderateQ1: sum('moderateQ1'), lowQ1: sum('lowQ1'), nonQ1: sum('nonQ1'),
      };
    };
    return regions.flatMap((regionName) => classGroups.map((group) => makeSummary(regionName, group)));
  }, [records, regions]);
  const regionalTargetRows = summaryRows.map((row) => {
    const targetRow = (data?.regions || []).find((target) => target.region === row.region);
    const targetField = { 'Ibtida': 'ibtida', 'Ibtida–KG I': 'ecdIbtidaKg1', 'Nursery–KG I': 'nurseryKg1' }[row.group];
    const target = targetField && targetRow ? targetRow[targetField] : null;
    return { ...row, target, targetDifference: target !== null && row.q4 !== null ? row.q4 - target : null };
  });
  const separateSummaryRows = summaryRows.filter((row) => classNames.includes(row.group) && (!summaryRegion || row.region === summaryRegion) && summaryClasses.includes(row.group));
  const differenceFields = [
    ['q1Vs2025', 'Q1 vs 2025'], ['q2VsQ1', 'Q2 vs Q1'], ['q3VsQ2', 'Q3 vs Q2'],
    ['q4VsQ3', 'Q4 vs Q3'], ['q4Vs2025', 'Q4 vs 2025'],
  ];
  const shown = filtered.slice(0, visibleLimit);
  const fmtDiff = (value) => value === null || value === undefined ? '—' : (value > 0 ? '+' : '') + Number(value).toLocaleString();
  const fmtVariancePct = (value, baseline) => value === null || value === undefined ? '—' : fmtDiff(value) + (baseline > 0 ? ' (' + (Number(value) / Number(baseline) * 100).toFixed(1) + '%)' : '');
  const diffClass = () => '';
  return <section className="panel-section access-enrollment-panel">
    <div className="panel-action-row"><p>2025–26 quarterly enrolment, regional and class totals, targets, and variances. Negative differences are highlighted in red.</p></div>
    {!data ? <div className="empty-state"><UsersRound size={24} /><b>Loading access data…</b></div> : <>
      <nav className="enrolment-section-tabs" aria-label="Enrolment management sections">
        <button type="button" className={section==='overview'?'active':''} onClick={()=>setSection('overview')}>Enrolment Overview</button>
        <button type="button" className={section==='rec-class'?'active':''} onClick={()=>setSection('rec-class')}>REC & Class Analysis</button>
         <button type="button" className={section==='board-class'?'active':''} onClick={()=>setSection('board-class')}>Local Board & Class Analysis</button>
        <button type="button" className={section==='red-flags'?'active':''} onClick={()=>setSection('red-flags')}>Variance & Red Flags</button>
      </nav>
      {section==='overview' && <>
      <section className="access-overview-dashboard">
        <div className="access-detail-heading"><div><span className="eyebrow">2025–26 ENROLMENT OVERVIEW</span><h2>Class-wise regional comparison</h2><p>Each class is shown separately. Select a region to focus the comparison, or keep All Regions to see the consolidated picture alongside every region.</p></div><span>8 regions · 4 classes · 3 combined groups</span></div>
        <div className="classroom-filter-panel access-filters">
          <div className="classroom-location-selects">
            <label className="form-field">Region view<select value={summaryRegion} onChange={(event)=>setSummaryRegion(event.target.value)}><option value="">All regions</option>{regions.map((value)=><option key={value}>{value}</option>)}</select></label>
          </div>
        </div>
        <div className="ev-filter-row"><small>Class or group</small><div className="ev-chips" role="group" aria-label="Class or group">{[['', 'All classes and groups'], ...classGroups.map((g)=>[g.label, g.label])].map(([value,label])=><button key={label} type="button" className={overviewGroup===value?'active':''} onClick={()=>setOverviewGroup(value)}>{label}</button>)}</div></div>
        {classGroups.filter((group)=>!overviewGroup||group.label===overviewGroup).map((group)=>{
          const className=group.label;
          const classRows=summaryRows.filter((row)=>row.group===className);
          const regionalDisplayOrder=['Southern_01','Central_02','Upper Chitral_03','Lower Chitral_04','Gupis-Yasin_05','Ishkoman-Puniyal_06','Hunza_07','Gilgit_08'];
          const displayRegions=assignedRegion?[assignedRegion]:(summaryRegion?[summaryRegion]:['All Regions',...regionalDisplayOrder.filter((name)=>regions.includes(name))]);
          const previousGroupByLabel = {
            'Ibtida–KG II': { label: 'Nursery–KG II', classes: ['Nursery', 'KG I', 'KG II'] },
            'Ibtida–KG I': { label: 'Nursery–KG I', classes: ['Nursery', 'KG I'] },
            'Nursery–KG I': { label: 'Ibtida–Nursery', classes: ['Ibtida', 'Nursery'] },
          };
          const previousGroup = previousGroupByLabel[className];
          const previousRows = previousGroup ? summaryRows.filter((row) => previousGroup.classes.includes(row.group)) : [];
          const sumRowsField=(sourceRows,regionName,field)=>{
            const scopedRows = regionName === 'All Regions' ? sourceRows : sourceRows.filter((row)=>row.region===regionName);
            const values=scopedRows.map((row)=>row[field]).filter((value)=>value!==null&&value!==undefined&&value!=='');
            return values.length?values.reduce((total,value)=>total+Number(value),0):null;
          };
          // classRows contains one already-aggregated row for the selected
          // combined group. To exclude Ibtida, rebuild the comparison directly
          // from the individual class summary rows (not by filtering classRows).
          const getValue=(regionName,field)=>sumRowsField(classRows,regionName,field);
          const getPreviousValue=(regionName,field)=>sumRowsField(previousGroup?previousRows:classRows,regionName,field);
          const comparisonCurrentRows=previousGroup
            ? summaryRows.filter((row)=>previousGroup.classes.includes(row.group))
            : classRows;
          const getComparisonValue=(regionName,field)=>sumRowsField(comparisonCurrentRows,regionName,field);
          const getGapValue=(regionName,field)=>{
            if(field!=='q4Vs2025') return getValue(regionName,field);
            const current=getComparisonValue(regionName,'q4');
            const baseline=getPreviousValue(regionName,'enrollment2025');
            return current!==null&&baseline!==null?current-baseline:null;
          };
          // 2025–26 targets supplied in the confirmed column order:
          // Total, Southern, Central, Upper Chitral, Lower Chitral,
          // Gupis-Yasin, Ishkoman-Puniyal, Hunza, Gilgit.
          const suppliedClassTargets={
            'Nursery':{total:9343,regions:{'Southern_01':1059,'Central_02':362,'Upper Chitral_03':1744,'Lower Chitral_04':1123,'Gupis-Yasin_05':2087,'Ishkoman-Puniyal_06':1446,'Hunza_07':774,'Gilgit_08':750}},
            'KG I':{total:9343,regions:{'Southern_01':1059,'Central_02':362,'Upper Chitral_03':1744,'Lower Chitral_04':1123,'Gupis-Yasin_05':2087,'Ishkoman-Puniyal_06':1446,'Hunza_07':774,'Gilgit_08':750}},
            'KG II':{total:8263,regions:{'Southern_01':1040,'Central_02':396,'Upper Chitral_03':1442,'Lower Chitral_04':951,'Gupis-Yasin_05':1516,'Ishkoman-Puniyal_06':1282,'Hunza_07':812,'Gilgit_08':825}}
          };
          const getSingleClassTarget=(targetClass,regionName)=>{
            const supplied=suppliedClassTargets[targetClass];
            if(supplied) return regionName==='All Regions'?supplied.total:(supplied.regions[regionName]??null);
            if(targetClass==='Ibtida'&&regionName==='All Regions'){
              const values=(data?.regions||[]).map((item)=>item.ibtida).filter((value)=>value!==null&&value!==undefined&&value!=='').map(Number);
              return values.length?values.reduce((total,value)=>total+value,0):null;
            }
            const targetRow=(data?.regions||[]).find((item)=>item.region===regionName);
            return targetRow&&targetClass==='Ibtida'&&targetRow.ibtida!==null&&targetRow.ibtida!==undefined&&targetRow.ibtida!==''?Number(targetRow.ibtida):null;
          };
          const getRegionalTarget=(regionName)=>{
            const targetClasses=group.classes;
            const values=targetClasses.map((targetClass)=>getSingleClassTarget(targetClass,regionName));
            return values.every((value)=>value!==null)?values.reduce((total,value)=>total+value,0):null;
          };
          const getTarget=(regionName)=>getRegionalTarget(regionName);
          const metrics=[
            ['RECs','recs',true],
            ['2025–26 Target',null,'target'],
            ...(className==='Ibtida'?[]:[['2025 baseline','enrollment2025']]),
            ['Q1 enrolment','q1'],
            ['Q1 vs target',null,'targetVariance','q1'],
            ['Q1 achievement',null,'achievement','q1'],
            ['Q2 enrolment','q2'],
            ['Q2 vs target',null,'targetVariance','q2'],
            ['Q2 achievement',null,'achievement','q2'],
            ['Q2 vs Q1','q2VsQ1','diff','q1'],
            ['Q3 enrolment','q3'],
            ['Q3 vs target',null,'targetVariance','q3'],
            ['Q3 achievement',null,'achievement','q3'],
            ['Q3 vs Q2','q3VsQ2','diff','q2'],
            ['Q4 enrolment','q4'],
            ['Q4 vs target',null,'targetVariance','q4'],
            ['Q4 achievement',null,'achievement','q4'],
            ['Q4 vs Q1',null,'quarterVariance','q1'],
            ['Q4 vs Q2',null,'quarterVariance','q2'],
            ['Q4 vs Q3','q4VsQ3','diff','q3'],
            ...(className==='Ibtida'?[]:[['Q4 vs 2025 baseline','q4Vs2025','diff','enrollment2025']])
          ];
          return <section className="access-class-overview" key={className}>
            <div className="access-class-overview-heading"><h3>{className}</h3><span>{group.classes.length===1?(className==='Ibtida'?'Class enrolment and target':className==='Nursery'?'Previous-class comparison: Ibtida':className==='KG I'?'Previous-class comparison: Nursery':'Previous-class comparison: KG I'):'Combined class group'}</span></div>
            <EnrolmentVisual className={className} previousClass={previousGroup?.label || ({'Nursery':'Ibtida','KG I':'Nursery','KG II':'KG I'})[className]||null} regionNames={displayRegions} getValue={getValue} getPreviousValue={getPreviousValue} getComparisonValue={getComparisonValue} getTarget={getTarget} />
            <details className="ev-drill"><summary>Full indicator table</summary>
            <div className="access-table-wrap"><table className="data-table access-class-matrix">
              <thead><tr><th>Indicator</th>{displayRegions.map((regionName)=><th key={regionName}>{regionName==='All Regions'?'Total':({'Southern_01':'1|SO','Central_02':'2|CE','Upper Chitral_03':'3|UC','Lower Chitral_04':'4|LC','Gupis-Yasin_05':'5|GY','Ishkoman-Puniyal_06':'6|IP','Hunza_07':'7|HZ','Gilgit_08':'8|GL'}[regionName]||regionName)}</th>)}</tr></thead>
              <tbody>{metrics.map(([label,field,kind,baselineField])=><tr key={label} className={kind==='achievement'?'access-achievement-row':['q1','q2','q3','q4'].includes(field)?`access-quarter-row access-quarter-${field}`:''}><th scope="row">{label}</th>{displayRegions.map((regionName)=>{
                const target=getTarget(regionName);
                const quarterValue=baselineField&&['q1','q2','q3','q4'].includes(baselineField)?getValue(regionName,baselineField):null;
                const value=kind==='target'?target:kind==='targetVariance'?(quarterValue!==null&&target!==null?quarterValue-target:null):kind==='achievement'?(quarterValue!==null&&target>0?quarterValue/target*100:null):kind==='quarterVariance'?(getValue(regionName,'q4')!==null&&quarterValue!==null?getValue(regionName,'q4')-quarterValue:null):kind==='diff'?getGapValue(regionName,field):field==='enrollment2025'&&previousGroup?getPreviousValue(regionName,field):getValue(regionName,field);
                const baseline=baselineField&&kind==='diff'?getPreviousValue(regionName,baselineField):null;
                const display=kind==='diff'?fmtVariancePct(value,baseline):kind==='targetVariance'||kind==='quarterVariance'?fmtDiff(value):kind==='achievement'?(value===null?'—':value.toFixed(1)+'%'):displayCount(value);
                return <td key={regionName} className={(kind==='diff'||kind==='targetVariance'||kind==='quarterVariance')?diffClass(value):''}>{display}</td>;
              })}</tr>)}</tbody>
            </table></div>
            </details>
          </section>;
        })}
      </section>
      {historicalAnalysis.recRows.length>0&&<section className="access-history-overview">
        <div className="access-detail-heading"><div><span className="eyebrow">HISTORICAL TRENDS</span><h2>Quarterly enrolment and previous-class comparison</h2><p>Historical academic years are available in REC & Class Analysis. These totals are aggregated from REC-level records.</p></div><span>{historicalAnalysis.years.length} academic years</span></div>
        <div className="access-table-wrap"><table className="data-table access-summary-table"><thead><tr><th>Class</th><th>Academic year</th><th>RECs</th><th>Q1</th><th>Q2</th><th>Q2 vs Q1</th><th>Q3</th><th>Q3 vs Q2</th><th>Q4</th><th>Q4 vs Q3</th><th>Q1 vs previous class</th><th>Q2 vs previous class</th><th>Q3 vs previous class</th><th>Q4 vs previous class</th></tr></thead><tbody>{historicalAnalysis.classSummaries.filter((row)=>row.region===(summaryRegion||'All Regions')).sort((a,b)=>classNames.indexOf(a.className)-classNames.indexOf(b.className)||a.year.localeCompare(b.year)).map((row)=><tr key={row.key}><td>{row.className}</td><td>{row.year}</td><td>{row.recs.toLocaleString()}</td><td>{displayCount(row.q1)}</td><td>{displayCount(row.q2)}</td><td className={diffClass(row.q2!=null&&row.q1!=null?row.q2-row.q1:null)}>{fmtVariancePct(row.q2!=null&&row.q1!=null?row.q2-row.q1:null,row.q1)}</td><td>{displayCount(row.q3)}</td><td className={diffClass(row.q3!=null&&row.q2!=null?row.q3-row.q2:null)}>{fmtVariancePct(row.q3!=null&&row.q2!=null?row.q3-row.q2:null,row.q2)}</td><td>{displayCount(row.q4)}</td><td className={diffClass(row.q4!=null&&row.q3!=null?row.q4-row.q3:null)}>{fmtVariancePct(row.q4!=null&&row.q3!=null?row.q4-row.q3:null,row.q3)}</td>{['q1','q2','q3','q4'].map((q)=><td key={q} className={diffClass(row[q+'PreviousClass'])}>{fmtVariancePct(row[q+'PreviousClass'],row[q+'PreviousClassBase'])}</td>)}</tr>)}</tbody></table></div>
        <p className="access-variance-note">Previous-class comparison: Nursery vs Ibtida, KG I vs Nursery, and KG II vs KG I. 2022–23 has no preceding-year baseline in the available historical data; Ibtida has no preceding ECED class.</p>
      </section>}
      </>}
      {section==='red-flags' && <RedFlagsView records={records} />}
       {section==='rec-class' && <>
      <div className="access-detail-heading"><div><span className="eyebrow">REC-WISE DATA</span><h2>Quarterly enrolment by class</h2></div><span>{filtered.length.toLocaleString()} matching records</span></div>
      <div className="classroom-filter-panel access-filters"><div className="classroom-location-selects"><MultiCheckFilter label="Region" values={region} options={regions} onChange={(next) => { setRegion(next); setLocalBoard([]); setRecName([]); setVisibleLimit(100); }} /><MultiCheckFilter label="Local Board" values={localBoard} options={boardOptions} onChange={(next) => { setLocalBoard(next); setRecName([]); setVisibleLimit(100); }} /><MultiCheckFilter label="REC" values={recName} options={recOptions.map((value) => value.recName)} onChange={(next) => { setRecName(next);  setVisibleLimit(100); }} /><MultiCheckFilter label="Class / group" values={classFilter} options={CLASS_GROUPS.map((group) => group.label)} onChange={(next) => { setClassFilter(next);  setVisibleLimit(100); }} /><label className="form-field">Search REC<input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleLimit(100); }} placeholder="REC or board name" /></label></div></div>
      <RecWiseView records={filtered} />
      </>}
      {section==='board-class' && <>
        <div className="access-detail-heading"><div><span className="eyebrow">LOCAL BOARD-WISE DATA</span><h2>Quarterly enrolment by class</h2></div><span>{filteredBoards.length.toLocaleString()} matching REC and class records</span></div>
        <div className="classroom-filter-panel access-filters"><div className="classroom-location-selects">
          <label className="form-field">Region<select multiple size="3" value={region} onChange={(event) => { setRegion(Array.from(event.target.selectedOptions, (option) => option.value)); setLocalBoard([]); setRecName([]); setVisibleLimit(100); }}>{regions.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label className="form-field">Local Board<select multiple size="3" value={localBoard} onChange={(event) => { setLocalBoard(Array.from(event.target.selectedOptions, (option) => option.value)); setVisibleLimit(100); }}>{boardOptions.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label className="form-field">Class / group<select multiple size="3" value={classFilter} onChange={(event) => { setClassFilter(Array.from(event.target.selectedOptions, (option) => option.value)); setVisibleLimit(100); }}>{CLASS_GROUPS.map((group) => <option key={group.label}>{group.label}</option>)}</select></label>
          <label className="form-field">Search Local Board<input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleLimit(100); }} placeholder="Local board or region" /></label>
        </div></div>
        <LocalBoardWiseView records={filteredBoards} />
      </>}
    </>}
  </section>;
}
function DataPanel({ title, storageKey, showRecClassFilters = false, sourceRecords = [], accessRecords = [] }) {
  const [rows, setRows] = useState(() => readLocalList(storageKey));
  const [message, setMessage] = useState('');
  const [region, setRegion] = useState('');
  const [localBoard, setLocalBoard] = useState('');
  const [recName, setRecName] = useState('');
  const [selectedClasses, setSelectedClasses] = useState([]);
  const [editingIndex, setEditingIndex] = useState(null);
  const [draftRecord, setDraftRecord] = useState(null);
  const [reviewedAt, setReviewedAt] = useState(() => window.localStorage.getItem(storageKey + '.reviewedAt') || '');
  const columns = rows.length ? Object.keys(rows[0]) : [];
  const boardOptions = useMemo(() => [...new Set(recDirectory.filter((row) => row.region === region).map((row) => row.localBoard))].sort(), [region]);
  const recOptions = useMemo(() => recDirectory.filter((row) => row.region === region && row.localBoard === localBoard), [region, localBoard]);
  const sourceRecord = showRecClassFilters ? sourceRecords.find((record) => record.region === region && record.localBoard === localBoard && record.recName === recName) : null;
  const accessClassRows = showRecClassFilters && region && localBoard && recName ? accessRecords.filter((record) => record.region === region && record.localBoard === localBoard && record.recName === recName && (!selectedClasses.length || selectedClasses.includes(record.className))) : [];
  const ibtidaAccessRecord = accessRecords.find((record) => record.region === region && record.localBoard === localBoard && record.recName === recName && record.className === 'Ibtida') || null;
  const classOptions = ['Ibtida', 'Nursery', 'KG I', 'KG II'];

  useEffect(() => {
    window.localStorage.setItem(storageKey, JSON.stringify(rows));
  }, [rows, storageKey]);

  const visibleRows = useMemo(() => {
    const normalize = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return rows.map((record, index) => ({ record, index })).filter(({ record }) => {
      if (!showRecClassFilters) return true;
      const rowRegion = findRecordField(record, ['region', 'region name']);
      const rowBoard = findRecordField(record, ['local board', 'board', 'local board name']);
      const rowRec = findRecordField(record, ['rec', 'rec name', 'school', 'school name', 'centre', 'center']);
      const rowClass = findRecordField(record, ['class', 'class name', 'grade']);
      return (!region || !rowRegion || normalize(rowRegion) === normalize(region))
        && (!localBoard || !rowBoard || normalize(rowBoard) === normalize(localBoard))
        && (!recName || !rowRec || normalize(rowRec) === normalize(recName))
        && (!selectedClasses.length || !rowClass || selectedClasses.some((value) => normalize(value) === normalize(rowClass)));
    });
  }, [rows, showRecClassFilters, region, localBoard, recName, selectedClasses]);

  async function importCsv(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const imported = parseCsvRows(await file.text());
      if (!imported.length) {
        setMessage('This CSV has no data rows. Check that the first row contains column headings.');
        return;
      }
      setRows(imported);
      setEditingIndex(null);
      setDraftRecord(null);
      setReviewedAt('');
      window.localStorage.removeItem(storageKey + '.reviewedAt');
      setMessage(imported.length + ' rows loaded. Review the records below and confirm when ready.');
    } catch {
      setMessage('The CSV file could not be read.');
    }
    event.target.value = '';
  }

  function toggleClass(className) {
    setSelectedClasses((current) => current.includes(className) ? current.filter((value) => value !== className) : [...current, className]);
  }

  function beginEdit(index, record) {
    setEditingIndex(index);
    setDraftRecord({ ...record });
  }

  function saveEditedRecord() {
    if (editingIndex === null || !draftRecord) return;
    setRows((current) => current.map((record, index) => index === editingIndex ? draftRecord : record));
    setEditingIndex(null);
    setDraftRecord(null);
    setReviewedAt('');
    window.localStorage.removeItem(storageKey + '.reviewedAt');
    setMessage('Record changes saved. Please confirm the review when you are finished.');
  }

  function confirmReview() {
    const timestamp = new Date().toISOString();
    window.localStorage.setItem(storageKey + '.reviewedAt', timestamp);
    setReviewedAt(timestamp);
    setMessage('Classroom data review confirmed.');
  }

  return <section className="panel-section data-panel">
    <div className="panel-action-row"><p>{showRecClassFilters ? 'Choose a location and class to review classroom records.' : 'Import a CSV exported from Excel to display this information here.'}<br />{showRecClassFilters && 'You can import your classroom data below, then edit and confirm the records.'}</p><label className="csv-import-button"><ArrowDownToLine size={15} />Import CSV<input type="file" accept=".csv,text/csv" onChange={importCsv} /></label></div>
    {showRecClassFilters && <div className="classroom-filter-panel">
      <div className="classroom-location-selects">
        <label className="form-field">Region<select value={region} onChange={(event) => { setRegion(event.target.value); setLocalBoard(''); setRecName(''); }}><option value="">Select a region</option>{regions.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="form-field">Local Board<select value={localBoard} disabled={!region} onChange={(event) => { setLocalBoard(event.target.value); setRecName(''); }}><option value="">Select a local board</option>{boardOptions.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="form-field">REC<select value={recName} disabled={!localBoard} onChange={(event) => setRecName(event.target.value)}><option value="">Select an REC</option>{recOptions.map((value) => <option key={value.recName}>{value.recName}</option>)}</select></label>
      </div>
      <fieldset className="classroom-class-select"><legend>Classes</legend>{classOptions.map((className) => <label key={className} className={'class-choice ' + (selectedClasses.includes(className) ? 'selected' : '')}><input type="checkbox" checked={selectedClasses.includes(className)} onChange={() => toggleClass(className)} /><span>{className}</span></label>)}</fieldset>
      <div className="classroom-filter-summary">{visibleRows.length} classroom records shown{selectedClasses.length ? ' · ' + selectedClasses.join(', ') + ' selected' : ' · All classes'}</div>
    </div>}
    {message && <p className="data-import-message">{message}</p>}
    {showRecClassFilters && selectedClasses.includes('Ibtida') && rows.length > 0 && <div className="classroom-review-banner"><div><b>Ibtida classroom data</b><span>{reviewedAt ? 'Review confirmed ' + new Date(reviewedAt).toLocaleString() : 'Review the displayed records, make any needed edits, then confirm.'}</span></div><button type="button" className="confirm-review-button" onClick={confirmReview} disabled={editingIndex !== null}>{reviewedAt ? 'Confirm again' : 'Confirm review'}</button></div>}
    {showRecClassFilters && region && localBoard && recName && <div className="classroom-access-link"><div><b>Linked enrolment from Access &amp; Enrollment</b><span>Latest available 2026 count for the selected REC and class.</span></div>{accessClassRows.length ? <div className="classroom-access-cards">{accessClassRows.map((record) => <article key={record.classCode}><b>{record.className}</b><strong>{displayCount(record.latestEnrollment)}</strong><span>{record.latestQuarter || 'No quarter'} · 2025 baseline {displayCount(record.enrollment2025)} · change {displayCount(record.q4Vs2025)}</span></article>)}</div> : <p>No linked enrolment rows match this REC and class selection.</p>}</div>}
    {showRecClassFilters && selectedClasses.includes('Ibtida') && region && localBoard && recName && <IbtidaClassroomForm key={[region, localBoard, recName].join('::')} region={region} localBoard={localBoard} recName={recName} sourceRecord={sourceRecord} accessRecord={ibtidaAccessRecord} />}
    {visibleRows.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}{showRecClassFilters && <th>Review</th>}</tr></thead><tbody>{visibleRows.map(({ record, index }) => <tr key={index}>{columns.map((column) => <td key={column}>{editingIndex === index ? <input className="data-cell-input" aria-label={column} value={draftRecord?.[column] ?? ''} onChange={(event) => setDraftRecord((current) => ({ ...current, [column]: event.target.value }))} /> : record[column]}</td>)}{showRecClassFilters && <td className="data-row-actions">{editingIndex === index ? <><button type="button" onClick={saveEditedRecord}>Save</button><button type="button" className="cancel-edit-button" onClick={() => { setEditingIndex(null); setDraftRecord(null); }}>Cancel</button></> : <button type="button" onClick={() => beginEdit(index, record)}>Edit</button>}</td>}</tr>)}</tbody></table></div> : <div className="empty-state"><BookOpen size={24} /><b>{rows.length ? 'No matching records' : 'No ' + title.toLowerCase() + ' loaded'}</b><span>{rows.length ? 'No records match the selected region, REC, and classes.' : 'Import the Ibtida classroom data file when it is available to populate this panel.'}</span></div>}
  </section>;
}

const ibtidaModels = ['Regular model', 'Regular model with AKES', 'Weekend model', 'Multigrade model'];
const ibtidaModelGroup = { title: 'Class model', fields: [{ id: 'model', label: 'Ibtida model', type: 'model' }] };
const ibtidaBasicFields = [
  { id: 'yearInitiated', label: 'Year initiated', type: 'number' },
  { id: 'sustainabilityYear', label: 'Sustainability year', type: 'number' },
  { id: 'repoYear', label: 'REPO year', type: 'number' },
  { id: 'modelAtInitiation', label: 'Model at initiation' },
  { id: 'modelAtSustainability', label: 'Model at sustainability' },
  { id: 'daysClassesConducted', label: 'Number of days classes are conducted', type: 'number' },
  { id: 'dailyDuration', label: 'Time duration per day for Ibtida class' },
  { id: 'classTimings', label: 'Time of classes' },
  { id: 'numberOfStudents', label: 'Number of students', type: 'number' },
  { id: 'modelFunctioning', label: 'Is the model functioning?', type: 'yesno' },
  { id: 'curriculumGuidelines', label: 'Ibtida curriculum guidelines are available', type: 'yesno' },
  { id: 'lowCostMaterials', label: 'Low-cost or no-cost learning materials are available', type: 'yesno' },
  { id: 'teachersConductParwaaz', label: 'Ibtida teachers conduct Parwaaz sessions', type: 'yesno' },
  { id: 'overallObservation', label: 'Overall observation about the Ibtida programme', type: 'textarea' },
  { id: 'challenges', label: 'Challenges faced in the Ibtida programme', type: 'textarea' },
];
const ibtidaTeachersGroup = { title: 'Teacher details & training', fields: [] };
const ibtidaRoomsGroup = {
  title: 'Rooms & premises',
  fields: [
    { id: 'roomAvailable', label: 'Room is available', type: 'yesno' },
    { id: 'roomWellPainted', label: 'Room is well painted', type: 'yesno' },
    { id: 'adequateLight', label: 'Adequate provision of light', type: 'yesno' },
    { id: 'adequateVentilation', label: 'Adequate provision of ventilation', type: 'yesno' },
    { id: 'goodFlooring', label: 'Flooring is good to sit on', type: 'yesno' },
    { id: 'spaceSufficient', label: 'Space is sufficient for a class', type: 'yesno' },
    { id: 'roomAgeAppropriate', label: 'Room is age appropriate for children', type: 'yesno' },
    { id: 'otherClassesSameRoom', label: 'Any other classes conducted in the same room?', type: 'text' },
    { id: 'parwaazSameRoom', label: 'Are Parwaaz sessions conducted in the same room?', type: 'yesno' },
    { id: 'renovationStatus', label: 'Renovation provided?', type: 'recordStatus' },
  ],
};
const ibtidaFurnitureGroup = {
  title: 'Furniture checklist',
  fields: [
    { id: 'halfMoonTables', label: 'Half moon tables', type: 'checkQuantity' },
    { id: 'tables', label: 'Tables', type: 'checkQuantity' },
    { id: 'cushions', label: 'Cushions', type: 'checkQuantity' },
    { id: 'seatingArrangement', label: 'Chairs or other proper seating', type: 'checkQuantity' },
    { id: 'shelves', label: 'Shelves', type: 'checkQuantity' },
    { id: 'bookRacks', label: 'Book racks', type: 'checkQuantity' },
    { id: 'softBoard', label: 'Soft board', type: 'checkQuantity' },
    { id: 'whiteBoard', label: 'White board', type: 'checkQuantity' },
    { id: 'cupboard', label: 'Cupboard', type: 'checkQuantity' },
    { id: 'moveableShelves', label: 'Moveable shelves made from low-cost materials', type: 'check' },
  ],
};
const ibtidaKitGroup = {
  title: 'Resource kit checklist',
  fields: [
    { id: 'resourceKitAvailable', label: 'Ibtida resource kit is available', type: 'yesno' },
    { id: 'resourceKitShelves', label: 'Resource kit is kept on shelves', type: 'yesno' },
    { id: 'resourceKitUsed', label: 'Resource kit is used by students', type: 'yesno' },
    { id: 'resourceKitCondition', label: 'Condition of the resource kit is good', type: 'yesno' },
    { id: 'kitProvisionAtInitiation', label: 'Resource kit provided at initiation' },
    { id: 'kitProvisionAtSustainability', label: 'Resource kit provided at sustainability' },
    { id: 'kitJarsBaskets', label: 'Jars and baskets', type: 'check' },
    { id: 'kitPuzzlesBlocks', label: 'Different puzzles and blocks', type: 'check' },
    { id: 'kitUtensils', label: 'Utensils', type: 'check' },
    { id: 'kitFlashcards', label: 'Flashcards', type: 'check' },
    { id: 'kitAnimalsFruits', label: 'Animals, birds, fruits, and vegetables', type: 'check' },
    { id: 'kitBalls', label: 'Balls', type: 'check' },
    { id: 'kitTentHouse', label: 'Tent house', type: 'check' },
    { id: 'kitLearningBoards', label: 'Learning boards', type: 'check' },
    { id: 'kitSportsMusicGardening', label: 'Sports, musical, and gardening kits', type: 'check' },
    { id: 'kitFeltSheet', label: 'Felt sheet', type: 'check' },
    { id: 'kitRingsTower', label: 'Rings or tower', type: 'check' },
    { id: 'kitStationery', label: 'Stationery', type: 'check' },
    { id: 'kitStoryBooks', label: 'Story books', type: 'check' },
    { id: 'parwaazKitAvailable', label: 'Parwaaz kit is available in the room', type: 'check' },
    { id: 'parwaazKitUsedByIbtida', label: 'Parwaaz kit is used by Ibtida children', type: 'check' },
    { id: 'ibtidaKitUsedInParwaaz', label: 'Ibtida kit is used in Parwaaz sessions', type: 'check' },
  ],
};
const ibtidaWeekendRoomsGroup = {
  title: 'Hall & premises',
  fields: [
    { id: 'hallAvailable', label: 'Hall or premises are available', type: 'yesno' },
    { id: 'spaceSufficient', label: 'Space is sufficient for the class', type: 'yesno' },
    { id: 'classConducted', label: 'Ibtida class is conducted at this REC', type: 'yesno' },
    { id: 'classConductedSchedule', label: 'Ibtida class day and timings' },
    { id: 'weekendClassDay', label: 'Day for weekend classes' },
  ],
};
const ibtidaMultigradeGroup = {
  title: 'Multigrade classes',
  fields: [
    { id: 'ibtidaNurseryMerged', label: 'Are classes merged with Ibtida?', type: 'yesno' },
    { id: 'otherClassesMerged', label: 'Which other classes are merged with Ibtida and Nursery?' },
    { id: 'nurseryChildren', label: 'Number of children in Nursery class', type: 'number' },
    { id: 'otherClassChildren', label: 'Number of children in the other class or classes', type: 'number' },
    { id: 'multigradePremises', label: 'Premises are suitable for a multigrade class', type: 'yesno' },
    { id: 'multigradePremisesNotes', label: 'Other premises details for multigrade classes' },
    { id: 'multigradeFramework', label: 'Head Office multigrade activity framework is available', type: 'yesno' },
    { id: 'teachersOriented', label: 'Teachers are oriented about multigrade classes', type: 'yesno' },
    { id: 'smallGroupActivities', label: 'Separate small-group activities are conducted for Ibtida and Nursery', type: 'yesno' },
    { id: 'modelContinues', label: 'The same initiated model continues to be followed', type: 'yesno' },
  ],
};

function ibtidaGroupsForModel(model) {
  const groups = [ibtidaModelGroup, { title: 'Class profile & staffing', fields: ibtidaBasicFields }, ibtidaTeachersGroup];
  if (model === 'Regular model' || model === 'Regular model with AKES') {
    groups.push(ibtidaRoomsGroup, ibtidaFurnitureGroup, ibtidaKitGroup);
  } else if (model === 'Weekend model') {
    groups.push(ibtidaWeekendRoomsGroup, ibtidaKitGroup);
  } else if (model === 'Multigrade model') {
    groups.push(ibtidaMultigradeGroup);
  }
  return groups;
}

function displayIbtidaValue(profile, field) {
  if (field.type === 'check') return profile[field.id] === 'Yes' ? '✓' : profile[field.id] === 'No' ? 'Not available' : 'Not checked';
  if (field.type === 'checkQuantity') {
    const available = profile[field.id] === 'Yes';
    return available ? '✓ Available' + (profile[field.id + 'Quantity'] ? ' · Quantity: ' + profile[field.id + 'Quantity'] : '') : profile[field.id] === 'No' ? 'Not available' : 'Not checked';
  }
  return profile[field.id] || 'Not recorded';
}

function getRenovationStatus(record) {
  if (!record) return 'Not recorded';
  const values = [record.initiated?.renovation, record.sustainability?.renovation]
    .filter((value) => value !== null && value !== undefined && value !== '');
  if (!values.length) return 'Not recorded';
  const normalized = values.map((value) => String(value).trim().toLowerCase());
  if (normalized.some((value) => value === 'yes' || (Number.isFinite(Number(value)) && Number(value) > 0))) return 'Yes';
  if (normalized.every((value) => value === 'no' || (Number.isFinite(Number(value)) && Number(value) === 0))) return 'No';
  return 'Not recorded';
}

function historicalFieldContext(record, fieldId) {
  if (!record) return '';
  const furnitureIds = {
    halfMoonTables: 'halfMoonTables',
    cushions: 'cushions',
    shelves: 'shelves',
    bookRacks: 'bookRack',
    softBoard: 'softBoard',
    whiteBoard: 'whiteBoard',
    cupboard: 'cupboard',
  };
  if (furnitureIds[fieldId]) {
    const item = furnitureIds[fieldId];
    const stages = [
      ['Initiated', record.initiated?.furniture?.[item]],
      ['Sustainability', record.sustainability?.furniture?.[item]],
      ['REPO', record.repo?.furniture?.[item]],
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');
    if (stages.length) return stages.map(([stage, value]) => stage + ': ' + String(value).replace(/^yes$/i, 'Yes').replace(/^no$/i, 'No')).join(' · ');
  }
  if (fieldId === 'resourceKitAvailable') {
    const stages = [
      ['At initiation', record.initiated?.resourceKitProvided],
      ['At sustainability', record.sustainability?.resourceKitProvided],
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');
    if (stages.length) return stages.map(([stage, value]) => stage + ': ' + value).join(' · ');
  }
  if (fieldId === 'overallObservation' && record.regionalRemarks) return 'Regional remarks: ' + record.regionalRemarks;
  return '';
}

function IbtidaClassroomForm({ region, localBoard, recName, sourceRecord, accessRecord }) {
  const profileId = [region, localBoard, recName].join('::');
  const sourcePrefill = useMemo(() => sourceRecord ? {
    ...Object.fromEntries(Object.entries(sourceRecord.prefill || {}).filter(([field]) => !['femaleStudents', 'maleStudents'].includes(field))),
    numberOfStudents: accessRecord?.latestEnrollment ?? sourceRecord.prefill?.numberOfStudents ?? '',
    numberOfStudentsSource: accessRecord?.latestEnrollment !== null && accessRecord?.latestEnrollment !== undefined ? 'access' : (sourceRecord.prefill?.numberOfStudentsSource || ''),
    yearInitiated: sourceRecord.prefill?.yearInitiated ?? sourceRecord.initiated?.year ?? '',
    sustainabilityYear: sourceRecord.sustainability?.year ?? '',
    repoYear: sourceRecord.repo?.year ?? '',
    modelAtInitiation: sourceRecord.initiated?.model || '',
    modelAtSustainability: sourceRecord.sustainability?.model || '',
    renovationStatus: getRenovationStatus(sourceRecord),
    kitProvisionAtInitiation: sourceRecord.initiated?.resourceKitProvided || '',
    kitProvisionAtSustainability: sourceRecord.sustainability?.resourceKitProvided || '',
  } : (accessRecord ? { numberOfStudents: accessRecord.latestEnrollment ?? '', numberOfStudentsSource: 'access' } : null), [sourceRecord, accessRecord]);
  const [profile, setProfile] = useState(() => {
    try { return JSON.parse(window.localStorage.getItem('ecd-resource-hub.ibtida-classrooms') || '{}')[profileId] || sourcePrefill || {}; }
    catch { return sourcePrefill || {}; }
  });
  const [hasSavedProfile, setHasSavedProfile] = useState(() => {
    try { return Boolean(JSON.parse(window.localStorage.getItem('ecd-resource-hub.ibtida-classrooms') || '{}')[profileId]); }
    catch { return false; }
  });
  const [isEditing, setIsEditing] = useState(() => !Object.keys(profile).length);
  const [editingSection, setEditingSection] = useState('');
  const [comparisonProfile, setComparisonProfile] = useState(null);

  useEffect(() => {
    const linkedEnrollment = accessRecord?.latestEnrollment;
    if (linkedEnrollment !== null && linkedEnrollment !== undefined && profile.numberOfStudentsSource !== 'manual' && (String(profile.numberOfStudents ?? '') !== String(linkedEnrollment) || profile.numberOfStudentsSource !== 'access')) {
      setProfile((current) => current.numberOfStudentsSource === 'manual' ? current : { ...current, numberOfStudents: linkedEnrollment, numberOfStudentsSource: 'access' });
    }
    if (!sourcePrefill) return;
    if (hasSavedProfile) {
      const missingFields = Object.entries(sourcePrefill).filter(([field]) => !Object.hasOwn(profile, field));
      if (missingFields.length) setProfile((current) => ({ ...Object.fromEntries(missingFields), ...current }));
      return;
    }
    if (Object.keys(profile).length) return;
    setProfile(sourcePrefill);
    setIsEditing(false);
  }, [sourcePrefill, hasSavedProfile, profile]);
  const [message, setMessage] = useState('');
  const groups = ibtidaGroupsForModel(profile.model);

  function update(field, value) {
    setProfile((current) => ({ ...current, [field]: value, ...(field === 'numberOfStudents' ? { numberOfStudentsSource: 'manual' } : {}) }));
  }

  function updateTeacher(index, field, value) {
    setProfile((current) => ({ ...current, teachers: (current.teachers || []).map((teacher, teacherIndex) => teacherIndex === index ? { ...teacher, [field]: value } : teacher) }));
  }

  function addTeacher() {
    setProfile((current) => ({ ...current, teachers: [...(current.teachers || []), { name: '', itrebTraining: '', otherTraining: '', experienceYears: '' }] }));
  }

  function removeTeacher(index) {
    setProfile((current) => ({ ...current, teachers: (current.teachers || []).filter((_, teacherIndex) => teacherIndex !== index) }));
  }

  function saveProfile() {
    try {
      const allProfiles = JSON.parse(window.localStorage.getItem('ecd-resource-hub.ibtida-classrooms') || '{}');
      allProfiles[profileId] = { ...profile, sectionConfirmations: {}, updatedAt: new Date().toISOString(), reviewedAt: '' };
      window.localStorage.setItem('ecd-resource-hub.ibtida-classrooms', JSON.stringify(allProfiles));
      setProfile(allProfiles[profileId]);
      setHasSavedProfile(true);
      setIsEditing(false);
      setMessage('Ibtida classroom details saved. Review the details and confirm when ready.');
    } catch {
      setMessage('The classroom details could not be saved in this browser.');
    }
  }

  function beginSectionChange(title) {
    setComparisonProfile({ ...profile, teachers: profile.teachers ? profile.teachers.map((teacher) => ({ ...teacher })) : [] });
    setEditingSection(title);
  }

  function cancelSectionChange() {
    if (comparisonProfile) setProfile(comparisonProfile);
    setComparisonProfile(null);
    setEditingSection('');
  }

  function confirmSection(title) {
    const timestamp = new Date().toISOString();
    try {
      const confirmations = { ...(profile.sectionConfirmations || {}) };
      if (!profile.sectionConfirmations && profile.reviewedAt) groups.forEach((group) => { confirmations[group.title] = profile.reviewedAt; });
      confirmations[title] = timestamp;
      const updated = { ...profile, sectionConfirmations: confirmations, reviewedAt: '', updatedAt: timestamp };
      const allProfiles = JSON.parse(window.localStorage.getItem('ecd-resource-hub.ibtida-classrooms') || '{}');
      allProfiles[profileId] = updated;
      window.localStorage.setItem('ecd-resource-hub.ibtida-classrooms', JSON.stringify(allProfiles));
      setProfile(updated);
      setHasSavedProfile(true);
      setComparisonProfile(null);
      setEditingSection('');
      setMessage(title + ' confirmed.');
    } catch {
      setMessage('This section could not be saved in this browser.');
    }
  }

  function sectionIsConfirmed(title) {
    if (profile.sectionConfirmations && Object.prototype.hasOwnProperty.call(profile.sectionConfirmations, title)) return Boolean(profile.sectionConfirmations[title]);
    return Boolean(profile.reviewedAt);
  }

  function renderField(field) {
    const value = profile[field.id] || '';
    if (field.type === 'model') return <select required value={value} onChange={(event) => update(field.id, event.target.value)}><option value="">Select a model</option>{ibtidaModels.map((model) => <option key={model}>{model}</option>)}</select>;
    if (field.type === 'recordStatus') return <select value={value} onChange={(event) => update(field.id, event.target.value)}><option value="Not recorded">Not recorded</option><option>Yes</option><option>No</option></select>;
    if (field.type === 'yesno') return <select value={value} onChange={(event) => update(field.id, event.target.value)}><option value="">Choose</option><option>Yes</option><option>No</option><option>Not observed</option></select>;
    if (field.type === 'check') return <label className="ibtida-tick-choice"><input type="checkbox" checked={value === 'Yes'} onChange={(event) => update(field.id, event.target.checked ? 'Yes' : 'No')} /><span>Available</span></label>;
    if (field.type === 'checkQuantity') return <div className="ibtida-tick-quantity"><label className="ibtida-tick-choice"><input type="checkbox" checked={value === 'Yes'} onChange={(event) => update(field.id, event.target.checked ? 'Yes' : 'No')} /><span>Available</span></label>{value === 'Yes' && <input type="number" min="0" aria-label={field.label + ' quantity'} placeholder="Quantity" value={profile[field.id + 'Quantity'] || ''} onChange={(event) => update(field.id + 'Quantity', event.target.value)} />}</div>;
    if (field.type === 'textarea') return <textarea rows="3" value={value} onChange={(event) => update(field.id, event.target.value)} />;
    return <input type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'} min={field.type === 'number' ? '0' : undefined} value={value} onChange={(event) => update(field.id, event.target.value)} />;
  }

  function sectionSummary(group, values) {
    if (group.title === 'Teacher details & training') return (values.teachers || []).length
      ? <div className="teacher-summary-list">{values.teachers.map((teacher, index) => <article className="teacher-summary" key={index}><b>{teacher.name || 'Teacher ' + (index + 1)}</b><span>ITREB training: {teacher.itrebTraining || 'Not recorded'}</span><span>Other training: {teacher.otherTraining || 'Not recorded'}</span><span>Experience: {teacher.experienceYears ? teacher.experienceYears + ' years' : 'Not recorded'}</span></article>)}</div>
      : <p className="teacher-empty">No teachers recorded yet.</p>;
    return <dl>{group.fields.map((field) => <div key={field.id}><dt>{field.label}</dt><dd>{displayIbtidaValue(values, field)}</dd>{historicalFieldContext(sourceRecord, field.id) && <small className="ibtida-field-history">{historicalFieldContext(sourceRecord, field.id)}</small>}</div>)}</dl>;
  }

  function sectionEditor(group) {
    if (group.title === 'Teacher details & training') return <>
      {(profile.teachers || []).map((teacher, index) => <div className="teacher-record" key={index}><div className="teacher-record-heading"><b>Teacher {index + 1}</b><button type="button" className="teacher-remove-button" onClick={() => removeTeacher(index)}>Remove</button></div><div className="ibtida-field-grid">
        <label className="form-field">Teacher name<input value={teacher.name || ''} onChange={(event) => updateTeacher(index, 'name', event.target.value)} /></label>
        <label className="form-field">Training attended through ITREB<textarea rows="2" value={teacher.itrebTraining || ''} onChange={(event) => updateTeacher(index, 'itrebTraining', event.target.value)} /></label>
        <label className="form-field">Any other training<textarea rows="2" value={teacher.otherTraining || ''} onChange={(event) => updateTeacher(index, 'otherTraining', event.target.value)} /></label>
        <label className="form-field">Years of experience<input type="number" min="0" step="0.5" value={teacher.experienceYears || ''} onChange={(event) => updateTeacher(index, 'experienceYears', event.target.value)} /></label>
      </div></div>)}
      <button type="button" className="add-teacher-button" onClick={addTeacher}><Plus size={14} />Add teacher</button>
    </>;
    return <div className="ibtida-field-grid">{group.fields.map((field) => <div className={'form-field ibtida-field-' + (field.type || 'text')} key={field.id}><span className="ibtida-field-label">{field.label}</span>{renderField(field)}{historicalFieldContext(sourceRecord, field.id) && <small className="ibtida-field-history">{historicalFieldContext(sourceRecord, field.id)}</small>}</div>)}</div>;
  }

  return <section className="panel-section ibtida-classroom-form">
    <div className="ibtida-form-heading"><div><div className="eyebrow">CLASSROOM PROFILE · IBTIDA</div><h2>{recName}</h2><p>{region} · {localBoard}</p>{!isEditing && <small className="ibtida-model-label">{profile.model}</small>}</div></div>
    {sourceRecord && !hasSavedProfile && <p className="ibtida-prefill-notice">Prefilled from available Ibtida records. Review or edit the survey details, then save and confirm.</p>}
    {message && <p className="data-import-message">{message}</p>}
    {isEditing ? <form className="ibtida-groups-form" onSubmit={(event) => { event.preventDefault(); saveProfile(); }}>
      {groups.map((group) => group.title === 'Teacher details & training' ? <fieldset className="ibtida-field-group teacher-details-group" key={group.title}><legend>{group.title}</legend>
        {(profile.teachers || []).map((teacher, index) => <div className="teacher-record" key={index}><div className="teacher-record-heading"><b>Teacher {index + 1}</b><button type="button" className="teacher-remove-button" onClick={() => removeTeacher(index)}>Remove</button></div>
          <div className="ibtida-field-grid">
            <label className="form-field">Teacher name<input value={teacher.name || ''} onChange={(event) => updateTeacher(index, 'name', event.target.value)} /></label>
            <label className="form-field">Training attended through ITREB<textarea rows="2" value={teacher.itrebTraining || ''} onChange={(event) => updateTeacher(index, 'itrebTraining', event.target.value)} /></label>
            <label className="form-field">Any other training<textarea rows="2" value={teacher.otherTraining || ''} onChange={(event) => updateTeacher(index, 'otherTraining', event.target.value)} /></label>
            <label className="form-field">Years of experience<input type="number" min="0" step="0.5" value={teacher.experienceYears || ''} onChange={(event) => updateTeacher(index, 'experienceYears', event.target.value)} /></label>
          </div>
        </div>)}
        <button type="button" className="add-teacher-button" onClick={addTeacher}><Plus size={14} />Add teacher</button>
      </fieldset> : <fieldset className="ibtida-field-group" key={group.title}><legend>{group.title}</legend><div className="ibtida-field-grid">{group.fields.map((field) => <div className={'form-field ibtida-field-' + (field.type || 'text')} key={field.id}><span className="ibtida-field-label">{field.label}</span>{renderField(field)}{historicalFieldContext(sourceRecord, field.id) && <small className="ibtida-field-history">{historicalFieldContext(sourceRecord, field.id)}</small>}</div>)}</div></fieldset>)}
      <div className="dialog-actions"><button className="add-resource-button" type="submit"><FileText size={15} />Save classroom details</button></div>
    </form> : <>
      <div className="ibtida-saved-groups">{groups.map((group) => {
        const isConfirmed = sectionIsConfirmed(group.title);
        if (editingSection === group.title) return <section className="ibtida-saved-group ibtida-review-card ibtida-editing-card" key={group.title}>
          <h3>{group.title} · review changes</h3>
          <div className="ibtida-side-by-side">
            <div className="ibtida-compare-pane"><h4>Available information</h4>{sectionSummary(group, comparisonProfile || profile)}</div>
            <div className="ibtida-compare-pane ibtida-change-pane"><h4>Change information</h4>{sectionEditor(group)}</div>
          </div>
          <div className="ibtida-section-actions"><button type="button" className="cancel-button" onClick={cancelSectionChange}>Cancel</button><button type="button" className="confirm-review-button" onClick={() => confirmSection(group.title)}>Confirm changes ✓</button></div>
        </section>;
        return <section className={'ibtida-saved-group ibtida-review-card ' + (isConfirmed ? 'is-confirmed' : 'needs-confirmation')} key={group.title}>
          <div className="ibtida-section-heading"><h3>{group.title}</h3><div className="ibtida-section-status">{isConfirmed ? <span className="ibtida-green-check">✓ Confirmed</span> : <span className="ibtida-pending-check">Review needed</span>}<button type="button" className="ibtida-change-button" onClick={() => beginSectionChange(group.title)}>Change</button></div></div>
          {sectionSummary(group, profile)}
          <div className="ibtida-section-actions"><button type="button" className={isConfirmed ? 'confirm-review-button ibtida-confirmed-button' : 'confirm-review-button'} onClick={() => confirmSection(group.title)}>{isConfirmed ? '✓ Confirmed' : 'Confirm this section'}</button></div>
        </section>;
      })}</div>
      <div className="ibtida-section-help">Review each section. Choose <b>Change</b> to compare the saved information with your updates side by side.</div>
    </>}
  </section>;
}

function RequestPanel({ requests, onCreate, onStatusChange }) {
  const [form, setForm] = useState({ resourceCategory: receiptCategories[0], resourceName: '', region: '', localBoard: '', recName: '', quantity: '', neededBy: '', reason: '' });
  const boardOptions = useMemo(() => [...new Set(recDirectory.filter((row) => row.region === form.region).map((row) => row.localBoard))].sort(), [form.region]);
  const recOptions = useMemo(() => recDirectory.filter((row) => row.region === form.region && row.localBoard === form.localBoard), [form.region, form.localBoard]);
  const today = localDateString();

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function submit(event) {
    event.preventDefault();
    onCreate({ ...form, quantity: Number(form.quantity) });
    setForm({ resourceCategory: receiptCategories[0], resourceName: '', region: '', localBoard: '', recName: '', quantity: '', neededBy: '', reason: '' });
  }

  return <section className="panel-section request-panel">
    <form className="request-form" onSubmit={submit}>
      <h2>Create a requirement ticket</h2>
      <div className="form-row"><label className="form-field">Resource type<select required value={form.resourceCategory} onChange={(event) => update('resourceCategory', event.target.value)}>{receiptCategories.map((category) => <option key={category}>{category}</option>)}</select></label><label className="form-field">Resource name<input required maxLength={120} value={form.resourceName} onChange={(event) => update('resourceName', event.target.value)} placeholder="Name of requested item" /></label></div>
      <div className="form-row"><label className="form-field">Region<select required value={form.region} onChange={(event) => setForm((current) => ({ ...current, region: event.target.value, localBoard: '', recName: '' }))}><option value="">Select a region</option>{regions.map((region) => <option key={region}>{region}</option>)}</select></label><label className="form-field">Local Board<select required disabled={!form.region} value={form.localBoard} onChange={(event) => setForm((current) => ({ ...current, localBoard: event.target.value, recName: '' }))}><option value="">Select a local board</option>{boardOptions.map((board) => <option key={board}>{board}</option>)}</select></label></div>
      <div className="form-row"><label className="form-field">REC<select required disabled={!form.localBoard} value={form.recName} onChange={(event) => update('recName', event.target.value)}><option value="">Select an REC</option>{recOptions.map((row) => <option key={row.recName}>{row.recName}</option>)}</select></label><label className="form-field">Quantity<input type="number" min="1" step="1" required value={form.quantity} onChange={(event) => update('quantity', event.target.value)} /></label></div>
      <div className="form-row"><label className="form-field">Required by<input type="date" min={today} required value={form.neededBy} onChange={(event) => update('neededBy', event.target.value)} /></label><label className="form-field">Reason or notes<input maxLength={200} value={form.reason} onChange={(event) => update('reason', event.target.value)} placeholder="Optional details" /></label></div>
      <div className="dialog-actions"><button type="submit" className="add-resource-button"><Plus size={15} />Generate request ticket</button></div>
    </form>
    <div className="request-list"><div className="history-heading"><div><div className="eyebrow">REQUEST TRACKER</div><h2>Requirement tickets</h2></div><span>{requests.length} total</span></div>
      {requests.length ? requests.map((request) => <article className="request-ticket" key={request.id}><div className="request-ticket-heading"><div><b>{request.resourceName}</b><small>{request.resourceCategory} · {request.region} · {request.localBoard} · {request.recName}</small></div><strong>{request.id}</strong></div><div className="request-ticket-details"><span>Quantity: <b>{request.quantity}</b></span><span>Needed by: <b>{request.neededBy}</b></span><label>Status<select value={request.status} onChange={(event) => onStatusChange(request.id, event.target.value)}><option>Submitted</option><option>Under review</option><option>Approved</option><option>Fulfilled</option><option>Declined</option></select></label></div>{request.reason && <p>{request.reason}</p>}</article>) : <div className="empty-state"><Boxes size={24} /><b>No request tickets yet</b><span>Complete the form above to create the first one.</span></div>}
    </div>
  </section>;
}


function ResourceDialog({ initial, onClose, onSave }) {
  const [form, setForm] = useState(() => ({
    title: initial?.title || '',
    type: initial?.type || 'Curriculum',
    description: initial?.description || '',
    format: initial?.format || 'PDF',
    age: initial?.age || '',
  }));

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function submit(event) {
    event.preventDefault();
    onSave({ ...form, color: initial?.color || colors[Math.floor(Math.random() * colors.length)] });
  }

  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="resource-dialog" role="dialog" aria-modal="true" aria-labelledby="resource-dialog-title">
      <div className="dialog-heading"><div><div className="eyebrow">RESOURCE DETAILS</div><h2 id="resource-dialog-title">{initial ? 'Edit resource' : 'Add a resource'}</h2></div><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <form onSubmit={submit}>
        <label className="form-field">Resource name<input autoFocus required maxLength={120} value={form.title} onChange={(event) => update('title', event.target.value)} placeholder="e.g. Early Years Curriculum" /></label>
        <label className="form-field">Collection<select required value={form.type} onChange={(event) => update('type', event.target.value)}>{categories.slice(1).map(({ name }) => <option key={name}>{name}</option>)}</select></label>
        <label className="form-field">Description<textarea rows="3" maxLength={300} value={form.description} onChange={(event) => update('description', event.target.value)} placeholder="What is this resource for?" /></label>
        <div className="form-row"><label className="form-field">File type<select value={form.format} onChange={(event) => update('format', event.target.value)}><option>PDF</option><option>Guide</option><option>Inventory</option><option>Other</option></select></label><label className="form-field">Age group<input maxLength={40} value={form.age} onChange={(event) => update('age', event.target.value)} placeholder="e.g. Ages 3–5" /></label></div>
        <div className="dialog-actions"><button type="button" className="cancel-button" onClick={onClose}>Cancel</button><button type="submit" className="add-resource-button"><Plus size={15} />{initial ? 'Save changes' : 'Add resource'}</button></div>
      </form>
    </section>
  </div>;
}

function ReceiptDialog({ initial, onClose, onSave }) {
  const today = localDateString();
  const [stage, setStage] = useState(initial ? Math.min(Number(initial.stage ?? 1), 2) : 0);
  const [form, setForm] = useState(() => ({
    resourceCategory: 'Ibtida Guidebook', resourceName: 'Ibtida Guidebook',
    dispatchReference: '', headOfficeDispatchDate: today, headOfficeDispatchQuantity: '', headOfficeDispatchedBy: '', regionStaffEmail: '',
    region: '', regionReceivedDate: '', regionReceivedQuantity: '', regionReceivedBy: '', regionReceiptDeadline: '',
    regionDispatchDeadline: '', stage2StockDiscrepancy: null, recDispatches: [], notes: '', timeline: [], ...initial,
    physicalRemainingQuantity: initial?.regionReceivedQuantity != null ? Number(initial.regionReceivedQuantity) - (initial?.recDispatches || (initial?.forwardedQuantity != null ? [{ forwardedQuantity: initial.forwardedQuantity }] : [])).reduce((sum, item) => sum + Number(item.forwardedQuantity || 0), 0) : (initial?.physicalRemainingQuantity ?? ''),
  }));
  const [allocations, setAllocations] = useState(() => initial?.recDispatches?.length ? initial.recDispatches : initial?.forwardedQuantity != null ? [{
    id: crypto.randomUUID(), localBoard: initial.localBoard || '', recName: initial.recName || '', recDispatchDate: initial.recDispatchDate || today,
    forwardedQuantity: initial.forwardedQuantity, regionDispatchedBy: initial.regionDispatchedBy || '', recReceiptDeadline: initial.recReceiptDeadline || '',
    publicToken: initial.publicToken || crypto.randomUUID(), recAcknowledgement: initial.recAcknowledgement || '',
    recReceivedQuantity: initial.recReceivedQuantity ?? null, recReceivedDate: initial.recReceivedDate || '',
    recReceivedName: initial.recReceivedName || '', recReceivedDesignation: initial.recReceivedDesignation || '',
    recReceivedEmail: initial.recReceivedEmail || '', shortageReason: initial.shortageReason || '',
    status: initial.recAcknowledgement ? 'acknowledged' : 'awaiting-rec-acknowledgement',
  }] : [{
    id: crypto.randomUUID(), localBoard: '', recName: '', recDispatchDate: today, forwardedQuantity: '', regionDispatchedBy: '', recReceiptDeadline: '', publicToken: crypto.randomUUID(),
  }]);
  const stepNames = ['Head Office dispatch', 'Region receipt', 'Region dispatch to multiple RECs'];
  const boardOptions = [...new Set(recDirectory.filter((row) => row.region === form.region).map((row) => row.localBoard))].sort();
  const expectedStock = Number(form.regionReceivedQuantity || 0);
  const allocatedStock = allocations.reduce((sum, item) => sum + (Number(item.forwardedQuantity) || 0), 0);
  const quantityError = stage === 1 && Number(form.regionReceivedQuantity) > Number(form.headOfficeDispatchQuantity)
    ? 'The regional receipt quantity cannot exceed the Head Office dispatched quantity.'
    : stage === 2 && allocatedStock > expectedStock
      ? 'Total REC dispatches cannot exceed the quantity received by the regional office.'
      : stage === 2 && (form.physicalRemainingQuantity === '' || !Number.isInteger(Number(form.physicalRemainingQuantity)) || Number(form.physicalRemainingQuantity) < 0)
        ? 'Enter the physical quantity remaining at the regional office.'
        : stage === 2 && allocations.some((item) => {
        const hasAnyDetails = Boolean(item.localBoard || item.recName || item.forwardedQuantity !== '' || item.recReceiptDeadline);
        const common = allocations[0] || {};
        return hasAnyDetails && (!item.localBoard || !item.recName || !Number.isInteger(Number(item.forwardedQuantity)) || Number(item.forwardedQuantity) < 1 || !(item.recDispatchDate || common.recDispatchDate) || !(item.regionDispatchedBy || common.regionDispatchedBy) || !(item.recReceiptDeadline || common.recReceiptDeadline));
      })
        ? 'Complete or remove each REC row that you have started. Empty rows can be left for later.' : '';

  function update(field, value) { setForm((current) => ({ ...current, [field]: value })); }
  function updateAllocation(id, field, value) {
    const updated = allocations.map((item) => item.id === id ? { ...item, [field]: value, ...(field === 'localBoard' ? { recName: '' } : {}) } : item);
    setAllocations(updated);
    if (field === 'forwardedQuantity') {
      const total = updated.reduce((sum, item) => sum + (Number(item.forwardedQuantity) || 0), 0);
      setForm((currentForm) => ({ ...currentForm, physicalRemainingQuantity: Number(currentForm.regionReceivedQuantity || 0) - total }));
    }
  }
  function removeAllocation(id) {
    const updated = allocations.filter((item) => item.id !== id);
    setAllocations(updated);
    const total = updated.reduce((sum, item) => sum + (Number(item.forwardedQuantity) || 0), 0);
    setForm((currentForm) => ({ ...currentForm, physicalRemainingQuantity: Number(currentForm.regionReceivedQuantity || 0) - total }));
  }
  function submit(event) {
    event.preventDefault();
    if (quantityError) return;
    const next = { ...form };
    if (stage === 0) next.headOfficeDispatchQuantity = Number(form.headOfficeDispatchQuantity);
    if (stage === 1) {
      next.regionReceivedQuantity = Number(form.regionReceivedQuantity);
      next.stage1Discrepancy = Number(form.regionReceivedQuantity) !== Number(form.headOfficeDispatchQuantity) ? {
        expectedQuantity: Number(form.headOfficeDispatchQuantity), actualQuantity: Number(form.regionReceivedQuantity),
        difference: Number(form.headOfficeDispatchQuantity) - Number(form.regionReceivedQuantity),
        reason: '', status: 'awaiting-head-office-explanation',
      } : null;
    }
    if (stage === 2) {
      const commonDispatch = allocations[0] || {};
      next.recDispatches = allocations.filter((item) => item.localBoard && item.recName && Number.isInteger(Number(item.forwardedQuantity)) && Number(item.forwardedQuantity) > 0).map((item) => ({
        ...item,
        recDispatchDate: commonDispatch.recDispatchDate || item.recDispatchDate,
        regionDispatchedBy: commonDispatch.regionDispatchedBy || item.regionDispatchedBy,
        recReceiptDeadline: commonDispatch.recReceiptDeadline || item.recReceiptDeadline,
        forwardedQuantity: Number(item.forwardedQuantity),
        recAcknowledgement: item.recAcknowledgement || '',
        recReceivedQuantity: item.recReceivedQuantity ?? null,
        shortageReason: item.shortageReason || '',
        status: item.recAcknowledgement ? 'acknowledged' : 'awaiting-rec-acknowledgement',
      }));
      if (!next.recDispatches.length) {
        window.alert('Complete at least one REC dispatch before saving. You can leave the remaining stock for a later dispatch.');
        return;
      }
      const expectedRemaining = expectedStock - allocatedStock;
      next.physicalRemainingQuantity = Number(form.physicalRemainingQuantity);
      next.stage2StockDiscrepancy = Number(form.physicalRemainingQuantity) !== expectedRemaining ? { expectedQuantity: expectedRemaining, actualQuantity: Number(form.physicalRemainingQuantity), difference: expectedRemaining - Number(form.physicalRemainingQuantity), reason: '', status: 'awaiting-regional-explanation' } : null;
      next.stage = 3;
    }
    const timelineNames = ['Head Office dispatched resources to the region', 'Region confirmed receipt from Head Office', 'Region dispatched resources to ' + (next.recDispatches?.length || allocations.length) + ' REC(s)'];
    const timeline = [...(form.timeline || []), { stage: stage + 1, event: timelineNames[stage], completedAt: new Date().toISOString(), status: 'completed' }];
    onSave({ ...next, timeline, stage: stage === 2 ? 3 : stage + 1 }, initial?.id, false);
  }
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="resource-dialog receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-dialog-title">
      <div className="dialog-heading"><div><div className="eyebrow">ECD RESOURCE DISTRIBUTION</div><h2 id="receipt-dialog-title">{initial ? 'Continue delivery workflow' : 'New delivery receipt'}</h2><p className="dialog-subtitle">Record quantities at each handoff and allocate regional stock to multiple RECs.</p></div><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <form onSubmit={submit}>
        <div className="receipt-stepper">{stepNames.map((name, index) => <div key={name} className={'receipt-step stage-' + (index + 1) + (index === stage ? ' current' : index < stage ? ' done' : '')}><span>{index < stage ? '✓' : '0' + (index + 1)}</span><small>{name}</small></div>)}</div>
        <div className={'receipt-section-title stage-panel stage-panel-' + (stage + 1)}><span>0{stage + 1}</span><div><b>{stepNames[stage]}</b><small>{['Record the shipment sent from Head Office.', 'Confirm the actual quantity received by the region.', 'Allocate the confirmed regional stock across one or more RECs.'][stage]}</small></div></div>
        {stage === 0 && <>
          <div className="form-row"><label className="form-field">Resource type<select required value={form.resourceCategory} onChange={(event) => update('resourceCategory', event.target.value)}>{receiptCategories.map((category) => <option key={category}>{category}</option>)}</select></label><label className="form-field">Resource name<input required maxLength="120" value={form.resourceName} onChange={(event) => update('resourceName', event.target.value)} /></label></div>
          <div className="form-row"><label className="form-field">Dispatch reference<input maxLength={80} value={form.dispatchReference} onChange={(event) => update('dispatchReference', event.target.value)} /></label><label className="form-field">Dispatch date<input type="date" required value={form.headOfficeDispatchDate} onChange={(event) => update('headOfficeDispatchDate', event.target.value)} /></label></div>
          <label className="form-field">Destination region<select required value={form.region} onChange={(event) => setForm((current) => ({ ...current, region: event.target.value }))}><option value="">Select a region</option>{regions.map((region) => <option key={region}>{region}</option>)}</select></label>
          <label className="form-field">Regional staff email address<input type="email" required maxLength="254" value={form.regionStaffEmail || ''} onChange={(event) => update('regionStaffEmail', event.target.value)} /></label>
          <div className="form-row"><label className="form-field">Quantity dispatched<input type="number" required min="1" step="1" value={form.headOfficeDispatchQuantity} onChange={(event) => update('headOfficeDispatchQuantity', event.target.value)} /></label><label className="form-field">Dispatched by<input required maxLength="100" value={form.headOfficeDispatchedBy} onChange={(event) => update('headOfficeDispatchedBy', event.target.value)} /></label></div>
          <label className="form-field">Region receipt deadline<input type="date" required value={form.regionReceiptDeadline} onChange={(event) => update('regionReceiptDeadline', event.target.value)} /></label>
        </>}
        {stage === 1 && <>
          <label className="form-field">Region<input readOnly value={form.region} /></label>
          <div className="form-row"><label className="form-field">Expected quantity from Head Office<input readOnly value={form.headOfficeDispatchQuantity} /></label><label className="form-field">Actual quantity received<input type="number" required min="0" step="1" max={form.headOfficeDispatchQuantity || undefined} value={form.regionReceivedQuantity} onChange={(event) => update('regionReceivedQuantity', event.target.value)} /></label></div>
          <div className="form-row"><label className="form-field">Date received<input type="date" required value={form.regionReceivedDate} onChange={(event) => update('regionReceivedDate', event.target.value)} /></label><label className="form-field">Received by at regional office<input required maxLength="100" value={form.regionReceivedBy} onChange={(event) => update('regionReceivedBy', event.target.value)} /></label></div>
          <label className="form-field">REC dispatch deadline<input type="date" required value={form.regionDispatchDeadline} onChange={(event) => update('regionDispatchDeadline', event.target.value)} /></label>
          {Number(form.regionReceivedQuantity) !== Number(form.headOfficeDispatchQuantity) && form.regionReceivedQuantity !== '' && <p className="form-error">Quantity discrepancy: {Number(form.headOfficeDispatchQuantity) - Number(form.regionReceivedQuantity)} item(s). The Head Office dispatcher will be asked to explain this difference.</p>}
        </>}
        {stage === 2 && <>
          <p className="dialog-subtitle">Add the REC dispatches you are completing now. You do not need to allocate all regional stock in one session. Save the completed rows and return later to add dispatches for the remaining stock. Empty REC rows are ignored when saving.</p>
          {allocations.map((item, index) => <section className="receipt-section-title" key={item.id} style={{ display: 'block', marginTop: 14 }}>
            <b>REC dispatch {index + 1}</b>
            <div className="form-row"><label className="form-field">Local Board<select value={item.localBoard} onChange={(event) => updateAllocation(item.id, 'localBoard', event.target.value)}><option value="">Select local board</option>{boardOptions.map((board) => <option key={board}>{board}</option>)}</select></label><label className="form-field">REC<select disabled={!item.localBoard} value={item.recName} onChange={(event) => updateAllocation(item.id, 'recName', event.target.value)}><option value="">Select REC</option>{recDirectory.filter((row) => row.region === form.region && row.localBoard === item.localBoard).map((row) => <option key={row.recName}>{row.recName}</option>)}</select></label></div>
            <div className="form-row"><label className="form-field">Quantity dispatched<input type="number" min="1" step="1" value={item.forwardedQuantity} onChange={(event) => updateAllocation(item.id, 'forwardedQuantity', event.target.value)} /></label></div>
            {index === 0 && <><div className="form-row"><label className="form-field">Dispatch date<input type="date" value={item.recDispatchDate} onChange={(event) => updateAllocation(item.id, 'recDispatchDate', event.target.value)} /></label><label className="form-field">REC receipt deadline<input type="date" value={item.recReceiptDeadline} onChange={(event) => updateAllocation(item.id, 'recReceiptDeadline', event.target.value)} /></label></div><label className="form-field">Dispatched by<input maxLength="100" value={item.regionDispatchedBy} onChange={(event) => updateAllocation(item.id, 'regionDispatchedBy', event.target.value)} /></label></>}
            {allocations.length > 1 && !initial?.recDispatches?.some((saved) => saved.id === item.id) && <button type="button" className="cancel-button" onClick={() => removeAllocation(item.id)}>Remove this REC row</button>}
          </section>)}
          <button type="button" className="receipt-launch-button" onClick={() => setAllocations((current) => [...current, { id: crypto.randomUUID(), localBoard: '', recName: '', recDispatchDate: today, forwardedQuantity: '', regionDispatchedBy: form.regionReceivedBy || '', recReceiptDeadline: '', publicToken: crypto.randomUUID() }])}><Plus size={15} />Add another REC</button>
          <div className="receipt-stock-summary">
            <div className="form-row"><label className="form-field">Confirmed regional stock<input readOnly value={expectedStock} /></label><label className="form-field">Total allocated to RECs<input readOnly value={allocatedStock} /></label></div>
            <div className="form-row"><label className="form-field">Expected stock remaining<input readOnly value={expectedStock - allocatedStock} /></label><label className="form-field">Physical stock remaining<input type="number" min="0" step="1" value={form.physicalRemainingQuantity} onChange={(event) => update('physicalRemainingQuantity', event.target.value)} /></label></div>
            {form.physicalRemainingQuantity !== '' && Number(form.physicalRemainingQuantity) !== expectedStock - allocatedStock && <p className="form-error">Regional stock discrepancy: {expectedStock - allocatedStock - Number(form.physicalRemainingQuantity)} item(s). The Stage 2 regional receiver will be asked to explain.</p>}
          </div>
          {quantityError && <p className="form-error">{quantityError}</p>}
        </>}
        {quantityError && stage !== 2 && <p className="form-error">{quantityError}</p>}
        <div className="dialog-actions receipt-dialog-actions"><button type="button" className="cancel-button" onClick={onClose}>Close</button><button type="submit" className="add-resource-button" disabled={Boolean(quantityError)}>{stage === 2 ? 'Save REC dispatches & generate acknowledgement links' : 'Save and continue to stage ' + (stage + 2)}</button></div>
      </form>
    </section>
  </div>;
}

function ReceiptTimeline({ receipt }) {
  const regionColor = ({
    'Southern_01': 'southern',
    'Central_02': 'central',
    'Upper Chitral_03': 'upper-chitral',
    'Lower Chitral_04': 'lower-chitral',
    'Gupis-Yasin_05': 'gupis-yasin',
    'Ishkoman-Puniyal_06': 'ishkoman-puniyal',
    'Hunza_07': 'hunza',
    'Gilgit_08': 'gilgit',
  })[receipt.region] || 'other';
  const regionParts = String(receipt.region || '').match(/^(.*?)(?:_(\d+))?$/);
  const regionName = (regionParts?.[1] || 'Region not specified').replace(/_/g, ' ');
  const regionCode = regionParts?.[2] ? 'REGION ' + regionParts[2] : 'REGIONAL DISPATCH';
  const labels = ['Head Office dispatch to region', 'Region receipt confirmation', 'Region dispatch to multiple RECs', 'REC receipt confirmations'];
  const deadlineKeys = [null, 'regionReceiptDeadline', 'regionDispatchDeadline', 'recReceiptDeadline'];
  const today = localDateString();
  const dispatches = Array.isArray(receipt.recDispatches) ? receipt.recDispatches : [];
  const completed = [true, Number(receipt.stage || 0) >= 2, Number(receipt.stage || 0) >= 3, dispatches.length > 0 ? dispatches.every(item => item.recAcknowledgement || item.status === 'acknowledged') : Number(receipt.stage || 0) >= 4];
  return <section className="receipt-timeline"><div className={'receipt-timeline-region region-' + regionColor}><span className="receipt-region-kicker">DELIVERY REGION</span><div className="receipt-region-main"><b>{regionName}</b><small>{regionCode}</small></div></div><div className="timeline-head"><h3>Delivery timeline</h3><span className="timeline-progress-text">{completed.filter(Boolean).length} of 4 stages complete</span><div className="timeline-progress" aria-hidden="true"><i style={{ width: (completed.filter(Boolean).length / 4 * 100) + '%' }} /></div></div>{labels.map((label, index) => {
    const event = (receipt.timeline || []).find((item) => item.stage === index + 1 && item.kind !== 'reminder');
    const deadline = receipt[deadlineKeys[index]] || event?.deadline;
    const overdue = !completed[index] && deadline && deadline < today;
    const statusText = index === 3 && dispatches.length
      ? dispatches.filter(item => item.recAcknowledgement || item.status === 'acknowledged').length + ' of ' + dispatches.length + ' RECs acknowledged'
      : index === 2 && dispatches.length ? dispatches.length + ' REC dispatch(es) · ' + dispatches.reduce((sum,item) => sum + Number(item.forwardedQuantity || 0),0) + ' item(s) allocated'
      : event ? 'Completed ' + new Date(event.completedAt).toLocaleString()
      : deadline ? 'Due ' + deadline : 'Pending';
    const chip = completed[index] ? ['done', 'Completed'] : overdue ? ['overdue', 'Overdue'] : deadline === today ? ['due', 'Due today'] : ['pending', 'Pending'];
    return <div className={'timeline-event stage-' + (index + 1) + (completed[index] ? ' is-done' : '') + (overdue ? ' overdue' : '')} key={label}><div className="timeline-top"><span className="timeline-marker">{completed[index] ? '✓' : index + 1}</span><em className={'timeline-chip chip-' + chip[0]}>{chip[1]}</em></div><div className="timeline-body"><span className="timeline-step">STAGE {index + 1}</span><b>{label}</b><small>{statusText}</small></div></div>;
  })}
    {(receipt.timeline || []).filter(item => /explained the|explained the REC|explained the regional/i.test(item.event || '')).map((item, index) => <div className="timeline-followup" key={(item.completedAt || '') + '-' + index}><b>{item.event}</b><small>{item.explainedBy || 'Responsible stage holder'} · {item.completedAt ? new Date(item.completedAt).toLocaleString() : ''}</small></div>)}
  </section>;
}

function acknowledgementLabel(value) {
  return ({ 'received-within-deadline': 'Received within deadline', 'received-after-deadline': 'Received after deadline', 'not-received': 'Not received' })[value] || 'Not recorded';
}

function ReceiptPreview({ receipt, onClose }) {
  const stage = Math.max(1, Math.min(4, Number(receipt.stage || 1)));
  const dispatches = Array.isArray(receipt.recDispatches) ? receipt.recDispatches : [];
  const totalAllocated = dispatches.reduce((sum, item) => sum + Number(item.forwardedQuantity || 0), 0);
  const heading = ['Head Office Dispatch Receipt', 'Regional Receipt Confirmation', 'Regional Dispatch to RECs', 'REC Acknowledgement Receipt'][stage - 1];
  return <div className="dialog-backdrop receipt-preview-backdrop">
    <section className="receipt-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-preview-title">
      <div className="preview-toolbar"><span>Stage {stage} receipt · {receipt.id}</span><div><button className="print-button" onClick={() => window.print()}><Printer size={15} /> Print / Save PDF</button><button className="dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button></div></div>
      <article className="print-sheet" id="receipt-print-sheet">
        <div className="receipt-org">ITREB PAKISTAN · ECED RE DEPARTMENT</div>
        <h1 id="receipt-preview-title">{heading}</h1>
        <h2>{receipt.resourceName || 'Ibtida Guidebook'}</h2>
        <div className="receipt-number">Common Dispatch ID <b>{receipt.id}</b></div>
        <table className="receipt-table"><tbody>
          <tr><th>Resource category</th><td>{receipt.resourceCategory || '—'}</td><th>Resource name</th><td>{receipt.resourceName || 'Ibtida Guidebook'}</td></tr>
          {stage === 1 && <>
            <tr><th>Destination region</th><td>{receipt.region || '—'}</td><th>Dispatch reference</th><td>{receipt.dispatchReference || '—'}</td></tr>
            <tr><th>Dispatch date</th><td>{receipt.headOfficeDispatchDate || '—'}</td><th>Quantity dispatched</th><td>{receipt.headOfficeDispatchQuantity ?? '—'}</td></tr>
            <tr><th>Dispatched by</th><td>{receipt.headOfficeDispatchedBy || '—'}</td><th>Regional staff email</th><td>{receipt.regionStaffEmail || '—'}</td></tr>
            <tr><th>Receipt deadline</th><td colSpan="3">{receipt.regionReceiptDeadline || '—'}</td></tr>
          </>}
          {stage === 2 && <>
            <tr><th>Region</th><td>{receipt.region || '—'}</td><th>Head Office quantity sent</th><td>{receipt.headOfficeDispatchQuantity ?? '—'}</td></tr>
            <tr><th>Actual quantity received</th><td>{receipt.regionReceivedQuantity ?? '—'}</td><th>Date received</th><td>{receipt.regionReceivedDate || '—'}</td></tr>
            <tr><th>Received by</th><td>{receipt.regionReceivedBy || '—'}</td><th>Regional receiver account</th><td>{receipt.regionReceivedByEmail || '—'}</td></tr>
            <tr><th>REC dispatch deadline</th><td colSpan="3">{receipt.regionDispatchDeadline || '—'}</td></tr>
            {receipt.stage1Discrepancy && <tr><th>Quantity discrepancy</th><td>{receipt.stage1Discrepancy.difference} item(s)</td><th>Head Office explanation</th><td>{receipt.stage1Discrepancy.reason || 'Awaiting explanation'}</td></tr>}
          </>}
          {stage === 3 && <>
            <tr><th>Region</th><td>{receipt.region || '—'}</td><th>Confirmed regional stock</th><td>{receipt.regionReceivedQuantity ?? '—'}</td></tr>
            <tr><th>Total allocated to RECs</th><td>{totalAllocated}</td><th>Expected stock remaining</th><td>{Number(receipt.regionReceivedQuantity || 0) - totalAllocated}</td></tr>
            <tr><th>Physical stock remaining</th><td>{receipt.physicalRemainingQuantity ?? '—'}</td><th>REC dispatch count</th><td>{dispatches.length}</td></tr>
            {dispatches.map((item) => <React.Fragment key={item.id}>
              <tr><th>Local Board</th><td>{item.localBoard || '—'}</td><th>REC</th><td>{item.recName || '—'}</td></tr>
              <tr><th>Quantity dispatched</th><td>{item.forwardedQuantity}</td><th>Dispatch date</th><td>{item.recDispatchDate || '—'}</td></tr>
              <tr><th>Dispatched by</th><td>{item.regionDispatchedBy || '—'}</td><th>REC receipt deadline</th><td>{item.recReceiptDeadline || '—'}</td></tr>
            </React.Fragment>)}
            {receipt.stage2StockDiscrepancy && <tr><th>Stock discrepancy</th><td>{receipt.stage2StockDiscrepancy.difference} item(s)</td><th>Stage 2 receiver explanation</th><td>{receipt.stage2StockDiscrepancy.reason || 'Awaiting explanation'}</td></tr>}
          </>}
          {stage === 4 && <>
            <tr><th>Region</th><td>{receipt.region || '—'}</td><th>REC acknowledgements</th><td>{dispatches.length}</td></tr>
            {dispatches.map((item) => <React.Fragment key={item.id}>
              <tr><th>Local Board</th><td>{item.localBoard || '—'}</td><th>REC</th><td>{item.recName || '—'}</td></tr>
              <tr><th>Expected quantity</th><td>{item.forwardedQuantity}</td><th>Actual quantity received</th><td>{item.recReceivedQuantity ?? 'Awaiting acknowledgement'}</td></tr>
              <tr><th>Acknowledgement</th><td>{acknowledgementLabel(item.recAcknowledgement)}</td><th>REC received date</th><td>{item.recReceivedDate || '—'}</td></tr>
              <tr><th>Received by</th><td>{item.recReceivedName || '—'}</td><th>Designation</th><td>{item.recReceivedDesignation || '—'}</td></tr>
              <tr><th>Receiver email</th><td>{item.recReceivedEmail || '—'}</td><th>Regional sender</th><td>{item.regionDispatchedBy || '—'}</td></tr>
              {Number(item.recReceivedQuantity) < Number(item.forwardedQuantity) && item.recAcknowledgement && <tr><th>Shortage</th><td>{Number(item.forwardedQuantity) - Number(item.recReceivedQuantity)} item(s)</td><th>Regional sender explanation</th><td>{item.senderExplanation || 'Awaiting explanation'}</td></tr>}
            </React.Fragment>)}
          </>}
          {receipt.notes && stage === 1 && <tr><th>Notes</th><td colSpan="3">{receipt.notes}</td></tr>}
        </tbody></table>
        <p className="receipt-confirmation">This document records Stage {stage} only. All stages are linked through the common dispatch ID above.</p>
        <div className="receipt-footer">Generated in the ECD Resource Hub · {new Date(receipt.createdAt).toLocaleDateString()}</div>
      </article>
      <div className="preview-bottom"><button className="cancel-button" onClick={onClose}>Close</button><button className="add-resource-button" onClick={() => window.print()}><Printer size={15} />Print / Save PDF</button></div>
    </section>
  </div>;
}

export default App;

