// ==UserScript==
// @name         YouTube Pause Autoplay, Force Quality & Clean Player
// @namespace    https://github.com/deathline94
// @version      1.7.1
// @description  Stop YouTube autoplay while still buffering, lock video quality with fullscreen auto-switch (e.g. 720p normal, 1080p fullscreen), keep playlists and mixes autoplaying, and hide endcards/watermarks.
// @author       deathline94
// @license      MIT
// @copyright    2026, deathline94 (https://github.com/deathline94)
// @homepageURL  https://github.com/deathline94/youtube-clean-player
// @supportURL   https://github.com/deathline94/youtube-clean-player/issues
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const STORAGE_KEY = 'yt_clean_player_config_v1';

  const DEFAULT_CONFIG = {
    targetQuality: 'hd1080',
    fullscreenQuality: 'hd1080',
    pauseAutoplay: true,
    allowPlaylistAutoplay: true,
    hideEndCards: true,
    hideWatermark: true,
  };

  const QUALITY_OPTIONS = [
    { value: 'highres', label: 'Max / 8K' },
    { value: 'hd2160', label: '4K (2160p)' },
    { value: 'hd1440', label: '1440p' },
    { value: 'hd1080', label: '1080p' },
    { value: 'hd720', label: '720p' },
    { value: 'large', label: '480p' },
  ];

  const FULLSCREEN_QUALITY_OPTIONS = [
    { value: 'same', label: 'Same as default' },
    ...QUALITY_OPTIONS,
  ];

  const QUALITY_LADDER = [
    'highres',
    'hd2160',
    'hd1440',
    'hd1080',
    'hd720',
    'large',
    'medium',
    'small',
    'tiny',
  ];

  const sanitizeConfig = (raw) => {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      targetQuality: QUALITY_LADDER.includes(src.targetQuality)
        ? src.targetQuality
        : DEFAULT_CONFIG.targetQuality,
      fullscreenQuality:
        src.fullscreenQuality === 'same' || QUALITY_LADDER.includes(src.fullscreenQuality)
          ? src.fullscreenQuality
          : DEFAULT_CONFIG.fullscreenQuality,
      pauseAutoplay:
        typeof src.pauseAutoplay === 'boolean'
          ? src.pauseAutoplay
          : DEFAULT_CONFIG.pauseAutoplay,
      allowPlaylistAutoplay:
        typeof src.allowPlaylistAutoplay === 'boolean'
          ? src.allowPlaylistAutoplay
          : DEFAULT_CONFIG.allowPlaylistAutoplay,
      hideEndCards:
        typeof src.hideEndCards === 'boolean'
          ? src.hideEndCards
          : DEFAULT_CONFIG.hideEndCards,
      hideWatermark:
        typeof src.hideWatermark === 'boolean'
          ? src.hideWatermark
          : DEFAULT_CONFIG.hideWatermark,
    };
  };

  const loadConfig = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return sanitizeConfig(saved);
    } catch (_) {
      return { ...DEFAULT_CONFIG };
    }
  };

  const saveConfig = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizeConfig(config)));
    } catch (_) {
      // Ignore storage quota/privacy mode errors
    }
  };

  const config = loadConfig();

  let activeVideoId = null;
  let userInitiatedPlay = false;
  let qualityAppliedForId = null;
  let qualityAppliedTarget = null;
  let preFullscreenQuality = null;
  let wasFullscreen = false;
  let qualityRetryTimer = null;
  let playlistAdvanceTimer = null;
  let nativeRetryTimer = null;
  let lastNativeRetry = { url: '', ts: 0 };
  let observedTarget = null;

  const isWatchPage = () =>
    location.pathname === '/watch' || location.pathname.startsWith('/live/');

  const getPlayer = () => document.getElementById('movie_player');

  const getCurrentListId = () => new URLSearchParams(location.search).get('list') || null;

  const isPlaylistOrMix = () => Boolean(getCurrentListId());

  const shouldBlockAutoplay = () =>
    config.pauseAutoplay && !(config.allowPlaylistAutoplay && isPlaylistOrMix());

  const canAdvancePlaylist = (player) => {
    if (!player || typeof player.nextVideo !== 'function') return false;
    const listId = getCurrentListId();
    if (!listId) return false;
    if (listId.startsWith('RD')) return true; // Mixes are dynamic/infinite
    const list = typeof player.getPlaylist === 'function' ? player.getPlaylist() : null;
    const idx = typeof player.getPlaylistIndex === 'function' ? player.getPlaylistIndex() : -1;
    if (Array.isArray(list) && list.length > 0 && typeof idx === 'number' && idx >= 0) {
      return idx < list.length - 1;
    }
    return true;
  };

  const isPlayerFullscreen = () =>
    Boolean(document.fullscreenElement || document.mozFullScreenElement);

  const getDesiredQuality = () =>
    isPlayerFullscreen() && config.fullscreenQuality !== 'same'
      ? config.fullscreenQuality
      : preFullscreenQuality || config.targetQuality;

  const getCurrentVideoId = (player = getPlayer()) => {
    const paramId = new URLSearchParams(location.search).get('v');
    if (paramId) return paramId;
    const liveMatch = location.pathname.match(/^\/live\/([^/?#]+)/);
    if (liveMatch) return liveMatch[1];
    if (player && typeof player.getVideoData === 'function') {
      return player.getVideoData()?.video_id || null;
    }
    return null;
  };

  // Confirm #movie_player has loaded the active video's data rather than the previous video's
  const isPlayerSyncedToActiveVideo = (player) => {
    if (!player || !activeVideoId || typeof player.getVideoData !== 'function') return false;
    return player.getVideoData()?.video_id === activeVideoId;
  };

  // Reset per-video state on new video load, SPA navigation, or leaving watch pages
  const syncVideoState = (player = getPlayer()) => {
    if (!isWatchPage()) {
      activeVideoId = null;
      userInitiatedPlay = false;
      qualityAppliedForId = null;
      qualityAppliedTarget = null;
      preFullscreenQuality = null;
      clearInterval(qualityRetryTimer);
      clearTimeout(playlistAdvanceTimer);
      playlistAdvanceTimer = null;
      return;
    }
    const vid = getCurrentVideoId(player);
    if (vid && vid !== activeVideoId) {
      activeVideoId = vid;
      userInitiatedPlay = false;
      qualityAppliedForId = null;
      qualityAppliedTarget = null;
      preFullscreenQuality = null;
      clearTimeout(playlistAdvanceTimer);
      playlistAdvanceTimer = null;
    }
  };

  // 1. Dynamic CSS rules for endcards, channel watermark, and theme-adaptive settings UI
  const updateCleanPlayerCSS = () => {
    const root = document.head || document.documentElement;
    if (!root) return;

    let style = document.getElementById('yt-clean-player-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'yt-clean-player-style';
      root.appendChild(style);
    }

    const rules = [];

    if (config.hideEndCards) {
      rules.push(`
        #movie_player .ytp-ce-element,
        #movie_player .ytp-ce-covering-overlay,
        #movie_player .ytp-ce-element-shadow,
        #movie_player .ytp-ce-covering-image,
        #movie_player .ytp-ce-expanding-image,
        #movie_player .ytp-ce-hide-button-container,
        #movie_player .ytp-cards-teaser,
        #movie_player .ytp-cards-button,
        #movie_player .ytp-endscreen-content {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
      `);
    }

    if (config.hideWatermark) {
      rules.push(`
        #movie_player .iv-branding,
        #movie_player .annotation.iv-branding,
        #movie_player .branding-img-container,
        #movie_player .ytp-watermark {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
      `);
    }

    rules.push(`
      #ytcp-trigger-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        margin-right: 8px;
        border: none;
        border-radius: 50%;
        background: transparent;
        color: var(--yt-spec-text-primary, #f1f1f1);
        cursor: pointer;
        transition: background-color 0.15s ease;
        flex-shrink: 0;
      }
      #ytcp-trigger-btn:hover,
      #ytcp-trigger-btn[aria-expanded="true"] {
        background: var(--yt-spec-10-percent-layer, rgba(128, 128, 128, 0.2));
      }
      #ytcp-panel {
        position: fixed;
        z-index: 99999;
        width: 280px;
        padding: 12px 14px;
        border-radius: 12px;
        background: var(--yt-spec-menu-background, #212121);
        color: var(--yt-spec-text-primary, #f1f1f1);
        border: 1px solid var(--yt-spec-10-percent-layer, rgba(128, 128, 128, 0.25));
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        font-family: Roboto, Arial, sans-serif;
        font-size: 13px;
        display: none;
        flex-direction: column;
        gap: 10px;
        user-select: none;
      }
      #ytcp-panel.open {
        display: flex;
      }
      .ytcp-header {
        font-size: 13px;
        font-weight: 600;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--yt-spec-10-percent-layer, rgba(128, 128, 128, 0.2));
        color: var(--yt-spec-text-primary, #f1f1f1);
      }
      .ytcp-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 24px;
      }
      .ytcp-label {
        color: var(--yt-spec-text-primary, #f1f1f1);
        cursor: pointer;
        line-height: 1.3;
      }
      .ytcp-select {
        background: var(--yt-spec-badge-chip-background, rgba(128, 128, 128, 0.16));
        color: var(--yt-spec-text-primary, #f1f1f1);
        border: 1px solid var(--yt-spec-10-percent-layer, rgba(128, 128, 128, 0.28));
        border-radius: 6px;
        padding: 4px 8px;
        font-size: 12px;
        font-family: inherit;
        cursor: pointer;
        outline: none;
      }
      .ytcp-select option {
        background: var(--yt-spec-menu-background, #212121);
        color: var(--yt-spec-text-primary, #f1f1f1);
      }
      .ytcp-switch {
        position: relative;
        width: 34px;
        height: 18px;
        flex-shrink: 0;
        cursor: pointer;
      }
      .ytcp-switch input {
        opacity: 0;
        width: 0;
        height: 0;
        position: absolute;
      }
      .ytcp-slider {
        position: absolute;
        inset: 0;
        border-radius: 18px;
        background: var(--yt-spec-icon-disabled, rgba(144, 144, 144, 0.45));
        transition: background-color 0.18s ease;
      }
      .ytcp-slider::before {
        content: '';
        position: absolute;
        width: 14px;
        height: 14px;
        left: 2px;
        top: 2px;
        border-radius: 50%;
        background: #ffffff;
        transition: transform 0.18s ease;
      }
      .ytcp-switch input:checked + .ytcp-slider {
        background: var(--yt-spec-call-to-action, #3ea6ff);
      }
      .ytcp-switch input:checked + .ytcp-slider::before {
        transform: translateX(16px);
      }
    `);

    style.textContent = rules.join('\n');
  };

  updateCleanPlayerCSS();

  // 2. Enforce target quality or highest available tier below it once player manifest matches
  const applyQuality = (force = false) => {
    if (!isWatchPage()) return;
    const player = getPlayer();
    if (!player || typeof player.getAvailableQualityLevels !== 'function') return;

    syncVideoState(player);
    if (!activeVideoId) return;
    const desired = getDesiredQuality(player);
    if (!force && qualityAppliedForId === activeVideoId && qualityAppliedTarget === desired) {
      return;
    }
    if (!isPlayerSyncedToActiveVideo(player)) return;

    const available = player.getAvailableQualityLevels().filter((q) => q !== 'auto');
    if (!available.length) return;

    const startIdx = Math.max(0, QUALITY_LADDER.indexOf(desired));
    const chosen =
      QUALITY_LADDER.slice(startIdx).find((q) => available.includes(q)) || available[0];

    if (chosen) {
      if (typeof player.setPlaybackQualityRange === 'function') {
        player.setPlaybackQualityRange(chosen, chosen);
      }
      if (typeof player.setPlaybackQuality === 'function') {
        player.setPlaybackQuality(chosen);
      }
      qualityAppliedForId = activeVideoId;
      qualityAppliedTarget = desired;
    }
  };

  const scheduleQualityEnforcement = () => {
    clearInterval(qualityRetryTimer);
    if (!isWatchPage()) return;
    let attempts = 0;
    qualityRetryTimer = setInterval(() => {
      attempts++;
      applyQuality(false);
      if (
        (activeVideoId &&
          qualityAppliedForId === activeVideoId &&
          qualityAppliedTarget === getDesiredQuality()) ||
        attempts >= 30
      ) {
        clearInterval(qualityRetryTimer);
      }
    }, 200);
  };

  // 3. Block HTMLMediaElement.play() before frame 0 until user initiates playback
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (
      shouldBlockAutoplay() &&
      isWatchPage() &&
      this.closest('#movie_player')
    ) {
      const player = getPlayer();
      syncVideoState(player);

      if (!userInitiatedPlay) {
        queueMicrotask(() => {
          if (!userInitiatedPlay && player && typeof player.pauseVideo === 'function') {
            player.pauseVideo();
          }
        });
        return Promise.resolve();
      }
    }
    return origPlay.apply(this, args);
  };

  // 4. Track explicit user play interactions (primary click, timestamp links, keyboard/media keys)
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || !isWatchPage()) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.ytp-settings-menu, .ytp-settings-button, #ytcp-panel, #ytcp-trigger-btn')) {
        return;
      }

      const anchor = target.closest('a[href]');
      if (anchor) {
        const rawHref = anchor.getAttribute('href') || '';
        if (/[?&]t=\d+/.test(rawHref)) {
          try {
            const linkUrl = new URL(rawHref, location.href);
            const linkVid = linkUrl.searchParams.get('v');
            if (!linkVid || linkVid === activeVideoId) {
              userInitiatedPlay = true;
            }
          } catch (_) {
            // Ignore malformed href
          }
          return;
        }
      }

      if (
        target.closest(
          '.html5-video-container, .ytp-play-button, .ytp-large-play-button, .ytp-cued-thumbnail-overlay, .ytp-iv-video-content, .ytp-unmute'
        )
      ) {
        userInitiatedPlay = true;
      }
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      const el = document.activeElement;
      if (el && el.closest('#ytcp-panel')) return;
      if (!isWatchPage()) return;

      if (e.key === 'MediaPlayPause' || e.key === 'MediaPlay') {
        userInitiatedPlay = true;
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (
        e.key === 'Enter' &&
        el instanceof Element &&
        el.closest('.ytp-play-button, .ytp-large-play-button')
      ) {
        userInitiatedPlay = true;
        return;
      }

      const isTyping =
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable);
      if (isTyping) return;

      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        userInitiatedPlay = true;
      }
    },
    true
  );

  // Sync quality and initial paused UI state on metadata load
  document.addEventListener(
    'loadedmetadata',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLVideoElement)) return;
      const player = target.closest('#movie_player');
      if (!player) return;

      syncVideoState(player);
      applyQuality(false);

      if (shouldBlockAutoplay() && !userInitiatedPlay) {
        if (typeof player.pauseVideo === 'function') {
          player.pauseVideo();
        }
      }
    },
    true
  );

  // Fallback to advance stalled playlist/mix playback (e.g. throttled background tabs)
  document.addEventListener(
    'ended',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLVideoElement)) return;
      const player = target.closest('#movie_player');
      if (!player || !isWatchPage() || !config.allowPlaylistAutoplay || !isPlaylistOrMix()) {
        return;
      }

      const endedVideoId = activeVideoId || getCurrentVideoId(player);
      clearTimeout(playlistAdvanceTimer);
      playlistAdvanceTimer = setTimeout(() => {
        playlistAdvanceTimer = null;
        if (!isWatchPage() || !config.allowPlaylistAutoplay || !isPlaylistOrMix()) return;
        const currentPlayer = getPlayer();
        if (!currentPlayer) return;
        if (endedVideoId && getCurrentVideoId(currentPlayer) !== endedVideoId) return;
        if (
          typeof currentPlayer.getPlayerState === 'function' &&
          currentPlayer.getPlayerState() !== 0
        ) {
          return;
        }
        if (canAdvancePlaylist(currentPlayer)) {
          currentPlayer.nextVideo();
        }
      }, 5000);
    },
    true
  );

  // 4b. Transparently retry transient youtubei SPA fetch drops and click native Retry if needed
  const RETRYABLE_YT_RE = /\/youtubei\/v1\/(get_watch|next|search|browse|player)\b/;
  const RETRYABLE_STATUSES = new Set([408, 502, 503, 504]);
  const FETCH_RETRY_DELAYS = [300, 900];

  const delayWithSignal = (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });

  const scheduleNativeRetryFallback = () => {
    clearTimeout(nativeRetryTimer);
    nativeRetryTimer = setTimeout(() => {
      nativeRetryTimer = null;
      if (navigator.onLine === false) return;

      const now = Date.now();
      if (lastNativeRetry.url === location.href && now - lastNativeRetry.ts < 15000) return;

      const promos = document.querySelectorAll(
        'ytd-background-promo-renderer, ytd-offline-promo-renderer'
      );
      for (const promo of promos) {
        if (promo.closest('tp-yt-paper-dialog')) continue;
        if (promo.getBoundingClientRect().height <= 0) continue;

        const text = (promo.innerText || promo.textContent || '').toLowerCase();
        if (!text.includes('connect to the internet') && !text.includes("you're offline")) {
          continue;
        }

        const visibleButtons = Array.from(promo.querySelectorAll('button')).filter(
          (btn) => btn.getBoundingClientRect().height > 0
        );
        const retryBtn =
          visibleButtons.find((btn) =>
            /retry/i.test((btn.innerText || btn.textContent || '').trim())
          ) || visibleButtons[0];

        if (retryBtn) {
          lastNativeRetry = { url: location.href, ts: now };
          retryBtn.click();
          return;
        }
      }
    }, 1500);
  };

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      const isReq = input instanceof Request;
      const url = isReq
        ? input.url
        : input instanceof URL
          ? input.href
          : String(input || '');

      if (!RETRYABLE_YT_RE.test(url)) {
        return origFetch(input, init);
      }

      const nonReplayableBody =
        !isReq &&
        init &&
        init.body &&
        typeof ReadableStream !== 'undefined' &&
        init.body instanceof ReadableStream;
      if (nonReplayableBody) {
        return origFetch(input, init);
      }

      const signal = (init && init.signal) || (isReq ? input.signal : null);
      for (let attempt = 0; attempt <= FETCH_RETRY_DELAYS.length; attempt++) {
        let arg = input;
        if (isReq && attempt < FETCH_RETRY_DELAYS.length) {
          try {
            arg = input.clone();
          } catch (_) {
            return origFetch(input, init);
          }
        }

        try {
          const res = await origFetch(arg, init);
          const isRetryableStatus = RETRYABLE_STATUSES.has(res.status);
          if (
            !isRetryableStatus ||
            attempt === FETCH_RETRY_DELAYS.length ||
            (signal && signal.aborted) ||
            navigator.onLine === false
          ) {
            if (isRetryableStatus && attempt === FETCH_RETRY_DELAYS.length) {
              scheduleNativeRetryFallback();
            }
            return res;
          }
          if (res.body && typeof res.body.cancel === 'function') {
            res.body.cancel().catch(() => {});
          }
        } catch (err) {
          if ((signal && signal.aborted) || err?.name === 'AbortError' || navigator.onLine === false) {
            throw err;
          }
          if (attempt === FETCH_RETRY_DELAYS.length) {
            scheduleNativeRetryFallback();
            throw err;
          }
        }

        await delayWithSignal(FETCH_RETRY_DELAYS[attempt], signal);
      }
    };
  }

  // Re-enforce quality when a throttled background tab becomes visible
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !isWatchPage()) return;
    syncVideoState();
    const desired = getDesiredQuality();
    if (!activeVideoId || qualityAppliedForId !== activeVideoId || qualityAppliedTarget !== desired) {
      applyQuality(false);
      if (!activeVideoId || qualityAppliedForId !== activeVideoId || qualityAppliedTarget !== desired) {
        scheduleQualityEnforcement();
      }
    }
  });

  // 5. Build Trusted-Types-safe UI toggles in YouTube's top-right masthead
  const createSlidersIcon = () => {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('fill', 'currentColor');

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute(
      'd',
      'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z'
    );
    svg.appendChild(path);
    return svg;
  };

  const closePanel = () => {
    const panel = document.getElementById('ytcp-panel');
    const btn = document.getElementById('ytcp-trigger-btn');
    if (panel && btn && panel.classList.contains('open')) {
      panel.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    }
  };

  const syncUIFromConfig = () => {
    const qualitySelect = document.getElementById('ytcp-quality-select');
    if (qualitySelect) qualitySelect.value = config.targetQuality;

    const fullscreenSelect = document.getElementById('ytcp-fullscreen-quality-select');
    if (fullscreenSelect) fullscreenSelect.value = config.fullscreenQuality;

    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (key === 'targetQuality' || key === 'fullscreenQuality') continue;
      const checkbox = document.getElementById(`ytcp-toggle-${key}`);
      if (checkbox) checkbox.checked = Boolean(config[key]);
    }
  };

  const buildSelectRow = (id, labelText, options, selectedValue, onChange) => {
    const row = document.createElement('div');
    row.className = 'ytcp-row';

    const label = document.createElement('label');
    label.className = 'ytcp-label';
    label.htmlFor = id;
    label.textContent = labelText;

    const select = document.createElement('select');
    select.id = id;
    select.className = 'ytcp-select';
    for (const opt of options) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      if (opt.value === selectedValue) optionEl.selected = true;
      select.appendChild(optionEl);
    }
    select.addEventListener('change', () => onChange(select.value));

    row.append(label, select);
    return row;
  };

  const buildSettingsPanel = () => {
    let panel = document.getElementById('ytcp-panel');
    if (panel) return panel;

    panel = document.createElement('div');
    panel.id = 'ytcp-panel';

    const header = document.createElement('div');
    header.className = 'ytcp-header';
    header.textContent = 'Player & Feed Tweaks';
    panel.appendChild(header);

    panel.appendChild(
      buildSelectRow(
        'ytcp-quality-select',
        'Default quality',
        QUALITY_OPTIONS,
        config.targetQuality,
        (value) => {
          config.targetQuality = value;
          saveConfig();
          preFullscreenQuality = null;
          qualityAppliedTarget = null;
          applyQuality(true);
        }
      )
    );

    panel.appendChild(
      buildSelectRow(
        'ytcp-fullscreen-quality-select',
        'Fullscreen quality',
        FULLSCREEN_QUALITY_OPTIONS,
        config.fullscreenQuality,
        (value) => {
          config.fullscreenQuality = value;
          saveConfig();
          qualityAppliedTarget = null;
          if (isPlayerFullscreen()) {
            applyQuality(true);
          }
        }
      )
    );

    const toggles = [
      { key: 'pauseAutoplay', label: 'Pause video autoplay' },
      { key: 'allowPlaylistAutoplay', label: 'Autoplay playlists & mixes' },
      { key: 'hideEndCards', label: 'Hide video endcards', onToggle: updateCleanPlayerCSS },
      { key: 'hideWatermark', label: 'Hide channel watermark', onToggle: updateCleanPlayerCSS },
    ];

    for (const item of toggles) {
      const row = document.createElement('div');
      row.className = 'ytcp-row';

      const inputId = `ytcp-toggle-${item.key}`;
      const label = document.createElement('label');
      label.className = 'ytcp-label';
      label.htmlFor = inputId;
      label.textContent = item.label;

      const switchWrap = document.createElement('label');
      switchWrap.className = 'ytcp-switch';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.id = inputId;
      checkbox.checked = Boolean(config[item.key]);

      checkbox.addEventListener('change', () => {
        config[item.key] = checkbox.checked;
        saveConfig();
        if (typeof item.onToggle === 'function') {
          item.onToggle();
        }
      });

      const slider = document.createElement('span');
      slider.className = 'ytcp-slider';

      switchWrap.append(checkbox, slider);
      row.append(label, switchWrap);
      panel.appendChild(row);
    }

    document.body.appendChild(panel);
    return panel;
  };

  const positionPanel = (btn, panel) => {
    const rect = btn.getBoundingClientRect();
    panel.style.top = `${Math.round(rect.bottom + 8)}px`;
    panel.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;
  };

  const mountMastheadUI = () => {
    if (!document.body) return;
    const mastheadEnd = document.querySelector('ytd-masthead #end');
    if (!mastheadEnd || document.getElementById('ytcp-trigger-btn')) return;

    const btn = document.createElement('button');
    btn.id = 'ytcp-trigger-btn';
    btn.type = 'button';
    btn.title = 'Player & Feed Tweaks';
    btn.setAttribute('aria-label', 'Player & Feed Tweaks');
    btn.setAttribute('aria-expanded', 'false');
    btn.appendChild(createSlidersIcon());

    const panel = buildSettingsPanel();

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = panel.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) {
        positionPanel(btn, panel);
      }
    });

    const buttonsContainer = mastheadEnd.querySelector('#buttons');
    if (buttonsContainer) {
      mastheadEnd.insertBefore(btn, buttonsContainer);
    } else {
      mastheadEnd.prepend(btn);
    }
  };

  document.addEventListener(
    'click',
    (e) => {
      const panel = document.getElementById('ytcp-panel');
      const btn = document.getElementById('ytcp-trigger-btn');
      if (!panel || !btn || !panel.classList.contains('open')) return;
      if (!panel.contains(e.target) && !btn.contains(e.target)) {
        closePanel();
      }
    },
    true
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePanel();
  });

  const handleFullscreenChange = () => {
    closePanel();
    if (!isWatchPage()) {
      wasFullscreen = false;
      preFullscreenQuality = null;
      return;
    }

    const player = getPlayer();
    const nowFullscreen = isPlayerFullscreen(player);
    if (nowFullscreen === wasFullscreen) return;
    wasFullscreen = nowFullscreen;

    if (config.fullscreenQuality === 'same') {
      preFullscreenQuality = null;
      return;
    }

    if (nowFullscreen) {
      const current =
        player && typeof player.getPlaybackQuality === 'function'
          ? player.getPlaybackQuality()
          : null;
      preFullscreenQuality =
        qualityAppliedForId === activeVideoId && QUALITY_LADDER.includes(current)
          ? current
          : config.targetQuality;
    }

    applyQuality(true);
    scheduleQualityEnforcement();
  };

  document.addEventListener('fullscreenchange', handleFullscreenChange);

  window.addEventListener('resize', () => {
    const panel = document.getElementById('ytcp-panel');
    const btn = document.getElementById('ytcp-trigger-btn');
    if (panel && btn && panel.classList.contains('open')) {
      positionPanel(btn, panel);
    }
  });

  // Keep config and UI toggles synced across multiple open YouTube tabs
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      const updated = JSON.parse(e.newValue);
      const prevQuality = config.targetQuality;
      const prevFsQuality = config.fullscreenQuality;
      Object.assign(config, sanitizeConfig(updated));
      updateCleanPlayerCSS();
      syncUIFromConfig();
      if (config.targetQuality !== prevQuality) {
        preFullscreenQuality = null;
      }
      if (config.targetQuality !== prevQuality || config.fullscreenQuality !== prevFsQuality) {
        qualityAppliedTarget = null;
        applyQuality(true);
      }
    } catch (_) {
      // Ignore malformed storage payload
    }
  });

  // Scope masthead re-attachment observer to ytd-masthead once mounted
  let domObserver = null;

  const ensureMastheadObserver = () => {
    if (!domObserver) return;
    const masthead = document.querySelector('ytd-masthead');
    const nextTarget = masthead || document.body;
    if (!nextTarget || observedTarget === nextTarget) return;
    domObserver.disconnect();
    domObserver.observe(nextTarget, { childList: true, subtree: true });
    observedTarget = nextTarget;
  };

  domObserver = new MutationObserver(() => {
    ensureMastheadObserver();
    if (!document.getElementById('ytcp-trigger-btn')) {
      mountMastheadUI();
    }
  });

  const initUI = () => {
    updateCleanPlayerCSS();
    mountMastheadUI();
    ensureMastheadObserver();
    if (isWatchPage()) {
      syncVideoState();
      scheduleQualityEnforcement();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUI, { once: true });
  } else {
    initUI();
  }

  window.addEventListener('yt-navigate-start', () => {
    clearInterval(qualityRetryTimer);
    clearTimeout(playlistAdvanceTimer);
    playlistAdvanceTimer = null;
    clearTimeout(nativeRetryTimer);
    nativeRetryTimer = null;
  });

  window.addEventListener('yt-navigate-finish', () => {
    mountMastheadUI();
    ensureMastheadObserver();
    syncVideoState();
    scheduleQualityEnforcement();
  });
})();
