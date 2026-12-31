// All text is set with textContent, so names typed by people can't inject markup.
const main = document.getElementById('main');
const nav = document.getElementById('nav');
const photos = {};
let token = localStorage.getItem('idToken');
let tab = 'feed';

function el(tag, attrs, ...children) {
  const node = Object.assign(document.createElement(tag), attrs || {});
  node.append(...children.filter(c => c !== null && c !== false));
  return node;
}
const stars = r => r ? '★'.repeat(r) + '☆'.repeat(5 - r) : 'Rarity unknown';
const when = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const title = v => v.kind === 'squirrel' ? '🐿️ Squirrel' : v.kind !== 'bird' ? 'Visitor'
  : v.status === 'unknown_species' ? (v.species || 'Unidentified') + ' (needs review)' : v.species;

async function api(action, extra = {}) {
  const res = await fetch(CONFIG.API_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action, idToken: token, ...extra }),
  });
  const data = await res.json();
  if (!data.ok) {
    if (data.error === 'signin') signOut();
    throw new Error(data.error === 'not on the list' ? 'Your Google account is not on the list. Ask Ryan to add it.' : data.error);
  }
  document.getElementById('adminTab').hidden = !data.isAdmin;
  return data;
}

function signOut() {
  token = null;
  localStorage.removeItem('idToken');
  nav.hidden = true;
  main.replaceChildren();
  document.getElementById('signin').hidden = false;
  if (window.google) google.accounts.id.prompt();
}

// Only for a deliberate switch: otherwise Google signs the same account straight back in.
function switchAccount() {
  if (window.google) google.accounts.id.disableAutoSelect();
  signOut();
}

function startSignIn() {
  google.accounts.id.initialize({
    client_id: CONFIG.CLIENT_ID, auto_select: true, itp_support: true,
    callback: r => { token = r.credential; localStorage.setItem('idToken', token); show(tab); },
  });
  google.accounts.id.renderButton(document.getElementById('signin'), { size: 'large' });
  if (!token) google.accounts.id.prompt();
}

function photo(visitId) {
  const img = el('img', { alt: 'Visitor at the feeder' });
  new IntersectionObserver(async (entries, watcher) => {
    if (!entries[0].isIntersecting) return;
    watcher.disconnect();
    try {
      photos[visitId] = photos[visitId] || (await api('photo', { visitId })).image;
      img.src = photos[visitId];
    } catch (e) { img.alt = 'Photo unavailable'; }
  }).observe(img);
  return img;
}

function visitCard(v, isAdmin) {
  const fix = el('button', { textContent: 'Wrong bird?', onclick: async () => {
    const species = prompt('What bird is it?', v.species);
    if (!species) return;
    await act(() => api('suggest', { visitId: v.visitId, species }));
    alert(isAdmin ? 'Updated.' : 'Sent to Ryan for approval.');
  } });
  const fav = isAdmin && v.hasPhoto && el('button', {
    textContent: v.favourite ? '♥ Favourite' : '♡ Favourite',
    onclick: () => act(() => api('favourite', { visitId: v.visitId, value: !v.favourite })),
  });
  return el('div', { className: 'card' },
    v.hasPhoto && photo(v.visitId),
    el('div', { className: 'pad' },
      el('div', { className: 'name', textContent: title(v) }),
      el('div', { className: 'dim', textContent: when(v.time) }),
      v.kind === 'bird' && el('div', { className: 'stars', textContent: stars(v.rarity) }),
      el('div', { className: 'row' }, fix, fav)));
}

async function act(fn) {
  try { await fn(); await show(tab); } catch (e) { alert(e.message); }
}

const views = {
  async feed() {
    const list = el('div');
    let skip = 0;
    const more = el('button', { textContent: 'Show more', onclick: () => load() });
    async function load() {
      const data = await api('feed', { skip });
      skip += data.visits.length;
      list.append(...data.visits.map(v => visitCard(v, data.isAdmin)));
      more.hidden = !data.more;
      if (!skip) list.append(el('p', { className: 'dim', textContent: 'No visitors yet.' }));
    }
    await load();
    return [list, more];
  },
  async life() {
    const { species } = await api('lifeList');
    return [el('p', { className: 'dim', textContent: species.length + ' species seen' }),
      ...species.map(s => el('div', { className: 'card' },
        s.visitId && photo(s.visitId),
        el('div', { className: 'pad' },
          el('div', { className: 'name', textContent: s.species }),
          el('div', { className: 'stars', textContent: stars(s.rarity) }),
          el('div', { className: 'dim', textContent: 'First seen ' + when(s.firstSeen) + ' · ' + s.count + ' visits' }))))];
  },
  async stats() {
    const data = await api('stats');
    const bars = (heading, pairs) => {
      const top = Math.max(1, ...pairs.map(p => p[1]));
      return el('div', { className: 'card pad' }, el('div', { className: 'name', textContent: heading }),
        ...pairs.map(([label, n]) => {
          const fill = el('i');
          fill.style.width = (100 * n / top) + '%';
          return el('div', { className: 'bar' }, el('span', { textContent: label }), el('span', null, fill), el('span', { textContent: n }));
        }));
    };
    return [el('p', { textContent: data.birds + ' bird visits · ' + data.squirrels + ' squirrel visits' }),
      bars('By time of day', data.byHour.map((n, h) => [h + ':00', n]).filter(p => p[1])),
      bars('By month', Object.entries(data.byMonth).sort())];
  },
  async admin() {
    const s = await api('getSettings');
    const field = (label, value, type = 'number') => {
      const input = el('input', { value, type });
      return [el('label', null, label, input), input];
    };
    const [a, allowed] = field('Family emails (comma separated)', s.allowed, 'text');
    const [b, days] = field('Keep every photo for (days)', s.retentionDays);
    const [c, cap] = field('Storage limit (MB)', s.capMb);
    const [d, rarity] = field('Alert at rarity (1 to 5)', s.alertRarity);
    const save = el('button', { textContent: 'Save settings', onclick: () => act(() => api('saveSettings',
      { allowed: allowed.value, retentionDays: days.value, capMb: cap.value, alertRarity: rarity.value })) });
    const pending = s.pending.map(p => el('div', { className: 'card' }, photo(p.visitId),
      el('div', { className: 'pad' },
        el('div', { textContent: p.email + ' says: ' + p.species }),
        el('div', { className: 'row' },
          el('button', { textContent: 'Approve', onclick: () => act(() => api('approve', { id: p.id, accept: true })) }),
          el('button', { textContent: 'Reject', onclick: () => act(() => api('approve', { id: p.id, accept: false })) })))));
    return [el('p', { className: 'dim', textContent: s.usedMb + ' MB of photos stored' }),
      s.overCap && el('p', { textContent: '⚠️ First, best and favourite photos alone are over the limit.' }),
      el('div', { className: 'card pad' }, a, b, c, d, save), ...pending];
  },
};

async function show(name) {
  tab = name;
  if (!token) return;
  document.getElementById('signin').hidden = true;
  main.replaceChildren(el('p', { className: 'dim', textContent: 'Loading…' }));
  nav.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  try {
    const content = await views[name]();
    nav.hidden = false;
    if (tab === name) main.replaceChildren(...content.filter(Boolean));
  } catch (e) {
    if (e.message === 'signin') return; // signOut() has already shown the sign-in button
    main.replaceChildren(el('p', { textContent: e.message }),
      el('button', { textContent: 'Sign in with another account', onclick: switchAccount }));
  }
}

nav.onclick = e => { if (e.target.dataset.tab) show(e.target.dataset.tab); };
if (token) show(tab);
