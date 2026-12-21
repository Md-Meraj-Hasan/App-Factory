import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const OUTPUT_DIR = '.cache';
const OUTPUT_ZIP = path.join(OUTPUT_DIR, 'Nice-App-Factory-GitHub-Repo.zip');
const IGNORED_ENTRIES = new Set([
  'node_modules',
  'dist',
  'android',
  '.git',
  '.cache',
  '.aistudio',
  'coverage',
  '.DS_Store',
  'server.js',
  '.env',
]);

function addDir(dirPath, zipFolder) {
  const items = fs.readdirSync(dirPath);
  for (const item of items) {
    if (IGNORED_ENTRIES.has(item)) continue;
    const fullPath = path.join(dirPath, item);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      const sub = zipFolder.folder(item);
      if (sub) addDir(fullPath, sub);
    } else {
      if (item.endsWith('.zip') || item.endsWith('.docx')) continue;
      // Keep the GitHub repo ZIP focused on Nice App Factory
      if (fullPath.includes(path.join('public', 'assets', 'aistudio'))) continue;
      zipFolder.file(item, fs.readFileSync(fullPath));
    }
  }
}

async function run() {
  const zip = new JSZip();
  addDir('.', zip);
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_ZIP, buf);
  console.log(`Created ${OUTPUT_ZIP} (${Math.round(buf.length / 1024)} KB)`);
}

run().catch((err) => {
  console.error('Failed to pack repository ZIP:', err);
  process.exit(1);
});
