import { resolveDataDir } from './lib/data-dir';
import { writeManifest } from './lib/manifest';

const { files } = writeManifest(resolveDataDir());
console.log(`Манифест записан, файлов: ${files.length}`);
