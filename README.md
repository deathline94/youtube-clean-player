# YouTube Pause Autoplay, Force Quality & Clean Player

I got tired of installing heavy YouTube extensions just to stop autoplay, lock resolution, and hide endscreen clutter, so I put everything I actually use into one small userscript.

No extra frameworks, no background polling spam, no tracking, no bloated settings pages. Just a small sliders icon next to the top-right YouTube buttons with straightforward toggles that save to localStorage and stay synced across tabs.

## Install

Install with Violentmonkey or Tampermonkey directly from the raw script:

[Install youtube-clean-player.user.js](https://raw.githubusercontent.com/deathline94/youtube-clean-player/main/youtube-clean-player.user.js)

## What it does

- Pauses video autoplay on normal videos and livestreams while still letting the video buffer in the background, so when you hit play it starts right away.
- Keeps playlists and YouTube mixes autoplaying and moving to the next video normally (you can toggle this off if you want playlists paused too).
- Forces a default video quality (8K, 4K, 1440p, 1080p, 720p, or 480p) and falls back to the highest available resolution if a video doesn't have your target quality.
- Auto switches to a separate quality when you enter fullscreen and goes back to your previous quality when you exit. For example, 720p in regular view and 1080p in fullscreen. If you manually change quality in the YouTube gear menu before going fullscreen, it remembers that and switches back to it when you exit.
- Hides video endcards, info card teasers, and the channel watermark overlay with plain CSS.
- Works properly with YouTube SPA navigation, background tabs, keyboard shortcuts (Space, K, media keys), and Trusted Types CSP.

## Notes

- Tested primarily on Firefox desktop with Violentmonkey, and also works with Tampermonkey.
- Uses `@grant none` on purpose so it can talk directly to YouTube's player without Firefox Xray wrapper issues.
- If you use Firefox and want videos to buffer while paused, make sure YouTube isn't blocked by Firefox's built-in autoplay block (set autoplay to Allow Audio and Video for youtube.com, and let the script handle pausing).
- Zero dependencies, single file, MIT licensed.
