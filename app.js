// ============================================================
// ROOMI — core app logic
// ============================================================

const { PROFILES, GRADIENTS, ALL_TAGS, OPENERS, BOT_REPLIES } = window.DATA;

// ---------- State ----------
const STORAGE_KEY = 'roomi.v1';

const DEFAULT_STATE = () => ({
  user: null, // own profile
  swipes: {}, // { profileId: 'like'|'pass'|'super' }
  matches: [], // profile ids they also liked (mutual matches)
  likedYou: [], // profile ids that liked you (hidden until you also like)
  messages: {}, // { profileId: [{from:'me'|'them', text, ts}] }
  filters: {
    budgetMax: 2500,
    sleepSchedule: 'any',
    cleanlinessMin: 1,
    smoking: 'any',
    pets: 'any',
    gender: 'any',
    compatMin: 50,
  },
  tips: { swipeShown: false },
  stackHistory: [],
});

let state = DEFAULT_STATE();
// Reset with ?reset in URL
if (/[?&]reset\b/.test(location.search)) {
  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  history.replaceState({}, '', location.pathname);
}
try {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.user && parsed.user.name) {
      state = { ...DEFAULT_STATE(), ...parsed };
    }
  }
} catch (e) { console.warn('state load failed', e); }

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
}

// ---------- Utilities ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const gradientColors = (id) => {
  const g = GRADIENTS.find(g => g.id === id) || GRADIENTS[0];
  return g.colors;
};

const initials = (name) => {
  if (!name) return '';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const fmtMoney = (n) => '$' + Math.round(n).toLocaleString();

const fmtBudget = (b) => `${fmtMoney(b.min)} – ${fmtMoney(b.max)}`;

const sleepLabel = (s) => ({
  'early-bird': '🌅 early bird',
  'flexible': '🌤️ flexible',
  'night-owl': '🌙 night owl',
})[s] || s;

const cleanLabel = (c) => ['', 'chill', 'casual', 'tidy', 'neat', 'spotless'][c] || '';

const socialLabel = (s) => ({
  'homebody': '🍵 homebody',
  'balanced': '🎧 balanced',
  'social': '🎉 social',
})[s] || s;

const studyLabel = (s) => ({
  'library': '📚 library',
  'cafe': '☕ cafe',
  'dorm': '🏠 dorm',
  'group': '👥 group',
})[s] || s;

const now = () => Date.now();

const timeAgo = (ts) => {
  const d = now() - ts;
  const s = d / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._id);
  toast._id = setTimeout(() => t.classList.add('hidden'), 2200);
}

function vibrate(ms) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

// ---------- Compatibility ----------
function compatibility(me, them) {
  if (!me) return { score: 50, breakdown: [] };

  const breakdown = [];
  let score = 0;

  // Budget overlap: 0-25
  const overlap = Math.max(0, Math.min(me.budget.max, them.budget.max) - Math.max(me.budget.min, them.budget.min));
  const range = Math.min(me.budget.max - me.budget.min, them.budget.max - them.budget.min) || 1;
  const budgetScore = Math.min(25, Math.round((overlap / Math.max(range, 200)) * 25));
  score += budgetScore;
  breakdown.push({
    icon: '💸', label: 'budget',
    detail: `${fmtBudget(them.budget)}`,
    status: budgetScore >= 18 ? 'match' : budgetScore >= 8 ? 'close' : 'off',
  });

  // Sleep: 0-20
  let sleep = 0;
  if (me.sleepSchedule === them.sleepSchedule) sleep = 20;
  else if (me.sleepSchedule === 'flexible' || them.sleepSchedule === 'flexible') sleep = 12;
  score += sleep;
  breakdown.push({
    icon: '🌙', label: 'sleep',
    detail: sleepLabel(them.sleepSchedule),
    status: sleep >= 18 ? 'match' : sleep >= 10 ? 'close' : 'off',
  });

  // Cleanliness: 0-20
  const diff = Math.abs((me.cleanliness || 3) - them.cleanliness);
  const clean = diff === 0 ? 20 : diff === 1 ? 14 : diff === 2 ? 6 : 0;
  score += clean;
  breakdown.push({
    icon: '🧼', label: 'cleanliness',
    detail: cleanLabel(them.cleanliness),
    status: clean >= 16 ? 'match' : clean >= 8 ? 'close' : 'off',
  });

  // Social vibe: 0-15
  const order = ['homebody', 'balanced', 'social'];
  const mi = order.indexOf(me.socialVibe);
  const ti = order.indexOf(them.socialVibe);
  const socialDiff = Math.abs(mi - ti);
  const social = socialDiff === 0 ? 15 : socialDiff === 1 ? 8 : 2;
  score += social;
  breakdown.push({
    icon: '✨', label: 'social vibe',
    detail: socialLabel(them.socialVibe),
    status: social >= 13 ? 'match' : social >= 6 ? 'close' : 'off',
  });

  // Tag overlap: 0-15
  const mine = new Set(me.tags || []);
  const overlapping = (them.tags || []).filter(t => mine.has(t));
  const tagScore = Math.min(15, overlapping.length * 3);
  score += tagScore;
  if (overlapping.length > 0) {
    breakdown.push({
      icon: '🌈', label: 'shared vibes',
      detail: overlapping.slice(0, 3).join(' · '),
      status: 'match',
    });
  }

  // Deal breakers (hard penalties)
  if (me.dealbreakers) {
    if (me.dealbreakers.smoking && them.smoking !== 'no') {
      score -= 50;
      breakdown.push({ icon: '🚭', label: 'smoking', detail: 'deal breaker', status: 'off' });
    }
    if (me.dealbreakers.pets && them.pets === 'yes') {
      score -= 50;
      breakdown.push({ icon: '🐾', label: 'pets', detail: 'deal breaker', status: 'off' });
    }
    if (me.dealbreakers.party && them.socialVibe === 'social') {
      score -= 20;
    }
    if (me.dealbreakers.guests && them.guests === 'often') {
      score -= 20;
    }
  }

  // Small bonuses for same school / neighborhood
  if (me.school && them.school && me.school.toLowerCase() === them.school.toLowerCase()) {
    score += 5;
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  return { score, breakdown };
}

function compatClass(score) {
  if (score >= 75) return '';
  if (score >= 55) return 'mid';
  return 'low';
}

// ---------- Profile rendering ----------
function renderCardStack() {
  const stack = $('#card-stack');
  const empty = $('#empty-stack');

  const available = visibleProfiles();

  if (available.length === 0) {
    stack.innerHTML = '';
    empty.classList.remove('hidden');
    $('#action-bar').classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  $('#action-bar').classList.remove('hidden');

  // Render up to 4 stacked cards (top card fully visible, others behind)
  const toShow = available.slice(0, 4);
  stack.innerHTML = toShow.map((p, i) => cardHTML(p, i)).reverse().join('');

  // Attach swipe handlers to top card
  const topCard = $('.card[data-stack="0"]', stack);
  if (topCard) attachSwipeHandlers(topCard);
}

function cardHTML(p, stackIdx) {
  const [g1, g2] = gradientColors(p.gradient);
  const { score } = compatibility(state.user, p);
  const compatK = compatClass(score);
  const budgetText = fmtBudget(p.budget);

  return `
    <div class="card" data-stack="${stackIdx}" data-id="${p.id}" style="--g1:${g1};--g2:${g2}">
      <div class="card-media">
        <div class="card-compat ${compatK}"><span class="dot"></span>${score}% match</div>
        <div class="card-emoji">${p.emoji || '✨'}</div>
        <div class="card-initials">${initials(p.name)}</div>
        <div class="card-badge like">LIKE</div>
        <div class="card-badge pass">NOPE</div>
        <div class="card-badge super">SUPER</div>
      </div>
      <div class="card-info">
        <div class="card-name-row">
          <span class="card-name">${p.name}</span>
          <span class="card-age">${p.age}</span>
          <span class="card-budget">💸 ${budgetText}</span>
        </div>
        <div class="card-meta">
          <span>${p.year} · ${p.major}</span>
          <span class="sep">·</span>
          <span>${p.neighborhood}</span>
        </div>
        <div class="card-tags">
          ${(p.tags || []).slice(0, 4).map(t => `<span class="card-tag">${t}</span>`).join('')}
        </div>
        <div class="card-hint">tap for full profile · swipe → to like</div>
      </div>
    </div>
  `;
}

function visibleProfiles() {
  const f = state.filters;
  const me = state.user;
  return PROFILES
    .filter(p => !state.swipes[p.id])
    .filter(p => p.budget.min <= f.budgetMax)
    .filter(p => f.sleepSchedule === 'any' || p.sleepSchedule === f.sleepSchedule)
    .filter(p => p.cleanliness >= f.cleanlinessMin)
    .filter(p => f.smoking === 'any' || p.smoking === f.smoking)
    .filter(p => f.pets === 'any' || p.pets === f.pets)
    .filter(p => f.gender === 'any' || p.gender === f.gender)
    .filter(p => {
      if (!me) return true;
      return compatibility(me, p).score >= f.compatMin;
    });
}

// ---------- Swipe logic ----------
function attachSwipeHandlers(card) {
  if (card._attached) return;
  card._attached = true;

  let startX = 0, startY = 0, deltaX = 0, deltaY = 0;
  let isDragging = false;
  let pointerId = null;
  let tapStartTime = 0;

  const likeBadge = card.querySelector('.card-badge.like');
  const passBadge = card.querySelector('.card-badge.pass');
  const superBadge = card.querySelector('.card-badge.super');

  const onDown = (e) => {
    if (pointerId !== null) return;
    pointerId = e.pointerId;
    card.setPointerCapture(pointerId);
    startX = e.clientX; startY = e.clientY;
    deltaX = 0; deltaY = 0;
    isDragging = true;
    tapStartTime = now();
    card.classList.add('dragging');
  };

  const onMove = (e) => {
    if (!isDragging || e.pointerId !== pointerId) return;
    deltaX = e.clientX - startX;
    deltaY = e.clientY - startY;
    const rot = deltaX / 18;
    card.style.transform = `translate(${deltaX}px, ${deltaY}px) rotate(${rot}deg)`;

    // Badge visibility
    const absX = Math.abs(deltaX);
    if (deltaY < -60 && absX < 80) {
      superBadge.style.opacity = Math.min(1, (-deltaY - 60) / 80);
      likeBadge.style.opacity = 0;
      passBadge.style.opacity = 0;
    } else if (deltaX > 0) {
      likeBadge.style.opacity = Math.min(1, deltaX / 120);
      passBadge.style.opacity = 0;
      superBadge.style.opacity = 0;
    } else {
      passBadge.style.opacity = Math.min(1, -deltaX / 120);
      likeBadge.style.opacity = 0;
      superBadge.style.opacity = 0;
    }
  };

  const onUp = (e) => {
    if (!isDragging || e.pointerId !== pointerId) return;
    isDragging = false;
    card.releasePointerCapture(pointerId);
    pointerId = null;
    card.classList.remove('dragging');

    const distance = Math.hypot(deltaX, deltaY);
    const elapsed = now() - tapStartTime;

    // Tap detection (no drag, quick)
    if (distance < 10 && elapsed < 300) {
      const id = card.dataset.id;
      openProfileDetail(id);
      card.style.transform = '';
      likeBadge.style.opacity = 0;
      passBadge.style.opacity = 0;
      superBadge.style.opacity = 0;
      return;
    }

    // Decide swipe outcome
    const threshold = 110;
    if (deltaY < -threshold && Math.abs(deltaX) < 120) {
      flyCard(card, 'super');
    } else if (deltaX > threshold) {
      flyCard(card, 'like');
    } else if (deltaX < -threshold) {
      flyCard(card, 'pass');
    } else {
      card.style.transform = '';
      likeBadge.style.opacity = 0;
      passBadge.style.opacity = 0;
      superBadge.style.opacity = 0;
    }
  };

  card.addEventListener('pointerdown', onDown);
  card.addEventListener('pointermove', onMove);
  card.addEventListener('pointerup', onUp);
  card.addEventListener('pointercancel', onUp);
}

function flyCard(card, action) {
  const id = card.dataset.id;
  const profile = PROFILES.find(p => p.id === id);
  if (!profile) return;

  const flyClass = { like: 'fly-right', pass: 'fly-left', super: 'fly-up' }[action];
  card.classList.add(flyClass);

  vibrate(action === 'pass' ? 20 : 40);

  // Record swipe
  state.swipes[id] = action;
  state.stackHistory.push({ id, action });

  // Check for match (they liked you back — in demo we simulate ~45% reciprocity weighted by compat)
  if (action === 'like' || action === 'super') {
    const { score } = compatibility(state.user, profile);
    const reciprocity = 0.25 + (score / 100) * 0.5 + (action === 'super' ? 0.3 : 0);
    const matched = Math.random() < reciprocity;
    if (matched) {
      state.matches.unshift(id);
      setTimeout(() => showMatchModal(profile), 380);
    } else {
      // 20% chance they liked you but you haven't matched yet (shown in "likes you")
      if (Math.random() < 0.2 && !state.likedYou.includes(id)) {
        state.likedYou.push(id);
      }
    }
  }

  save();

  // Animate in next card
  setTimeout(() => {
    renderCardStack();
    updateMatchBadge();
  }, 380);
}

function triggerSwipe(action) {
  const topCard = $('.card[data-stack="0"]');
  if (!topCard) return;
  flyCard(topCard, action);
  const btn = { like: '#act-like', pass: '#act-pass', super: '#act-super' }[action];
  if (btn) {
    const el = $(btn);
    el.classList.add('ping');
    setTimeout(() => el.classList.remove('ping'), 400);
  }
}

function rewindLastSwipe() {
  const last = state.stackHistory.pop();
  if (!last) {
    toast('nothing to undo');
    return;
  }
  delete state.swipes[last.id];
  // Remove from matches/likedYou if applicable
  state.matches = state.matches.filter(id => id !== last.id);
  state.likedYou = state.likedYou.filter(id => id !== last.id);
  save();
  renderCardStack();
  updateMatchBadge();
  toast('rewound ↺');
  vibrate(30);
}

// ---------- Match modal ----------
function showMatchModal(profile) {
  const modal = $('#match-modal');
  const [g1, g2] = gradientColors(profile.gradient);
  const [mg1, mg2] = gradientColors(state.user?.gradient || 'rose');
  $('#match-them-ava').style.cssText = `--g1:${g1};--g2:${g2}`;
  $('#match-them-ava').textContent = initials(profile.name);
  $('#match-me-ava').style.cssText = `--g1:${mg1};--g2:${mg2}`;
  $('#match-me-ava').textContent = initials(state.user?.name || 'U');
  $('#match-name').textContent = profile.name;

  const { score } = compatibility(state.user, profile);
  $('#match-compat').textContent = `${score}% compatibility ✨`;

  // Confetti
  spawnConfetti();

  modal.classList.remove('hidden');
  vibrate([40, 50, 80]);

  $('#match-send').onclick = () => {
    modal.classList.add('hidden');
    openChat(profile.id, true);
  };
  $('#match-keep').onclick = () => {
    modal.classList.add('hidden');
  };
}

function spawnConfetti() {
  const c = $('#confetti');
  c.innerHTML = '';
  const colors = ['#FF5A8A', '#C56CF0', '#FFD49E', '#22D48A', '#4FB7FF', '#FFA94D'];
  for (let i = 0; i < 40; i++) {
    const s = document.createElement('span');
    s.style.left = Math.random() * 100 + '%';
    s.style.background = colors[Math.floor(Math.random() * colors.length)];
    s.style.animationDuration = (1.8 + Math.random() * 1.4) + 's';
    s.style.animationDelay = Math.random() * 0.3 + 's';
    s.style.transform = `rotate(${Math.random() * 360}deg)`;
    s.style.borderRadius = Math.random() < 0.3 ? '50%' : '0';
    c.appendChild(s);
  }
}

// ---------- Matches view ----------
function renderMatches() {
  const tab = document.querySelector('.match-tab.active')?.dataset.tab || 'new';
  const content = $('#match-content');

  if (tab === 'new') {
    renderNewMatches(content);
  } else if (tab === 'chats') {
    renderChats(content);
  } else if (tab === 'likes') {
    renderLikesYou(content);
  }
}

function renderNewMatches(container) {
  if (state.matches.length === 0) {
    container.innerHTML = `
      <div class="empty-matches">
        <div class="emoji">💫</div>
        <h3>no matches yet</h3>
        <p class="muted">start swiping to find your future roomie</p>
      </div>`;
    return;
  }

  const unchatted = state.matches.filter(id => !(state.messages[id]?.length));
  const chatted = state.matches.filter(id => state.messages[id]?.length);

  let html = '';
  if (unchatted.length) {
    html += `<div class="new-matches-strip">`;
    unchatted.forEach(id => {
      const p = PROFILES.find(x => x.id === id);
      if (!p) return;
      const [g1, g2] = gradientColors(p.gradient);
      html += `
        <div class="new-match" data-open-chat="${id}">
          <div class="new-match-avatar" style="--g1:${g1};--g2:${g2}">${initials(p.name)}</div>
          <div class="new-match-name">${p.name}</div>
        </div>`;
    });
    html += `</div>`;
  }

  // Chat list
  const allChats = [...state.matches];
  allChats.sort((a, b) => {
    const la = (state.messages[a] || []).slice(-1)[0]?.ts || 0;
    const lb = (state.messages[b] || []).slice(-1)[0]?.ts || 0;
    return lb - la;
  });
  html += `<div class="chat-list" style="margin-top:10px">`;
  allChats.forEach(id => {
    const p = PROFILES.find(x => x.id === id);
    if (!p) return;
    const msgs = state.messages[id] || [];
    const last = msgs[msgs.length - 1];
    const preview = last ? (last.from === 'me' ? 'you: ' : '') + last.text : `say hi to ${p.name}!`;
    const unread = last && last.from === 'them' && !last.read;
    const [g1, g2] = gradientColors(p.gradient);
    html += `
      <div class="chat-item" data-open-chat="${id}">
        <div class="chat-avatar" style="--g1:${g1};--g2:${g2}">${initials(p.name)}</div>
        <div class="chat-info">
          <div class="chat-name-row">
            <span class="chat-name">${p.name}</span>
            <span class="chat-time">${last ? timeAgo(last.ts) : 'new'}</span>
          </div>
          <div class="chat-preview ${unread ? 'unread' : ''}">${preview}</div>
        </div>
        ${unread ? '<div class="chat-unread-dot"></div>' : ''}
      </div>`;
  });
  html += `</div>`;

  container.innerHTML = html;

  $$('[data-open-chat]', container).forEach(el => {
    el.addEventListener('click', () => openChat(el.dataset.openChat));
  });
}

function renderChats(container) {
  const withMessages = state.matches.filter(id => state.messages[id]?.length);
  if (!withMessages.length) {
    container.innerHTML = `
      <div class="empty-matches">
        <div class="emoji">💬</div>
        <h3>no chats yet</h3>
        <p class="muted">break the ice with one of your matches</p>
      </div>`;
    return;
  }
  let html = `<div class="chat-list">`;
  withMessages.forEach(id => {
    const p = PROFILES.find(x => x.id === id);
    if (!p) return;
    const msgs = state.messages[id];
    const last = msgs[msgs.length - 1];
    const preview = (last.from === 'me' ? 'you: ' : '') + last.text;
    const unread = last.from === 'them' && !last.read;
    const [g1, g2] = gradientColors(p.gradient);
    html += `
      <div class="chat-item" data-open-chat="${id}">
        <div class="chat-avatar" style="--g1:${g1};--g2:${g2}">${initials(p.name)}</div>
        <div class="chat-info">
          <div class="chat-name-row"><span class="chat-name">${p.name}</span><span class="chat-time">${timeAgo(last.ts)}</span></div>
          <div class="chat-preview ${unread ? 'unread' : ''}">${preview}</div>
        </div>
        ${unread ? '<div class="chat-unread-dot"></div>' : ''}
      </div>`;
  });
  html += `</div>`;
  container.innerHTML = html;
  $$('[data-open-chat]', container).forEach(el => {
    el.addEventListener('click', () => openChat(el.dataset.openChat));
  });
}

function renderLikesYou(container) {
  const likes = state.likedYou.filter(id => !state.swipes[id]);
  if (!likes.length) {
    container.innerHTML = `
      <div class="likes-teaser">
        <h3>🔮 who's into you</h3>
        <p class="muted">keep swiping to see who liked you first</p>
      </div>`;
    return;
  }
  let html = `
    <div class="likes-teaser">
      <h3>${likes.length} people liked you 💌</h3>
      <p class="muted">tap to see & swipe yes back</p>
    </div>
    <div class="likes-grid">`;
  likes.forEach(id => {
    const p = PROFILES.find(x => x.id === id);
    if (!p) return;
    const [g1, g2] = gradientColors(p.gradient);
    html += `
      <div class="likes-card" data-open-profile="${id}" style="--g1:${g1};--g2:${g2}">
        <div class="blur">${initials(p.name)}</div>
        <div class="lock">👀</div>
      </div>`;
  });
  html += `</div>`;
  container.innerHTML = html;
  $$('[data-open-profile]', container).forEach(el => {
    el.addEventListener('click', () => openProfileDetail(el.dataset.openProfile));
  });
}

function updateMatchBadge() {
  const badge = $('#match-badge');
  const unread = state.matches.filter(id => {
    const msgs = state.messages[id] || [];
    return !msgs.length || (msgs[msgs.length-1]?.from === 'them' && !msgs[msgs.length-1].read);
  }).length;
  if (unread > 0) {
    badge.textContent = unread;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// ---------- Chat ----------
function openChat(profileId, isFirst = false) {
  const p = PROFILES.find(x => x.id === profileId);
  if (!p) return;
  const chat = $('#chat-view');
  const header = $('#chat-header');
  const msgsEl = $('#chat-messages');
  const quick = $('#chat-quick');
  const [g1, g2] = gradientColors(p.gradient);

  header.innerHTML = `
    <button class="icon-btn" id="chat-close" aria-label="Back">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M15 6l-7 6 7 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <div class="chat-header-avatar" style="--g1:${g1};--g2:${g2}">${initials(p.name)}</div>
    <div class="chat-header-info">
      <div class="chat-header-name">${p.name}</div>
      <div class="chat-header-meta">${p.year} · ${p.major} · <span class="live">online</span></div>
    </div>
    <button class="icon-btn" id="chat-view-profile" aria-label="Profile">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></svg>
    </button>
  `;

  $('#chat-close').onclick = () => {
    chat.classList.add('hidden');
    renderMatches();
  };
  $('#chat-view-profile').onclick = () => openProfileDetail(profileId, true);

  // Initial messages
  if (!state.messages[profileId]) state.messages[profileId] = [];

  // Mark as read
  state.messages[profileId].forEach(m => { m.read = true; });

  renderChatMessages(profileId, p);

  // Quick replies
  const firstTag = (p.tags && p.tags[0]) ? p.tags[0].split(' ').slice(1).join(' ') : 'your bio';
  const suggestions = [
    `hey ${p.name}! 👋`,
    `your bio made me lol`,
    `${p.neighborhood}? i'm open to that`,
    `when can you move in?`,
    `have any places saved?`,
    `free for a coffee vibe check?`,
  ];
  quick.innerHTML = suggestions.map(s => `<button class="quick-reply">${s}</button>`).join('');
  $$('.quick-reply', quick).forEach(btn => {
    btn.onclick = () => {
      $('#chat-input').value = btn.textContent;
      $('#chat-input').focus();
    };
  });

  // Send handler
  const form = $('#chat-form');
  form.onsubmit = (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const txt = input.value.trim();
    if (!txt) return;
    sendMessage(profileId, p, txt);
    input.value = '';
  };

  // If this is the first open after match, show banner + auto-opener from them
  if (isFirst && !state.messages[profileId].length) {
    setTimeout(() => {
      const opener = OPENERS[Math.floor(Math.random() * OPENERS.length)]
        .replace('{neighborhood}', p.neighborhood)
        .replace('{tag}', (p.tags?.[0] || 'your vibe').replace(/^\S+\s/, ''));
      addMessage(profileId, 'them', opener);
      renderChatMessages(profileId, p);
    }, 900);
  }

  chat.classList.remove('hidden');
  save();
  updateMatchBadge();
}

function renderChatMessages(profileId, p) {
  const msgsEl = $('#chat-messages');
  const msgs = state.messages[profileId] || [];
  const banner = `
    <div class="chat-banner">
      <div class="chat-banner-title">you matched with ${p.name} 💖</div>
      <div class="chat-banner-sub">${compatibility(state.user, p).score}% compatibility · ${p.neighborhood}</div>
    </div>
  `;
  const msgsHtml = msgs.map(m => `<div class="msg ${m.from}">${escapeHtml(m.text)}</div>`).join('');
  msgsEl.innerHTML = banner + msgsHtml;
  msgsEl.scrollTop = msgsEl.scrollHeight;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}

function addMessage(profileId, from, text) {
  if (!state.messages[profileId]) state.messages[profileId] = [];
  state.messages[profileId].push({ from, text, ts: now(), read: from === 'me' });
  save();
}

function sendMessage(profileId, p, text) {
  addMessage(profileId, 'me', text);
  renderChatMessages(profileId, p);

  // Simulated reply
  setTimeout(() => {
    // Show typing
    const msgsEl = $('#chat-messages');
    const typingEl = document.createElement('div');
    typingEl.className = 'msg them typing';
    typingEl.innerHTML = '<span></span><span></span><span></span>';
    msgsEl.appendChild(typingEl);
    msgsEl.scrollTop = msgsEl.scrollHeight;

    setTimeout(() => {
      typingEl.remove();
      const reply = BOT_REPLIES[Math.floor(Math.random() * BOT_REPLIES.length)];
      addMessage(profileId, 'them', reply);
      renderChatMessages(profileId, p);
      updateMatchBadge();
    }, 1200 + Math.random() * 800);
  }, 500);
}

// ---------- Profile detail ----------
function openProfileDetail(profileId, readOnly = false) {
  const p = PROFILES.find(x => x.id === profileId);
  if (!p) return;
  const view = $('#profile-detail');
  const scroll = $('#detail-scroll');
  const actions = $('#detail-actions');
  const [g1, g2] = gradientColors(p.gradient);
  const { score, breakdown } = compatibility(state.user, p);

  const budgetPct = Math.min(100, (p.budget.max / 3000) * 100);
  const budgetStart = Math.max(0, (p.budget.min / 3000) * 100);

  scroll.innerHTML = `
    <div class="detail-hero" style="--g1:${g1};--g2:${g2}">
      <div class="detail-hero-emoji">${p.emoji || '✨'}</div>
      <div class="detail-hero-initials">${initials(p.name)}</div>
      <div class="detail-hero-compat"><span style="width:8px;height:8px;border-radius:50%;background:${score>=75?'#22D48A':score>=55?'#FFC34F':'#FF5A5F'}"></span> ${score}% match</div>
    </div>
    <div class="detail-body">
      <div class="detail-name-row">
        <span class="detail-name">${p.name}</span>
        <span class="detail-age">${p.age}</span>
      </div>
      <div class="detail-pronouns">${p.pronouns} · ${p.year}</div>
      <div class="detail-meta-row">
        <span>🎓 ${p.major}</span>
        <span class="sep">·</span>
        <span>📍 ${p.neighborhood}, ${p.school}</span>
      </div>

      <div class="detail-section">
        <p class="detail-bio">${escapeHtml(p.bio)}</p>
      </div>

      <div class="detail-section">
        <h4>quick facts</h4>
        <div class="fact-grid">
          <div class="fact">
            <div class="fact-label">budget</div>
            <div class="fact-value">${fmtBudget(p.budget)}</div>
            <div class="budget-bar"><div class="fill" style="left:${budgetStart}%;width:${budgetPct-budgetStart}%"></div></div>
          </div>
          <div class="fact">
            <div class="fact-label">sleep</div>
            <div class="fact-value">${sleepLabel(p.sleepSchedule)}</div>
          </div>
          <div class="fact">
            <div class="fact-label">cleanliness</div>
            <div class="fact-value">${'✦'.repeat(p.cleanliness)}${'·'.repeat(5-p.cleanliness)} ${cleanLabel(p.cleanliness)}</div>
          </div>
          <div class="fact">
            <div class="fact-label">social</div>
            <div class="fact-value">${socialLabel(p.socialVibe)}</div>
          </div>
          <div class="fact">
            <div class="fact-label">study</div>
            <div class="fact-value">${studyLabel(p.studyHabits)}</div>
          </div>
          <div class="fact">
            <div class="fact-label">move-in</div>
            <div class="fact-value">${p.moveIn.replace(/-/g, ' ')}</div>
          </div>
          <div class="fact">
            <div class="fact-label">smoking</div>
            <div class="fact-value">${p.smoking === 'no' ? '🚭 no' : p.smoking === 'occasionally' ? '🚬 sometimes' : '🚬 yes'}</div>
          </div>
          <div class="fact">
            <div class="fact-label">pets</div>
            <div class="fact-value">${p.pets === 'yes' ? '🐾 has/open' : p.pets === 'ok' ? '🐾 ok with' : '❌ no pets'}</div>
          </div>
          <div class="fact">
            <div class="fact-label">guests</div>
            <div class="fact-value">${p.guests}</div>
          </div>
          <div class="fact">
            <div class="fact-label">diet</div>
            <div class="fact-value">${p.diet}</div>
          </div>
        </div>
      </div>

      <div class="detail-section">
        <h4>vibes</h4>
        <div class="tag-cloud">
          ${(p.tags || []).map(t => `<span class="tag-pill">${t}</span>`).join('')}
        </div>
      </div>

      <div class="detail-section">
        <h4>compatibility breakdown</h4>
        <div class="compat-breakdown">
          ${breakdown.map(b => `
            <div class="compat-row">
              <span class="compat-row-icon">${b.icon}</span>
              <span class="compat-row-label">${b.label}: ${escapeHtml(b.detail)}</span>
              <span class="compat-row-status ${b.status}">${b.status === 'match' ? '✓' : b.status === 'close' ? '~' : '✗'}</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="detail-section">
        <h4>socials</h4>
        <div class="socials-row">
          ${p.instagram ? `<a class="social-btn social-ig" href="https://instagram.com/${p.instagram}" target="_blank" rel="noopener">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2.2c3.2 0 3.6 0 4.85.07 1.17.05 1.8.25 2.23.41.56.21.96.47 1.38.89.42.42.68.82.89 1.38.16.42.36 1.06.41 2.23.06 1.26.07 1.64.07 4.85s0 3.6-.07 4.85c-.05 1.17-.25 1.8-.41 2.23-.21.56-.47.96-.89 1.38-.42.42-.82.68-1.38.89-.42.16-1.06.36-2.23.41-1.26.06-1.64.07-4.85.07s-3.6 0-4.85-.07c-1.17-.05-1.8-.25-2.23-.41-.56-.21-.96-.47-1.38-.89-.42-.42-.68-.82-.89-1.38-.16-.42-.36-1.06-.41-2.23C2.2 15.6 2.2 15.2 2.2 12s0-3.6.07-4.85c.05-1.17.25-1.8.41-2.23.21-.56.47-.96.89-1.38.42-.42.82-.68 1.38-.89.42-.16 1.06-.36 2.23-.41C8.4 2.2 8.8 2.2 12 2.2zm0 2.16c-3.16 0-3.53.01-4.77.07-1.06.05-1.64.22-2.02.37-.51.2-.87.43-1.25.81s-.61.74-.81 1.25c-.15.38-.32.96-.37 2.02C2.72 8.47 2.7 8.84 2.7 12s.01 3.53.07 4.77c.05 1.06.22 1.64.37 2.02.2.51.43.87.81 1.25s.74.61 1.25.81c.38.15.96.32 2.02.37 1.24.06 1.61.07 4.77.07s3.53-.01 4.77-.07c1.06-.05 1.64-.22 2.02-.37.51-.2.87-.43 1.25-.81s.61-.74.81-1.25c.15-.38.32-.96.37-2.02.06-1.24.07-1.61.07-4.77s-.01-3.53-.07-4.77c-.05-1.06-.22-1.64-.37-2.02-.2-.51-.43-.87-.81-1.25s-.74-.61-1.25-.81c-.38-.15-.96-.32-2.02-.37-1.24-.06-1.61-.07-4.77-.07zM12 6.8a5.2 5.2 0 1 1 0 10.4 5.2 5.2 0 0 1 0-10.4zm0 2.16a3.04 3.04 0 1 0 0 6.08 3.04 3.04 0 0 0 0-6.08zm5.4-2.4a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4z"/></svg>
            @${p.instagram}
          </a>` : ''}
          ${p.spotify ? `<span class="social-btn social-spotify">🎵 ${p.spotify}</span>` : ''}
          <span class="social-btn">🔒 verified ${p.school}</span>
        </div>
      </div>
    </div>
  `;

  $('#detail-close').onclick = () => view.classList.add('hidden');

  // Action buttons
  const liked = state.swipes[p.id] === 'like' || state.swipes[p.id] === 'super';
  const matched = state.matches.includes(p.id);
  if (readOnly || matched) {
    actions.innerHTML = `
      <button class="action-btn big like" id="detail-chat">💬 send message</button>
    `;
    $('#detail-chat').onclick = () => { view.classList.add('hidden'); openChat(p.id); };
  } else {
    actions.innerHTML = `
      <button class="action-btn" id="detail-pass" style="background:white;color:var(--pass);border:1px solid var(--border)">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.8"><path d="M6 6l12 12M18 6 6 18" stroke-linecap="round"/></svg>
      </button>
      <button class="action-btn big like" id="detail-like">💖 like ${p.name}</button>
      <button class="action-btn" id="detail-super" style="color:var(--super);background:white">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.9 5.8 21.3l2.4-7.4L2 9.4h7.6z"/></svg>
      </button>
    `;
    $('#detail-pass').onclick = () => { view.classList.add('hidden'); handleDetailAction(p, 'pass'); };
    $('#detail-like').onclick = () => { view.classList.add('hidden'); handleDetailAction(p, 'like'); };
    $('#detail-super').onclick = () => { view.classList.add('hidden'); handleDetailAction(p, 'super'); };
  }

  view.classList.remove('hidden');
}

function handleDetailAction(p, action) {
  // Mimic card fly but without card present — just record swipe
  const topCard = $('.card[data-stack="0"]');
  if (topCard && topCard.dataset.id === p.id) {
    flyCard(topCard, action);
  } else {
    state.swipes[p.id] = action;
    state.stackHistory.push({ id: p.id, action });
    if (action === 'like' || action === 'super') {
      const { score } = compatibility(state.user, p);
      const reciprocity = 0.25 + (score / 100) * 0.5 + (action === 'super' ? 0.3 : 0);
      if (Math.random() < reciprocity) {
        state.matches.unshift(p.id);
        setTimeout(() => showMatchModal(p), 300);
      }
    }
    save();
    renderCardStack();
    updateMatchBadge();
  }
}

// ---------- Filters sheet ----------
function openFilters() {
  const modal = $('#filter-modal');
  syncFilterUI();
  modal.classList.remove('hidden');

  const budgetEl = $('#filter-budget');
  const compatEl = $('#filter-compat');
  budgetEl.oninput = () => {
    $('#filter-budget-val').textContent = fmtMoney(budgetEl.value);
    updateFilterCount({ budgetMax: +budgetEl.value });
  };
  compatEl.oninput = () => {
    $('#filter-compat-val').textContent = compatEl.value + '%';
    updateFilterCount({ compatMin: +compatEl.value });
  };

  $$('.pill-group').forEach(group => {
    const filter = group.dataset.filter;
    $$('.pill', group).forEach(p => {
      p.onclick = () => {
        $$('.pill', group).forEach(x => x.classList.remove('active'));
        p.classList.add('active');
        const val = p.dataset.value;
        updateFilterCount({ [filter]: filter === 'cleanlinessMin' ? +val : val });
      };
    });
  });

  $('#filter-reset').onclick = () => {
    state.filters = DEFAULT_STATE().filters;
    syncFilterUI();
    updateFilterCount();
  };

  $('#filter-apply').onclick = () => {
    // Commit tentative filter values
    state.filters.budgetMax = +budgetEl.value;
    state.filters.compatMin = +compatEl.value;
    $$('.pill-group').forEach(group => {
      const active = $('.pill.active', group);
      if (active) {
        const val = active.dataset.value;
        state.filters[group.dataset.filter] = group.dataset.filter === 'cleanlinessMin' ? +val : val;
      }
    });
    save();
    modal.classList.add('hidden');
    renderCardStack();
    toast('filters applied ✨');
  };
}

function syncFilterUI() {
  const f = state.filters;
  $('#filter-budget').value = f.budgetMax;
  $('#filter-budget-val').textContent = fmtMoney(f.budgetMax);
  $('#filter-compat').value = f.compatMin;
  $('#filter-compat-val').textContent = f.compatMin + '%';

  $$('.pill-group').forEach(group => {
    const filter = group.dataset.filter;
    const val = String(f[filter]);
    $$('.pill', group).forEach(p => {
      p.classList.toggle('active', p.dataset.value === val);
    });
  });

  updateFilterCount();
}

function updateFilterCount(override = {}) {
  const merged = { ...state.filters, ...override };
  const me = state.user;
  const count = PROFILES
    .filter(p => !state.swipes[p.id])
    .filter(p => p.budget.min <= merged.budgetMax)
    .filter(p => merged.sleepSchedule === 'any' || p.sleepSchedule === merged.sleepSchedule)
    .filter(p => p.cleanliness >= merged.cleanlinessMin)
    .filter(p => merged.smoking === 'any' || p.smoking === merged.smoking)
    .filter(p => merged.pets === 'any' || p.pets === merged.pets)
    .filter(p => merged.gender === 'any' || p.gender === merged.gender)
    .filter(p => !me || compatibility(me, p).score >= merged.compatMin)
    .length;
  $('#filter-count').textContent = count;
}

// ---------- Search overlay ----------
function openSearch() {
  const view = $('#search-view');
  view.classList.remove('hidden');
  $('#search-input').focus();
  runSearch('');
}
function runSearch(q) {
  const el = $('#search-results');
  q = q.trim().toLowerCase();
  const list = q ? PROFILES.filter(p =>
    p.name.toLowerCase().includes(q) ||
    p.school.toLowerCase().includes(q) ||
    p.major.toLowerCase().includes(q) ||
    p.neighborhood.toLowerCase().includes(q) ||
    p.bio.toLowerCase().includes(q) ||
    (p.tags || []).some(t => t.toLowerCase().includes(q)) ||
    (p.instagram || '').toLowerCase().includes(q)
  ) : PROFILES;

  if (!list.length) {
    el.innerHTML = `<div class="search-empty">no matches for "${escapeHtml(q)}"</div>`;
    return;
  }

  el.innerHTML = list.map(p => {
    const [g1, g2] = gradientColors(p.gradient);
    return `
      <div class="search-result" data-open-profile="${p.id}">
        <div class="search-avatar" style="--g1:${g1};--g2:${g2}">${initials(p.name)}</div>
        <div class="search-result-info">
          <div class="search-result-name">${p.name} · ${p.age}</div>
          <div class="search-result-sub">${p.year} · ${p.major} · ${p.neighborhood}${p.instagram ? ' · @' + p.instagram : ''}</div>
        </div>
      </div>`;
  }).join('');

  $$('[data-open-profile]', el).forEach(x => {
    x.onclick = () => {
      $('#search-view').classList.add('hidden');
      openProfileDetail(x.dataset.openProfile);
    };
  });
}

// ---------- Profile (me) view ----------
function renderProfileView() {
  const u = state.user;
  if (!u) return;
  const header = $('#me-header');
  const body = $('#me-body');
  const [g1, g2] = gradientColors(u.gradient);
  header.style.cssText = `--g1:${g1};--g2:${g2}`;

  const matchesCount = state.matches.length;
  const likedCount = Object.values(state.swipes).filter(s => s === 'like' || s === 'super').length;
  const seenCount = Object.keys(state.swipes).length;

  header.innerHTML = `
    <div class="profile-me-row">
      <div class="profile-me-avatar">${initials(u.name)}</div>
      <div class="profile-me-info">
        <div class="profile-me-name">${u.name}, ${u.age}</div>
        <div class="profile-me-sub">${u.year} · ${u.major} · ${u.school}</div>
      </div>
    </div>
    <div class="profile-me-stats">
      <div class="profile-me-stat">
        <div class="profile-me-stat-n">${matchesCount}</div>
        <div class="profile-me-stat-l">matches</div>
      </div>
      <div class="profile-me-stat">
        <div class="profile-me-stat-n">${likedCount}</div>
        <div class="profile-me-stat-l">liked</div>
      </div>
      <div class="profile-me-stat">
        <div class="profile-me-stat-n">${seenCount}</div>
        <div class="profile-me-stat-l">seen</div>
      </div>
    </div>
    <div class="profile-actions">
      <button class="primary" id="me-edit">edit profile</button>
      <button id="me-share">share roomi 🔗</button>
    </div>
  `;

  body.innerHTML = `
    <div class="profile-section">
      <h4>bio</h4>
      <p class="profile-bio-text">${escapeHtml(u.bio || '(no bio yet)')}</p>
      ${u.instagram ? `<div style="margin-top:10px"><a class="social-btn social-ig" href="https://instagram.com/${u.instagram}" target="_blank" rel="noopener">@${u.instagram}</a></div>` : ''}
    </div>

    <div class="profile-section">
      <h4>lifestyle</h4>
      <div class="profile-row"><span class="profile-row-label">budget</span><span class="profile-row-value">${fmtBudget(u.budget)}</span></div>
      <div class="profile-row"><span class="profile-row-label">sleep</span><span class="profile-row-value">${sleepLabel(u.sleepSchedule)}</span></div>
      <div class="profile-row"><span class="profile-row-label">cleanliness</span><span class="profile-row-value">${'✦'.repeat(u.cleanliness)}${'·'.repeat(5-u.cleanliness)} ${cleanLabel(u.cleanliness)}</span></div>
      <div class="profile-row"><span class="profile-row-label">social vibe</span><span class="profile-row-value">${socialLabel(u.socialVibe)}</span></div>
      <div class="profile-row"><span class="profile-row-label">move-in</span><span class="profile-row-value">${(u.moveIn || 'flexible').replace(/-/g, ' ')}</span></div>
    </div>

    <div class="profile-section">
      <h4>your vibes</h4>
      <div class="tag-cloud">
        ${(u.tags || []).map(t => `<span class="tag-pill">${t}</span>`).join('') || '<p class="muted">add vibes in edit profile</p>'}
      </div>
    </div>

    <div class="profile-section">
      <h4>settings</h4>
      <div class="profile-settings">
        <div class="settings-row" id="settings-filters">
          <span class="settings-row-icon">🎛️</span>
          <span class="settings-row-label">discover filters</span>
          <span class="settings-row-chev">›</span>
        </div>
        <div class="settings-row" id="settings-reset">
          <span class="settings-row-icon">♻️</span>
          <span class="settings-row-label">reset discover stack</span>
          <span class="settings-row-chev">›</span>
        </div>
        <div class="settings-row" id="settings-logout">
          <span class="settings-row-icon">🚪</span>
          <span class="settings-row-label">start fresh (clear everything)</span>
          <span class="settings-row-chev">›</span>
        </div>
      </div>
    </div>
  `;

  $('#me-edit').onclick = openEditProfile;
  $('#me-share').onclick = () => {
    if (navigator.share) {
      navigator.share({ title: 'roomi', text: 'find your perfect roommate 🏡', url: location.href }).catch(()=>{});
    } else {
      navigator.clipboard?.writeText(location.href);
      toast('link copied ✨');
    }
  };
  $('#settings-filters').onclick = openFilters;
  $('#settings-reset').onclick = () => {
    state.swipes = {};
    state.stackHistory = [];
    save();
    renderCardStack();
    toast('stack reset — go swipe!');
    switchView('discover');
  };
  $('#settings-logout').onclick = () => {
    if (confirm('clear everything and start over?')) {
      localStorage.removeItem(STORAGE_KEY);
      location.reload();
    }
  };
}

// ---------- Edit profile ----------
function openEditProfile() {
  const view = $('#edit-profile');
  const body = $('#edit-body');
  const u = state.user;

  body.innerHTML = `
    <label class="field">
      <span class="label">name</span>
      <input type="text" id="ep-name" value="${escapeHtml(u.name)}" maxlength="20">
    </label>
    <div class="row">
      <label class="field flex-1">
        <span class="label">age</span>
        <input type="number" id="ep-age" value="${u.age}" min="17" max="40">
      </label>
      <label class="field flex-1">
        <span class="label">year</span>
        <select id="ep-year">
          ${['Freshman','Sophomore','Junior','Senior','Grad','Transfer'].map(y =>
            `<option value="${y}" ${u.year===y?'selected':''}>${y}</option>`).join('')}
        </select>
      </label>
    </div>
    <label class="field">
      <span class="label">major</span>
      <input type="text" id="ep-major" value="${escapeHtml(u.major)}" maxlength="32">
    </label>
    <label class="field">
      <span class="label">school</span>
      <input type="text" id="ep-school" value="${escapeHtml(u.school)}" maxlength="32">
    </label>
    <label class="field">
      <span class="label">bio <span class="label-sub"><span id="ep-bio-count">${(u.bio||'').length}</span>/160</span></span>
      <textarea id="ep-bio" maxlength="160" rows="3">${escapeHtml(u.bio || '')}</textarea>
    </label>
    <label class="field">
      <span class="label">instagram</span>
      <div class="prefix-input">
        <span class="prefix">@</span>
        <input type="text" id="ep-ig" value="${escapeHtml(u.instagram || '')}" maxlength="30">
      </div>
    </label>

    <div class="field">
      <span class="label">budget <span class="label-sub" id="ep-budget-val">${fmtBudget(u.budget)}</span></span>
      <div class="dual-slider">
        <input type="range" id="ep-budget-min" min="400" max="3000" step="50" value="${u.budget.min}">
        <input type="range" id="ep-budget-max" min="400" max="3000" step="50" value="${u.budget.max}">
        <div class="track"><div class="track-fill" id="ep-budget-fill"></div></div>
      </div>
    </div>

    <div class="field">
      <span class="label">sleep schedule</span>
      <div class="option-grid" data-field="sleepSchedule">
        <button class="option ${u.sleepSchedule==='early-bird'?'active':''}" data-value="early-bird"><span class="option-emoji">🌅</span><span class="option-label">early bird</span></button>
        <button class="option ${u.sleepSchedule==='flexible'?'active':''}" data-value="flexible"><span class="option-emoji">🌤️</span><span class="option-label">flex</span></button>
        <button class="option ${u.sleepSchedule==='night-owl'?'active':''}" data-value="night-owl"><span class="option-emoji">🌙</span><span class="option-label">night owl</span></button>
      </div>
    </div>

    <div class="field">
      <span class="label">cleanliness <span class="label-sub" id="ep-clean-val">${cleanLabel(u.cleanliness)}</span></span>
      <input type="range" id="ep-clean" min="1" max="5" value="${u.cleanliness}" class="slider">
    </div>

    <div class="field">
      <span class="label">social vibe</span>
      <div class="option-grid" data-field="socialVibe">
        <button class="option ${u.socialVibe==='homebody'?'active':''}" data-value="homebody"><span class="option-emoji">🍵</span><span class="option-label">homebody</span></button>
        <button class="option ${u.socialVibe==='balanced'?'active':''}" data-value="balanced"><span class="option-emoji">🎧</span><span class="option-label">balanced</span></button>
        <button class="option ${u.socialVibe==='social'?'active':''}" data-value="social"><span class="option-emoji">🎉</span><span class="option-label">social</span></button>
      </div>
    </div>

    <div class="field">
      <span class="label">your vibes <span class="label-sub">pick up to 6</span></span>
      <div class="tag-picker" id="ep-tags"></div>
    </div>

    <div class="field">
      <span class="label">vibe color</span>
      <div class="gradient-picker" id="ep-gradient"></div>
    </div>
  `;

  // Fill tags
  const tagPicker = $('#ep-tags');
  tagPicker.innerHTML = ALL_TAGS.map(t => `
    <button class="tag-option ${(u.tags || []).includes(t) ? 'active' : ''}" data-tag="${escapeHtml(t)}">${t}</button>
  `).join('');

  $$('#ep-tags .tag-option').forEach(btn => {
    btn.onclick = () => {
      const activeCount = $$('#ep-tags .tag-option.active').length;
      if (!btn.classList.contains('active') && activeCount >= 6) { toast('max 6 vibes'); return; }
      btn.classList.toggle('active');
    };
  });

  // Gradient picker
  const gp = $('#ep-gradient');
  gp.innerHTML = GRADIENTS.map(g => `
    <div class="gradient-swatch ${u.gradient === g.id ? 'active' : ''}" data-grad="${g.id}" style="background:linear-gradient(135deg, ${g.colors[0]}, ${g.colors[1]})"></div>
  `).join('');
  $$('#ep-gradient .gradient-swatch').forEach(s => {
    s.onclick = () => {
      $$('#ep-gradient .gradient-swatch').forEach(x => x.classList.remove('active'));
      s.classList.add('active');
    };
  });

  // Option grids
  $$('#edit-body .option-grid').forEach(g => {
    $$('.option', g).forEach(opt => {
      opt.onclick = () => {
        $$('.option', g).forEach(x => x.classList.remove('active'));
        opt.classList.add('active');
      };
    });
  });

  // Sliders
  const cleanSlider = $('#ep-clean');
  cleanSlider.oninput = () => { $('#ep-clean-val').textContent = cleanLabel(+cleanSlider.value); };

  const bMin = $('#ep-budget-min');
  const bMax = $('#ep-budget-max');
  const bFill = $('#ep-budget-fill');
  const updateBudget = () => {
    let min = +bMin.value, max = +bMax.value;
    if (min > max - 100) min = max - 100;
    bMin.value = min;
    $('#ep-budget-val').textContent = fmtBudget({ min, max });
    const total = 3000 - 400;
    bFill.style.left = ((min - 400) / total) * 100 + '%';
    bFill.style.width = ((max - min) / total) * 100 + '%';
  };
  bMin.oninput = updateBudget;
  bMax.oninput = updateBudget;
  updateBudget();

  const bioIn = $('#ep-bio');
  bioIn.oninput = () => { $('#ep-bio-count').textContent = bioIn.value.length; };

  $('#edit-close').onclick = () => view.classList.add('hidden');
  $('#edit-save').onclick = () => {
    u.name = $('#ep-name').value.trim() || u.name;
    u.age = +$('#ep-age').value || u.age;
    u.year = $('#ep-year').value;
    u.major = $('#ep-major').value.trim() || u.major;
    u.school = $('#ep-school').value.trim() || u.school;
    u.bio = $('#ep-bio').value.trim();
    u.instagram = $('#ep-ig').value.trim().replace(/^@/, '');
    u.budget = { min: +bMin.value, max: +bMax.value };
    u.cleanliness = +cleanSlider.value;
    $$('#edit-body .option-grid').forEach(g => {
      const active = $('.option.active', g);
      if (active) u[g.dataset.field] = active.dataset.value;
    });
    u.tags = $$('#ep-tags .tag-option.active').map(x => x.dataset.tag);
    const activeGrad = $('#ep-gradient .gradient-swatch.active');
    if (activeGrad) u.gradient = activeGrad.dataset.grad;
    save();
    renderProfileView();
    view.classList.add('hidden');
    toast('profile saved ✨');
  };

  view.classList.remove('hidden');
}

// ---------- Onboarding ----------
function startOnboarding() {
  // Fresh onboarding state
  onboardData = {
    name: '',
    age: 20,
    year: 'Junior',
    major: '',
    school: 'UCSD',
    sleepSchedule: 'flexible',
    cleanliness: 4,
    socialVibe: 'balanced',
    budget: { min: 800, max: 1400 },
    moveIn: 'next-month',
    dealbreakers: {},
    tags: [],
    bio: '',
    instagram: '',
    gradient: 'rose',
  };

  goToStep(1);

  // Event delegation — works even if DOM gets re-rendered
  if (!document._onboardDelegate) {
    document._onboardDelegate = true;
    document.addEventListener('click', (e) => {
      const onboarding = document.getElementById('onboarding');
      if (!onboarding || onboarding.classList.contains('hidden')) return;

      const nextBtn = e.target.closest('[data-next]');
      if (nextBtn) {
        e.preventDefault();
        const next = +nextBtn.dataset.next;
        if (!validateStep(currentStep)) return;
        captureStep(currentStep);
        goToStep(next);
        return;
      }

      const backBtn = e.target.closest('[data-back]');
      if (backBtn) {
        e.preventDefault();
        goToStep(+backBtn.dataset.back);
        return;
      }

      const skipBtn = e.target.closest('#skip-onboard');
      if (skipBtn) {
        e.preventDefault();
        onboardData.name = onboardData.name || 'You';
        onboardData.major = onboardData.major || 'Undeclared';
        finishOnboarding();
        return;
      }

      const finishBtn = e.target.closest('#finish-onboard');
      if (finishBtn) {
        e.preventDefault();
        captureStep(5);
        if (!onboardData.name) onboardData.name = 'You';
        if (!onboardData.major) onboardData.major = 'Undeclared';
        finishOnboarding();
        return;
      }

      // Option grids (sleep, social, move-in)
      const opt = e.target.closest('#onboarding .option');
      if (opt) {
        const grid = opt.closest('.option-grid, .option-grid-3');
        if (grid && grid.dataset.field) {
          $$('.option', grid).forEach(x => x.classList.remove('active'));
          opt.classList.add('active');
          onboardData[grid.dataset.field] = opt.dataset.value;
        }
        return;
      }

      // Tag picker
      const tagBtn = e.target.closest('#tag-picker .tag-option');
      if (tagBtn) {
        const isActive = tagBtn.classList.contains('active');
        if (!isActive && onboardData.tags.length >= 6) { toast('max 6 vibes'); return; }
        tagBtn.classList.toggle('active');
        const tag = tagBtn.dataset.tag;
        if (isActive) onboardData.tags = onboardData.tags.filter(t => t !== tag);
        else onboardData.tags.push(tag);
        return;
      }

      // Gradient picker
      const swatch = e.target.closest('#gradient-picker .gradient-swatch');
      if (swatch) {
        $$('#gradient-picker .gradient-swatch').forEach(x => x.classList.remove('active'));
        swatch.classList.add('active');
        onboardData.gradient = swatch.dataset.grad;
        return;
      }
    });
  }

  // Set initial active state on option grids
  $$('#onboarding .option-grid, #onboarding .option-grid-3').forEach(g => {
    const field = g.dataset.field;
    $$('.option', g).forEach(opt => {
      if (opt.dataset.value === onboardData[field]) opt.classList.add('active');
    });
  });

  // Cleanliness slider
  const cleanSlider = $('#onboard-clean');
  cleanSlider.oninput = () => {
    onboardData.cleanliness = +cleanSlider.value;
    $('#clean-val').textContent = cleanLabel(+cleanSlider.value);
  };

  // Budget dual slider
  const bMin = $('#budget-min');
  const bMax = $('#budget-max');
  const bFill = $('#budget-fill');
  const updateBudget = () => {
    let min = +bMin.value, max = +bMax.value;
    if (min > max - 100) min = max - 100;
    bMin.value = min;
    onboardData.budget = { min, max };
    $('#budget-val').textContent = fmtBudget({ min, max });
    const total = 3000 - 400;
    bFill.style.left = ((min - 400) / total) * 100 + '%';
    bFill.style.width = ((max - min) / total) * 100 + '%';
  };
  bMin.oninput = updateBudget;
  bMax.oninput = updateBudget;
  updateBudget();

  // Deal breakers
  $$('[data-dealbreaker]').forEach(cb => {
    cb.onchange = () => {
      onboardData.dealbreakers[cb.dataset.dealbreaker] = cb.checked;
    };
  });

  // Tag picker
  const tp = $('#tag-picker');
  tp.innerHTML = ALL_TAGS.map(t => `
    <button class="tag-option" data-tag="${escapeHtml(t)}">${t}</button>
  `).join('');
  $$('#tag-picker .tag-option').forEach(btn => {
    btn.onclick = () => {
      const isActive = btn.classList.contains('active');
      if (!isActive && onboardData.tags.length >= 6) { toast('max 6 vibes'); return; }
      btn.classList.toggle('active');
      const tag = btn.dataset.tag;
      if (isActive) {
        onboardData.tags = onboardData.tags.filter(t => t !== tag);
      } else {
        onboardData.tags.push(tag);
      }
    };
  });

  // Bio
  const bioEl = $('#onboard-bio');
  bioEl.oninput = () => {
    onboardData.bio = bioEl.value;
    $('#bio-count').textContent = bioEl.value.length;
  };

  // Instagram
  $('#onboard-ig').oninput = (e) => { onboardData.instagram = e.target.value.trim().replace(/^@/, ''); };

  // Gradient picker
  const gp = $('#gradient-picker');
  gp.innerHTML = GRADIENTS.map(g => `
    <div class="gradient-swatch ${onboardData.gradient === g.id ? 'active' : ''}" data-grad="${g.id}" style="background:linear-gradient(135deg, ${g.colors[0]}, ${g.colors[1]})"></div>
  `).join('');
  $$('#gradient-picker .gradient-swatch').forEach(s => {
    s.onclick = () => {
      $$('#gradient-picker .gradient-swatch').forEach(x => x.classList.remove('active'));
      s.classList.add('active');
      onboardData.gradient = s.dataset.grad;
    };
  });

  $('#finish-onboard').onclick = () => {
    captureStep(5);
    if (!onboardData.name) onboardData.name = 'You';
    if (!onboardData.major) onboardData.major = 'Undeclared';
    finishOnboarding();
  };
}

let currentStep = 1;
let onboardData = {};

function goToStep(n) {
  currentStep = n;
  $$('.onboard-step').forEach(s => s.classList.remove('active'));
  $(`[data-step="${n}"]`).classList.add('active');
}

function validateStep(step) {
  if (step === 2) {
    if (!$('#onboard-name').value.trim()) { toast('what should we call you?'); $('#onboard-name').focus(); return false; }
    if (!$('#onboard-age').value) { toast('how old are you?'); $('#onboard-age').focus(); return false; }
  }
  return true;
}

function captureStep(step) {
  if (step === 2) {
    onboardData.name = $('#onboard-name').value.trim();
    onboardData.age = +$('#onboard-age').value || 20;
    onboardData.year = $('#onboard-year').value;
    onboardData.major = $('#onboard-major').value.trim();
    onboardData.school = $('#onboard-school').value.trim() || 'UCSD';
  }
}

function finishOnboarding() {
  state.user = {
    id: 'me',
    ...onboardData,
    pronouns: 'you',
    gender: 'unspecified',
    neighborhood: 'nearby',
    studyHabits: 'cafe',
    smoking: onboardData.dealbreakers?.smoking ? 'no' : 'sometimes',
    drinking: 'occasionally',
    pets: 'ok',
    guests: 'occasional',
    diet: 'anything',
    emoji: '✨',
  };
  save();
  $('#onboarding').classList.add('hidden');
  $('#main-app').classList.remove('hidden');
  switchView('discover');
  renderCardStack();
  renderProfileView();
  updateMatchBadge();
}

// ---------- Navigation ----------
function switchView(name) {
  $$('.view').forEach(v => v.classList.remove('active'));
  $(`#${name}-view`).classList.add('active');
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'matches') renderMatches();
  if (name === 'profile') renderProfileView();
  if (name === 'discover') renderCardStack();
}

// ---------- Wire everything up ----------
function init() {
  if (!state.user) {
    $('#onboarding').classList.remove('hidden');
    $('#main-app').classList.add('hidden');
    startOnboarding();
  } else {
    $('#onboarding').classList.add('hidden');
    $('#main-app').classList.remove('hidden');
    renderCardStack();
    renderProfileView();
    updateMatchBadge();
  }

  // Bottom nav
  $$('.nav-btn').forEach(b => {
    b.onclick = () => switchView(b.dataset.view);
  });

  // Action buttons
  $('#act-like').onclick = () => triggerSwipe('like');
  $('#act-pass').onclick = () => triggerSwipe('pass');
  $('#act-super').onclick = () => triggerSwipe('super');
  $('#act-rewind').onclick = rewindLastSwipe;
  $('#act-boost').onclick = () => toast('boost coming soon ✨');

  $('#reset-stack').onclick = () => {
    state.swipes = {};
    state.stackHistory = [];
    save();
    renderCardStack();
    toast('stack reset!');
  };

  // Filters
  $('#filter-btn').onclick = openFilters;
  $('#filter-modal').onclick = (e) => {
    if (e.target.id === 'filter-modal') e.target.classList.add('hidden');
  };

  // Search
  $('#search-btn').onclick = openSearch;
  $('#search-close').onclick = () => $('#search-view').classList.add('hidden');
  $('#search-input').oninput = (e) => runSearch(e.target.value);

  // Match tabs
  $$('.match-tab').forEach(t => {
    t.onclick = () => {
      $$('.match-tab').forEach(x => x.classList.remove('active'));
      t.classList.add('active');
      renderMatches();
    };
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const discoverActive = $('#discover-view.active');
    if (!discoverActive || $('.modal:not(.hidden)') || $('.full-screen:not(.hidden)')) return;
    if (e.key === 'ArrowRight') triggerSwipe('like');
    else if (e.key === 'ArrowLeft') triggerSwipe('pass');
    else if (e.key === 'ArrowUp') triggerSwipe('super');
    else if (e.key === 'ArrowDown') rewindLastSwipe();
  });
}

init();
