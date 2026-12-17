import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as mupdf from 'mupdf';
import { z } from 'zod';
import { resolveDataDir } from './lib/data-dir';

/**
 * Renders scanned pages to source/work/<target>/pages/<book>-<printed page>.png:
 *   npm run pages -- A1-L05                 a lesson from all books, with the answer keys
 *   npm run pages -- ucebnica 45-52         printed pages of one book
 */
const DPI = 150; // what the scans themselves have; more adds no detail

const BooksSchema = z.object({
  books: z.array(
    z.object({
      id: z.string(),
      file: z.string(),
      /** Printed page number minus the position in the PDF. Answer keys use PDF positions. */
      printedMinusPdf: z.number().int().default(0),
      /** First and last printed page. A book without lessons is an answer key. */
      lessons: z.record(z.string(), z.tuple([z.number(), z.number()])).optional(),
    }),
  ),
});

const dataDir = resolveDataDir();
const { books } = BooksSchema.parse(
  JSON.parse(readFileSync(path.join(dataDir, 'books.json'), 'utf8')),
);
const [target, range] = process.argv.slice(2);
if (!target) throw new Error('Укажи урок (A1-L05) или книгу и страницы (ucebnica 45-52)');

const single = books.find((book) => book.id === target);
if (single && !/^\d+(-\d+)?$/.test(range ?? '')) throw new Error('Укажи страницы, например 45-52');
if (!single && !books.some((book) => book.lessons?.[target]))
  throw new Error(`В books.json нет урока или книги ${target}`);

const outDir = path.join(dataDir, 'source', 'work', single ? `${target}-${range}` : target, 'pages');
mkdirSync(outDir, { recursive: true });

for (const book of single ? [single] : books) {
  const span = single ? range!.split('-').map(Number) : book.lessons?.[target];
  if (book.lessons && !span) {
    console.log(`${book.id}: страницы урока не указаны в books.json`);
    continue;
  }
  const file = path.join(dataDir, 'source', book.file);
  if (!existsSync(file)) throw new Error(`Нет файла ${file}`);
  const pdf = mupdf.Document.openDocument(readFileSync(file), 'application/pdf');
  const offset = book.printedMinusPdf;
  const first = span ? span[0]! : 1 + offset;
  const last = span ? (span[1] ?? first) : pdf.countPages() + offset;
  for (let printed = first; printed <= last; printed++) {
    const scale = mupdf.Matrix.scale(DPI / 72, DPI / 72);
    const pixmap = pdf
      .loadPage(printed - offset - 1)
      .toPixmap(scale, mupdf.ColorSpace.DeviceRGB, false);
    const name = `${book.id}-${String(printed).padStart(3, '0')}.png`;
    writeFileSync(path.join(outDir, name), pixmap.asPNG());
  }
  console.log(`${book.id}: страницы ${first}–${last}`);
}
console.log(outDir);
