import { readFileSync } from 'node:fs';
import { compareLexicons, parseDraftLexicon } from './lib/draft-lexicon';

/** npm run compare-lexicon -- <first.txt> <second.txt> */
const [a, b] = process.argv.slice(2);
if (!a || !b) throw new Error('Укажи два файла со словами');
const [first, second] = [a, b].map((file) => parseDraftLexicon(readFileSync(file, 'utf8')));
const differences = compareLexicons(first!, second!);
for (const d of differences) console.log(`${d.id} · ${d.field}: ${d.first} | ${d.second}`);
console.log(`Слов: ${first!.length} и ${second!.length}, расхождений: ${differences.length}`);
