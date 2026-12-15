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

const decodeId = (hash) => {
  try {
    return decodeURIComponent(String(hash || '').replace(/^#/, ''));
  } catch (e) {
    return '';
  }
};
const findSection = (id) => (id ? document.getElementById(id) : null);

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

// Opening a link like /#music (index.html moves the #music out of the address bar while the page
// loads, so the browser doesn't jump on its own). From the top, glide down to that section:
//   1. While the glide runs (about a second) the page ignores scrolling, so a stray scroll or
//      trackpad swipe can't leave it stuck partway. A timer (glide length + a small margin)
//      always ends the glide and gives scrolling back, even if the browser is struggling.
//   2. Then keep the section lined up while fonts and images finish loading, and hand control
//      back to the visitor the moment they scroll.
//   3. Finally put the #music back in the address bar.
const deepLinkHash = window.__deepLinkHash || '';

function putHashBackInUrl() {
  if (deepLinkHash) history.replaceState(null, '', location.pathname + location.search + deepLinkHash);
}

function landOnDeepLink() {
  if (!deepLinkHash) return;
  window.__deepLinkHandled = true;

  const id = decodeId(deepLinkHash);
  const target = id === 'top' ? null : findSection(id); // #top just means "the top of the page"
  if (!target) {
    // Nothing to scroll to. Put the link back only once the page has finished loading, so the
    // browser doesn't jump to the section called "top" (which sits just below the nav bar).
    if (document.readyState === 'complete') putHashBackInUrl();
    else window.addEventListener('load', putHashBackInUrl, { once: true });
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

// Keep your place when the window width changes. Resizing re-wraps the text, so the page gets
// taller or shorter and the same scroll offset would suddenly show different content. We remember
// which element sits near the top of the screen (and how far down), then after a width change
// scroll so that element is back where it was.
let anchorEl = null;
let anchorTop = 0;
let anchorWidth = window.innerWidth;
let anchorQueued = false;

function captureAnchor() {
  anchorQueued = false;
  if (window.scrollY < 4) { anchorEl = null; return; } // at the very top, stay at the top
  const el = document.elementFromPoint(window.innerWidth / 2, 96);
  if (!el || el === document.documentElement || el === document.body) { anchorEl = null; return; }
  anchorEl = el;
  anchorTop = el.getBoundingClientRect().top;
}

function queueAnchorCapture() {
  if (anchorQueued) return;
  anchorQueued = true;
  requestAnimationFrame(captureAnchor);
}

window.addEventListener('scroll', queueAnchorCapture, { passive: true });
window.addEventListener('load', queueAnchorCapture);

window.addEventListener('resize', () => {
  if (window.innerWidth === anchorWidth) return; // height-only change (e.g. mobile address bar)
  anchorWidth = window.innerWidth;
  if (scrollAnimation || !anchorEl || !anchorEl.isConnected) { queueAnchorCapture(); return; }
  const delta = anchorEl.getBoundingClientRect().top - anchorTop;
  if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
  queueAnchorCapture();
});

// On phones the nav can wrap onto two rows, so it slides away while scrolling down and returns
// when scrolling up. On wider screens it stays put.
const siteNav = document.querySelector('.site-nav');
const compactNav = window.matchMedia('(max-width: 720px)');
let lastNavY = window.scrollY;
window.addEventListener('scroll', () => {
  const y = window.scrollY;
  const goingDown = y > lastNavY + 4;
  const goingUp = y < lastNavY - 4;
  if (siteNav && compactNav.matches) {
    if (goingDown && y > 120) siteNav.classList.add('nav-hidden');
    else if (goingUp || y <= 120) siteNav.classList.remove('nav-hidden');
  } else if (siteNav) {
    siteNav.classList.remove('nav-hidden');
  }
  if (goingDown || goingUp) lastNavY = y;
}, { passive: true });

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

// Every in-page link (href="#work" and so on) glides instead of jumping, and never puts
// #section in the address bar. A bare href="#" (a placeholder link) just does nothing.
document.querySelectorAll('a[href^="#"]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const id = decodeId(link.getAttribute('href'));
    if (!id) return;
    visitorHasScrolled = true;
    const target = id === 'top' ? document.body : findSection(id);
    if (target) scrollToTarget(target);
  });
});

// ---------- Music: hover to play ----------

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

// The "Hover to play" overlay belongs to each clip: it hides only while that clip is
// playing, and comes back when the pointer leaves. So it is always visible on any clip
// that isn't being hovered, including the other clip while one is playing.
document.querySelectorAll('.music-card').forEach((card) => {
  const video = card.querySelector('.music-video');
  if (!video) return;
  const hint = card.querySelector('.music-play-hint');

  const playPreview = () => {
    if (hint) hint.classList.add('dismissed');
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
    if (hint) hint.classList.remove('dismissed');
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

// ---------- Technical binder tabs ----------

document.querySelectorAll('[data-tabs]').forEach((root) => {
  const tabs = root.querySelectorAll('[data-tab]');
  const panels = root.querySelectorAll('[data-panel]');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const chosen = tab.getAttribute('data-tab');
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      panels.forEach((panel) => {
        panel.hidden = panel.getAttribute('data-panel') !== chosen;
      });
    });
  });
});

// ---------- Project cards: clicking anywhere on a card opens its main link ----------

document.querySelectorAll('[data-card-href]').forEach((card) => {
  // Cards open in a new tab, except ones marked data-card-self (our own pages), which open in place.
  const openCard = () => {
    const href = card.getAttribute('data-card-href');
    if (card.hasAttribute('data-card-self')) window.location.href = href;
    else window.open(href, '_blank', 'noopener');
  };

  card.addEventListener('click', (e) => {
    if (e.target.closest('a')) return; // let the Demo/GitHub links handle their own click
    openCard();
  });

  card.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('a')) {
      e.preventDefault();
      openCard();
    }
  });
});

// Match the nav to whatever section is underneath it: dark bar over dark sections, cream elsewhere.
(() => {
  const nav = document.querySelector('.site-nav');
  const darkSections = document.querySelectorAll('section.dark');
  if (!nav || !darkSections.length) return;
  let queued = false;
  const update = () => {
    queued = false;
    const line = nav.getBoundingClientRect().bottom - 1;
    const overDark = [...darkSections].some((s) => {
      const r = s.getBoundingClientRect();
      return r.top <= line && r.bottom > line;
    });
    nav.classList.toggle('on-dark', overDark);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  update();
})();

/* Score viewer: zoom buttons for the scrollable sheet music */
(function () {
  const pane = document.querySelector('.piece-score-scroll');
  if (!pane) return;
  const img = pane.querySelector('.piece-pages');
  let zoom = 100;
  document.querySelectorAll('.piece-zoom').forEach((btn) => {
    btn.addEventListener('click', () => {
      zoom = Math.min(300, Math.max(100, zoom + Number(btn.dataset.zoom) * 50));
      const cx = (pane.scrollLeft + pane.clientWidth / 2) / img.clientWidth;
      img.style.width = zoom + '%';
      pane.scrollLeft = cx * img.clientWidth - pane.clientWidth / 2;
    });
  });
})();

// ---------- Viewer: a pop-up for a video, a poster, or both side by side ----------
(() => {
  const viewer = document.getElementById('viewer');
  if (!viewer) return;
  const video = viewer.querySelector('.viewer-video');
  const videoPane = viewer.querySelector('.viewer-pane-video');
  const posterPane = viewer.querySelector('.viewer-pane-poster');
  const posterBox = viewer.querySelector('.viewer-poster');
  const posterImg = posterBox.querySelector('img');
  const titleEl = viewer.querySelector('.viewer-title');
  let opener = null;

  const open = (el) => {
    const d = el.dataset;
    const hasVideo = !!d.viewerVideo, hasPoster = !!d.viewerPoster;
    opener = el;
    titleEl.textContent = d.viewerTitle || '';
    videoPane.hidden = !hasVideo;
    posterPane.hidden = !hasPoster;
    viewer.classList.toggle('viewer-two', hasVideo && hasPoster);
    if (hasVideo) video.src = d.viewerVideo;
    if (hasPoster) posterImg.src = d.viewerPoster;
    posterBox.classList.remove('zoomed');
    posterBox.scrollTo(0, 0);
    document.body.classList.add('modal-open');
    if (typeof viewer.showModal === 'function') viewer.showModal(); else viewer.setAttribute('open', '');
    if (hasVideo) { const p = video.play(); if (p && p.catch) p.catch(() => {}); }
  };

  const close = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    posterImg.removeAttribute('src');
    document.body.classList.remove('modal-open');
    if (viewer.open) viewer.close();
    if (opener) opener.focus({ preventScroll: true });
  };

  // Links and whole cards both carry data-viewer
  document.querySelectorAll('[data-viewer]').forEach((el) => {
    if (el.tagName === 'A') {
      el.addEventListener('click', (e) => { e.preventDefault(); open(el); });
    } else {
      el.addEventListener('click', (e) => { if (!e.target.closest('a')) open(el); });
      el.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('a')) { e.preventDefault(); open(el); }
      });
    }
  });

  posterImg.addEventListener('click', () => posterBox.classList.toggle('zoomed'));

  // Close: the X, a click on the dark backdrop, or Escape
  viewer.querySelector('.viewer-close').addEventListener('click', close);
  viewer.addEventListener('click', (e) => { if (e.target === viewer) close(); });
  viewer.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
})();

// ---------- Robotics demo videos: muted previews; a click restarts the video from the start with sound ----------
// Only the big featured video plays by itself; the small ones preview (muted) while the pointer is over them.

(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canHover = window.matchMedia('(hover: hover)').matches;
  const tiles = [...document.querySelectorAll('.tile-video')];
  const playIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z"/></svg>';

  const items = [];     // one entry per tile
  let engaged = false;  // becomes true once the visitor clicks any video
  let fullPlaying = 0;  // how many videos are playing with sound right now

  const safePlay = (video) => { const p = video.play(); if (p && p.catch) p.catch(() => {}); };

  // Which previews should be moving right now?
  const wants = (it) => {
    if (fullPlaying > 0) return it.hovered;                  // a video with sound is playing: the others hold still, but still preview on hover
    if (engaged) return it.hovered;                          // the visitor has clicked a video: nothing restarts by itself any more (hover still previews)
    return it.featured ? it.visible : it.hovered;            // otherwise the featured video plays while on screen; the others only on hover
  };

  let queued = false;
  const refresh = () => {
    queued = false;
    items.forEach((it) => {
      if (!it.preview) return;
      const should = wants(it);
      if (should && it.video.paused) safePlay(it.video);
      else if (!should && !it.video.paused) it.video.pause();
      it.sync();
    });
  };
  const queueRefresh = () => { if (!queued) { queued = true; requestAnimationFrame(refresh); } };

  tiles.forEach((tile) => {
    const video = tile.querySelector('video');
    if (!video) return;

    // Orange play button: shown whenever the video is not playing.
    const badge = document.createElement('span');
    badge.className = 'play-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML = playIcon;
    tile.appendChild(badge);

    const it = { tile, video, badge, hint: null, featured: tile.classList.contains('tile-featured'), preview: !reduceMotion, visible: false, hovered: false };
    items.push(it);

    it.sync = () => {
      const playing = !video.paused && !video.ended;
      badge.classList.toggle('hidden', playing);
      if (it.hint) it.hint.classList.toggle('hidden', !(it.preview && playing));
    };

    const watch = () => ['play', 'playing', 'pause', 'ended', 'emptied'].forEach((evt) => video.addEventListener(evt, it.sync));

    if (!it.preview) { watch(); it.sync(); return; }

    // Preview mode: muted, looping, no controls.
    it.hint = document.createElement('span');
    it.hint.className = 'sound-hint hidden';
    it.hint.setAttribute('aria-hidden', 'true');
    it.hint.innerHTML = playIcon + '<span>Click to watch with sound</span>';
    tile.appendChild(it.hint);

    video.muted = true;
    video.loop = true;
    video.removeAttribute('controls');
    tile.classList.add('is-preview');
    tile.tabIndex = 0;
    tile.setAttribute('role', 'button');
    tile.setAttribute('aria-label', 'Play this video from the start, with sound');
    watch();

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((e) => { it.visible = e.isIntersecting; });
      queueRefresh();
    }, { threshold: 0.4 });
    observer.observe(tile);

    if (canHover) {
      tile.addEventListener('mouseenter', () => { it.hovered = true; queueRefresh(); });
      tile.addEventListener('mouseleave', () => {
        it.hovered = false;
        if (!it.featured && it.preview) { video.pause(); video.currentTime = 0; }   // only a preview resets; a video playing with sound keeps going
        queueRefresh();
      });
    }

    const startFull = (e) => {
      if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      it.preview = false;
      engaged = true;
      observer.disconnect();
      tile.removeEventListener('click', startFull);
      tile.removeEventListener('keydown', startFull);
      tile.classList.remove('is-preview');
      ['tabindex', 'role', 'aria-label'].forEach((a) => tile.removeAttribute(a));
      it.hint.remove();
      it.hint = null;
      video.loop = false;
      video.muted = false;
      video.controls = true;
      video.currentTime = 0;
      // Only one video with sound at a time: pause any other that is already playing with sound.
      items.forEach((other) => { if (other !== it && !other.preview && !other.video.paused) other.video.pause(); });
      it.fullActive = false;
      video.addEventListener('playing', () => { if (!it.fullActive) { it.fullActive = true; fullPlaying += 1; queueRefresh(); } });
      video.addEventListener('pause', () => { if (it.fullActive) { it.fullActive = false; fullPlaying -= 1; queueRefresh(); } });
      safePlay(video);
      it.sync();
    };
    tile.addEventListener('click', startFull);
    tile.addEventListener('keydown', startFull);
    it.sync();
  });
})();

// ---------- Mission Robotics video: muted looping preview; a click restarts it from the start with sound ----------
(() => {
  const box = document.querySelector('.mission-video');
  if (!box) return;
  const video = box.querySelector('video');
  const btn = box.querySelector('.mission-play');
  if (!video || !btn) return;
  const safePlay = () => { const p = video.play(); if (p && p.catch) p.catch(() => {}); };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let preview = true;
  let inView = false;
  let hold = false;

  // Preview: plays muted and looping while it is on screen (not at all with reduced motion)
  let observer = null;
  if (reduceMotion) {
    btn.querySelector('.mission-play-label').textContent = 'Play video';
  } else {
    observer = new IntersectionObserver((entries) => {
      if (!preview) return;
      entries.forEach((e) => { inView = e.isIntersecting; if (inView && !hold) safePlay(); else video.pause(); });
    }, { threshold: 0.4 });
    observer.observe(box);
    // While the recap plays, this little loop holds still so it doesn't distract
    document.addEventListener('mission-recap', (e) => {
      hold = e.detail;
      if (!preview) return;
      if (hold) video.pause(); else if (inView) safePlay();
    });
  }

  // Click: restart from the start, unmuted, with controls
  btn.addEventListener('click', () => {
    preview = false;
    if (observer) observer.disconnect();
    video.loop = false;
    video.muted = false;
    video.controls = true;
    video.currentTime = 0;
    btn.classList.add('dismissed');
    safePlay();
  });
  video.addEventListener('ended', () => btn.classList.remove('dismissed'));
})();

// ---------- Project cards: the photo shows until the card scrolls into view, then it switches to a muted looping preview ----------
(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('.project-preview').forEach((video) => {
    video.addEventListener('playing', () => { if (inView) video.classList.add('playing'); });
    let inView = false;
    new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        inView = e.isIntersecting;
        if (inView) { video.currentTime = 0; const p = video.play(); if (p && p.catch) p.catch(() => {}); }
        else { video.pause(); video.classList.remove('playing'); }   // back to the photo, so the switch catches the eye next time too
      });
    }, { threshold: 0.6 }).observe(video);
  });
})();

// ---------- Mission Robotics recap: click to play with sound; the small looping clip holds still meanwhile ----------
(() => {
  const frame = document.querySelector('.recap-frame');
  if (!frame) return;
  const video = frame.querySelector('video');
  const btn = frame.querySelector('.recap-play');
  btn.addEventListener('click', () => {
    video.controls = true;
    btn.classList.add('dismissed');
    const p = video.play(); if (p && p.catch) p.catch(() => {});
  });
  video.addEventListener('play', () => document.dispatchEvent(new CustomEvent('mission-recap', { detail: true })));
  video.addEventListener('pause', () => document.dispatchEvent(new CustomEvent('mission-recap', { detail: false })));
  video.addEventListener('ended', () => { btn.classList.remove('dismissed'); video.controls = false; });
})();
