// The version of Kauz is in the file VERSION and nowhere else: RELEASE.MAJOR.FEATURE.PATCH.
//   node scripts/version.mjs             prints it
//   node scripts/version.mjs installer   prints the number for the installers
//   node scripts/version.mjs apply       prepares a build (release workflow, never commit the result)
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Installers take three numbers and only install over a lower one: 0.2.7.1 → 0.2.701.
 * Dropping the patch or counting differently would block updates of installed apps.
 */
export function installerVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d{1,2})$/.exec(version);
  if (!m) throw new Error(`VERSION is not RELEASE.MAJOR.FEATURE.PATCH with a patch up to 99: ${version}`);
  return `${+m[1]}.${+m[2]}.${+m[3] * 100 + +m[4]}`;
}

/** Shows the four parts in the list of apps in Windows */
export const windowsHook = (version) => `!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "\${UNINSTKEY}" "DisplayVersion" "${version}"
!macroend
`;

function apply(version) {
  const file = 'src-tauri/tauri.conf.json';
  const conf = JSON.parse(readFileSync(file, 'utf8'));
  conf.version = installerVersion(version);
  conf.bundle.windows.nsis = { ...conf.bundle.windows.nsis, installerHooks: 'version.nsh' };
  writeFileSync(file, JSON.stringify(conf, null, 2) + '\n');
  writeFileSync('src-tauri/version.nsh', windowsHook(version));

  const meta = 'src-tauri/linux/dev.k0rbi02.kauz.metainfo.xml';
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(meta, readFileSync(meta, 'utf8').replaceAll('@VERSION@', version).replaceAll('@DATE@', today));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const version = readFileSync('VERSION', 'utf8').trim();
  const number = installerVersion(version);
  if (process.argv[2] === 'apply') apply(version);
  console.log(process.argv[2] === 'installer' ? number : version);
}
