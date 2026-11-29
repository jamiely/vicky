Third-party notices — Neon Reef

THREE 0.186.1: MIT; full text in THREE-MIT.txt (from the locked npm package).
Rapier @dimforge/rapier3d-compat 0.21.0: Apache-2.0; full text in
Rapier-Apache-2.0.txt (from the locked npm package).

Browser builds copy this directory to dist/third-party-notices.
Desktop builds also copy it outside ASAR to resources/third-party-notices
(Contents/Resources/third-party-notices on macOS), then add:
  LICENSE.electron.txt — Electron MIT license
  LICENSES.chromium.html — Chromium and bundled third-party notices
These two files come ONLY from the actual target runtime in the package output;
packaging fails if either is absent or empty. They do not apply to web-only builds.
This directory grants no license to the game's original code or assets.

Maintenance: when updating dependencies, refresh applicable exact license texts
from the installed locked versions. Run npm run test:notices and inspect an
unpublished package before release. Keep these files with browser distributions,
including when copying the otherwise self-contained index.html.
