/**
 * A tiny, dependency-free PDF writer (pure: no Node-only APIs, so the dummy API in the browser can
 * use the same code). Text, lines and filled boxes on A4 pages, in the standard Helvetica fonts.
 *
 * buildPdf({ pages: [ [ op, ... ], ... ] }) -> Uint8Array
 *   op: { t:'text', x, y, text, size?, bold?, align?:'left'|'right'|'center' }   (y counts UP from the bottom)
 *       { t:'line', x1, y1, x2, y2, width? }
 *       { t:'rect', x, y, w, h, gray? }       (filled; gray 0 = black, 1 = white)
 * Only plain Latin letters are drawn: accents are removed and anything else becomes '?'.
 */
export const PAGE = Object.freeze({ width: 595, height: 842 });

// Helvetica glyph widths for ASCII 32..126, in 1/1000 em.
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584,
];

/** Latin-only text: accents stripped, other characters replaced. */
export function plain(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7e]/g, '?');
}

/** How wide the text is, in points. */
export function textWidth(text, size = 10, bold = false) {
  const table = bold ? BOLD : REGULAR;
  let total = 0;
  for (const char of plain(text)) total += table[char.charCodeAt(0) - 32] ?? 556;
  return (total * size) / 1000;
}

/** Breaks text into lines no wider than `width`. */
export function wrapText(text, width, size = 10, bold = false) {
  const lines = [];
  let line = '';
  for (const word of plain(text).split(/\s+/).filter(Boolean)) {
    const trial = line ? `${line} ${word}` : word;
    if (line && textWidth(trial, size, bold) > width) {
      lines.push(line);
      line = word;
    } else line = trial;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

const escapePdf = (text) => plain(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const num = (value) => Number(value.toFixed(2));

function pageContent(ops) {
  const out = [];
  for (const op of ops) {
    if (op.t === 'text') {
      const size = op.size ?? 10;
      const width = textWidth(op.text, size, op.bold);
      const x = op.align === 'right' ? op.x - width : op.align === 'center' ? op.x - width / 2 : op.x;
      out.push(`BT /${op.bold ? 'F2' : 'F1'} ${size} Tf ${num(x)} ${num(op.y)} Td (${escapePdf(op.text)}) Tj ET`);
    } else if (op.t === 'line') {
      out.push(`${op.width ?? 0.5} w ${num(op.x1)} ${num(op.y1)} m ${num(op.x2)} ${num(op.y2)} l S`);
    } else if (op.t === 'rect') {
      out.push(`${op.gray ?? 0.9} g ${num(op.x)} ${num(op.y)} ${num(op.w)} ${num(op.h)} re f 0 g`);
    }
  }
  return out.join('\n');
}

export function buildPdf({ pages, title = '' }) {
  const objects = []; // index 0 is object 1
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add('');
  const pagesRoot = add('');
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const info = add(`<< /Title (${escapePdf(title)}) /Producer (Celestial Church platform) >>`);
  const kids = [];
  for (const ops of pages) {
    const stream = pageContent(ops);
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const page = add(
      `<< /Type /Page /Parent ${pagesRoot} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`,
    );
    kids.push(`${page} 0 R`);
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRoot} 0 R >>`;
  objects[pagesRoot - 1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;

  let text = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Everything above is plain ASCII (text is escaped), so one character is one byte.
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}
