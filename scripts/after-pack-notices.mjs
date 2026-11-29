import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';

export default async function afterPack({ appOutDir, electronPlatformName, packager }) {
  const resources = electronPlatformName === 'darwin'
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(appOutDir, 'resources');
  // electron-builder retains the TARGET runtime's legal files here before afterPack.
  // Never use node_modules/electron: its platform/architecture may be the host's.
  const runtime = electronPlatformName === 'darwin' ? resources : appOutDir;
  const destination = path.join(resources, 'third-party-notices');
  await mkdir(destination, { recursive: true });
  for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    const source = path.join(runtime, name);
    if (!(await stat(source)).isFile() || (await stat(source)).size === 0) {
      throw new Error(`Missing or empty target runtime notice: ${name}`);
    }
    await copyFile(source, path.join(destination, name));
  }
}
