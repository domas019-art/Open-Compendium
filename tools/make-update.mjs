// Makes the update package for the program's "Check for updates" button, and signs it.
//   node tools/make-update.mjs <path to the private signing key .pem>
// Writes build/open-compendium-update.ocpkg and build/open-compendium-update.ocpkg.sig: add both to the GitHub release
// (with the same version as app/package.json). The program installs a package only if its signature matches the
// public key in app/main.js, so the private key must never be put in the repository or on GitHub.
// The package holds what the update zip holds: resources/app (the program), README.txt and the core library.
import fs from 'fs'; import path from 'path'; import crypto from 'crypto';
const ROOT = process.cwd(), keyFile = process.argv[2];
if (!keyFile) { console.error('Give the private key file.'); process.exit(1); }
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/package.json'), 'utf8')).version.replace(/\.0$/, '');
const files = {};
const walk = (dir, rel) => { for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
  const p = path.join(dir, d.name), r = rel + '/' + d.name;
  if (d.isDirectory()) walk(p, r); else files[r] = fs.readFileSync(p).toString('base64'); } };
walk(path.join(ROOT, 'app'), 'resources/app');
files['resources/app/icon.ico'] = fs.readFileSync(path.join(ROOT, 'tools/icon.ico')).toString('base64');
files['README.txt'] = Buffer.from(fs.readFileSync(path.join(ROOT, 'dist-files/README.txt'), 'utf8').replace(/VERSION/, version)).toString('base64');
files['Libraries/open-compendium-core.part'] = fs.readFileSync(path.join(ROOT, 'dist-files/Libraries/open-compendium-core.part')).toString('base64');
const pkg = Buffer.from(JSON.stringify({ format: 1, version, files }));
const sig = crypto.sign(null, pkg, fs.readFileSync(keyFile, 'utf8')).toString('base64');
fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'build/open-compendium-update.ocpkg'), pkg);
fs.writeFileSync(path.join(ROOT, 'build/open-compendium-update.ocpkg.sig'), sig + '\n');
console.log(`version ${version}: ${Object.keys(files).length} files, ${pkg.length} bytes, signed`);
