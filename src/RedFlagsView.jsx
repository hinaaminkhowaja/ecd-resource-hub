import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { FileSpreadsheet } from 'lucide-react';
import { CLASS_GROUPS, classMatches } from './RecAnalysisViews.jsx';
import './red-flags.css';

const REGION_ORDER = ['Southern_01', 'Central_02', 'Upper Chitral_03', 'Lower Chitral_04', 'Gupis-Yasin_05', 'Ishkoman-Puniyal_06', 'Hunza_07', 'Gilgit_08'];
const SHORT = { Southern_01: '1|SO', Central_02: '2|CE', 'Upper Chitral_03': '3|UC', 'Lower Chitral_04': '4|LC', 'Gupis-Yasin_05': '5|GY', 'Ishkoman-Puniyal_06': '6|IP', Hunza_07: '7|HZ', Gilgit_08: '8|GL' };
const PREV = { Nursery: 'Ibtida', 'KG I': 'Nursery', 'KG II': 'KG I' };
const QL = ['Q1', 'Q2', 'Q3', 'Q4'];
const MIN_GAP = 7; // Ignore differences of 1–6 children.
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const fmt = (n) => Math.round(n).toLocaleString();
const lost = (n) => '−' + Math.abs(Math.round(n)).toLocaleString();
const lostPct = (p) => '−' + Math.abs(p).toFixed(1) + '%';
const regionName = (r) => r.replace(/_\d+$/, '');

// Select the most severe RECs while giving each Local Board first representation.
function selectBalancedTopTen(recs) {
  const severityOrder = (a, b) =>
    Number(b.zero) - Number(a.zero)
    || a.worstPct - b.worstPct
    || b.totalDrop - a.totalDrop
    || String(a.recCode || a.recName || '').localeCompare(String(b.recCode || b.recName || ''), undefined, { numeric: true, sensitivity: 'base' });

  const ranked = [...recs].sort(severityOrder);
  const firstFromEachBoard = [];
  const additionalFromBoards = [];
  const seenBoards = new Set();

  ranked.forEach((rec) => {
    const board = String(rec.localBoard || 'Unassigned').trim() || 'Unassigned';
    if (!seenBoards.has(board)) {
      seenBoards.add(board);
      firstFromEachBoard.push(rec);
    } else {
      additionalFromBoards.push(rec);
    }
  });

  return [...firstFromEachBoard, ...additionalFromBoards]
    .slice(0, 10)
    .sort(severityOrder);
}

export function buildPrevious(records, threshold) {
  const out = [];
  records.forEach((r) => {
    if (!PREV[r.className]) return;
    const base = num(r.enrollment2025), q4 = num(r.q4);
    if (base === null || base <= 0 || q4 === null) return;
    const drop = base - q4, pct = (q4 - base) / base * 100;
    const zero = q4 === 0;
    if (drop < MIN_GAP || (!zero && pct > -threshold)) return;
    out.push({ key: ['variance', r.recCode, r.classCode, 'previous-class-baseline'].join('::'), r, zero, prev: base, cur: q4, drop, pct, line: `${PREV[r.className]} 2025: ${fmt(base)} → Q4: ${fmt(q4)}`, chips: zero ? ['No children enrolled in Q4'] : [] });
  });
  return out;
}

export function buildQuarter(records, threshold) {
  const out = [];
  records.forEach((r) => {
    const q = ['q1', 'q2', 'q3', 'q4'].map((f) => num(r[f]));
    const cands = [];
    const peakBefore = Math.max(...q.slice(0, 3).map((v) => v ?? 0));
    const zero = q[3] === 0 && peakBefore > 0;
    if (zero) cands.push({ type: 'zero-q4', zero: true, prev: peakBefore, cur: 0, drop: peakBefore, pct: -100, text: `Peak ${fmt(peakBefore)} → Q4 0` });
    for (let i = 1; i < 4; i++) {
      if (q[i - 1] === null || q[i] === null || q[i - 1] <= 0) continue;
      const pct = (q[i] - q[i - 1]) / q[i - 1] * 100;
      if (pct <= -threshold) cands.push({ type: 'quarter-' + QL[i].toLowerCase(), prev: q[i - 1], cur: q[i], drop: q[i - 1] - q[i], pct, text: `${QL[i - 1]} ${fmt(q[i - 1])} → ${QL[i]} ${fmt(q[i])}` });
    }
    const valid = q.map((value, index) => ({ value, index })).filter((x) => x.value !== null);
    if (valid.length > 1) {
      const peak = valid.reduce((b, x) => (x.value > b.value ? x : b));
      valid.filter((x) => x.index > peak.index).forEach((x) => {
        if (zero && x.value === 0) return;
        const pct = peak.value > 0 ? (x.value - peak.value) / peak.value * 100 : null;
        if (pct !== null && pct <= -threshold) cands.push({ type: 'peak-' + QL[x.index].toLowerCase(), prev: peak.value, cur: x.value, drop: peak.value - x.value, pct, text: `Peak ${QL[peak.index]} ${fmt(peak.value)} → ${QL[x.index]} ${fmt(x.value)}` });
      });
    }
    if (!cands.length) return;
    const primary = zero ? cands[0] : [...cands].sort((a, b) => b.drop - a.drop || a.pct - b.pct)[0];
    const chips = cands.filter((c) => c !== primary && !(c.prev === primary.prev && c.cur === primary.cur)).slice(0, 3).map((c) => c.text + ` (${lostPct(c.pct)})`);
    let consecutive = false;
    for (let i = 2; i < 4; i++) if (q[i - 2] !== null && q[i - 1] !== null && q[i] !== null && q[i - 1] < q[i - 2] && q[i] < q[i - 1]) consecutive = true;
    if (consecutive) chips.push('Two consecutive declines');
    if (zero) chips.unshift('No children enrolled in Q4');
    if (primary.drop < MIN_GAP) return;
    out.push({ key: ['variance', r.recCode, r.classCode, primary.type].join('::'), r, zero: Boolean(zero), prev: primary.prev, cur: primary.cur, drop: primary.drop, pct: primary.pct, line: primary.text, chips });
  });
  return out;
}

export default function RedFlagsView({ records, user }) {
  const [view, setView] = useState('previous');
  const [region, setRegion] = useState('');
  const [localBoard, setLocalBoard] = useState('');
  const [group, setGroup] = useState('');
  const [threshold, setThreshold] = useState(20);
  const [reasons, setReasons] = useState({});
  const [reasonDrafts, setReasonDrafts] = useState({});
  const [saveMessage, setSaveMessage] = useState('');
  const [reasonMessages, setReasonMessages] = useState({});
  const [savingReasonKey, setSavingReasonKey] = useState('');
  const [savedReasonsOpen, setSavedReasonsOpen] = useState(true);
  const [topTenOpen, setTopTenOpen] = useState(false);
  const [savedRegionFilter, setSavedRegionFilter] = useState('');
  const [savedBoardFilter, setSavedBoardFilter] = useState('');
  const [savedViewFilter, setSavedViewFilter] = useState('');
  const [savedSearch, setSavedSearch] = useState('');
  const [selectedSavedKey, setSelectedSavedKey] = useState('');
  const [jumpToRec, setJumpToRec] = useState('');

  useEffect(() => {
    let active = true;
    async function loadAndMigrateReasons() {
      const response = await fetch('/api/red-flags', { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('Could not load saved reasons. Please sign in again.');
      const data = await response.json();
      let saved = data.reasons || {};
      try {
        const legacy = JSON.parse(window.localStorage.getItem('ecd-resource-hub.red-flag-reasons') || '{}');
        const remaining = { ...legacy };
        for (const [key, oldReason] of Object.entries(legacy)) {
          const parts = key.split('::');
          const recCode = parts[1];
          const rec = records.find((item) => String(item.recCode || item.recName || '').split('|')[0] === String(recCode));
          if (!rec || (user?.role !== 'ADMIN' && rec.region !== user?.region)) continue;
          const reason = { ...oldReason, region:rec.region, recName:rec.recName, recCode, localBoard:rec.localBoard || '', view:parts[0], classes:[rec.className].filter(Boolean) };
          const migrated = await fetch('/api/red-flags', { method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body:JSON.stringify({key,reason}) });
          if (migrated.ok) { const result=await migrated.json(); saved[key]=result.reason; delete remaining[key]; }
        }
        if (Object.keys(remaining).length) window.localStorage.setItem('ecd-resource-hub.red-flag-reasons',JSON.stringify(remaining));
        else window.localStorage.removeItem('ecd-resource-hub.red-flag-reasons');
      } catch { /* Keep legacy browser data if migration cannot complete. */ }
      if (active) setReasons(saved);
    }
    loadAndMigrateReasons().catch((error) => { if (active) setSaveMessage(error.message || 'Could not load saved reasons.'); });
    return () => { active = false; };
  }, []);

  function updateReasonDraft(key, field, value) {
    setReasonDrafts((current) => ({
      ...current,
      [key]: { ...(current[key] || {}), [field]: value }
    }));
  }

  async function saveReason(key, rec, classes) {
    const draft = { ...(reasons[key] || {}), ...(reasonDrafts[key] || {}), region:rec.region, recName:rec.recName, recCode:rec.recCode, localBoard:rec.localBoard || '', classes, view, name:(reasonDrafts[key] || {}).name || (reasons[key] || {}).name || '', designation:(reasonDrafts[key] || {}).designation || (reasons[key] || {}).designation || '' };
    if (!String(draft.reason || '').trim() || !String(draft.name || '').trim() || !String(draft.designation || '').trim()) {
      const message = 'Please complete Reason / context, Name and Designation before saving.';
      setSaveMessage(message);
      setReasonMessages((current) => ({ ...current, [key]: message }));
      return;
    }
    setSavingReasonKey(key);
    setSaveMessage('Saving reason…');
    setReasonMessages((current) => ({ ...current, [key]: 'Saving reason…' }));
    try {
      const response = await fetch('/api/red-flags', { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: JSON.stringify({ key, reason: draft }) });
      const raw = await response.text();
      let result = {};
      try { result = raw ? JSON.parse(raw) : {}; } catch { throw new Error('The server returned an unreadable response. Please refresh and try again.'); }
      if (!response.ok) throw new Error(result.error || ('Save failed (HTTP ' + response.status + ').'));
      if (!result.ok || !result.reason) throw new Error(result.error || 'The server did not confirm that the reason was saved.');
      setReasons((current) => ({ ...current, [key]: result.reason }));
      setReasonDrafts((current) => { const next = { ...current }; delete next[key]; return next; });
      const message = 'Reason saved successfully. It is now visible below and available in the downloads.';
      setSaveMessage(message);
      setReasonMessages((current) => ({ ...current, [key]: message }));
    } catch (error) {
      const message = (error && error.message) || 'Could not save the reason. Please try again.';
      setSaveMessage(message);
      setReasonMessages((current) => ({ ...current, [key]: message }));
    } finally {
      setSavingReasonKey((current) => current === key ? '' : current);
    }
  }
  async function deleteReason(key) {
    const saved = reasons[key];
    if (!saved) return;
    if (!window.confirm(`Delete the saved reason for ${saved.recName || saved.recCode || 'this REC'}? This cannot be undone.`)) return;
    setSaveMessage('Deleting saved reason…');
    try {
      const response = await fetch('/api/red-flags', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not delete the saved reason.');
      setReasons((current) => { const next = { ...current }; delete next[key]; return next; });
      setReasonDrafts((current) => { const next = { ...current }; delete next[key]; return next; });
      setSelectedSavedKey((current) => current === key ? '' : current);
      setSaveMessage('Saved reason deleted.');
    } catch (error) {
      setSaveMessage(error.message || 'Could not delete the saved reason.');
    }
  }

  function viewSavedReason(item) {
    setView(item.view || 'quarter');
    setRegion(item.region || '');
    setLocalBoard(item.localBoard || '');
    setGroup('');
    setSavedReasonsOpen(false);
    setJumpToRec(String(item.recCode || ''));
  }

  const localBoardsForFilter = useMemo(() => [...new Set(records.filter((r) => !region || r.region === region).map((r) => r.localBoard || 'Unassigned'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })), [records, region]);
  const scoped = useMemo(() => records.filter((r) => (!region || r.region === region) && (!localBoard || (r.localBoard || 'Unassigned') === localBoard) && classMatches(group, r.className)), [records, region, localBoard, group]);
  const prevEntries = useMemo(() => buildPrevious(scoped, threshold), [scoped, threshold]);
  const quarterEntries = useMemo(() => buildQuarter(scoped, threshold), [scoped, threshold]);
  const entries = view === 'previous' ? prevEntries : quarterEntries;

  useEffect(() => {
    if (!jumpToRec) return;
    const target = document.getElementById('rf-rec-' + encodeURIComponent(jumpToRec));
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else setSaveMessage('This saved reason is available in Saved reasons, but its REC is not currently flagged by the selected variance rules.');
  }, [jumpToRec, entries]);

  const regions = useMemo(() => {
    const present = [...new Set(records.map((r) => r.region))];
    return [...REGION_ORDER.filter((x) => present.includes(x)), ...present.filter((x) => !REGION_ORDER.includes(x)).sort()];
  }, [records]);

  const groupedByRegion = useMemo(() => {
    const grouped = {};
    [...entries].sort((a, b) => a.pct - b.pct || b.drop - a.drop).forEach((e) => {
      const regionKey = e.r.region;
      const recKey = String(e.r.recCode || e.r.recName || 'unknown');
      grouped[regionKey] ||= {};
      grouped[regionKey][recKey] ||= { region: regionKey, recCode: recKey, recName: e.r.recName, localBoard: e.r.localBoard, variances: [], worstPct: e.pct, totalDrop: 0, zero: false };
      const rec = grouped[regionKey][recKey];
      rec.variances.push(e);
      rec.worstPct = Math.min(rec.worstPct, e.pct);
      rec.totalDrop += e.drop;
      rec.zero = rec.zero || e.zero;
    });
    Object.keys(grouped).forEach((key) => {
      grouped[key] = Object.values(grouped[key]).sort((a, b) => Number(b.zero) - Number(a.zero) || a.worstPct - b.worstPct || b.totalDrop - a.totalDrop || String(a.recCode || a.recName || '').localeCompare(String(b.recCode || b.recName || ''), undefined, { numeric: true, sensitivity: 'base' }));
    });
    return grouped;
  }, [entries]);
  const byRegion = groupedByRegion;
  const shownRegions = (region ? [region] : regions).filter((rg) => (byRegion[rg] || []).length > 0);
  const totalLost = entries.reduce((a, e) => a + e.drop, 0);
  const critical = entries.filter((e) => e.zero).length;
  const recsAffected = Object.values(byRegion).reduce((sum, recs) => sum + recs.length, 0);
  const worst = regions.map((rg) => [rg, (byRegion[rg] || []).reduce((a, rec) => a + rec.totalDrop, 0)]).sort((a, b) => b[1] - a[1])[0];
  const noPrev = view === 'previous' && group === 'Ibtida';
  const reasonRows = Object.entries(reasons).map(([key, value]) => ({ key, ...value, view: value.view || key.split('::')[0] })).sort((a,b)=>String(a.region||'').localeCompare(String(b.region||'')) || String(a.recName||'').localeCompare(String(b.recName||'')));
  const savedRegionOptions = [...new Set(reasonRows.map((item) => item.region).filter(Boolean))].sort();
  const savedBoardOptions = [...new Set(reasonRows.filter((item) => !savedRegionFilter || item.region === savedRegionFilter).map((item) => item.localBoard || 'Unassigned'))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'}));
  const filteredSavedReasons = reasonRows.filter((item) => {
    const search = savedSearch.trim().toLowerCase();
    return (!savedRegionFilter || item.region === savedRegionFilter)
      && (!savedBoardFilter || (item.localBoard || 'Unassigned') === savedBoardFilter)
      && (!savedViewFilter || item.view === savedViewFilter)
      && (!search || [item.recName,item.recCode,item.reason,item.region,item.localBoard,item.name,item.designation].join(' ').toLowerCase().includes(search));
  });
  const selectedSavedReason = filteredSavedReasons.find((item) => item.key === selectedSavedKey) || reasonRows.find((item) => item.key === selectedSavedKey);
  const topTenRows = useMemo(() => {
    const rows = [];
    shownRegions.forEach((rg) => {
      const selected = selectBalancedTopTen(byRegion[rg] || []);
      selected.forEach((rec, index) => {
        const normalizedCode = (value) => String(value || '').split('|')[0].trim().toLowerCase();
        const reasonMatchesRec = ([savedKey, item], targetCode, targetRegion) => {
          const keyParts = String(savedKey || '').split('::');
          const savedCode = item.recCode || keyParts[1] || '';
          const savedView = item.view || keyParts[0] || '';
          const savedRegion = item.region || '';
          return normalizedCode(savedCode) === normalizedCode(targetCode)
            && (!savedRegion || savedRegion === targetRegion)
            && savedView === view
            && String(item.reason || '').trim();
        };
        const reasonKey = [view, rec.recCode, 'REC'].join('::');
        // Resolve by exact key first, then saved metadata, then the REC code
        // embedded in older keys (which may not have metadata fields).
        const savedReason = reasons[reasonKey]
          || Object.entries(reasons).find((entry) => reasonMatchesRec(entry, rec.recCode, rg))?.[1]
          || {};
        const classReasons = rec.variances.map((entry) => {
          const classKey = [view, entry.r.recCode, entry.r.classCode || entry.r.className].join('::');
          const legacy = reasons[classKey]
            || Object.entries(reasons).find((savedEntry) => reasonMatchesRec(savedEntry, entry.r.recCode, rg))?.[1];
          return legacy && legacy !== savedReason ? entry.r.className + ': ' + legacy.reason : '';
        }).filter(Boolean);
        rows.push({
          Region: regionName(rg),
          Rank: index + 1,
          'Local Board': rec.localBoard || 'Unassigned',
          'REC Code': rec.recCode || '',
          'REC Name': rec.recName || '',
          'Zero Q4': rec.zero ? 'Yes' : 'No',
          'Worst decline': lostPct(rec.worstPct),
          'Total children lost': Math.round(rec.totalDrop),
          Classes: rec.variances.map((entry) => entry.r.className).join(', '),
          'Class-wise variance details': rec.variances.map((entry) => entry.r.className + ': ' + entry.line + ' (' + lostPct(entry.pct) + ', ' + lost(entry.drop) + ' children)').join(' | '),
          'Reason / context': savedReason.reason || classReasons.join(' | '),
          'Added by': savedReason.name || '',
          Designation: savedReason.designation || '',
          'Last updated': savedReason.updatedAt ? new Date(savedReason.updatedAt).toLocaleString() : '',
        });
      });
    });
    return rows;
  }, [shownRegions, byRegion, view, reasons]);

  function downloadTopTenExcel() {
    const sheet = XLSX.utils.json_to_sheet(topTenRows.length ? topTenRows : [{ Message: 'No RECs match the current app filters.' }]);
    sheet['!cols'] = [{wch:20},{wch:8},{wch:28},{wch:12},{wch:34},{wch:12},{wch:16},{wch:18},{wch:24},{wch:75},{wch:65},{wch:24},{wch:24},{wch:22}];
    sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(topTenRows.length, 1), c: 13 } }) };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, view === 'previous' ? 'Previous Class Gaps' : 'Quarter Gaps');
    const filters = [
      'View: ' + (view === 'previous' ? 'Previous class gaps' : 'Quarter gaps'),
      'Region: ' + (region ? regionName(region) : 'All regions'),
      'Local Board: ' + (localBoard || 'All local boards'),
      'Class / group: ' + (group || 'All classes and groups'),
      'Flag threshold: ' + threshold + '%',
      'Selection: Top 10 RECs per region using the same balanced severity ranking as the app.',
      'Saved REC reasons are included automatically at the time this Excel file is created.',
    ];
    const info = XLSX.utils.aoa_to_sheet([['ECD Resource Hub – Enrolment Red Flags'], ...filters.map((item) => [item])]);
    info['!cols'] = [{wch:110}];
    XLSX.utils.book_append_sheet(book, info, 'Filters and Notes');
    XLSX.writeFile(book, 'ECED_Resource_Hub_Top10_RECs_' + (view === 'previous' ? 'Previous_Class_Gaps' : 'Quarter_Gaps') + '.xlsx');
  }

  return <div className="rf">
    <div className="rf-downloads"><div><button type="button" className="rf-saved-count" aria-expanded={savedReasonsOpen} onClick={() => setSavedReasonsOpen((open) => !open)}>Saved reasons: {reasonRows.length} <span>{savedReasonsOpen ? 'Hide saved reasons ↑' : 'View / filter saved reasons ↓'}</span></button><span>{user?.role === 'ADMIN' ? 'All regions' : user?.region?.replace(/_\d+$/,'')}</span></div><div className="rf-export-actions"><button type="button" onClick={() => setTopTenOpen((open) => !open)}>{topTenOpen ? "Hide view" : "View"}</button><button type="button" onClick={downloadTopTenExcel}><FileSpreadsheet size={16}/>Download Excel</button></div></div>
    {topTenOpen && <section className="rf-topten-preview"><div className="rf-topten-heading"><div><b>Top 10 RECs per region</b><span>{topTenRows.length} REC records · Same filters and ranking as the app</span></div><button type="button" onClick={() => setTopTenOpen(false)}>Close</button></div><div className="rf-topten-table-wrap"><table><thead><tr>{['Region','Rank','Local Board','REC Code','REC Name','Zero Q4','Worst decline','Total children lost','Classes','Class-wise variance details','Reason / context','Added by','Designation','Last updated'].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead><tbody>{topTenRows.length ? topTenRows.map((row, index) => <tr key={row.Region + '-' + row['REC Code'] + '-' + index}>{['Region','Rank','Local Board','REC Code','REC Name','Zero Q4','Worst decline','Total children lost','Classes','Class-wise variance details','Reason / context','Added by','Designation','Last updated'].map((field) => <td key={field}>{row[field] ?? ''}</td>)}</tr>) : <tr><td colSpan="14">No RECs match the current app filters.</td></tr>}</tbody></table></div></section>}
    {savedReasonsOpen && <section className="rf-saved-manager">
      <div className="rf-saved-manager-heading"><div><b>Saved variance reasons</b><span>{filteredSavedReasons.length} of {reasonRows.length} saved reasons</span></div><button type="button" onClick={() => setSavedReasonsOpen(false)}>Close</button></div>
      <div className="rf-saved-filters">
        <label>Region<select value={savedRegionFilter} onChange={(event) => { setSavedRegionFilter(event.target.value); setSavedBoardFilter(''); setSelectedSavedKey(''); }}><option value="">All regions</option>{savedRegionOptions.map((item) => <option key={item} value={item}>{regionName(item)}</option>)}</select></label>
        <label>Local Board<select value={savedBoardFilter} onChange={(event) => { setSavedBoardFilter(event.target.value); setSelectedSavedKey(''); }}><option value="">All local boards</option>{savedBoardOptions.map((item) => <option key={item} value={item}>{item === 'Unassigned' ? 'Not specified' : item}</option>)}</select></label>
        <label>Assessment view<select value={savedViewFilter} onChange={(event) => { setSavedViewFilter(event.target.value); setSelectedSavedKey(''); }}><option value="">All views</option><option value="previous">Previous class gaps</option><option value="quarter">Quarter gaps</option></select></label>
        <label>Search saved reasons<input value={savedSearch} onChange={(event) => { setSavedSearch(event.target.value); setSelectedSavedKey(''); }} placeholder="Search REC, reason, name…" /></label>
      </div>
      <div className="rf-saved-reason-list">
        {filteredSavedReasons.length ? filteredSavedReasons.map((item) => <article className="rf-saved-selected" key={item.key}>
          <div><b>{item.recName || item.recCode}</b><span>{regionName(item.region || '')} · {item.localBoard || 'Local Board not specified'} · {item.view === 'previous' ? 'Previous class gaps' : 'Quarter gaps'}</span></div>
          <p>{item.reason || 'No reason text recorded.'}</p>
          <small>Added by {item.name || '—'} · {item.designation || '—'} · {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : ''}</small>
          <div className="rf-saved-selected-actions"><button type="button" onClick={() => viewSavedReason(item)}>View REC in red flags</button><button type="button" className="is-delete" onClick={() => deleteReason(item.key)}>Delete reason</button></div>
        </article>) : <p className="rf-saved-empty">{reasonRows.length ? 'No saved reasons match these filters.' : 'No reasons have been saved yet.'}</p>}
      </div>
    </section>}
    <div className="rf-views" role="group" aria-label="Red flag view">
      <button type="button" className={view === 'previous' ? 'active' : ''} onClick={() => setView('previous')}><b>Previous class gaps</b><span>{prevEntries.length.toLocaleString()} RECs flagged</span></button>
      <button type="button" className={view === 'quarter' ? 'active' : ''} onClick={() => setView('quarter')}><b>Quarter gaps</b><span>{quarterEntries.length.toLocaleString()} RECs flagged</span></button>
    </div>
    <p className="rf-intro">{view === 'previous'
      ? 'Children missing compared with the previous class. Q4 enrolment is compared with last year’s enrolment in the preceding class: Nursery vs Ibtida, KG I vs Nursery, KG II vs KG I.'
      : 'Children lost between quarters. Each REC is shown with its biggest drop, either from one quarter to the next or from its quarterly peak down to a later quarter.'} Flagged when the decline is {threshold}% or more, or when Q4 is zero. Differences of fewer than 7 children are excluded.</p>

    <div className="rf-filters">
      <label>Region<select value={region} onChange={(e) => { setRegion(e.target.value); setLocalBoard(''); }}><option value="">All regions</option>{regions.map((v) => <option key={v} value={v}>{SHORT[v] ? SHORT[v] + ' · ' : ''}{regionName(v)}</option>)}</select></label>
      <label>Local Board<select value={localBoard} onChange={(e) => setLocalBoard(e.target.value)}><option value="">All local boards</option>{localBoardsForFilter.map((v) => <option key={v} value={v}>{v === 'Unassigned' ? 'Local Board not specified' : v}</option>)}</select></label>
      <label>Class / group<select value={group} onChange={(e) => setGroup(e.target.value)}><option value="">All classes and groups</option>{CLASS_GROUPS.map((g) => <option key={g.label}>{g.label}</option>)}</select></label>
      <label>Flag at<select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>{[10, 20, 30, 50].map((v) => <option key={v} value={v}>{v}% decline</option>)}</select></label>
      <div className="rf-fixed-top"><b>Top 10 RECs per region</b><span>Only gaps of 7 or more children are included.</span></div>
    </div>

    <div className="rf-kpis">
      <div><small>RECs flagged</small><b>{recsAffected.toLocaleString()}</b><span>{entries.length.toLocaleString()} class variances</span></div>
      <div><small>Zero in Q4</small><b className={critical ? 'ra-neg' : ''}>{critical.toLocaleString()}</b><span>critical records</span></div>
      <div><small>{view === 'previous' ? 'Children below previous class' : 'Children lost'}</small><b className="ra-neg">{lost(totalLost)}</b><span>across flagged records</span></div>
      <div><small>Most affected region</small><b>{worst && worst[1] > 0 ? SHORT[worst[0]] || regionName(worst[0]) : '—'}</b><span>{worst && worst[1] > 0 ? lost(worst[1]) + ' children' : 'no flags'}</span></div>
    </div>

    {noPrev && <p className="rf-empty">Ibtida has no previous class, so there are no previous class gaps for it. Choose another class or group.</p>}

    <div className={'rf-regions' + (shownRegions.length === 1 ? ' is-single' : '')}>
      {shownRegions.map((rg) => {
        const list = byRegion[rg] || [];
        const items = selectBalancedTopTen(list);
        const regionLost = list.reduce((a, rec) => a + rec.totalDrop, 0);
        const crit = list.filter((rec) => rec.zero).length;
        const regionTone = Math.max(0, REGION_ORDER.indexOf(rg));
        const localBoards = [...new Set(items.map((rec) => rec.localBoard || 'Unassigned'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
        const boardGroups = localBoards.map((board) => ({ board, recs: items.filter((rec) => (rec.localBoard || 'Unassigned') === board) }));
        return <section key={rg} className={`rf-panel rf-region-${regionTone}`}>
          <header>
            <div><span className="rf-code">{SHORT[rg] || rg}</span><b>{regionName(rg)}</b></div>
            <div className="rf-panel-stats"><span><b>{list.length}</b> RECs flagged</span>{crit > 0 && <span className="ra-neg"><b>{crit}</b> zero Q4</span>}<span className="ra-neg"><b>{lost(regionLost)}</b> children</span></div>
          </header>
          <div className="rf-local-board-groups">{boardGroups.map(({ board, recs: boardRecs }, boardIndex) => <section className={`rf-local-board-group rf-lb-group-${boardIndex % 8}`} key={board}>
            <div className="rf-local-board-heading"><b>{board === 'Unassigned' ? 'Local Board not specified' : board}</b><span>{boardRecs.length} {boardRecs.length === 1 ? 'REC' : 'RECs'}</span></div>
            <ol>{boardRecs.map((rec) => {
            const i = items.indexOf(rec);
            const reasonKey = [view, rec.recCode, 'REC'].join('::');
            const normalizeRecCode = (value) => String(value || '').split('|')[0].trim().toLowerCase();
            const findSavedReason = (targetCode, classKeyPart = '') => {
              const exactKey = classKeyPart
                ? [view, targetCode, classKeyPart].join('::')
                : [view, targetCode, 'REC'].join('::');
              if (reasons[exactKey]) return reasons[exactKey];
              const match = Object.entries(reasons).find(([savedKey, item]) => {
                const parts = String(savedKey).split('::');
                const savedCode = item.recCode || parts[1] || '';
                const savedView = item.view || parts[0] || '';
                const savedRegion = item.region || '';
                const savedClass = parts[2] || '';
                const isRightRecord = normalizeRecCode(savedCode) === normalizeRecCode(targetCode);
                const isRightRegion = !savedRegion || savedRegion === rg;
                const isRightView = savedView === view;
                const isRightClass = classKeyPart
                  ? savedClass === classKeyPart || item.className === classKeyPart
                  : savedClass === 'REC' || !savedClass;
                return isRightRecord && isRightRegion && isRightView && isRightClass && String(item.reason || '').trim();
              });
              return match ? match[1] : null;
            };
            const savedReason = findSavedReason(rec.recCode);
            const previousClassReasons = rec.variances.map((e) => ({
              className: e.r.className,
              detail: findSavedReason(e.r.recCode, e.r.classCode || e.r.className)
            })).filter((item) => item.detail);
            return <li id={'rf-rec-' + encodeURIComponent(String(rec.recCode))} key={rec.recCode} className={rec.zero ? 'is-critical' : ''}>
              <span className="rf-rank">{i + 1}</span>
              <div className="rf-main">
                <div className="rf-title"><b>{rec.recName}</b>{rec.zero && <span className="ra-badge is-zero">Zero Q4</span>}</div>
                <small className={`rf-local-board rf-lb-${Math.max(0, localBoards.indexOf(rec.localBoard || 'Unassigned')) % 8}`}>{rec.localBoard || 'Local board not specified'}</small>
                <div className="rf-variance-list">
                  {rec.variances.map((e) => {
                    const kept = e.prev > 0 ? Math.max(0, Math.min(100, (e.cur / e.prev) * 100)) : 0;
                    return <div className="rf-class-variance" key={e.key}>
                      <div className="rf-class-heading"><strong className="rf-class-name">{e.r.className}</strong><span className="rf-variance-line">{e.line}</span></div>
                      <div className="rf-class-metrics"><strong>{lost(e.drop)}</strong><b>{lostPct(e.pct)}</b></div>
                      <span className="rf-bar" title={fmt(e.cur) + ' of ' + fmt(e.prev) + ' remain'}><span className="rf-bar-keep" style={{ width: kept + '%' }} /></span>
                      {e.chips.length > 0 && <div className="rf-chips">{e.chips.map((c, k) => <span key={k}>{c}</span>)}</div>}
                    </div>;
                  })}
                </div>
              </div>
              <div className="rf-rec-severity"><small>Worst decline</small><b>{lostPct(rec.worstPct)}</b><span>{lost(rec.totalDrop)} children across classes</span></div>
              <div className="rf-reason-area">
                {previousClassReasons.map((item) => <div className="rf-reason-saved rf-legacy-reason" key={item.className}><div className="rf-reason-heading"><span>Existing reason · {item.className}</span></div><p>{item.detail.reason}</p><small>Added by <b>{item.detail.name}</b> · {item.detail.designation}</small></div>)}
                {savedReason && <div className="rf-reason-saved">
                  <div className="rf-reason-heading"><span>REC reason / context</span><button type="button" className="rf-inline-delete" onClick={() => deleteReason(reasonKey)}>Delete saved reason</button></div>
                  <p>{savedReason.reason}</p>
                  <small>Added by <b>{savedReason.name}</b> · {savedReason.designation}</small>
                </div>}
                <div className="rf-reason-editor">
                  <div className="rf-reason-editor-heading"><b>{savedReason ? 'Update REC reason / context' : 'Add reason for this REC'}</b><span>Always visible</span></div>
                  <label>Reason / context<textarea rows="2" value={(reasonDrafts[reasonKey] || savedReason || {}).reason || ''} onChange={(event) => updateReasonDraft(reasonKey, 'reason', event.target.value)} placeholder="Explain the likely reason for the enrolment gaps across the classes…" /></label>
                  <div className="rf-reason-person">
                    <label>Name<input value={(reasonDrafts[reasonKey] || savedReason || {}).name || ''} onChange={(event) => updateReasonDraft(reasonKey, 'name', event.target.value)} placeholder="Name of person adding the reason" /></label>
                    <label>Designation<input value={(reasonDrafts[reasonKey] || savedReason || {}).designation || ''} onChange={(event) => updateReasonDraft(reasonKey, 'designation', event.target.value)} placeholder="e.g. REC In-charge, LB Coordinator" /></label>
                  </div>
                  <div className="rf-reason-actions"><button type="button" disabled={savingReasonKey === reasonKey} onClick={() => saveReason(reasonKey, rec, rec.variances.map((entry) => entry.r.className))}>{savingReasonKey === reasonKey ? 'Saving…' : savedReason ? 'Save updated reason' : 'Save reason'}</button></div>
                  {reasonMessages[reasonKey] && <p className="ra-foot" role="status" aria-live="polite">{reasonMessages[reasonKey]}</p>}
                </div>
              </div>
            </li>;
          })}</ol>
          </section>)}</div>
        </section>;
      })}
    </div>
    <p className="ra-foot">RECs are ranked by their highest percentage decline (most severe first). All flagged class variances for a REC are grouped together; add one shared reason and contributor details beneath the REC. Reasons are saved securely and are included automatically in the Excel export.</p>
    {saveMessage && <p className="ra-foot" role="status">{saveMessage}</p>}

  </div>;
}
