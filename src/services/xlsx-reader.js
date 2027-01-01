import { inflateRawSync } from 'node:zlib';

/**
 * A small, dependency-free .xlsx reader (Node only). It reads the values of a sheet as rows of plain
 * text / numbers. Dates come back as Excel serial numbers; use excelSerialToDate to turn one into a Date.
 *
 * readXlsx(buffer) -> { sheetNames: [...], sheet(name) -> rows[][] }
 */

function unzip(buffer) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('This is not an .xlsx file (it is not a zip).');
  const count = buffer.readUInt16LE(end + 10);
  let pointer = buffer.readUInt32LE(end + 16);
  const files = new Map();
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) throw new Error('The .xlsx file is damaged.');
    const method = buffer.readUInt16LE(pointer + 10);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(start, start + compressedSize);
    files.set(name, method === 0 ? raw : inflateRawSync(raw));
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

const decodeXml = (text) =>
  text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** Text of every <t> inside a fragment (rich-text strings have several). */
function textOf(fragment) {
  let out = '';
  for (const match of fragment.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) out += match[1];
  return decodeXml(out);
}

function columnIndex(reference) {
  const letters = /^[A-Z]+/.exec(reference)[0];
  let n = 0;
  for (const letter of letters) n = n * 26 + (letter.charCodeAt(0) - 64);
  return n - 1;
}

export function excelSerialToDate(serial) {
  const number = Number(serial);
  if (!Number.isFinite(number)) return null;
  return new Date(Math.round((number - 25569) * 86400000));
}

export function readXlsx(buffer) {
  const files = unzip(buffer);
  const read = (name) => (files.has(name) ? files.get(name).toString('utf8') : '');

  const shared = [];
  for (const match of read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(textOf(match[1]));
  }

  const workbook = read('xl/workbook.xml');
  const rels = read('xl/_rels/workbook.xml.rels');
  const sheets = [];
  for (const match of workbook.matchAll(/<sheet\b([^>]*)\/>/g)) {
    const name = /name="([^"]*)"/.exec(match[1])?.[1];
    const rid = /r:id="([^"]*)"/.exec(match[1])?.[1];
    const target = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`).exec(rels)?.[0];
    const path = /Target="([^"]*)"/.exec(target ?? '')?.[1];
    if (name && path) {
      sheets.push({
        name: decodeXml(name),
        path: path.startsWith('/') ? path.slice(1) : `xl/${path.replace(/^\.\//, '')}`,
      });
    }
  }

  function parseSheet(xml) {
    const rows = [];
    for (const rowMatch of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rowNumber = Number(/\br="(\d+)"/.exec(rowMatch[0])?.[1] ?? rows.length + 1);
      const cells = [];
      for (const cell of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attributes = cell[1];
        const reference = /\br="([A-Z]+\d+)"/.exec(attributes)?.[1];
        if (!reference) continue;
        const type = /\bt="([^"]*)"/.exec(attributes)?.[1] ?? 'n';
        const inner = cell[2] ?? '';
        const value = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let result = null;
        if (type === 's') result = value === undefined ? null : (shared[Number(value)] ?? null);
        else if (type === 'inlineStr') result = textOf(inner);
        else if (type === 'str') result = value === undefined ? null : decodeXml(value);
        else if (type === 'b') result = value === '1';
        else if (value !== undefined && value !== '') result = Number(value);
        cells[columnIndex(reference)] = result;
      }
      rows[rowNumber - 1] = Array.from(cells, (value) => value ?? null);
    }
    return Array.from(rows, (row) => row ?? []);
  }

  return {
    sheetNames: sheets.map((sheet) => sheet.name),
    sheet(name) {
      const found = sheets.find((sheet) => sheet.name === name);
      if (!found) throw new Error(`The workbook has no sheet called "${name}".`);
      return parseSheet(read(found.path));
    },
  };
}

/** Rows as objects keyed by the header row. Blank rows are dropped. */
export function sheetObjects(rows) {
  const [header = [], ...rest] = rows;
  return rest
    .filter((row) => row.some((cell) => cell !== null && cell !== ''))
    .map((row, index) => ({
      __row: index + 2,
      ...Object.fromEntries(header.map((name, column) => [String(name ?? '').trim(), row[column] ?? null])),
    }));
}
