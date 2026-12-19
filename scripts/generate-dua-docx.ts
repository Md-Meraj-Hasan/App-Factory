import fs from 'node:fs';
import path from 'node:path';
import { Packer } from 'docx';
import { buildDuaSaifiDocument } from '../src/services/duaSaifiDocx';

async function main() {
  const doc = buildDuaSaifiDocument({ fontPreset: 'standard' });
  const buffer = await Packer.toBuffer(doc);
  const outPath = path.resolve(process.cwd(), 'public/Dua-e-Saifi-Editable.docx');
  fs.writeFileSync(outPath, buffer);
  console.log(`Generated ${outPath} (${buffer.byteLength} bytes)`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
