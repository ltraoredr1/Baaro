import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve('dist');
const files = [];
const version = process.env.VERCEL_GIT_COMMIT_SHA || Date.now().toString();
fs.writeFileSync(path.join(root, 'ota-version.json'), JSON.stringify({ version }));


function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isSymbolicLink()) throw new Error('Lien symbolique interdit : ' + full);
    if (entry.isDirectory()) {
      scan(full);
      continue;
    }

    const relative = path.relative(root, full).replaceAll('\\', '/');

    if (relative === 'baaro-ota-manifest.json' || relative.endsWith('.map')) continue;

    const bytes = fs.readFileSync(full);

    files.push({
      path: relative,
      size: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex')
    });
  }
}

scan(root);
files.sort((a, b) => a.path.localeCompare(b.path));

if (!files.some(f => f.path === 'index.html')) {
  throw new Error('Bundle incomplet : index.html absent');
}
if (!files.some(f => f.path.endsWith('.js'))) {
  throw new Error('Bundle incomplet : JavaScript absent');
}
if (!files.some(f => f.path.endsWith('.css'))) {
  throw new Error('Bundle incomplet : CSS absent');
}

fs.writeFileSync(
  path.join(root, 'baaro-ota-manifest.json'),
  JSON.stringify({
    version: version,
    files
  })
);
