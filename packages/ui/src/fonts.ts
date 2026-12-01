// The web app type-checks this file too, and needs to know that .css imports are allowed.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./css.d.ts" />
/**
 * Self-hosted fonts from npm. Browsers only download a file when text needs it, and
 * `unicode-range` limits that to the scripts on the page (Latin, or Devanagari for Hindi).
 */
import '@fontsource-variable/fraunces/opsz.css';
import '@fontsource-variable/fraunces/opsz-italic.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/400-italic.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource-variable/noto-serif-devanagari/index.css';
import '@fontsource-variable/noto-sans-devanagari/index.css';
