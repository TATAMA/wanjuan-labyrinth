/** M3 render resolution: canvas pixels per game unit (game logic stays 800x480; text is rasterised at this resolution too).
 *  Default 2 (crisp). `?res=1|2|3` overrides. Automated browsers (navigator.webdriver, i.e. the Playwright suites on software GL)
 *  default to 1, because the 4x pixel count slows software rendering enough to skew the real-time timing tests; the hi-res path
 *  itself is covered by scripts/playtest-m3d.mjs with ?res=2. */
const q = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('res')) : NaN;
const auto = typeof navigator !== 'undefined' && navigator.webdriver ? 1 : 2;
export const RES = q === 1 || q === 2 || q === 3 ? q : auto;
