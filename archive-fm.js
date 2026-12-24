import { broadcastAt } from './archive-schedule.mjs';
import { audioRoot, firebaseConfig } from './archive-config.js';

const byId = id => document.getElementById(id);
const radio = byId('radio');
const tune = byId('tune');
const ears = byId('ears');
const status = byId('status');
const feed = byId('feed');
const post = byId('post');
const nickname = byId('nickname');
const chatStatus = byId('chat-status');
const messageInput = byId('message');
nickname.value = localStorage.getItem('bitfest-nickname') || '';

let clockOffset = 0;
let wanted = false;
let leaving = false;
let muffled = false;
let loaded = null;
let generation = 0;
let fadeFrame;
let resolveFade;
let refreshSocial = () => {};
let sendComment;
const position = () => broadcastAt(Date.now() + clockOffset);
const playing = () => wanted && !leaving && !radio.paused && !radio.seeking && radio.readyState >= 3;
const targetVolume = () => muffled ? 0.05 : 1;

function fade(to, duration) {
  cancelAnimationFrame(fadeFrame);
  resolveFade?.();
  const start = performance.now();
  const from = radio.volume;
  return new Promise(resolve => {
    resolveFade = resolve;
    function step(now) {
      const fraction = Math.min(1, (now - start) / duration);
      radio.volume = from + (to - from) * fraction;
      if (fraction < 1) fadeFrame = requestAnimationFrame(step);
      else resolve();
    }
    fadeFrame = requestAnimationFrame(step);
  });
}

function paint() {
  document.body.classList.toggle('is-playing', playing());
  tune.textContent = wanted ? 'Tune out' : 'Tune in';
  post.disabled = !sendComment || !playing();
  refreshSocial();
}

function stop(text) {
  ++generation;
  wanted = false;
  loaded = null;
  radio.pause();
  radio.removeAttribute('src');
  radio.load();
  status.textContent = text;
  paint();
}

function seekLive(seconds) {
  const end = Number.isFinite(radio.duration) ? radio.duration : Infinity;
  radio.currentTime = Math.max(0, Math.min(seconds, end - 0.04));
}

function sync() {
  if (!wanted || leaving) return;
  const live = position();
  if (loaded?.key !== live.key) {
    const request = ++generation;
    loaded = live;
    radio.muted = true;
    radio.src = audioRoot + live.recording.id + '.mp3';
    status.textContent = 'Tuning in…';
    radio.play().catch(error => {
      if (request !== generation) return;
      stop(error.name === 'NotAllowedError'
        ? 'Press Tune in to start the broadcast.'
        : 'The recording could not be loaded. Tune in to retry.');
    });
    paint();
  } else if (radio.readyState >= 1 && !radio.seeking && !radio.ended &&
      Math.abs(radio.currentTime - live.seconds) > 2) {
    seekLive(live.seconds);
  }
}

function onAir() {
  if (!playing() || loaded?.key !== position().key) return;
  if (radio.muted) {
    radio.volume = 0;
    radio.muted = false;
    fade(targetVolume(), 900);
  }
  status.textContent = 'Tuned in live';
  paint();
}

radio.addEventListener('loadedmetadata', () => {
  const live = position();
  if (wanted && loaded?.key === live.key) seekLive(live.seconds);
  else sync();
});
radio.addEventListener('playing', onAir);
radio.addEventListener('seeked', onAir);
radio.addEventListener('seeking', paint);
radio.addEventListener('waiting', paint);
radio.addEventListener('pause', () => {
  if (wanted && !leaving && radio.paused && !radio.ended && status.textContent === 'Tuned in live') {
    stop('Press Tune in to resume the live broadcast.');
  } else {
    paint();
  }
});
radio.addEventListener('ended', () => { paint(); sync(); });
radio.addEventListener('error', () => {
  if (wanted && radio.error) stop('The recording could not be loaded. Tune in to retry.');
});

function start() {
  wanted = true;
  sync();
}
tune.addEventListener('click', () => {
  if (leaving) return;
  if (wanted) stop('Tune in to hear the live archive.');
  else start();
});
ears.addEventListener('click', () => {
  if (leaving) return;
  muffled = !muffled;
  ears.setAttribute('aria-pressed', String(muffled));
  ears.textContent = muffled ? 'Take fingers out of ears' : 'Put fingers in ears';
  if (playing()) fade(targetVolume(), 250);
});

for (const link of document.querySelectorAll('.stage-nav a:not([aria-current])')) {
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (leaving) return;
    sessionStorage.setItem('bitfest-tent-switch', JSON.stringify({ autojoin: wanted, at: Date.now() }));
    leaving = true;
    const departure = wanted ? Promise.race([fade(0, 750), new Promise(resolve => setTimeout(resolve, 800))]) : Promise.resolve();
    departure.then(() => {
      stop('Tune in to hear the live archive.');
      location.href = link.href;
    });
  });
}
addEventListener('pageshow', event => {
  if (event.persisted) {
    leaving = false;
    paint();
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { sync(); paint(); }, 500);

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const meters = [...document.querySelectorAll('.meter')];
function drawMeters(now) {
  for (const [channel, meter] of meters.entries()) {
    const movement = Math.sin(now / 210 + channel) * 14 + Math.sin(now / 91 + channel * 2) * 8;
    const angle = playing() ? (reducedMotion.matches ? -12 : -4 + movement) : -47;
    meter.style.setProperty('--needle', angle + 'deg');
  }
  requestAnimationFrame(drawMeters);
}
requestAnimationFrame(drawMeters);

let posting = false;
byId('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!playing() || !sendComment || posting) return;
  const name = nickname.value.trim().replace(/\s+/g, ' ');
  const text = messageInput.value.trim();
  const live = position();
  if (!name || !text || loaded?.key !== live.key) return;
  const offset = Math.min(Math.floor(radio.currentTime * 1000), Math.floor((live.recording.duration - 1) / 1000));
  posting = true;
  try {
    await sendComment(live.recording.id, { nickname: name, text, offset });
    localStorage.setItem('bitfest-nickname', name);
    if (messageInput.value.trim() === text) messageInput.value = '';
    chatStatus.textContent = 'Comment posted.';
  } catch {
    chatStatus.textContent = 'Could not post the comment. Try again.';
  } finally {
    posting = false;
  }
});

async function connectChat() {
  const base = 'https://www.gstatic.com/firebasejs/11.10.0/';
  const [{ initializeApp }, { getAuth, signInAnonymously }, database] = await Promise.all([
    import(base + 'firebase-app.js'),
    import(base + 'firebase-auth.js'),
    import(base + 'firebase-database.js'),
  ]);
  const { getDatabase, ref, onValue, set, push, onDisconnect, serverTimestamp,
    query, orderByChild, endAt, limitToLast } = database;
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  await auth.authStateReady();
  const user = auth.currentUser || (await signInAnonymously(auth)).user;
  const db = getDatabase(app);
  onValue(ref(db, '.info/serverTimeOffset'), snapshot => {
    clockOffset = Number(snapshot.val()) || 0;
    sync();
  });

  const presence = ref(db, 'archivePresence');
  const session = push(ref(db, 'archivePresence/' + user.uid));
  let connected = false;
  let markedListening = false;
  let disconnectVersion = 0;
  function updatePresence(force = false) {
    if (!connected) return;
    const listening = playing();
    if (!force && listening === markedListening) return;
    markedListening = listening;
    set(session, listening ? { updatedAt: serverTimestamp() } : null).catch(() => {
      markedListening = false;
    });
  }
  onValue(ref(db, '.info/connected'), async snapshot => {
    const version = ++disconnectVersion;
    connected = false;
    if (!snapshot.val()) return;
    try {
      await onDisconnect(session).remove();
      if (version !== disconnectVersion) return;
      connected = true;
      updatePresence(true);
    } catch {
      byId('listeners').textContent = '';
    }
  });
  onValue(presence, snapshot => {
    let count = 0;
    snapshot.forEach(userSessions => {
      if (userSessions.size > 0) count++;
    });
    byId('listeners').textContent = count === 1 ? '1 listener' : count + ' listeners';
  }, () => { byId('listeners').textContent = ''; });

  let unsubscribe = () => {};
  let activeRecording;
  let ceiling;
  let history = [];
  let rendered = '';
  let queryVersion = 0;
  let chatAvailable = false;

  function render(offset) {
    const visible = history.filter(row => row.offset <= offset).slice(-50);
    const signature = visible.map(row => row.id).join(',');
    if (signature === rendered) return;
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 30;
    rendered = signature;
    feed.replaceChildren(...visible.map(row => {
      const item = document.createElement('li');
      const author = document.createElement('strong');
      author.textContent = row.nickname;
      item.append(author, ' · ' + row.text);
      return item;
    }));
    if (atBottom) feed.scrollTop = feed.scrollHeight;
  }

  refreshSocial = () => {
    updatePresence();
    if (!playing() || loaded?.key !== position().key) {
      if (activeRecording) {
        ++queryVersion;
        unsubscribe();
        activeRecording = null;
        history = [];
        render(-1);
      }
      post.disabled = true;
      return;
    }
    const id = loaded.recording.id;
    const offset = Math.floor(radio.currentTime * 1000);
    if (id !== activeRecording || offset > ceiling || offset <= ceiling - 15000) {
      const changedRecording = id !== activeRecording;
      unsubscribe();
      const version = ++queryVersion;
      activeRecording = id;
      ceiling = (Math.floor(offset / 15000) + 1) * 15000;
      if (changedRecording) {
        history = [];
        chatAvailable = false;
        chatStatus.textContent = 'Loading replay chat…';
      }
      unsubscribe = onValue(query(ref(db, 'archiveComments/' + id),
        orderByChild('offset'), endAt(ceiling), limitToLast(150)), snapshot => {
        if (version !== queryVersion) return;
        history = [];
        snapshot.forEach(child => { history.push({ ...child.val(), id: child.key }); });
        if (!chatAvailable) chatStatus.textContent = 'Comments appear at their original point in the recording.';
        chatAvailable = true;
        post.disabled = !playing();
        render(Math.floor(radio.currentTime * 1000));
      }, () => {
        if (version !== queryVersion) return;
        chatAvailable = false;
        post.disabled = true;
        chatStatus.textContent = 'Archive chat is unavailable. Check the Firebase rules.';
      });
    }
    post.disabled = !chatAvailable;
    render(offset);
  };
  sendComment = (id, comment) => set(push(ref(db, 'archiveComments/' + id)),
    { ...comment, uid: user.uid, createdAt: serverTimestamp() });
  chatStatus.textContent = 'Tune in to follow the recording’s chat.';
  paint();
}

const stageEntryUrl = new URL(location.href);
const stageEntryAutoplay = stageEntryUrl.searchParams.get('tune') === '1';
if (stageEntryAutoplay) {
  stageEntryUrl.searchParams.delete('tune');
  history.replaceState(history.state, '', stageEntryUrl);
}
let arrival;
try {
  arrival = JSON.parse(sessionStorage.getItem('bitfest-tent-switch') || 'null');
  sessionStorage.removeItem('bitfest-tent-switch');
} catch {}
if (stageEntryAutoplay || (arrival?.autojoin && Date.now() - arrival.at < 15000)) start();
connectChat().catch(() => {
  chatStatus.textContent = 'Chat and listener count are currently unavailable.';
});
