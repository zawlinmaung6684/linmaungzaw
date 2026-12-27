import { PORTFOLIO_SECTIONS } from './content.js';
import {
  initSatellite,
  setExplosion,
  focusSubsystem,
  setXray,
  setShowPins,
  setOrbitMode
} from './satellite.js';

function safeUpdateHash(hash) {
  try {
    const base = window.location.href.split('#')[0];
    const next = hash ? `${base}#${hash}` : base;
    window.history.replaceState(null, '', next);
  } catch (_) {}
}

let activeId = null;
let xray = false;
let showPins = false;
let orbitMode = false;
let isScrubbing = false;

const wrap = document.getElementById('canvas-wrap');
const dock = document.getElementById('dock');
const explodeBar = document.getElementById('explode-bar');
const explodeSlider = document.getElementById('explode-slider');
const explodePct = document.getElementById('explode-pct');
const indexList = document.getElementById('index-list');
const pinsLayer = document.getElementById('pins-layer');
const hoverTag = document.getElementById('hover-tag');
const activePin = document.getElementById('active-pin');
const aboutS1Btn = document.getElementById('btn-about-s1');
const aboutS1Card = document.getElementById('about-s1-card');
const indexMenu = document.getElementById('index-menu');
const indexBtn = document.getElementById('btn-index');
const orbitBtn = document.getElementById('btn-orbit');
const telemetryBar = document.getElementById('telemetry-bar');
const telemLat = document.getElementById('telem-lat');
const telemLon = document.getElementById('telem-lon');
const pinEls = {};

function toggleOrbitMode(enable) {
  const next = typeof enable === 'boolean' ? enable : !orbitMode;
  orbitMode = next;
  if (orbitMode) {
    selectSubsystem(null);
    indexMenu.classList.remove('open');
    setAboutS1Open(false);
    document.body.classList.add('orbit-mode');
    orbitBtn.textContent = 'EXIT ORBIT';
    orbitBtn.classList.add('active');
    telemetryBar.classList.add('visible');
    telemetryBar.setAttribute('aria-hidden', 'false');
    setOrbitMode(true);
  } else {
    document.body.classList.remove('orbit-mode');
    orbitBtn.textContent = 'ORBIT';
    orbitBtn.classList.remove('active');
    telemetryBar.classList.remove('visible');
    telemetryBar.setAttribute('aria-hidden', 'true');
    setOrbitMode(false);
  }
}

function setAboutS1Open(open) {
  aboutS1Card.classList.toggle('open', open);
  aboutS1Card.setAttribute('aria-hidden', String(!open));
  aboutS1Btn.classList.toggle('active', open);
  aboutS1Btn.setAttribute('aria-expanded', String(open));
  if (open) indexMenu.classList.remove('open');
}

function revealControls() {
  document.getElementById('hero-cta').classList.add('hidden');
  dock.classList.add('visible');
  explodeBar.classList.add('visible');
}

function updateSliderUI(val) {
  const clamped = Math.max(0, Math.min(1, val));
  const pct = clamped * 100;
  explodeSlider.value = String(clamped);
  explodeSlider.style.setProperty('--pct', `${pct}%`);
  explodePct.textContent = `${Math.round(pct)}%`;
}

PORTFOLIO_SECTIONS.forEach((sec) => {
  const btn = document.createElement('button');
  btn.className = 'dock-item';
  btn.dataset.id = sec.id;
  btn.innerHTML = `<sup class="sub-idx">${sec.code}</sup>${sec.short}`;
  btn.onclick = () => selectSubsystem(sec.id);
  dock.appendChild(btn);

  const row = document.createElement('button');
  row.className = 'index-row';
  row.innerHTML = `<div><sup class="sub-idx">${sec.code}</sup>${sec.title}</div><span class="index-part">${sec.part.split(' ')[0]}</span>`;
  row.onclick = () => {
    document.getElementById('index-menu').classList.remove('open');
    selectSubsystem(sec.id);
  };
  indexList.appendChild(row);

  const pin = document.createElement('button');
  pin.className = 'pin';
  pin.innerHTML = `<sup class="sub-idx">${sec.code}</sup>${sec.short}`;
  pin.onclick = () => selectSubsystem(sec.id);
  pinsLayer.appendChild(pin);
  pinEls[sec.id] = pin;
});

function renderDossier(sec) {
  const content = document.getElementById('dossier-content');
  const blocksHtml = sec.blocks.map((b) => {
    let inner = `<h3>${b.heading}</h3>`;
    if (b.body) {
      inner += Array.isArray(b.body)
        ? b.body.map((p) => `<p>${p}</p>`).join('')
        : `<p>${b.body}</p>`;
    }
    if (b.list) inner += `<ul>${b.list.map((i) => `<li>${i}</li>`).join('')}</ul>`;
    if (b.milestones) {
      inner += `<div class="milestone-list">${b.milestones.map((m) => {
        const dashIdx = m.heading.indexOf(' — ');
        const headHtml = dashIdx > -1
          ? `<span class="milestone-year">${m.heading.slice(0, dashIdx)}</span>${m.heading.slice(dashIdx)}`
          : m.heading;
        return `<div class="milestone-item"><div class="milestone-head">${headHtml}</div><p>${m.body}</p></div>`;
      }).join('')}</div>`;
    }
    if (b.tags) inner += `<div class="tag-row">${b.tags.map((t) => `<span class="tag">${t}</span>`).join('')}</div>`;
    if (b.email) {
      inner += `<a class="dossier-email" href="mailto:${b.email}">${b.email}</a>`;
    }
    if (b.actions) {
      inner += `<div class="action-row">${b.actions.map((a) =>
        a.copy
          ? `<button class="action-btn" data-copy="${a.copy}">${a.label}</button>`
          : `<a class="action-btn" href="${a.href}" target="_blank" rel="noopener noreferrer">${a.label} ↗</a>`
      ).join('')}</div>`;
    }
    return `<div class="dossier-block">${inner}</div>`;
  }).join('');

  document.getElementById('dossier-meta').textContent = `${sec.code} — ${sec.part}`;
  content.innerHTML = `
    <h2 class="dossier-title">${sec.title}</h2>
    <p class="dossier-subtitle">${sec.subtitle}</p>
    ${blocksHtml}
  `;

  const dossierEl = document.getElementById('dossier');
  const resetScroll = () => {
    if (dossierEl) dossierEl.scrollTop = 0;
    content.scrollTop = 0;
  };
  resetScroll();
  requestAnimationFrame(resetScroll);

  content.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.onclick = () => {
      navigator.clipboard?.writeText(btn.dataset.copy)?.catch(() => {});
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = 'Copy Email'; }, 1400);
    };
  });
}

function syncActiveUI() {
  document.querySelectorAll('.dock-item').forEach((el) => el.classList.toggle('active', el.dataset.id === activeId));
  Object.entries(pinEls).forEach(([id, el]) => el.classList.toggle('active', id === activeId));
}

function selectSubsystem(id) {
  if (!id) {
    activeId = null;
    document.body.classList.remove('dossier-open');
    document.getElementById('dossier').classList.remove('open');
    document.getElementById('dossier').setAttribute('aria-hidden', 'true');
    activePin.classList.remove('visible');
    focusSubsystem(null);
    safeUpdateHash('');
    syncActiveUI();
    return;
  }

  const sec = focusSubsystem(id);
  if (!sec) return;

  activeId = id;
  document.body.classList.add('dossier-open');
  renderDossier(sec);
  document.getElementById('index-menu').classList.remove('open');
  setAboutS1Open(false);
  document.getElementById('dossier').classList.add('open');
  document.getElementById('dossier').setAttribute('aria-hidden', 'false');
  revealControls();
  safeUpdateHash(sec.hash);
  syncActiveUI();
}

initSatellite({
  container: wrap,
  sections: PORTFOLIO_SECTIONS,
  onHover: (id, clientX, clientY) => {
    if (id) {
      const sec = PORTFOLIO_SECTIONS.find((s) => s.id === id);
      hoverTag.innerHTML = `<sup class="sub-idx">${sec.code}</sup>${sec.part}`;
      hoverTag.style.left = `${clientX}px`;
      hoverTag.style.top = `${clientY}px`;
      hoverTag.style.opacity = '1';
    } else {
      hoverTag.style.opacity = '0';
    }
  },
  onSelect: (id) => selectSubsystem(id),
  onPinsUpdate: (positions) => {
    Object.entries(positions).forEach(([id, pos]) => {
      if (!pinEls[id]) return;
      pinEls[id].style.left = `${pos.x}px`;
      pinEls[id].style.top = `${pos.y}px`;
    });
  },
  onExplosionChange: (val) => {
    if (!isScrubbing) updateSliderUI(val);
  },
  onActivePinUpdate: (info) => {
    if (!info || !info.visible) {
      activePin.classList.remove('visible');
      return;
    }
    const sec = PORTFOLIO_SECTIONS.find((s) => s.id === info.id);
    if (!sec) return;
    activePin.innerHTML = `<sup class="sub-idx">${sec.code}</sup>${sec.part}`;
    activePin.style.left = `${info.x}px`;
    activePin.style.top = `${info.y}px`;
    activePin.classList.add('visible');
  },
  onOrbitTelemetry: ({ lat, lon }) => {
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lon >= 0 ? 'E' : 'W';
    telemLat.textContent = `${Math.abs(lat).toFixed(1).padStart(4, '0')}° ${ns}`;
    telemLon.textContent = `${Math.abs(lon).toFixed(1).padStart(5, '0')}° ${ew}`;
  }
});

// Assemble / Disassemble slider scrubbing
explodeSlider.addEventListener('pointerdown', () => { isScrubbing = true; });
explodeSlider.addEventListener('pointerup', () => { isScrubbing = false; });
explodeSlider.addEventListener('pointercancel', () => { isScrubbing = false; });
explodeSlider.addEventListener('change', () => { isScrubbing = false; });
explodeSlider.addEventListener('input', (e) => {
  const val = parseFloat(e.target.value);
  setExplosion(val);
  updateSliderUI(val);
  revealControls();
});

// Events
document.getElementById('btn-explore').onclick = () => {
  setExplosion(1);
  revealControls();
};

document.getElementById('btn-close-dossier').onclick = () => selectSubsystem(null);
indexBtn.onclick = () => {
  const willOpen = !indexMenu.classList.contains('open');
  if (willOpen) setAboutS1Open(false);
  indexMenu.classList.toggle('open', willOpen);
};
aboutS1Btn.onclick = () => setAboutS1Open(!aboutS1Card.classList.contains('open'));
document.getElementById('btn-close-about-s1').onclick = () => setAboutS1Open(false);
orbitBtn.onclick = () => toggleOrbitMode();

document.addEventListener('pointerdown', (e) => {
  if (aboutS1Card.classList.contains('open') && !aboutS1Card.contains(e.target) && !aboutS1Btn.contains(e.target)) {
    setAboutS1Open(false);
  }
  if (indexMenu.classList.contains('open') && !indexMenu.contains(e.target) && !indexBtn.contains(e.target)) {
    indexMenu.classList.remove('open');
  }
});

document.getElementById('btn-xray').onclick = (e) => {
  xray = setXray(!xray);
  e.target.classList.toggle('active', xray);
};

document.getElementById('btn-pins').onclick = (e) => {
  showPins = setShowPins(!showPins);
  e.target.classList.toggle('active', showPins);
  pinsLayer.classList.toggle('visible', showPins);
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (orbitMode) {
      toggleOrbitMode(false);
      return;
    }
    selectSubsystem(null);
    indexMenu.classList.remove('open');
    setAboutS1Open(false);
  } else if (!orbitMode && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    const idx = PORTFOLIO_SECTIONS.findIndex((s) => s.id === activeId);
    const nextIdx = e.key === 'ArrowRight'
      ? (idx + 1) % PORTFOLIO_SECTIONS.length
      : (idx - 1 + PORTFOLIO_SECTIONS.length) % PORTFOLIO_SECTIONS.length;
    selectSubsystem(PORTFOLIO_SECTIONS[nextIdx].id);
  }
});

// Mobile-only desktop recommendation notice (dismissible per session)
const mobileHint = document.getElementById('mobile-hint');
const mobileHintClose = document.getElementById('btn-close-mobile-hint');
if (mobileHint && mobileHintClose) {
  let dismissed = false;
  try {
    dismissed = sessionStorage.getItem('desktopHintDismissed') === '1';
  } catch (_) {}

  if (dismissed) {
    mobileHint.style.display = 'none';
  } else {
    mobileHintClose.onclick = () => {
      mobileHint.classList.add('dismissed');
      try {
        sessionStorage.setItem('desktopHintDismissed', '1');
      } catch (_) {}
      setTimeout(() => {
        mobileHint.style.display = 'none';
      }, 280);
    };
  }
}

// Hash check on load
const initHash = window.location.hash.replace('#', '');
if (initHash) {
  const match = PORTFOLIO_SECTIONS.find((s) => s.hash === initHash);
  if (match) setTimeout(() => selectSubsystem(match.id), 150);
}
