import React, { useEffect, useMemo, useState } from 'react';
import { Plus, UserRound, UserX } from 'lucide-react';
import recDirectory from './data/recs.json';
import './auth.css';

const regions = [...new Set(recDirectory.map(row => row.region))].sort();
const panelOptions = [
  ['classrooms', 'Classroom Data'],
  ['access', 'Enrolment Management'],
  ['materials', 'Materials Bank'],
  ['requests', 'Request Materials'],
  ['receipts', 'Delivery Receipts'],
  ['kgii-assessment', 'KG II Assessment App'],
];
const defaultPanels = ['access'];

export default function AdminUsersView() {
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState('');
  const [region, setRegion] = useState('All');
  const [panels, setPanels] = useState(defaultPanels);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const response = await fetch('/api/admin/users');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load users.');
    setUsers(data.users || []);
  }

  useEffect(() => { load().catch(error => setMessage(error.message)); }, []);

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, region, panels }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create account.');
      setEmail('');
      setPanels(defaultPanels);
      setMessage('Regional account created with the selected panel access.');
      await load();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateUser(user, changes, successMessage) {
    setMessage('');
    try {
      const response = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: user.id, ...changes }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update account.');
      await load();
      setMessage(successMessage);
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function toggle(user) {
    await updateUser(user, { active: !user.active }, user.active ? 'Account deactivated.' : 'Account reactivated.');
  }

  const counts = useMemo(() => users.filter(user => user.active).length, [users]);

  return <section className="admin-users">
    <div className="admin-users-intro">
      <div><span className="admin-users-icon"><UserRound size={20} /></span><div><h2>Regional user accounts</h2><p>Assign each account a region and the Resource Hub panels it can access.</p></div></div>
      <strong>{counts} active</strong>
    </div>
    <form className="admin-user-form" onSubmit={create}>
      <label>User email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required placeholder="regional.user@example.com" /></label>
      <label>Assigned region<select value={region} onChange={event => setRegion(event.target.value)}><option value="All">All regions</option>{regions.map(value => <option key={value} value={value}>{value.replace(/_\d+$/, '')}</option>)}</select></label>
      <fieldset className="assigned-panels-field"><legend>Assigned panels</legend><div className="assigned-panels-options">{panelOptions.map(([id, label]) => <label key={id}><input type="checkbox" checked={panels.includes(id)} onChange={event => setPanels(current => event.target.checked ? [...current, id] : current.filter(value => value !== id))} />{label}</label>)}</div></fieldset>
      <button disabled={busy || panels.length === 0}><Plus size={16} />{busy ? 'Creating…' : 'Create account'}</button>
    </form>
    {message && <p className="admin-message" role="status">{message}</p>}
    <div className="admin-user-list"><h3>Assigned accounts</h3>
      {users.length === 0 ? <p className="admin-empty">No regional accounts have been created yet.</p> : users.map(user => {
        const assigned = Array.isArray(user.panels) ? user.panels : defaultPanels;
        return <article key={user.id} className={!user.active ? 'inactive' : ''}>
          <span className="admin-user-avatar"><UserRound size={17} /></span>
          <div><b>{user.email}</b><small>{user.region === 'All' ? 'All regions' : user.region?.replace(/_\d+$/, '') || 'No region assigned'}</small></div>
          <label className="user-region-select"><span>Region</span><select aria-label={'Assigned region for ' + user.email} value={user.region || ''} onChange={event => updateUser(user, { region: event.target.value }, 'Region assignment updated.')}><option value="All">All regions</option>{regions.map(value => <option key={value} value={value}>{value.replace(/_\d+$/, '')}</option>)}</select></label>
          <div className="user-assigned-panels"><span>Assigned panels</span><div>{panelOptions.map(([id, label]) => <label key={id}><input type="checkbox" checked={assigned.includes(id)} onChange={event => {
            const next = event.target.checked ? [...assigned, id] : assigned.filter(value => value !== id);
            if (!next.length) { setMessage('Each account must have at least one assigned panel.'); event.target.checked = true; return; }
            updateUser(user, { panels: next }, 'Panel access updated for ' + user.email + '.');
          }} />{label}</label>)}</div></div>
          <span className={'admin-user-status ' + (user.active ? 'active' : '')}>{user.active ? 'Active' : 'Inactive'}</span>
          <button type="button" onClick={() => toggle(user)} title={user.active ? 'Deactivate account' : 'Reactivate account'}><UserX size={16} />{user.active ? 'Deactivate' : 'Reactivate'}</button>
        </article>;
      })}
    </div>
  </section>;
}
