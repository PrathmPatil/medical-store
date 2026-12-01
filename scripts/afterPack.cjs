const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const iconPath = path.join(context.packager.projectDir, 'build', 'pharmacounter-icon.ico');
  const rceditBin = path.join(
    context.packager.projectDir,
    'node_modules',
    'rcedit',
    'bin',
    process.arch === 'ia32' ? 'rcedit.exe' : 'rcedit-x64.exe'
  );

  if (!fs.existsSync(exePath) || !fs.existsSync(iconPath) || !fs.existsSync(rceditBin)) {
    console.warn('afterPack: missing exe, icon, or rcedit', { exePath, iconPath, rceditBin });
    return;
  }

  const result = spawnSync(rceditBin, [exePath, '--set-icon', iconPath], {
    encoding: 'utf8',
    windowsHide: true,
  });

  if (result.status !== 0) {
    throw new Error(`afterPack rcedit failed: ${result.stderr || result.stdout || result.status}`);
  }

  console.log('afterPack: embedded PharmaCounter icon into', exePath);
};
