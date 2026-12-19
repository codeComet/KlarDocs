import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CATEGORIES, normalize, dueDate, daysUntil, tone, countdown, icsText} from './lib.js';
import {deriveKeys, encrypt, decrypt, normalizeUser, randomKey} from './vault.js';
import './style.css';

// Fictional examples from five countries; `de` holds the title in the document's original language.
const samples = [
  {title: 'Residence permit renewal letter', de: 'Verlängerung Ihres Aufenthaltstitels', issuer: 'Landesamt für Einwanderung Berlin', country: 'Germany', category: 'Identity & Residence', expiry: '2027-04-14', deadline: '2027-03-15', action: 'Book an appointment and submit your renewal application by 15 March 2027.', required: ['Valid passport', 'Biometric photo', 'Proof of health insurance', 'Employment contract or proof of income', 'Address registration certificate']},
  {title: 'Health insurance renewal', de: 'Renouvellement de votre couverture santé', issuer: 'Assurance Maladie', country: 'France', category: 'Insurance', expiry: '2027-01-31', deadline: '2027-01-15', action: 'Send the signed renewal form with proof of residence by 15 January 2027 so your cover continues.', required: ['Signed renewal form', 'Proof of residence', 'Copy of passport or residence permit']},
  {title: 'Enrolment confirmation and tuition notice', de: 'Bewijs van inschrijving', issuer: 'Universiteit van Amsterdam', country: 'Netherlands', category: 'Education', deadline: '2027-02-05', action: 'Pay the tuition fee for the next semester by 5 February 2027.', required: ['Pay tuition fee before the deadline', 'Download your new enrolment certificate']},
  {title: 'Certificate of residence', de: '住民票の写し', issuer: 'Shibuya City Office', country: 'Japan', category: 'Housing', action: 'Report any move to the city office within 14 days.', required: ['Report any move within 14 days', 'Keep a copy for your bank, employer and immigration office']},
  {title: 'Income tax return reminder', de: 'Aviso: Declaración de la Renta 2026', issuer: 'Agencia Tributaria', country: 'Spain', category: 'Money', deadline: '2027-06-30', action: 'File your 2026 income tax return online by 30 June 2027.', required: ['Tax identification number (NIE)', 'Annual income certificate from your employer', 'Bank account details for a refund or payment']},
].map(s => normalize({...s, sample: true, summary: s.action}));

const fmt = x => (x ? new Date(x + 'T00:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '—');

const PROVIDERS = {
  openai: {name: 'OpenAI', url: 'https://platform.openai.com/api-keys', hint: 'Sign in at platform.openai.com, open “API keys” and choose “Create new secret key”. Keys start with sk-. Your OpenAI account needs billing set up.'},
  google: {name: 'Google Gemini', url: 'https://aistudio.google.com/apikey', hint: 'Sign in to Google AI Studio with your Google account and choose “Create API key”. Gemini has a free tier.'},
  anthropic: {name: 'Anthropic Claude', url: 'https://platform.claude.com/settings/keys', hint: 'Sign in to the Claude Console, open “API keys” and choose “Create key”. Keys start with sk-ant-. The account needs prepaid credit.'},
};

async function api(path, {method = 'GET', body} = {}) {
  const res = await fetch(path, {method, headers: body ? {'content-type': 'application/json'} : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(90000)})
    .catch(e => { throw new Error(e.name === 'TimeoutError' ? 'The request timed out. Try again.' : 'Could not reach KlarDocs. Check your connection.'); });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Try again.'), {status: res.status});
  return j;
}

function download(x, n) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([icsText(x, n)], {type: 'text/calendar'}));
  a.download = `${(x.title || 'reminder').replace(/[^\w-]+/g, '-').toLowerCase()}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function App({session, onSignOut}) {
  const [docs, setDocs] = useState([]);
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState({provider: 'openai', keys: {}});
  const [showSettings, setShowSettings] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [edit, setEdit] = useState(null);
  const [reminder, setReminder] = useState(null);
  const [preview, setPreview] = useState(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const call = (...args) => api(...args).catch(e => { if (e.status === 401) onSignOut(); throw e; });
  const apiKey = settings.keys?.[settings.provider];

  useEffect(() => {
    call('/api/docs').then(async ({docs: stored}) => {
      const list = [];
      let broken = 0;
      for (const [id, cipher] of Object.entries(stored)) {
        try {
          const value = await decrypt(session.key, cipher);
          if (id === 'settings') setSettings(value); else list.push(normalize({...value, id: Number(id)}));
        } catch { broken++; }
      }
      setDocs(list.sort((a, b) => a.id - b.id));
      if (broken) setMsg(`${broken} saved item${broken === 1 ? '' : 's'} could not be decrypted and ${broken === 1 ? 'was' : 'were'} skipped.`);
    }, e => setMsg(e.message)).finally(() => setReady(true));
  }, []);

  // Encrypts and uploads only the records that changed. Returns false on failure so callers keep the user's unsaved work.
  const commit = async next => {
    const prev = new Map(docs.map(d => [d.id, d]));
    const ids = new Set(next.map(d => d.id));
    try {
      for (const d of next) {
        if (prev.get(d.id) === d) continue;
        const {sourceImage, manual, ...meta} = d;
        const image = sourceImage && !prev.has(d.id) ? await encrypt(session.key, sourceImage) : undefined;
        await call('/api/docs', {method: 'PUT', body: {id: String(d.id), data: await encrypt(session.key, {...meta, hasImage: !!(sourceImage || d.hasImage)}), image}});
      }
      for (const d of docs) if (!ids.has(d.id)) await call(`/api/docs?id=${d.id}`, {method: 'DELETE'});
    } catch (e) {
      setMsg(`Could not save: ${e.message}`);
      return false;
    }
    setDocs(next);
    setMsg('');
    return true;
  };

  const saveSettings = async s => {
    await call('/api/docs', {method: 'PUT', body: {id: 'settings', data: await encrypt(session.key, s)}});
    setSettings(s);
    setShowSettings(false);
    setMsg('');
  };

  const openPreview = async x => {
    try {
      setPreview({...x, sourceImage: x.sourceImage || await decrypt(session.key, (await call(`/api/docs?id=${x.id}`)).image)});
    } catch (e) {
      setMsg(e.message);
    }
  };

  const save = async x => {
    const {manual, ...rec} = x;
    const record = {...rec, id: Date.now()};
    if (!await commit([...docs, record])) return;
    setEdit(null);
    if (dueDate(record)) setReminder(record);
  };

  const scan = async file => {
    if (!file) return;
    if (!apiKey) {
      setMsg('Add your AI provider API key in Settings to scan documents.');
      return setShowSettings(true);
    }
    setMsg('');
    setLoading(true);
    try {
      const {sourceImage, width, height} = await compressImage(file);
      const j = await call('/api/scan', {method: 'POST', body: {image: sourceImage, width, height, provider: settings.provider, apiKey}});
      setEdit(normalize({...j, sourceImage, confidence: Number.isFinite(j.confidence) ? j.confidence : 0}));
    } catch (e) {
      setMsg(e.message || 'Could not read document. Try again or add it manually.');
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
          <p>Official documents in any language, explained in plain English, with every deadline tracked.</p>
        </div>
        <UserMenu user={session.user} items={[['Settings', () => setShowSettings(true)], ['Feedback', () => setShowFeedback(true)], ['Sign out', onSignOut]]}/>
      </div>
    </header>

    <main className="wrap">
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
          <p className="muted">Take a photo or upload an image of a document in any language. We explain it and find the dates.</p>
          <label className="scan">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/></svg>
            Scan document
            <input className="sr-only" type="file" accept="image/*" capture="environment" onChange={e => { scan(e.target.files[0]); e.target.value = ''; }}/>
          </label>
          <div className="or" aria-hidden="true">or</div>
          <button className="link" onClick={() => setEdit(normalize({manual: true}))}>Enter details manually</button>
          {ready && !apiKey && <p className="help center">Scanning uses your own AI provider key. <button className="link inline" onClick={() => setShowSettings(true)}>Add it in Settings</button></p>}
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

        {!ready && <p className="empty" role="status">Loading your documents…</p>}
        {ready && !docs.length && <div className="empty">
          <h3>No documents yet</h3>
          <p>Scan a letter in any language, add one manually, or load five fictional samples from around the world to see how it works.</p>
          <button onClick={() => commit(samples.map((s, i) => ({...s, id: Date.now() + i})))}>Load all 5 samples</button>
        </div>}
        {docs.length > 0 && !shown.length && <p className="empty">No documents match your search.</p>}

        <div className="groups">
        {CATEGORIES.map(c => {
          const items = shown.filter(x => x.category === c);
          return items.length > 0 && <section key={c} className="group">
            <h3 className="group-title">{c}</h3>
            <div className="cards">
              {items.map(x => <DocCard key={x.id} x={x} onPreview={() => openPreview(x)} onDelete={() => confirm(`Delete “${x.title}”?`) && commit(docs.filter(y => y.id !== x.id))} onToggle={i => commit(docs.map(y => y.id !== x.id ? y : {...y, done: y.done?.includes(i) ? y.done.filter(j => j !== i) : [...(y.done || []), i]}))}/>)}
            </div>
          </section>;
        })}
        </div>
      </section>

      <section className="samples" aria-labelledby="samples-h">
        <div className="docs-head">
          <div>
            <h2 id="samples-h">Explore sample documents</h2>
            <p>Try the review and reminder flow with fictional paperwork from Germany, France, the Netherlands, Japan and Spain.</p>
          </div>
          <div className="row">
            <button className="secondary" onClick={() => commit([...docs.filter(x => !x.sample), ...samples.map((s, i) => ({...s, id: Date.now() + i}))])}>Load all 5 samples</button>
          </div>
        </div>
        <div className="sample-grid">
          {samples.map((s, i) => <button key={i} className="sample" onClick={() => setEdit({...s})}>
            <small>{s.country} · {s.category}</small><strong>{s.title}</strong><span>{s.de}</span>
          </button>)}
        </div>
      </section>
    </main>

    <footer className="wrap footer">Documents are encrypted in your browser before they are saved. <a href="/privacy.html">Privacy policy</a></footer>

    {loading && <div className="shade" role="status" aria-live="polite">
      <div className="modal loading"><span className="loader" aria-hidden="true"/><h2>Reading your document…</h2><p>Uploading securely, then checking dates and next steps.</p></div>
    </div>}

    {edit && <Review edit={edit} setEdit={setEdit} onSave={save} error={msg}/>}

    {preview && <Modal label="Source preview" onClose={() => setPreview(null)} wide>
      <div className="modal-head"><h2>{preview.title}</h2><button className="ghost" onClick={() => setPreview(null)}>Close</button></div>
      <EvidencePreview image={preview.sourceImage} boxes={preview.evidence_boxes}/>
    </Modal>}

    {showFeedback && <Feedback call={call} onClose={() => setShowFeedback(false)}/>}

    {showSettings && <Settings settings={settings} onSave={saveSettings} onClose={() => setShowSettings(false)} session={session} call={call} onSignOut={onSignOut}/>}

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
      {(x.sourceImage || x.hasImage) && <button className="secondary" onClick={onPreview}>Preview highlighted document</button>}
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
      {edit.sample && <div className="paper">SAMPLE · {edit.issuer}<h3>{edit.de}</h3>Alex Sample</div>}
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

// Native <details> gives keyboard and screen-reader support; we only add closing on outside click and after a choice.
function UserMenu({user, items}) {
  const ref = useRef(null);
  useEffect(() => {
    const close = e => { if (ref.current && !ref.current.contains(e.target)) ref.current.open = false; };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  return <details className="usermenu" ref={ref}>
    <summary aria-label={`Account menu for ${user}`}><span className="avatar" aria-hidden="true">{user[0].toUpperCase()}</span><span className="usermenu-name">{user}</span></summary>
    <div className="usermenu-list">
      {items.map(([label, run]) => <button key={label} className="ghost" onClick={() => { ref.current.open = false; run(); }}>{label}</button>)}
    </div>
  </details>;
}

function Settings({settings, onSave, onClose, session, call, onSignOut}) {
  const [draft, setDraft] = useState({provider: settings.provider || 'openai', keys: {...settings.keys}});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const p = PROVIDERS[draft.provider];
  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await onSave(draft); } catch (err) { setError(err.message); setBusy(false); }
  };
  return <Modal label="Settings" onClose={onClose}>
    <div className="modal-head"><h2>AI provider</h2><button className="ghost" onClick={onClose}>Close</button></div>
    <p className="muted">KlarDocs reads your documents with your own AI account, so you pay your provider directly for what you scan (usually a fraction of a cent per document).</p>
    {error && <p className="alert" role="alert">{error}</p>}
    <form className="form" onSubmit={submit}>
      <label>Provider
        <select value={draft.provider} onChange={e => setDraft({...draft, provider: e.target.value})}>
          {Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
        </select>
      </label>
      <label>{p.name} API key
        <input type="password" autoComplete="off" spellCheck="false" placeholder="Paste your key" required minLength={10} value={draft.keys[draft.provider] || ''} onChange={e => setDraft({...draft, keys: {...draft.keys, [draft.provider]: e.target.value.trim()}})}/>
        <small className="help">{p.hint} <a href={p.url} target="_blank" rel="noreferrer">Get a {p.name} key ↗</a></small>
      </label>
      <p className="help">Your key is encrypted in your browser before it is saved. It passes through KlarDocs only while a document is being read and is never logged.</p>
      <div className="modal-foot">
        <button type="button" className="ghost" onClick={onClose}>Cancel</button>
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
    <Account session={session} call={call} onSignOut={onSignOut}/>
  </Modal>;
}

function Feedback({call, onClose}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await call('/api/feedback', {method: 'POST', body: {message: new FormData(e.target).get('message')}});
      setSent(true);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };
  return <Modal label="Send feedback" onClose={onClose}>
    <div className="modal-head"><h2>Send feedback</h2><button className="ghost" onClick={onClose}>Close</button></div>
    {sent ? <>
      <p className="success" role="status">Thanks! Your feedback was sent. If you asked something, we’ll reply to your account email.</p>
      <div className="modal-foot"><button onClick={onClose}>Done</button></div>
    </> : <form className="form" onSubmit={submit}>
      <p className="muted">Found a bug, missing a feature, or something unclear? Tell us. We read every message.</p>
      {error && <p className="alert" role="alert">{error}</p>}
      <label>Your feedback<textarea name="message" rows="6" required minLength={5} maxLength={5000} autoFocus placeholder="What works, what doesn't, what you'd like to see…"/></label>
      <small className="help">We’ll see your username and account email so we can reply. Please don’t include personal document details.</small>
      <div className="modal-foot">
        <button type="button" className="ghost" onClick={onClose}>Cancel</button>
        <button disabled={busy}>{busy ? 'Sending…' : 'Send feedback'}</button>
      </div>
    </form>}
  </Modal>;
}

// Password change re-wraps the same data key, so documents stay readable.
function Account({session, call, onSignOut}) {
  const [open, setOpen] = useState(null); // 'password' | 'delete'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const toggle = m => { setOpen(open === m ? null : m); setError(''); setDone(''); };
  const run = fn => async e => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await fn(new FormData(e.target), e.target); } catch (err) { setError(err.message); }
    setBusy(false);
  };
  const changePassword = run(async (f, form) => {
    const next = f.get('next');
    if (next.length < 10) throw Error('Use at least 10 characters for your new password.');
    if (next !== f.get('confirm')) throw Error('The new passwords do not match.');
    const current = await deriveKeys(session.user, f.get('current'));
    const fresh = await deriveKeys(session.user, next);
    await call('/api/session', {method: 'POST', body: {mode: 'change', auth: current.auth, newAuth: fresh.auth, wrapped: await encrypt(fresh.key, session.key)}});
    form.reset();
    setOpen(null);
    setDone('Password changed. You were signed out on your other devices.');
  });
  const deleteAccount = run(async f => {
    const current = await deriveKeys(session.user, f.get('current'));
    await call('/api/session', {method: 'POST', body: {mode: 'delete', auth: current.auth}});
    onSignOut();
  });
  return <section className="account" aria-labelledby="account-h">
    <h3 id="account-h">Account · {session.user}</h3>
    {done && <p className="success" role="status">{done}</p>}
    <div className="row">
      <button type="button" className="secondary" aria-expanded={open === 'password'} onClick={() => toggle('password')}>Change password</button>
      <button type="button" className="ghost danger" aria-expanded={open === 'delete'} onClick={() => toggle('delete')}>Delete account</button>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {open === 'password' && <form className="form" onSubmit={changePassword}>
      <label>Current password<input name="current" type="password" autoComplete="current-password" required/></label>
      <label>New password<input name="next" type="password" autoComplete="new-password" required minLength={10}/><small className="help">At least 10 characters.</small></label>
      <label>Confirm new password<input name="confirm" type="password" autoComplete="new-password" required/></label>
      <button disabled={busy}>{busy ? 'Changing…' : 'Change password'}</button>
    </form>}
    {open === 'delete' && <form className="form danger-zone" onSubmit={deleteAccount}>
      <p><strong>This permanently deletes your account, every saved document and image, and your saved API key.</strong> It cannot be undone.</p>
      <label>Current password<input name="current" type="password" autoComplete="current-password" required/></label>
      <label className="check"><input type="checkbox" required/> <span>Yes, delete my account and all my documents.</span></label>
      <button className="delete" disabled={busy}>{busy ? 'Deleting…' : 'Delete my account'}</button>
    </form>}
  </section>;
}

// undefined = still checking, null = signed out. The encryption key stays in this browser until sign-out so a reload doesn't ask for the password.
function Root() {
  const [session, setSession] = useState();
  // Email links land on /?verify=… or /?reset=…; read them once and clean the address bar.
  const [link, setLink] = useState(() => {
    const p = new URLSearchParams(location.search);
    const found = p.get('verify') ? {verify: p.get('verify')} : p.get('reset') ? {reset: p.get('reset')} : null;
    if (found) history.replaceState(null, '', '/');
    return found;
  });
  useEffect(() => {
    let saved = null;
    try { saved = JSON.parse(localStorage.kd_key || 'null'); } catch {}
    fetch('/api/session').then(r => r.json()).then(j => setSession(j.user && saved?.user === j.user && saved.key ? saved : null), () => setSession(null));
  }, []);
  const signOut = () => {
    localStorage.removeItem('kd_key');
    fetch('/api/session', {method: 'DELETE'}).catch(() => {});
    setSession(null);
  };
  const signIn = s => {
    setLink(null);
    localStorage.kd_key = JSON.stringify(s);
    setSession(s);
  };
  if (session === undefined) return null;
  return session && !link ? <App key={session.user} session={session} onSignOut={signOut}/> : <Login link={link} onLogin={signIn}/>;
}

async function signupFlow(user, email, pass) {
  const pw = await deriveKeys(user, pass);
  const key = randomKey();
  return api('/api/session', {method: 'POST', body: {mode: 'signup', user, email, auth: pw.auth, wrapped: await encrypt(pw.key, key), escrow: key}});
}

async function loginFlow(user, pass) {
  const pw = await deriveKeys(user, pass);
  const {wrapped} = await api('/api/session', {method: 'POST', body: {mode: 'login', user, auth: pw.auth}});
  return {key: await decrypt(pw.key, wrapped)};
}

// The server hands back the escrowed data key for a valid reset link; the browser re-wraps it under the new password.
async function resetFlow(token, pass) {
  const {user, key} = await api('/api/session', {method: 'POST', body: {mode: 'reset-key', token}});
  const pw = await deriveKeys(user, pass);
  await api('/api/session', {method: 'POST', body: {mode: 'reset', token, auth: pw.auth, wrapped: await encrypt(pw.key, key)}});
  return {user, key};
}

function Login({link, onLogin}) {
  const [mode, setMode] = useState(link?.reset ? 'reset' : 'login'); // login | signup | forgot | reset
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const go = m => { setMode(m); setError(''); setNotice(''); };
  const newPassword = mode === 'signup' || mode === 'reset';

  useEffect(() => {
    if (!link?.verify) return;
    setBusy(true);
    api('/api/session', {method: 'POST', body: {mode: 'verify', token: link.verify}})
      .then(() => setNotice('Email confirmed. You can sign in now.'), e => setError(e.message))
      .finally(() => setBusy(false));
  }, []);

  const submit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const user = normalizeUser(f.get('user'));
    const pass = f.get('pass');
    if (newPassword && pass.length < 10) return setError('Use at least 10 characters for your password.');
    if (newPassword && pass !== f.get('confirm')) return setError('The passwords do not match.');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'signup') {
        const {email} = await signupFlow(user, f.get('email'), pass);
        e.target.reset();
        setMode('login');
        setNotice(`Almost done: we sent a confirmation link to ${email}. Open it, then sign in. (Check your spam folder too.)`);
      } else if (mode === 'forgot') {
        await api('/api/session', {method: 'POST', body: {mode: 'forgot', email: f.get('email')}});
        setNotice('If an account uses that email, a reset link is on its way. It works for 1 hour.');
      } else if (mode === 'reset') {
        onLogin(await resetFlow(link.reset, pass));
      } else {
        onLogin({user, ...await loginFlow(user, pass)});
      }
    } catch (err) {
      setError(err.name === 'OperationError' ? 'Could not unlock your account. Try again or reset your password.' : err.message);
    }
    setBusy(false);
  };

  const title = {forgot: 'Reset your password', reset: 'Choose a new password'}[mode];
  return <main className="login">
    <form className="modal form" onSubmit={submit} key={mode}>
      <h1><span className="logo" aria-hidden="true">K</span>KlarDocs</h1>
      <p className="muted">Official documents in any language, explained in plain English, with every deadline tracked.</p>
      {title ? <div>
        <h2>{title}</h2>
        <p className="muted">{mode === 'forgot' ? 'Enter the email you signed up with and we’ll send you a reset link.' : 'Your documents stay exactly as they are.'}</p>
      </div> : <div className="chips" role="group" aria-label="Account">
        <button type="button" className="chip" aria-pressed={mode === 'login'} onClick={() => go('login')}>Sign in</button>
        <button type="button" className="chip" aria-pressed={mode === 'signup'} onClick={() => go('signup')}>Create account</button>
      </div>}
      {notice && <p className="success" role="status">{notice}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {(mode === 'login' || mode === 'signup') && <label>Username<input name="user" autoComplete="username" required pattern="[A-Za-z0-9._\-]{3,32}" title="3–32 letters, numbers, dots, dashes or underscores" autoFocus/></label>}
      {(mode === 'signup' || mode === 'forgot') && <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} autoFocus={mode === 'forgot'}/>
        {mode === 'signup' && <small className="help">For confirming your account and resetting your password. One account per email.</small>}
      </label>}
      {mode !== 'forgot' && <label>{mode === 'reset' ? 'New password' : 'Password'}<input name="pass" type="password" autoComplete={newPassword ? 'new-password' : 'current-password'} required minLength={newPassword ? 10 : undefined} autoFocus={mode === 'reset'}/>
        {newPassword && <small className="help">At least 10 characters.</small>}
      </label>}
      {newPassword && <label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required/></label>}
      {mode === 'signup' && <label className="check"><input type="checkbox" required/> <span>I have read the <a href="/privacy.html" target="_blank">privacy policy</a>.</span></label>}
      <button disabled={busy}>{busy ? 'Please wait…' : {login: 'Sign in', signup: 'Create account', forgot: 'Send reset link', reset: 'Save new password'}[mode]}</button>
      {mode === 'login' && <button type="button" className="link" onClick={() => go('forgot')}>Forgot password?</button>}
      {(mode === 'forgot' || mode === 'reset') && <button type="button" className="link" onClick={() => go('login')}>Back to sign in</button>}
      <p className="help center">Documents are encrypted in your browser before they are stored. <a href="/privacy.html">Privacy policy</a></p>
    </form>
  </main>;
}

createRoot(document.getElementById('root')).render(<Root/>);
