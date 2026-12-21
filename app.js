import { firebaseConfig } from './config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const CLOUD = Boolean(firebaseConfig.apiKey);
const SECTIONS = ['messages', 'itinerary', 'todos', 'stays', 'ideas', 'members'];

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
const rid = (n = 12) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');

const state = { trip: null, tab: 'home', seenMsgs: null };
SECTIONS.forEach((s) => (state[s] = []));
let store = null;
let me = localStorage.getItem('trip-me') || '';

/* ---------- feedback ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3500);
}
function fail(err) {
  console.error(err);
  const code = err?.code || '';
  toast(code === 'permission-denied' ? 'The database refused that. Check the Firestore rules.' : `Something went wrong: ${err?.message || err}`);
}
const run = (p) => Promise.resolve(p).catch(fail);

/* ---------- storage: this browser only (demo mode) ---------- */
function localStore(code) {
  const key = (k) => `trip:${code}:${k}`;
  const subs = {};
  const read = (k) => JSON.parse(localStorage.getItem(key(k)) || 'null') ?? (k === 'trip' ? null : []);
  const emit = (k) => (subs[k] || []).forEach((f) => f(read(k)));
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel(`trip-${code}`) : null;
  if (bc) bc.onmessage = (e) => emit(e.data);
  const write = (k, v) => { localStorage.setItem(key(k), JSON.stringify(v)); emit(k); bc?.postMessage(k); };
  const sub = (k, cb) => { (subs[k] ||= []).push(cb); cb(read(k)); };
  let uid = localStorage.getItem('trip-uid');
  if (!uid) localStorage.setItem('trip-uid', (uid = rid(16)));
  return {
    uid,
    async tripExists() { return read('trip') !== null; },
    watchTrip: (cb) => sub('trip', cb),
    async saveTrip(p) { write('trip', { ...(read('trip') || {}), ...p }); },
    watch: sub,
    async add(c, d) { write(c, [...read(c), { ...d, id: rid(), createdAt: Date.now() }]); },
    async set(c, id, d) {
      const rows = read(c);
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) rows.push({ ...d, id, createdAt: Date.now() }); else rows[i] = { ...rows[i], ...d };
      write(c, rows);
    },
    async update(c, id, p) { write(c, read(c).map((r) => (r.id === id ? { ...r, ...p } : r))); },
    async remove(c, id) { write(c, read(c).filter((r) => r.id !== id)); },
    async toggleVote(id, on) {
      write('ideas', read('ideas').map((r) => {
        if (r.id !== id) return r;
        const v = (r.votes || []).filter((u) => u !== uid);
        return { ...r, votes: on ? [...v, uid] : v };
      }));
    },
  };
}

/* ---------- storage: shared (Firebase) ---------- */
async function cloudStore(code) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${FB}firebase-app.js`), import(`${FB}firebase-auth.js`), import(`${FB}firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const { user } = await A.signInAnonymously(A.getAuth(app));
  const db = F.getFirestore(app);
  const tripRef = F.doc(db, 'trips', code);
  const col = (c) => F.collection(tripRef, c);
  return {
    uid: user.uid,
    async tripExists() { return (await F.getDoc(tripRef)).exists(); },
    watchTrip(cb) { F.onSnapshot(tripRef, (s) => cb(s.exists() ? s.data() : null), fail); },
    saveTrip: (p) => F.setDoc(tripRef, p, { merge: true }),
    watch(c, cb) {
      const q = c === 'messages'
        ? F.query(col(c), F.orderBy('createdAt'), F.limitToLast(300))
        : F.query(col(c), F.orderBy('createdAt'));
      F.onSnapshot(q, (s) => cb(s.docs.map((d) => ({ ...d.data(), id: d.id }))), fail);
    },
    add: (c, d) => F.addDoc(col(c), { ...d, createdAt: Date.now() }),
    async set(c, id, d) {
      const ref = F.doc(col(c), id);
      const extra = (await F.getDoc(ref)).exists() ? {} : { createdAt: Date.now() };
      return F.setDoc(ref, { ...d, ...extra }, { merge: true });
    },
    update: (c, id, p) => F.updateDoc(F.doc(col(c), id), p),
    remove: (c, id) => F.deleteDoc(F.doc(col(c), id)),
    toggleVote: (id, on) => F.updateDoc(F.doc(col('ideas'), id), { votes: on ? F.arrayUnion(user.uid) : F.arrayRemove(user.uid) }),
  };
}

/* ---------- dates ---------- */
const day = (d) => new Date(`${d}T00:00`);
const fmtDay = (d, opts = { weekday: 'long', month: 'long', day: 'numeric' }) => (d ? day(d).toLocaleDateString(undefined, opts) : '');
const fmtRange = (a, b) => {
  const o = { month: 'short', day: 'numeric', year: 'numeric' };
  if (a && b) return `${fmtDay(a, { month: 'short', day: 'numeric' })} – ${fmtDay(b, o)}`;
  return fmtDay(a || b, o);
};
const fmtTime = (t) => (t ? new Date(`2000-01-01T${t}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
const today = () => { const n = new Date(); n.setHours(0, 0, 0, 0); return n; };
function countdown(trip) {
  if (!trip.startDate) return 'Dates not set yet';
  const days = Math.round((day(trip.startDate) - today()) / 864e5);
  if (days > 1) return `${days} days to go`;
  if (days === 1) return 'Tomorrow!';
  if (days === 0) return 'It starts today!';
  if (trip.endDate && day(trip.endDate) >= today()) return 'Happening now';
  return 'Trip complete';
}

/* ---------- rendering ---------- */
const empty = (t) => `<div class="empty">${esc(t)}</div>`;
const itemActions = (c, id) => `<div class="actions">
  <button class="icon" data-action="edit" data-c="${c}" data-id="${esc(id)}">Edit</button>
  <button class="icon" data-action="delete" data-c="${c}" data-id="${esc(id)}">Delete</button></div>`;
const link = (u, label) => (safeUrl(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : '');
const byWhen = (a, b) => `${a.date || '9999'}${a.time || '99'}`.localeCompare(`${b.date || '9999'}${b.time || '99'}`);
const sortedIdeas = () => [...state.ideas].sort((a, b) => (b.votes?.length || 0) - (a.votes?.length || 0) || a.createdAt - b.createdAt);

function renderHeader() {
  const t = state.trip || {};
  $('#hd-name').textContent = t.name || 'Trip';
  $('#hd-dates').textContent = [t.destination, fmtRange(t.startDate, t.endDate)].filter(Boolean).join(' · ');
  document.title = t.name ? `${t.name} · Trip Planner` : 'Trip Planner';
}

function renderHome() {
  const t = state.trip || {};
  const iso = new Date(today().getTime() - today().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const next = [...state.itinerary].filter((i) => !i.date || i.date >= iso).sort(byWhen).slice(0, 3);
  const open = state.todos.filter((x) => !x.done);
  const top = sortedIdeas()[0];
  const stay = state.stays[0];
  $('#tab-home').innerHTML = `
    <div class="hero">
      <p class="eyebrow">${esc(fmtRange(t.startDate, t.endDate) || 'Dates to be decided')}</p>
      <h2>${esc(t.destination || 'Destination to be decided')}</h2>
      <p class="count">${esc(countdown(t))}</p>
      <button class="btn small" data-action="edit-trip">Edit trip details</button>
    </div>
    <div class="grid">
      <div class="card"><h3>Coming up</h3>${next.length ? next.map((i) => `<p><strong>${esc(i.title)}</strong><br><span class="meta">${esc([fmtDay(i.date, { weekday: 'short', month: 'short', day: 'numeric' }), fmtTime(i.time)].filter(Boolean).join(' · '))}</span></p>`).join('') : '<p class="muted">Nothing planned yet.</p>'}</div>
      <div class="card"><h3>To-dos</h3><p>${open.length} open, ${state.todos.length - open.length} done</p>${open.slice(0, 3).map((x) => `<p class="meta">• ${esc(x.text)}</p>`).join('')}</div>
      <div class="card"><h3>Stay</h3>${stay ? `<p><strong>${esc(stay.name)}</strong></p><p class="meta">${esc(fmtRange(stay.checkIn, stay.checkOut))}</p>` : '<p class="muted">Not added yet.</p>'}</div>
      <div class="card"><h3>Top idea</h3>${top ? `<p><strong>${esc(top.title)}</strong></p><p class="meta">${top.votes?.length || 0} vote${(top.votes?.length || 0) === 1 ? '' : 's'}</p>` : '<p class="muted">No ideas yet.</p>'}</div>
    </div>
    <div class="card" style="margin-top:.75rem"><h3>Who's in</h3>
      <div class="chips">${state.members.map((m) => `<span class="chip">${esc(m.name)}${m.id === store.uid ? ' (you)' : ''}</span>`).join('') || '<span class="muted">Just you so far.</span>'}</div>
      <p class="meta" style="margin-top:.6rem">Trip code: <strong>${esc(tripCode)}</strong> · <button class="icon" data-action="rename-me">Change my name</button></p>
    </div>`;
}

function renderChat() {
  const list = $('#chat-list');
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  list.innerHTML = state.messages.length ? state.messages.map((m) => `
    <div class="msg ${m.uid === store.uid ? 'mine' : ''}">
      <div class="meta">${esc(m.name)} · ${esc(new Date(m.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</div>
      <div class="bubble">${esc(m.text)}</div>
    </div>`).join('') : empty('No messages yet. Say hi to the group.');
  if (stick || state.tab !== 'chat') list.scrollTop = list.scrollHeight;
  if (state.seenMsgs === null || state.tab === 'chat') state.seenMsgs = state.messages.length;
  const unread = state.messages.length - state.seenMsgs;
  const b = $('#chat-badge');
  b.hidden = unread <= 0;
  b.textContent = unread > 99 ? '99+' : unread;
}

function renderItinerary() {
  const items = [...state.itinerary].sort(byWhen);
  let last = null;
  $('#itinerary-list').innerHTML = items.length ? items.map((i) => {
    const head = i.date !== last ? `<h3 class="day">${esc(fmtDay(i.date) || 'Date to be decided')}</h3>` : '';
    last = i.date;
    return `${head}<div class="card row">
      <div class="time">${esc(fmtTime(i.time) || '—')}</div>
      <div class="grow"><strong>${esc(i.title)}</strong>
        ${i.location ? `<div class="meta">${esc(i.location)}</div>` : ''}
        ${i.notes ? `<div style="white-space:pre-wrap">${esc(i.notes)}</div>` : ''}
        <div class="meta">Added by ${esc(i.by)}</div></div>
      ${itemActions('itinerary', i.id)}</div>`;
  }).join('') : empty('No plans yet. Add the first one.');
}

function renderTodos() {
  const items = [...state.todos].sort((a, b) => Number(!!a.done) - Number(!!b.done) || a.createdAt - b.createdAt);
  $('#todos-list').innerHTML = items.length ? items.map((x) => `
    <div class="card row todo ${x.done ? 'done' : ''}">
      <input type="checkbox" data-action="toggle-todo" data-id="${esc(x.id)}" ${x.done ? 'checked' : ''} aria-label="Done: ${esc(x.text)}">
      <div class="grow">${esc(x.text)}<div class="meta">${x.done && x.doneBy ? `Done by ${esc(x.doneBy)}` : `Added by ${esc(x.name)}`}</div></div>
      ${itemActions('todos', x.id)}</div>`).join('') : empty('Nothing to do yet. Lucky you.');
}

function renderStays() {
  $('#stays-list').innerHTML = state.stays.length ? state.stays.map((s) => `
    <div class="card row"><div class="grow">
      <h3>${esc(s.name)}</h3>
      ${s.address ? `<p>${esc(s.address)} ${link(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address)}`, 'Map')}</p>` : ''}
      <p class="meta">${esc([s.checkIn && `Check-in ${fmtDay(s.checkIn, { weekday: 'short', month: 'short', day: 'numeric' })}`, s.checkOut && `Check-out ${fmtDay(s.checkOut, { weekday: 'short', month: 'short', day: 'numeric' })}`].filter(Boolean).join(' · '))}</p>
      ${s.notes ? `<p style="white-space:pre-wrap;margin-top:.4rem">${esc(s.notes)}</p>` : ''}
      ${s.url ? `<p style="margin-top:.4rem">${link(s.url, 'View booking / listing')}</p>` : ''}
    </div>${itemActions('stays', s.id)}</div>`).join('') : empty('Add where you are staying so everyone has the address and dates.');
}

function renderIdeas() {
  const items = sortedIdeas();
  $('#ideas-list').innerHTML = items.length ? items.map((i) => {
    const on = (i.votes || []).includes(store.uid);
    return `<div class="card row">
      <button class="vote ${on ? 'on' : ''}" data-action="vote" data-id="${esc(i.id)}" aria-pressed="${on}" aria-label="Vote for ${esc(i.title)}">▲ ${i.votes?.length || 0}<small>${on ? 'voted' : 'vote'}</small></button>
      <div class="grow"><strong>${esc(i.title)}</strong> ${i.category ? `<span class="chip">${esc(i.category)}</span>` : ''}
        ${i.details ? `<div style="white-space:pre-wrap">${esc(i.details)}</div>` : ''}
        ${i.url ? `<div>${link(i.url, 'Link')}</div>` : ''}
        <div class="meta">Suggested by ${esc(i.by)}</div></div>
      ${itemActions('ideas', i.id)}</div>`;
  }).join('') : empty('No ideas yet. Suggest something to do, eat or see.');
}

const RENDER = { trip: [renderHeader, renderHome], messages: [renderChat], itinerary: [renderItinerary, renderHome], todos: [renderTodos, renderHome], stays: [renderStays, renderHome], ideas: [renderIdeas, renderHome], members: [renderHome] };

/* ---------- modal forms ---------- */
const FORMS = {
  itinerary: { title: 'plan', fields: [['title', 'What', 'text', true], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['location', 'Where', 'text'], ['notes', 'Notes', 'textarea']] },
  stays: { title: 'stay', fields: [['name', 'Name of the place', 'text', true], ['address', 'Address', 'text'], ['checkIn', 'Check-in', 'date'], ['checkOut', 'Check-out', 'date'], ['url', 'Booking or listing link', 'url'], ['notes', 'Notes (door code, parking, who booked)', 'textarea']] },
  ideas: { title: 'idea', fields: [['title', 'Idea', 'text', true], ['category', 'Type', ['Activity', 'Food & drink', 'Sight', 'Other']], ['details', 'Details', 'textarea'], ['url', 'Link', 'url']] },
  todos: { title: 'to-do', fields: [['text', 'To-do', 'text', true]] },
  trip: { title: 'trip details', fields: [['name', 'Trip name', 'text', true], ['destination', 'Destination', 'text'], ['startDate', 'Start date', 'date'], ['endDate', 'End date', 'date']] },
  me: { title: 'your name', fields: [['name', 'Your name', 'text', true]] },
};
let onSave = null;
function openForm(kind, initial, save) {
  const f = FORMS[kind];
  $('#modal-title').textContent = `${initial ? 'Edit' : 'Add'} ${f.title}`;
  $('#modal-fields').innerHTML = f.fields.map(([n, label, type, req]) => {
    const v = esc(initial?.[n] ?? '');
    const r = req ? 'required' : '';
    if (Array.isArray(type)) return `<label>${label}<select name="${n}">${type.map((o) => `<option ${o === initial?.[n] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    if (type === 'textarea') return `<label>${label}<textarea name="${n}" maxlength="2000">${v}</textarea></label>`;
    return `<label>${label}<input name="${n}" type="${type}" value="${v}" maxlength="300" ${r}></label>`;
  }).join('');
  onSave = save;
  $('#modal').showModal();
}
$('#modal-form').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  const data = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, String(v).trim()]));
  run(onSave?.(data));
});

/* ---------- actions ---------- */
const ACTIONS = {
  share() {
    const url = `${location.origin}${location.pathname}#trip=${tripCode}`;
    const done = () => toast('Invite link copied. Send it to your friends.');
    if (navigator.share) navigator.share({ title: state.trip?.name || 'Our trip', url }).catch(() => {});
    else navigator.clipboard.writeText(url).then(done, () => prompt('Copy this invite link:', url));
  },
  'close-modal': () => $('#modal').close(),
  'edit-trip': () => openForm('trip', state.trip, (d) => store.saveTrip(d)),
  'rename-me': () => openForm('me', { name: me }, (d) => { me = d.name; localStorage.setItem('trip-me', me); return store.set('members', store.uid, { name: me }); }),
  edit: ({ c, id }) => openForm(c, state[c].find((r) => r.id === id), (d) => store.update(c, id, d)),
  delete: ({ c, id }) => { if (confirm('Delete this for everyone?')) run(store.remove(c, id)); },
  vote: ({ id }) => run(store.toggleVote(id, !(state.ideas.find((i) => i.id === id)?.votes || []).includes(store.uid))),
};
['itinerary', 'stays', 'ideas'].forEach((c) => (ACTIONS[`add-${c}`] = () => openForm(c, null, (d) => store.add(c, { ...d, by: me, uid: store.uid, ...(c === 'ideas' ? { votes: [] } : {}) }))));

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) return showTab(tab.dataset.tab);
  const el = e.target.closest('[data-action]');
  if (el && el.type !== 'checkbox' && ACTIONS[el.dataset.action]) ACTIONS[el.dataset.action](el.dataset);
});
document.addEventListener('change', (e) => {
  if (e.target.dataset.action === 'toggle-todo') run(store.update('todos', e.target.dataset.id, { done: e.target.checked, doneBy: e.target.checked ? me : '' }));
});
$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = e.target.text;
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  run(store.add('messages', { text, name: me, uid: store.uid }));
});
$('#todo-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = e.target.text.value.trim();
  if (!text) return;
  e.target.reset();
  run(store.add('todos', { text, done: false, name: me, uid: store.uid }));
});

function showTab(name) {
  state.tab = name;
  document.querySelectorAll('.tab').forEach((s) => (s.hidden = s.id !== `tab-${name}`));
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  if (name === 'chat') { renderChat(); $('#chat-list').scrollTop = $('#chat-list').scrollHeight; }
}

/* ---------- start-up ---------- */
let tripCode = (new URLSearchParams(location.hash.slice(1)).get('trip') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function connect(code, { create } = {}) {
  const s = CLOUD ? await cloudStore(code) : localStore(code);
  if (create) await s.saveTrip({ name: create, createdAt: Date.now() });
  else if (!(await s.tripExists())) throw new Error(CLOUD ? 'No trip found with that code. Check it and try again.' : 'No trip with that code in this browser. Demo mode does not share between devices.');
  store = s;
  tripCode = code;
  history.replaceState(null, '', `#trip=${code}`);
  await store.set('members', store.uid, { name: me });
  $('#landing').hidden = true;
  $('#app').hidden = false;
  store.watchTrip((t) => { state.trip = t; RENDER.trip.forEach((f) => f()); });
  SECTIONS.forEach((c) => store.watch(c, (rows) => { state[c] = rows; RENDER[c].forEach((f) => f()); }));
}

function landing(invited) {
  $('#landing').hidden = false;
  $('#join-form').hidden = !invited;
  $('#start-forms').hidden = invited;
  document.querySelectorAll('#landing input[name=me]').forEach((i) => (i.value = me));
}
function onLanding(formId, handler) {
  $(formId).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    $('#landing-error').textContent = '';
    me = e.target.me.value.trim();
    if (!me) return;
    localStorage.setItem('trip-me', me);
    btn.disabled = true;
    try { await handler(e.target); } catch (err) { console.error(err); $('#landing-error').textContent = err.message || String(err); }
    btn.disabled = false;
  });
}
onLanding('#create-form', (f) => connect(rid(10), { create: f.trip.value.trim() }));
onLanding('#code-form', (f) => connect(f.code.value.toUpperCase().replace(/[^A-Z0-9]/g, '')));
onLanding('#join-form', () => connect(tripCode));

$('#demo-banner').hidden = CLOUD;
if (tripCode && me) connect(tripCode).catch((err) => { landing(false); $('#landing-error').textContent = err.message || String(err); });
else landing(Boolean(tripCode));
