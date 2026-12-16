/** M3 render resolution: canvas pixels per game unit (game logic stays 800x480; text is rasterised at this resolution too).
 *  Default 2 (crisp). `?res=1|2|3` overrides. Automated browsers (navigator.webdriver, i.e. the Playwright suites on software GL)
 *  default to 1, because the 4x pixel count slows software rendering enough to skew the real-time timing tests; the hi-res path
 *  itself is covered by scripts/playtest-m3d.mjs with ?res=2. */
const q = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('res')) : NaN;
const auto = typeof navigator !== 'undefined' && navigator.webdriver ? 1 : 2;
export const RES = q === 1 || q === 2 || q === 3 ? q : auto;
/** 2026-12-17 (user): the bottom HUD (hotkey cards, wheel selection, Q/E, items 1-4, binder, owned-card icons) moves into a
 *  margin strip BELOW the 800x480 room, so it never covers the bottom door or the playable floor. The canvas is
 *  800 x (480 + HUD_STRIP) game units; the room stays the top 800x480. */
export const HUD_STRIP = 88;
export const CANVAS_H = 480 + HUD_STRIP;
