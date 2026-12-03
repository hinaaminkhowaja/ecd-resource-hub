import React, { useEffect, useState } from 'react';
import App from './App.jsx';
import LoginView from './LoginView.jsx';

function PublicReceiptAcknowledgement() {
  const token = window.location.pathname.split('/').filter(Boolean).pop();
  const [receipt, setReceipt] = useState(null);
  const [form, setForm] = useState({ acknowledgement: '', receivedDate: new Date().toISOString().slice(0,10), quantity: '', receiverName: '', designation: '', receiverEmail: '', shortageReason: '' });
  const [message, setMessage] = useState(''); const [loading, setLoading] = useState(true); const [submitted, setSubmitted] = useState(false);
  useEffect(() => { fetch('/api/public/receipt/' + encodeURIComponent(token)).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'This link is unavailable.'); setReceipt(data.receipt); if (data.receipt.recAcknowledgement) setSubmitted(true); }).catch(error => setMessage(error.message)).finally(() => setLoading(false)); }, [token]);
  const expected = Number(receipt?.forwardedQuantity || 0);
  const actual = form.quantity === '' ? null : Number(form.quantity);
  const discrepancy = actual !== null && actual !== expected;
  async function submit(event) {
    event.preventDefault(); setMessage('');
    try {
      const response = await fetch('/api/public/receipt/' + encodeURIComponent(token), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, quantity: Number(form.quantity) }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Unable to submit acknowledgement.');
      setSubmitted(true); setMessage(data.message);
    } catch (error) { setMessage(error.message); }
  }
  return <main className="auth-page"><section className="login-card public-receipt-card">
    <div className="eyebrow">ITREB PAKISTAN · ECED RESOURCE DISTRIBUTION</div><h1>REC Delivery Acknowledgement</h1>
    {loading ? <p>Loading receipt details…</p> : !receipt ? <p role="alert">{message}</p> : <>
      <dl className="public-receipt-details">{[['Receipt number',receipt.id],['Resource',receipt.resourceName],['Region',receipt.region],['Local Board',receipt.localBoard],['REC',receipt.recName],['Expected quantity dispatched',expected],['Receipt deadline',receipt.recReceiptDeadline || 'Not specified']].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {submitted ? <p role="status">Your acknowledgement has been recorded. Thank you.</p> : <form onSubmit={submit}>
        <label className="form-field">Acknowledgement<select required value={form.acknowledgement} onChange={e => setForm(v => ({ ...v, acknowledgement: e.target.value }))}><option value="">Select acknowledgement</option><option value="received-within-deadline">Received within deadline</option><option value="received-after-deadline">Received after deadline</option><option value="not-received">Not received</option></select></label>
        <label className="form-field">Date received / date checked<input type="date" required value={form.receivedDate} onChange={e => setForm(v => ({ ...v, receivedDate: e.target.value }))}/></label>
        <label className="form-field">Actual quantity received<input type="number" min="0" max={expected} step="1" required value={form.quantity} onChange={e => setForm(v => ({ ...v, quantity: e.target.value }))}/></label>
        {discrepancy && <p className="form-error">Quantity discrepancy: {expected - actual}. Please explain the difference below.</p>}
        <label className="form-field">Receiving / reporting person's full name<input required maxLength="100" value={form.receiverName} onChange={e => setForm(v => ({ ...v, receiverName: e.target.value }))}/></label>
        <label className="form-field">Designation<input required maxLength="100" value={form.designation} onChange={e => setForm(v => ({ ...v, designation: e.target.value }))}/></label>
        <label className="form-field">Receiver / reporting person's email<input type="email" required maxLength="254" value={form.receiverEmail} onChange={e => setForm(v => ({ ...v, receiverEmail: e.target.value }))} placeholder="name@example.com"/></label>
        {discrepancy && <label className="form-field">Reason for quantity difference<textarea required rows="3" maxLength="1000" value={form.shortageReason} onChange={e => setForm(v => ({ ...v, shortageReason: e.target.value }))} placeholder="Explain the shortage or non-receipt"/></label>}
        {message && <p role="alert">{message}</p>}
        <button className="add-resource-button" type="submit" disabled={!form.acknowledgement || form.quantity === '' || (discrepancy && form.shortageReason.trim().length < 5)}>Submit acknowledgement</button>
      </form>}
    </>}
  </section></main>;
}

export default function AuthGate() {
  const [user,setUser]=useState(null);
  const [checking,setChecking]=useState(true);
  useEffect(()=>{
    let active=true;
    fetch('/api/auth/me').then(async response=>{
      if(!response.ok)return null;
      const data=await response.json();return data.user||null;
    }).then(value=>{if(active)setUser(value);}).catch(()=>{}).finally(()=>{if(active)setChecking(false);});
    return ()=>{active=false;};
  },[]);
  async function logout(){
    await fetch('/api/auth/logout',{method:'POST'}).catch(()=>{});
    setUser(null);
  }
  if (window.location.pathname.startsWith('/acknowledge/')) return <PublicReceiptAcknowledgement />;
  if(checking)return <main className="auth-page"><p>Loading ECED Resource Hub…</p></main>;
  if(!user)return <LoginView onLogin={setUser}/>;
  return <App user={user} onLogout={logout}/>;
}
