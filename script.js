// Once the visitor starts scrolling or navigating themselves, stop restoring the saved
// position — otherwise the restore on the (late) `load` event yanks them away mid-scroll.
let visitorHasScrolled = false;
['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((evt) => {
  window.addEventListener(evt, () => { visitorHasScrolled = true; }, { passive: true, once: true });
});

// How this page load started: 'navigate' (a link, typed URL or new tab), 'reload' or 'back_forward'.
const loadType = (performance.getEntriesByType('navigation')[0] || {}).type || 'navigate';

// People who ask their device for less motion get jumps instead of glides.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function restoreScrollPosition() {
  // Only put people back where they were on a reload or back/forward. On a fresh visit (like
  // opening a /#work link) an old saved position would override the place they're headed.
  if (loadType !== 'reload' && loadType !== 'back_forward') return;
  if (visitorHasScrolled) return;
  const saved = sessionStorage.getItem('scrollY');
  if (saved !== null) {
    window.scrollTo({ top: parseInt(saved, 10), left: 0, behavior: 'instant' });
  }
}

restoreScrollPosition();
window.addEventListener('load', restoreScrollPosition);

// Opening a link like /#work (index.html moves the #work out of the address bar while the page
// loads, so the browser doesn't jump on its own). From the top, glide down to that section:
//   1. While the glide runs (about a second) the page ignores scrolling, so a stray scroll or
//      trackpad swipe can't leave it stuck partway. A timer (glide length + a small margin)
//      always ends the glide and gives scrolling back, even if the browser is struggling.
//   2. Then keep the section lined up while fonts and images finish loading, and hand control
//      back to the visitor the moment they scroll.
//   3. Finally put the #work back in the address bar.
const deepLinkHash = window.__deepLinkHash || '';

function putHashBackInUrl() {
  if (deepLinkHash) history.replaceState(null, '', location.pathname + location.search + deepLinkHash);
}

function landOnDeepLink() {
  if (!deepLinkHash) return;
  window.__deepLinkHandled = true;

  let target = null;
  try {
    target = document.getElementById(decodeURIComponent(deepLinkHash.slice(1)));
  } catch (e) { /* malformed link: ignore it */ }
  if (!target) {
    putHashBackInUrl();
    return;
  }

  const targetY = () => {
    const maxY = document.documentElement.scrollHeight - window.innerHeight;
    return Math.min(Math.max(0, target.getBoundingClientRect().top + window.scrollY), maxY);
  };
  const place = (y) => window.scrollTo({ top: y, left: 0, behavior: 'instant' });

  // Step 2 + 3: after the glide, keep aligned until the page stops shifting.
  const settle = () => {
    const settleStart = performance.now();
    const visitorEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    let lastMoved = settleStart;
    let timer = null;

    const finish = () => {
      clearInterval(timer);
      visitorEvents.forEach((evt) => window.removeEventListener(evt, finish));
      putHashBackInUrl();
    };

    visitorEvents.forEach((evt) => window.addEventListener(evt, finish, { passive: true }));
    timer = setInterval(() => {
      const now = performance.now();
      if (Math.abs(targetY() - window.scrollY) > 1) {
        place(targetY());
        lastMoved = now;
      }
      const stillLoading = document.readyState !== 'complete' || (document.fonts && document.fonts.status === 'loading');
      // Done once the page has stopped shifting (or after 8 seconds at most).
      if (now - settleStart > 8000 || (now - settleStart > 400 && now - lastMoved > 400 && !stillLoading)) finish();
    }, 50);
  };

  place(0);
  if (reducedMotion.matches || targetY() < 2) {
    place(targetY());
    settle();
    return;
  }

  // Step 1: the glide, with scrolling frozen. (overflow:hidden stops wheel, keys and scrollbar;
  // the touchmove block covers touch screens. Scripted scrolling still works while frozen.)
  const blockTouchScroll = (e) => e.preventDefault();
  document.documentElement.style.overflow = 'hidden';
  document.addEventListener('touchmove', blockTouchScroll, { passive: false });

  const duration = Math.min(1100, Math.max(450, targetY() * 0.35));
  const startTime = performance.now();
  let frame = null;
  let arrived = false;

  const arrive = () => {
    if (arrived) return;
    arrived = true;
    cancelAnimationFrame(frame);
    clearTimeout(timeLimit);
    place(targetY());
    document.documentElement.style.overflow = '';
    document.removeEventListener('touchmove', blockTouchScroll);
    settle();
  };

  // Safety net: the glide's length plus a small margin. Whatever happens, scrolling comes back.
  const timeLimit = setTimeout(arrive, duration + 250);

  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - startTime) / duration));
    place(targetY() * (1 - Math.pow(1 - t, 3)));
    if (t < 1) frame = requestAnimationFrame(step);
    else arrive();
  };
  frame = requestAnimationFrame(step);
}

landOnDeepLink();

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

// Smooth scroll that re-aims at the section's *current* position every frame. The browser's
// built-in smooth scroll fixes its destination when you click, so on a first visit (fonts and
// images still arriving, page reflowing) it can land short. This keeps tracking the real target.
let scrollAnimation = null;

function scrollToTarget(target) {
  if (scrollAnimation) scrollAnimation.stop();

  const targetY = () => {
    const maxY = document.documentElement.scrollHeight - window.innerHeight;
    return Math.min(Math.max(0, target.getBoundingClientRect().top + window.scrollY), maxY);
  };

  if (reducedMotion.matches) {
    window.scrollTo({ top: targetY(), behavior: 'instant' });
    return;
  }

  const startY = window.scrollY;
  const startTime = performance.now();
  const duration = Math.min(1100, Math.max(450, Math.abs(targetY() - startY) * 0.35));
  const settleMs = 600; // keep tracking briefly after arriving, in case the page is still reflowing
  const interruptEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
  let frame = null;

  const stop = () => {
    cancelAnimationFrame(frame);
    interruptEvents.forEach((evt) => window.removeEventListener(evt, stop));
    scrollAnimation = null;
  };

  const step = (now) => {
    const elapsed = now - startTime;
    const t = Math.min(1, Math.max(0, elapsed / duration));
    const eased = 1 - Math.pow(1 - t, 3);
    const goal = targetY();
    window.scrollTo({ top: startY + (goal - startY) * eased, left: 0, behavior: 'instant' });
    if (elapsed < duration + settleMs) frame = requestAnimationFrame(step);
    else stop();
  };

  // The visitor taking over (wheel, touch, keys, click) cancels the animation.
  interruptEvents.forEach((evt) => window.addEventListener(evt, stop, { passive: true }));
  scrollAnimation = { stop };
  frame = requestAnimationFrame(step);
}

document.querySelectorAll('[data-scroll-to]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    visitorHasScrolled = true;
    const targetId = link.getAttribute('data-scroll-to');
    const target = targetId === 'top' ? document.body : document.getElementById(targetId);
    if (target) scrollToTarget(target);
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
