function restoreScrollPosition() {
  const saved = sessionStorage.getItem('scrollY');
  if (saved !== null) {
    window.scrollTo({ top: parseInt(saved, 10), left: 0, behavior: 'instant' });
  }
}

restoreScrollPosition();
window.addEventListener('load', restoreScrollPosition);

let scrollSaveQueued = false;
window.addEventListener('scroll', () => {
  if (!scrollSaveQueued) {
    scrollSaveQueued = true;
    setTimeout(() => {
      sessionStorage.setItem('scrollY', String(window.scrollY));
      scrollSaveQueued = false;
    }, 100);
  }
}, { passive: true });

window.addEventListener('pagehide', () => {
  sessionStorage.setItem('scrollY', String(window.scrollY));
});

const menuToggle = document.querySelector('.menu-toggle');
const nav = document.querySelector('.nav');

menuToggle.addEventListener('click', () => {
  nav.classList.toggle('open');
});

document.querySelectorAll('[data-scroll-to]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const targetId = link.getAttribute('data-scroll-to');
    const target = targetId === 'top' ? document.body : document.getElementById(targetId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    nav.classList.remove('open');
  });
});

if ('mediaSession' in navigator) {
  // Prevent hardware media keys (AirPods button, keyboard media keys, etc.) from
  // controlling playback — only hover should start/stop the preview.
  const noop = () => {};
  ['play', 'pause', 'stop', 'seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack'].forEach((action) => {
    try {
      navigator.mediaSession.setActionHandler(action, noop);
    } catch (e) {
      // Some actions aren't supported in every browser; ignore.
    }
  });
}

const audioHintEl = document.getElementById('audio-hint');
let audioHintTimer = null;

function moveAudioHintTo(card) {
  if (!audioHintEl || audioHintEl.parentElement === card) return;
  card.appendChild(audioHintEl);
}

function showAudioHint() {
  if (!audioHintEl || audioUnlocked) return;
  audioHintEl.classList.add('visible');
  clearTimeout(audioHintTimer);
  audioHintTimer = setTimeout(() => audioHintEl.classList.remove('visible'), 4000);
}

function hideAudioHint() {
  if (!audioHintEl) return;
  clearTimeout(audioHintTimer);
  audioHintEl.classList.remove('visible');
}

let audioUnlocked = false;
function unlockAudioPlayback() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  hideAudioHint();
  document.querySelectorAll('.music-video').forEach((video) => {
    if (!video.paused) {
      // Already playing (e.g. mid-hover) — just unmute in place, don't interrupt it.
      video.muted = false;
      const resumeAttempt = video.play();
      if (resumeAttempt && typeof resumeAttempt.catch === 'function') {
        resumeAttempt.catch(() => {});
      }
      return;
    }

    const wasMuted = video.muted;
    video.muted = false;
    const primeAttempt = video.play();
    if (primeAttempt && typeof primeAttempt.then === 'function') {
      primeAttempt
        .then(() => {
          video.pause();
          video.currentTime = 0;
        })
        .catch(() => {
          video.muted = wasMuted;
        });
    }
  });
}
['pointerdown', 'keydown'].forEach((evt) => {
  document.addEventListener(evt, unlockAudioPlayback, { once: true, passive: true });
});

// Resets every page load/reload on purpose — only stays dismissed for the
// remainder of the current page view once the visitor discovers hovering.
let playHintSeen = false;

function dismissPlayHint() {
  if (playHintSeen) return;
  playHintSeen = true;
  document.querySelectorAll('.music-play-hint').forEach((hint) => hint.classList.add('dismissed'));
}

document.querySelectorAll('.music-card').forEach((card) => {
  const video = card.querySelector('.music-video');
  if (!video) return;

  const playPreview = () => {
    dismissPlayHint();
    video.currentTime = 0;
    video.muted = false;
    const playAttempt = video.play();
    if (playAttempt && typeof playAttempt.catch === 'function') {
      playAttempt
        .then(() => {
          audioUnlocked = true;
          hideAudioHint();
        })
        .catch(() => {
          // Browser blocked audio autoplay without a prior click gesture; fall back to muted.
          video.muted = true;
          video.play().catch(() => {});
          moveAudioHintTo(card);
          showAudioHint();
        });
    }
  };

  const stopPreview = () => {
    video.pause();
    video.currentTime = 0;
  };

  const supportsHover = window.matchMedia('(hover: hover)').matches;

  if (supportsHover) {
    card.addEventListener('mouseenter', playPreview);
    card.addEventListener('mouseleave', stopPreview);
  } else {
    card.addEventListener('click', () => {
      if (video.paused) playPreview();
      else stopPreview();
    });
  }
});

const expTabs = document.querySelectorAll('.exp-tab');
const expPanels = document.querySelectorAll('.exp-panel');

expTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.getAttribute('data-exp');

    expTabs.forEach((t) => {
      t.classList.toggle('active', t === tab);
      t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
    });

    expPanels.forEach((panel) => {
      panel.classList.toggle('active', panel.getAttribute('data-exp-panel') === target);
    });
  });
});

document.querySelectorAll('[data-card-href]').forEach((card) => {
  const openCard = () => window.open(card.getAttribute('data-card-href'), '_blank', 'noopener');

  card.addEventListener('click', (e) => {
    if (e.target.closest('a')) return; // let the Demo/GitHub buttons handle their own link
    openCard();
  });

  card.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('a')) {
      e.preventDefault();
      openCard();
    }
  });
});
