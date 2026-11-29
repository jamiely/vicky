import { copyFile, stat } from 'node:fs/promises';
import path from 'node:path';

export default async function afterExtract({ appOutDir, electronPlatformName }) {
  if (electronPlatformName !== 'darwin') return;
  // Pinned builder 26.15.3 deletes both root notices when renaming Electron.app.
  // Preserve the freshly extracted TARGET runtime files inside that app first.
  const resources = path.join(appOutDir, 'Electron.app', 'Contents', 'Resources');
  for (const [sourceName, name] of [['LICENSE', 'LICENSE.electron.txt'], ['LICENSES.chromium.html', 'LICENSES.chromium.html']]) {
    const source = path.join(appOutDir, sourceName);
    const info = await stat(source);
    if (!info.isFile() || info.size === 0) throw new Error(`Missing or empty target runtime notice: ${sourceName}`);
    await copyFile(source, path.join(resources, name));
  }
}
