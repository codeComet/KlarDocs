import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CATEGORIES, normalize, dueDate, daysUntil, tone, countdown, icsText} from './lib.js';
import './style.css';

const samples = [
  {title: 'Residence permit renewal letter', de: 'Verlängerung Ihres Aufenthaltstitels', issuer: 'Magistrat Linz', category: 'Identity & Residence', expiry: '2027-04-14', deadline: '2027-03-15', action: 'Submit your residence permit renewal application by 15 March 2027.', required: ['Valid passport', 'Current JKU enrolment confirmation', 'Health insurance proof', 'Meldezettel (max 3 months old)', 'Proof of sufficient funds']},
  {title: 'Insurance confirmation', de: 'Versicherungsbestätigung', issuer: 'Österreichische Gesundheitskasse (ÖGK)', category: 'Insurance', expiry: '2027-01-31', deadline: '2027-01-15', action: 'Renew your student health insurance by 15 January 2027 with a current enrolment confirmation.', required: ['Current enrolment confirmation', 'Passport / residence permit', 'Renew before cover ends']},
  {title: 'JKU enrolment confirmation', de: 'Studienbestätigung', issuer: 'Johannes Kepler Universität Linz', category: 'University', deadline: '2027-02-05', action: 'Pay the SS 2027 student contribution by 5 February 2027.', required: ['Pay student contribution before deadline', 'Download new enrolment confirmation']},
  {title: 'Meldezettel', de: 'Meldezettel / Meldebestätigung', issuer: 'Meldeamt Linz', category: 'Housing', action: 'Report any move within 3 days.', required: ['Report any move within 3 days', 'Keep a copy for bank, university, authorities']},
  {title: 'Rental contract', de: 'Wohnbestätigung / Mietvertrag', issuer: 'Studentenwohnheim Muster', category: 'Housing', expiry: '2027-08-31', deadline: '2027-05-31', action: 'Tell the dorm by 31 May 2027 whether you renew or cancel.', required: ['Decide renew/cancel before notice deadline', 'Check deposit return', 'Book move-out inspection']},
].map(s => normalize({...s, sample: true, summary: s.action}));

const fmt = x => (x ? new Date(x + 'T00:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '—');

function loadDocs() {
  try { return JSON.parse(localStorage.docs || '[]').map(normalize); } catch { return []; }
}

function download(x, n) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([icsText(x, n)], {type: 'text/calendar'}));
  a.download = `${(x.title || 'reminder').replace(/[^\w-]+/g, '-').toLowerCase()}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function App({onSignOut}) {
  const [docs, setDocs] = useState(loadDocs);
  const [edit, setEdit] = useState(null);
  const [reminder, setReminder] = useState(null);
  const [preview, setPreview] = useState(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);

  // Returns false when browser storage is full, so callers keep the user's unsaved work.
  const commit = next => {
    try {
      if (next.length) localStorage.docs = JSON.stringify(next); else localStorage.removeItem('docs');
    } catch {
      setMsg('Browser storage is full. Delete a scanned document (they include images) and try again.');
      return false;
    }
    setDocs(next);
    setMsg('');
    return true;
  };

  const save = x => {
    const {manual, ...rec} = x;
    const record = {...rec, id: Date.now()};
    if (!commit([...docs, record])) return;
    setEdit(null);
    if (dueDate(record)) setReminder(record);
  };

  const scan = async file => {
    if (!file) return;
    setMsg('');
    setLoading(true);
    try {
      const {sourceImage, width, height} = await compressImage(file);
      const res = await fetch('/api/scan', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({image: sourceImage, width, height}), signal: AbortSignal.timeout(35000)});
      if (res.status === 401) return onSignOut();
      const j = await res.json().catch(() => ({error: 'The scan service returned an unreadable response.'}));
      if (!res.ok) throw Error(j.error);
      setEdit(normalize({...j, sourceImage, confidence: Number.isFinite(j.confidence) ? j.confidence : 0}));
    } catch (e) {
      setMsg(e.name === 'TimeoutError' ? 'Document reading timed out. Try again or use a sample document.' : e.message || 'Could not read document. Try a sample or add it manually.');
    } finally {
      setLoading(false);
    }
  };

  const dated = docs.filter(dueDate).sort((a, b) => dueDate(a).localeCompare(dueDate(b)));
  const next = dated[0];
  const urgent = dated.filter(x => daysUntil(dueDate(x)) <= 14).length;
  const term = q.trim().toLowerCase();
  const shown = docs.filter(x => (cat === 'All' || x.category === cat) && (!term || [x.title, x.de, x.issuer, x.action, ...x.required].join(' ').toLowerCase().includes(term)));

  return <>
    <header className="masthead">
      <div className="wrap masthead-inner">
        <div>
          <h1><span className="logo" aria-hidden="true">K</span>KlarDocs</h1>
          <p>Your Austrian paperwork, deadlines and next steps — in English.</p>
        </div>
        <div className="row masthead-actions">
          <span className="pill">Demo mode</span>
          <button className="signout" onClick={() => fetch('/api/session', {method: 'DELETE'}).finally(onSignOut)}>Sign out</button>
        </div>
      </div>
    </header>

    <main className="wrap">
      <p className="notice">Demo mode: sample documents only. Do not upload a real passport or residence permit.</p>
      {msg && <p className="alert" role="alert">{msg}</p>}

      <div className="hero">
        <section className="overview" aria-labelledby="next-up">
          <div className="overview-top">
            <div>
              <h2 id="next-up">Next up</h2>
              <p>{dated.length ? 'Dates that need your attention' : 'No dated deadlines yet'}</p>
            </div>
            <dl className="stats">
              <div><dt>Documents</dt><dd>{docs.length}</dd></div>
              <div><dt>Due ≤ 14 days</dt><dd className={urgent ? 'hot' : ''}>{urgent}</dd></div>
            </dl>
          </div>
          {next ? <>
            <div className="next-card">
              <span>{next.deadline ? 'Action deadline' : 'Expiry date'} · coming up first</span>
              <strong>{fmt(dueDate(next))}</strong>
              <p>{next.title}</p>
              <Badge date={dueDate(next)}/>
            </div>
            <ol className="deadline-list">
              {dated.slice(1, 4).map(x => <li key={x.id}>
                <span className={'dot ' + tone(daysUntil(dueDate(x)))} aria-hidden="true"/>
                <div><strong>{x.title}</strong><small>{x.deadline ? 'Action deadline' : 'Expiry date'}</small></div>
                <time dateTime={dueDate(x)}>{fmt(dueDate(x))}</time>
                <Badge date={dueDate(x)}/>
              </li>)}
            </ol>
          </> : <p className="empty-dates">When a document has a dated action or expiry, it will appear here.</p>}
        </section>

        <section className="actions" aria-label="Add a document">
          <h2>Add a document</h2>
          <p className="muted">Take a photo or upload an image. We translate it and find the dates.</p>
          <label className="scan">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/></svg>
            Scan document
            <input className="sr-only" type="file" accept="image/*" capture="environment" onChange={e => { scan(e.target.files[0]); e.target.value = ''; }}/>
          </label>
          <div className="or" aria-hidden="true">or</div>
          <button className="link" onClick={() => setEdit(normalize({manual: true}))}>Enter details manually</button>
        </section>
      </div>

      <section className="docs" aria-labelledby="docs-h">
        <div className="docs-head">
          <h2 id="docs-h">Your documents</h2>
          {docs.length > 0 && <label className="search"><span className="sr-only">Search documents</span><input type="search" placeholder="Search documents…" value={q} onChange={e => setQ(e.target.value)}/></label>}
        </div>
        {docs.length > 0 && <div className="chips" role="group" aria-label="Filter by category">
          {['All', ...CATEGORIES].map(c => {
            const n = c === 'All' ? docs.length : docs.filter(x => x.category === c).length;
            return (c === 'All' || n > 0) && <button key={c} className="chip" aria-pressed={cat === c} onClick={() => setCat(c)}>{c} <span>{n}</span></button>;
          })}
        </div>}

        {!docs.length && <div className="empty">
          <h3>No documents yet</h3>
          <p>Scan a letter, add one manually, or load the five fictional Linz samples to see how it works.</p>
          <button onClick={() => commit(samples.map((s, i) => ({...s, id: Date.now() + i})))}>Load all 5 samples</button>
        </div>}
        {docs.length > 0 && !shown.length && <p className="empty">No documents match your search.</p>}

        <div className="groups">
        {CATEGORIES.map(c => {
          const items = shown.filter(x => x.category === c);
          return items.length > 0 && <section key={c} className="group">
            <h3 className="group-title">{c}</h3>
            <div className="cards">
              {items.map(x => <DocCard key={x.id} x={x} onPreview={() => setPreview(x)} onDelete={() => confirm(`Delete “${x.title}”?`) && commit(docs.filter(y => y.id !== x.id))} onToggle={i => commit(docs.map(y => y.id !== x.id ? y : {...y, done: y.done?.includes(i) ? y.done.filter(j => j !== i) : [...(y.done || []), i]}))}/>)}
            </div>
          </section>;
        })}
        </div>
      </section>

      <section className="samples" aria-labelledby="samples-h">
        <div className="docs-head">
          <div>
            <h2 id="samples-h">Explore sample documents</h2>
            <p>Practice the review and reminder flow with fictional Linz paperwork.</p>
          </div>
          <div className="row">
            <button className="secondary" onClick={() => commit([...docs.filter(x => !x.sample), ...samples.map((s, i) => ({...s, id: Date.now() + i}))])}>Load all 5 samples</button>
            <button className="ghost" onClick={() => confirm('Remove all saved documents from this browser?') && commit([])}>Reset demo</button>
          </div>
        </div>
        <div className="sample-grid">
          {samples.map((s, i) => <button key={i} className="sample" onClick={() => setEdit({...s})}>
            <small>{s.category}</small><strong>{s.title}</strong><span>{s.de}</span>
          </button>)}
        </div>
      </section>
    </main>

    {loading && <div className="shade" role="status" aria-live="polite">
      <div className="modal loading"><span className="loader" aria-hidden="true"/><h2>Reading your document…</h2><p>Uploading securely, then checking dates and next steps.</p></div>
    </div>}

    {edit && <Review edit={edit} setEdit={setEdit} onSave={save} error={msg}/>}

    {preview && <Modal label="Source preview" onClose={() => setPreview(null)} wide>
      <div className="modal-head"><h2>{preview.title}</h2><button className="ghost" onClick={() => setPreview(null)}>Close</button></div>
      <EvidencePreview image={preview.sourceImage} boxes={preview.evidence_boxes}/>
    </Modal>}

    {reminder && <Modal label="Calendar reminder" onClose={() => setReminder(null)}>
      <h2>Add a reminder?</h2>
      <p className="muted">{reminder.deadline ? 'Action deadline' : 'Expiry date'} found: <strong>{fmt(dueDate(reminder))}</strong>. Download a calendar file with an alert.</p>
      <div className="stack">
        {[7, 1, 0].map(n => <button key={n} className={n === 7 ? '' : 'secondary'} onClick={() => { download(reminder, n); setReminder(null); }}>Remind me {n ? `${n} day${n === 1 ? '' : 's'} before` : 'on the day'}</button>)}
        <button className="ghost" onClick={() => setReminder(null)}>No thanks</button>
      </div>
    </Modal>}
  </>;
}

function DocCard({x, onPreview, onDelete, onToggle}) {
  const n = daysUntil(dueDate(x));
  const done = x.required.filter((_, i) => x.done?.includes(i)).length;
  const pct = x.required.length ? Math.round(done / x.required.length * 100) : 0;
  return <article className={'card ' + tone(n)}>
    <div className="card-top">
      <div><h4>{x.title}</h4><small>{[x.de, x.issuer].filter(Boolean).join(' · ')}</small></div>
      <Badge date={dueDate(x)}/>
    </div>
    {dueDate(x) ? <dl className="dates">
      {x.deadline && <div><dt>Action deadline</dt><dd>{fmt(x.deadline)}</dd></div>}
      {x.expiry && <div><dt>Valid through</dt><dd>{fmt(x.expiry)}</dd></div>}
    </dl> : <p className="no-date">No dates on this document</p>}
    {x.action && <p className="action">{x.action}</p>}
    {x.required.length > 0 && <details>
      <summary>What to prepare <span className="progress-count">{done}/{x.required.length}</span>
        <span className={'progress' + (pct === 100 ? ' complete' : '')} role="progressbar" aria-label="Preparation progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}><span style={{width: pct + '%'}}/></span>
      </summary>
      <ul className="checklist">{x.required.map((t, i) => <li key={i}><label><input type="checkbox" checked={!!x.done?.includes(i)} onChange={() => onToggle(i)}/> <span>{t}</span></label></li>)}</ul>
    </details>}
    <div className="card-actions">
      {x.sourceImage && <button className="secondary" onClick={onPreview}>Preview highlighted document</button>}
      {dueDate(x) && <button className="secondary" onClick={() => download(x, 7)}>Add to calendar (.ics)</button>}
      <button className="ghost danger" onClick={onDelete}>Delete</button>
    </div>
  </article>;
}

function Review({edit, setEdit, onSave, error}) {
  const set = k => e => setEdit({...edit, [k]: e.target.value});
  // Decided once when the review opens, so clearing a field while typing doesn't make it vanish.
  const [show, setShow] = useState(() => ({expiry: !!(edit.manual || edit.expiry), deadline: !!edit.deadline}));
  const missing = [!show.expiry && 'expiry date', !show.deadline && 'action deadline'].filter(Boolean);
  return <Modal label="Review document" onClose={() => setEdit(null)} wide={!!edit.sourceImage}>
    <div className="modal-head">
      <div><span className="eyebrow">{edit.sample ? 'Sample result' : edit.manual ? 'Manual entry' : 'Scan result — please check'}</span><h2>{edit.title || 'Review document'}</h2></div>
    </div>
    {edit.summary && <p className="muted">{edit.summary}</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    <div className={edit.sourceImage ? 'review-grid' : ''}>
      {edit.sample && <div className="paper">SAMPLE · {edit.issuer}<h3>{edit.de}</h3>Max Mustermann</div>}
      {edit.sourceImage && <EvidencePreview image={edit.sourceImage} boxes={edit.evidence_boxes}/>}
      <div className="form">
        <label>Title<input value={edit.title} onChange={set('title')}/></label>
        <label>Category<select value={edit.category} onChange={set('category')}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
        {!edit.manual && missing.length > 0 && <p className="no-date">{missing.length === 2 ? 'No dates were found on this document.' : `No ${missing[0]} was found on this document.`}</p>}
        {show.expiry && <label>Expiry date — valid through<input type="date" value={edit.expiry} onChange={set('expiry')}/><small className="help">Last day this document or coverage remains valid. Leave blank if no expiry is stated.</small></label>}
        {show.deadline && <label>Action deadline<input type="date" value={edit.deadline} onChange={set('deadline')}/></label>}
        {missing.length > 0 && <div className="row">
          {!show.expiry && <button className="ghost add-date" onClick={() => setShow({...show, expiry: true})}>+ Add an expiry date</button>}
          {!show.deadline && <button className="ghost add-date" onClick={() => setShow({...show, deadline: true})}>+ Add an action deadline</button>}
        </div>}
        <label>Action<textarea rows="3" value={edit.action} onChange={set('action')}/></label>
        {edit.required.length > 0 && <section className="requirements">
          <h3>What to prepare</h3>
          <ul>{edit.required.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </section>}
      </div>
    </div>
    <div className="modal-foot">
      <button className="ghost" onClick={() => setEdit(null)}>Cancel</button>
      <button disabled={!edit.title.trim()} onClick={() => onSave(edit)}>Save document</button>
    </div>
  </Modal>;
}

function Modal({label, onClose, wide, children}) {
  const ref = useRef();
  useEffect(() => {
    ref.current?.focus();
    const key = e => e.key === 'Escape' && onClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  return <div className="shade" onClick={onClose}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} className={'modal' + (wide ? ' wide' : '')} onClick={e => e.stopPropagation()}>{children}</div>
  </div>;
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image file.'));
      img.onload = () => {
        const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve({sourceImage: canvas.toDataURL('image/jpeg', 0.72), width: canvas.width, height: canvas.height});
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const FIELD_LABELS = {expiry_date: 'Expiry date', action_deadline: 'Action deadline', title: 'Title', issuer: 'Issuer', required_documents: 'What to prepare'};

// Colour-coded boxes with a legend: labels drawn on the image covered the very text they point at.
function EvidencePreview({image, boxes = []}) {
  const fields = Object.keys(FIELD_LABELS).filter(f => boxes.some(b => b.field === f));
  return <figure className="evidence">
    <div className="evidence-preview"><div className="evidence-stage">
      <img src={image} alt="Scanned document source"/>
      {boxes.map((b, i) => <div key={i} className={'evidence-box f-' + b.field} title={FIELD_LABELS[b.field] || b.label} style={{left: `${b.x / 10}%`, top: `${b.y / 10}%`, width: `${b.width / 10}%`, height: `${b.height / 10}%`}}/>)}
    </div></div>
    {fields.length > 0 && <figcaption className="legend">{fields.map(f => <span key={f}><i className={'f-' + f} aria-hidden="true"/>{FIELD_LABELS[f]}</span>)}</figcaption>}
  </figure>;
}

function Badge({date}) {
  const n = daysUntil(date);
  return <b className={'badge ' + tone(n)}>{countdown(n)}</b>;
}

// undefined = still checking the session cookie, null = signed out.
function Root() {
  const [user, setUser] = useState();
  useEffect(() => {
    fetch('/api/session').then(r => r.json()).then(j => setUser(j.user || null), () => setUser(null));
  }, []);
  if (user === undefined) return null;
  return user ? <App onSignOut={() => setUser(null)}/> : <Login onLogin={setUser}/>;
}

function Login({onLogin}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/session', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({user: f.get('user'), pass: f.get('pass')})});
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw Error(j.error || 'Could not sign in. Try again.');
      onLogin(j.user);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return <main className="login">
    <form className="modal form" onSubmit={submit}>
      <h1><span className="logo" aria-hidden="true">K</span>KlarDocs</h1>
      <p className="muted">Your Austrian paperwork, deadlines and next steps — in English. Sign in to continue.</p>
      {error && <p className="alert" role="alert">{error}</p>}
      <label>Username<input name="user" autoComplete="username" required autoFocus/></label>
      <label>Password<input name="pass" type="password" autoComplete="current-password" required/></label>
      <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  </main>;
}

createRoot(document.getElementById('root')).render(<Root/>);
