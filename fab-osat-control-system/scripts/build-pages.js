'use strict';

const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');
const engineDir = path.join(rootDir, 'src', 'engine');
const docsDir = path.join(rootDir, 'docs');
const docsEngineDir = path.join(docsDir, 'engine');

fs.rmSync(docsDir, { recursive: true, force: true });
fs.mkdirSync(docsEngineDir, { recursive: true });

for (const file of fs.readdirSync(publicDir)) {
  fs.copyFileSync(path.join(publicDir, file), path.join(docsDir, file));
}

for (const file of fs.readdirSync(engineDir)) {
  fs.copyFileSync(path.join(engineDir, file), path.join(docsEngineDir, file));
}

fs.writeFileSync(path.join(docsDir, '.nojekyll'), '');
console.log(`Built GitHub Pages static bundle at ${docsDir}`);
