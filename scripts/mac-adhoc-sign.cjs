// electron-builder afterPack (package.json build.afterPack): ad-hoc sign the Mac app as a whole, with its own bundle
// identifier, before the DMG and zip are made. Without a Developer ID, electron-builder skips signing and the app keeps
// the Electron binary's signature (codesign -dv: Identifier=Electron); macOS then ties Local Network access and other
// privacy grants to "Electron", so the app can't reach servers on the LAN. With a Developer ID, electron-builder's own
// signing runs after this and replaces it. Fails the build if the identifier doesn't come out right.
const { execFileSync, spawnSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function macAdhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const id = context.packager.appInfo.id
  execFileSync('codesign', ['--force', '--deep', '-s', '-', app], { stdio: 'inherit' })
  // codesign -dv prints to stderr
  const got = (spawnSync('codesign', ['-dv', app], { encoding: 'utf8' }).stderr.match(/^Identifier=(.+)$/m) || [])[1]
  if (got !== id) throw new Error(`mac-adhoc-sign: ${app} is signed as "${got}", not "${id}"`)
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  console.log(`  • ad-hoc signed  identifier=${id}`)
}
