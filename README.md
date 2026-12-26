# YouTube Pause Autoplay, Force Quality & Clean Player

A simple tool I wrote to fix my simple problems with YouTube: videos
autoplaying before I'm ready, quality resetting itself, and
endcards/watermarks covering the video. Functional, light, zero overhead —
one userscript instead of a heavy extension.

No frameworks, no tracking, no bloated settings page. Just a small sliders
icon at the top right of YouTube with a few toggles that save locally and
stay synced across tabs.

## Install

You need a userscript manager first: [Violentmonkey](https://violentmonkey.github.io/)
or [Tampermonkey](https://www.tampermonkey.net/). Then install the script:

[Install youtube-clean-player.user.js](https://raw.githubusercontent.com/deathline94/youtube-clean-player/main/youtube-clean-player.user.js)

## What it does

- Pauses autoplay on normal videos and livestreams, but the video keeps
  buffering in the background, so when you hit play it starts right away.
- Playlists and mixes still autoplay and move to the next video like normal.
  There's a toggle if you want those paused too.
- Locks your default quality (Max/8K, 4K, 1440p, 1080p, 720p or 480p) and
  falls back to the highest available if a video doesn't have it.
- Fullscreen can have its own quality — 720p in the page, 1080p fullscreen,
  for example — and it switches back when you exit, including a quality you
  set manually in the gear menu before going fullscreen.
- Hides endcards, info card teasers and the channel watermark with plain
  CSS. Each one has its own toggle.
- Hides end-of-video suggested video walls inside the player (both the modern
  3-card grid and classic videowall) with pure CSS.
- Hides Shorts shelves and Short cards on the homepage and in search results
  with pure CSS.
- Hides members-only videos, "Get more from memberships" shelves, paid movies,
  and YouTube Premium promo banners across the homepage, recommended sidebar,
  search, and feeds with pure CSS.
- Lets you set how many videos appear per row on grid feeds (3 to 8, or YouTube's
  default) with pure CSS.
- Settings live in localStorage and sync live across open YouTube tabs.

![Settings panel](https://greasyfork.s3.us-east-2.amazonaws.com/6f5yo97oc9toojxf0yhz9t4s5nm9)

## Notes

- Tested primarily on Firefox with Violentmonkey. Works with Tampermonkey too.
- Firefox: if you want videos to buffer while paused, set YouTube to
  "Allow Audio and Video" in Firefox's autoplay settings and let the script
  handle the pausing.
- Uses `@grant none` on purpose, so it can talk directly to YouTube's player
  without Firefox Xray wrapper issues.
- Zero dependencies, single file, MIT licensed.
