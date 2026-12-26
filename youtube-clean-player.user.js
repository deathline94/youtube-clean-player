// ==UserScript==
// @name         YouTube Pause Autoplay, Force Quality & Clean Player
// @namespace    https://github.com/deathline94
// @version      1.11.0
// @description  Stop YouTube autoplay while still buffering, lock default video quality (1080p/4K/8K) with fullscreen auto-switch, keep playlists and mixes autoplaying, set videos per row, hide Shorts from search/homepage, members-only and premium content, endcards, end-of-video suggestions, info cards and channel watermark. Lightweight, no bloat.
// @author       deathline94
// @license      MIT
// @copyright    2026, deathline94 (https://github.com/deathline94)
// @homepageURL  https://github.com/deathline94/youtube-clean-player
// @supportURL   https://github.com/deathline94/youtube-clean-player/issues
// @icon         https://raw.githubusercontent.com/deathline94/youtube-clean-player/main/icon.svg
// @updateURL    https://raw.githubusercontent.com/deathline94/youtube-clean-player/main/youtube-clean-player.user.js
// @downloadURL  https://raw.githubusercontent.com/deathline94/youtube-clean-player/main/youtube-clean-player.user.js
// @compatible   firefox Violentmonkey (tested), Tampermonkey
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
    hideEndSuggestions: true,
    hideWatermark: true,
    hideShorts: true,
    hidePremium: true,
    videosPerRow: 'default',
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

  const GRID_ROW_OPTIONS = [
    { value: 'default', label: 'Default' },
    { value: '3', label: '3' },
    { value: '4', label: '4' },
    { value: '5', label: '5' },
    { value: '6', label: '6' },
    { value: '7', label: '7' },
    { value: '8', label: '8' },
  ];

  const GRID_ROW_VALUES = GRID_ROW_OPTIONS.map((o) => o.value);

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
    const rawRows = src.videosPerRow == null ? '' : String(src.videosPerRow);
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
      hideEndSuggestions:
        typeof src.hideEndSuggestions === 'boolean'
          ? src.hideEndSuggestions
          : DEFAULT_CONFIG.hideEndSuggestions,
      hideWatermark:
        typeof src.hideWatermark === 'boolean'
          ? src.hideWatermark
          : DEFAULT_CONFIG.hideWatermark,
      hideShorts:
        typeof src.hideShorts === 'boolean'
          ? src.hideShorts
          : DEFAULT_CONFIG.hideShorts,
      hidePremium:
        typeof src.hidePremium === 'boolean'
          ? src.hidePremium
          : DEFAULT_CONFIG.hidePremium,
      videosPerRow: GRID_ROW_VALUES.includes(rawRows)
        ? rawRows
        : DEFAULT_CONFIG.videosPerRow,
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
        #movie_player .ytp-cards-button {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
      `);
    }

    if (config.hideEndSuggestions) {
      rules.push(`
        #movie_player.ended-mode .ytp-fullscreen-grid,
        #movie_player.ended-mode .ytp-fullscreen-grid-stills-container,
        #movie_player.ended-mode .ytp-modern-videowall-still,
        #movie_player .html5-endscreen,
        #movie_player .videowall-endscreen,
        #movie_player .modern-videowall-endscreen,
        #movie_player .ytp-endscreen-content,
        #movie_player .ytp-modern-endscreen-content,
        #movie_player .ytp-endscreen-previous,
        #movie_player .ytp-endscreen-next,
        #movie_player .ytp-videowall-still,
        #movie_player .ytp-watch-again-on-youtube-endscreen-more-videos-container {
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

    if (config.hideShorts) {
      rules.push(`
        ytd-browse[page-subtype="home"] ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
        ytd-browse[page-subtype="home"] ytd-rich-section-renderer:has(ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2),
        ytd-browse[page-subtype="home"] ytd-rich-section-renderer:has(grid-shelf-view-model a[href^="/shorts/"]),
        ytd-browse[page-subtype="home"] ytd-rich-shelf-renderer[is-shorts],
        ytd-browse[page-subtype="home"] ytd-reel-shelf-renderer,
        ytd-browse[page-subtype="home"] ytd-rich-item-renderer:has(a[href^="/shorts/"]),
        ytd-browse[page-subtype="home"] ytd-rich-item-renderer:has(ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2),
        ytd-search ytd-reel-shelf-renderer,
        ytd-search grid-shelf-view-model:has(a[href^="/shorts/"]),
        ytd-search grid-shelf-view-model:has(ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2),
        ytd-search ytd-video-renderer:has(a[href^="/shorts/"]),
        ytd-search ytd-video-renderer:has(ytd-thumbnail-overlay-time-status-renderer[overlay-style="SHORTS"]),
        ytd-search yt-lockup-view-model:has(a[href^="/shorts/"]),
        ytd-search ytm-shorts-lockup-view-model,
        ytd-search ytm-shorts-lockup-view-model-v2 {
          display: none !important;
        }
      `);
    }

    if (config.hidePremium) {
      const paidBadge = [
        '.badge-style-type-members-only',
        '.badge-style-type-premium',
        '.badge-style-type-ypc',
        '.badge-style-type-ypc-green',
        '.badge-style-type-ypc-transparent',
        '.ytBadgeShapeMembership',
        '.ytBadgeShapeCommerce',
        '.ytBadgeShapePremium',
        '.ytBadgeShapeSale',
        '.yt-badge-shape--membership',
        '.yt-badge-shape--commerce',
        '.yt-badge-shape--premium',
        '.yt-badge-shape--sale',
        'ytd-sponsors-only-badge-renderer',
        '.ytdBackstageLockedPostViewModelMembersOnlyBadge',
        ':is(badge-shape, yt-badge-view-model, ytd-badge-supported-renderer):is([aria-label="Members only" i], [aria-label*="Members first" i], [aria-label*="Buy or rent" i])',
        ':is(badge-shape, yt-badge-view-model, ytd-badge-supported-renderer) :is([aria-label="Members only" i], [aria-label*="Members first" i], [aria-label*="Buy or rent" i])',
      ].join(', ');

      const cardContainers = [
        'ytd-rich-item-renderer',
        'ytd-compact-video-renderer',
        'yt-lockup-view-model',
        'ytd-video-renderer',
        'ytd-grid-video-renderer',
        'ytd-playlist-video-renderer',
        'ytd-backstage-post-thread-renderer',
        'ytd-compact-show-renderer',
      ].join(', ');

      const premiumShelfContent = [
        'a[href*="/channel_memberships"]',
        'a[href*="/paid_memberships"]',
        'a[href*="/memberships"]',
        'a[href^="/premium"]',
        'a[href*="/feed/storefront"]',
        'a[href*="/feed/movies"]',
        'ytd-movie-renderer',
        'ytd-grid-movie-renderer',
        '.ytdSponsorshipsScrollableShelfHost',
        '.ytSponsorshipsChannelUpsellViewModelHost',
        '.ytPremiumSpotlightBannerRendererHost',
        'ytd-primetime-promo-renderer',
        'ytd-banner-promo-renderer',
        'ytd-brand-video-shelf-renderer',
        'ytd-brand-video-singleton-renderer',
      ].join(', ');

      rules.push(`
        :is(${cardContainers}):has(${paidBadge}),
        ytd-rich-section-renderer:has(${paidBadge}),
        :is(ytd-rich-section-renderer, ytd-rich-shelf-renderer, ytd-shelf-renderer, grid-shelf-view-model):has(${premiumShelfContent}),
        ytd-movie-renderer,
        ytd-compact-movie-renderer,
        ytd-grid-movie-renderer,
        ytd-mealbar-promo-renderer,
        ytd-primetime-promo-renderer,
        ytd-banner-promo-renderer,
        ytd-ypc-offer-promo-renderer,
        ytd-brand-video-shelf-renderer,
        ytd-brand-video-singleton-renderer,
        .ytPremiumSpotlightBannerRendererHost,
        .ytSponsorshipsChannelUpsellViewModelHost,
        .ytdSponsorshipsScrollableShelfHost,
        ytd-statement-banner-renderer:has(a[href*="/premium"], a[href*="/paid_memberships"]) {
          display: none !important;
        }
      `);
    }

    if (config.videosPerRow !== 'default' && GRID_ROW_VALUES.includes(config.videosPerRow)) {
      rules.push(`
        ytd-rich-grid-renderer {
          --ytd-rich-grid-items-per-row: ${config.videosPerRow} !important;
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

    const videosPerRowSelect = document.getElementById('ytcp-videos-per-row-select');
    if (videosPerRowSelect) videosPerRowSelect.value = config.videosPerRow;

    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (
        key === 'targetQuality' ||
        key === 'fullscreenQuality' ||
        key === 'videosPerRow'
      ) {
        continue;
      }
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
    header.textContent = 'Clean Player';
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

    panel.appendChild(
      buildSelectRow(
        'ytcp-videos-per-row-select',
        'Videos per row',
        GRID_ROW_OPTIONS,
        config.videosPerRow,
        (value) => {
          config.videosPerRow = value;
          saveConfig();
          updateCleanPlayerCSS();
        }
      )
    );

    const toggles = [
      { key: 'pauseAutoplay', label: 'Pause video autoplay' },
      { key: 'allowPlaylistAutoplay', label: 'Autoplay playlists & mixes' },
      { key: 'hideEndCards', label: 'Hide video endcards', onToggle: updateCleanPlayerCSS },
      { key: 'hideEndSuggestions', label: 'Hide end-of-video suggestions', onToggle: updateCleanPlayerCSS },
      { key: 'hideWatermark', label: 'Hide channel watermark', onToggle: updateCleanPlayerCSS },
      { key: 'hideShorts', label: 'Hide Shorts (home & search)', onToggle: updateCleanPlayerCSS },
      { key: 'hidePremium', label: 'Hide members & premium', onToggle: updateCleanPlayerCSS },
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
    btn.title = 'Clean Player';
    btn.setAttribute('aria-label', 'Clean Player');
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
  });

  window.addEventListener('yt-navigate-finish', () => {
    mountMastheadUI();
    ensureMastheadObserver();
    syncVideoState();
    scheduleQualityEnforcement();
  });
})();
