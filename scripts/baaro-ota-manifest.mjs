import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve('dist');
const files = [];

function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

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

fs.writeFileSync(
  path.join(root, 'baaro-ota-manifest.json'),
  JSON.stringify({
    version: process.env.VERCEL_GIT_COMMIT_SHA || Date.now().toString(),
    files
  })
);
