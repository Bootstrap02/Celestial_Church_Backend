/**
 * The letter that goes to the bank with the list of people to pay (pure: builds the PDF and the
 * Excel version of the same list). Nothing here talks to a bank.
 */
import { buildPdf, PAGE, textWidth, wrapText } from './pdf-writer.js';
import { buildXlsx } from './xlsx-writer.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const periodLabel = (period) => {
  const [year, month] = String(period).split('-').map(Number);
  return `${MONTHS[month - 1]} ${year}`;
};
/** NGN rather than the naira sign, which the PDF's standard fonts cannot draw. */
export const ngn = (kobo) =>
  `NGN ${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const longDate = (iso) => {
  const d = new Date(new Date(iso).getTime() + 3600_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/** The reference the bank will quote, e.g. CCN-PAY-2026-11. */
export const letterReference = (period) => `CCN-PAY-${period}`;

const MARGIN = 50;
const COLUMNS = [
  { key: 'sn', label: 'S/N', x: MARGIN, align: 'left' },
  { key: 'accountName', label: 'Account name', x: MARGIN + 30, align: 'left' },
  { key: 'bankName', label: 'Bank', x: MARGIN + 215, align: 'left' },
  { key: 'accountNumber', label: 'Account no.', x: MARGIN + 330, align: 'left' },
  { key: 'amount', label: 'Amount (NGN)', x: PAGE.width - MARGIN, align: 'right' },
];
const NAME_WIDTH = 175;
const BANK_WIDTH = 105;

/**
 * @param data { period, list:{rows,totalKobo}, account:{bankName,accountName,accountNumber}, addressee,
 *               churchName, preparedAt, approvals:[{label, byName, at}] }
 */
export function buildBankLetterPdf(data) {
  const { period, list, account, addressee, churchName = 'Celestial Church of Nigeria', approvals = [] } = data;
  const pages = [];
  let ops = [];
  let y = PAGE.height - 60;
  const text = (x, size, value, opts = {}) => ops.push({ t: 'text', x, y, text: value, size, ...opts });
  const down = (amount) => {
    y -= amount;
  };

  // Letterhead and the letter itself, on the first page.
  text(PAGE.width / 2, 15, churchName.toUpperCase(), { bold: true, align: 'center' });
  down(16);
  text(PAGE.width / 2, 9, 'Finance Office', { align: 'center' });
  down(10);
  ops.push({ t: 'line', x1: MARGIN, y1: y, x2: PAGE.width - MARGIN, y2: y, width: 1 });
  down(26);
  text(MARGIN, 10, `Ref: ${letterReference(period)}`);
  text(PAGE.width - MARGIN, 10, longDate(data.preparedAt), { align: 'right' });
  down(26);
  for (const line of (addressee || 'The Manager').split(/\s*[,\n]\s*/).filter(Boolean)) {
    text(MARGIN, 10, line);
    down(13);
  }
  down(8);
  text(MARGIN, 10, 'Dear Sir/Madam,');
  down(22);
  const subject = `INSTRUCTION FOR BULK PAYMENT: ${periodLabel(period).toUpperCase()} SHEPHERDS' EARNINGS`;
  for (const line of wrapText(subject, PAGE.width - 2 * MARGIN, 10.5, true)) {
    text(MARGIN, 10.5, line, { bold: true });
    down(14);
  }
  down(6);
  const accountText = account?.accountNumber
    ? `${account.accountName}, account number ${account.accountNumber} (${account.bankName})`
    : 'our account with you';
  const body =
    `Kindly debit ${accountText} with the total of ${ngn(list.totalKobo)} and credit the ${list.rows.length} ` +
    `beneficiary account${list.rows.length === 1 ? '' : 's'} listed below with the amounts shown against each. ` +
    'Please send us a receipt or written confirmation once the payments have been made.';
  for (const line of wrapText(body, PAGE.width - 2 * MARGIN, 10)) {
    text(MARGIN, 10, line);
    down(14);
  }
  down(10);

  const header = () => {
    ops.push({ t: 'rect', x: MARGIN - 4, y: y - 5, w: PAGE.width - 2 * MARGIN + 8, h: 18, gray: 0.88 });
    for (const column of COLUMNS) text(column.x, 9, column.label, { bold: true, align: column.align });
    down(20);
  };
  const newPage = () => {
    pages.push(ops);
    ops = [];
    y = PAGE.height - 60;
    header();
  };
  header();

  list.rows.forEach((row, index) => {
    const nameLines = wrapText(row.accountName, NAME_WIDTH, 9);
    const bankLines = wrapText(row.bankName, BANK_WIDTH, 9);
    const height = Math.max(nameLines.length, bankLines.length) * 12 + 5;
    if (y - height < 80) newPage();
    text(COLUMNS[0].x, 9, String(index + 1));
    nameLines.forEach((line, i) => ops.push({ t: 'text', x: COLUMNS[1].x, y: y - i * 12, text: line, size: 9 }));
    bankLines.forEach((line, i) => ops.push({ t: 'text', x: COLUMNS[2].x, y: y - i * 12, text: line, size: 9 }));
    text(COLUMNS[3].x, 9, row.accountNumber);
    text(COLUMNS[4].x, 9, (row.amountKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), { align: 'right' });
    down(height);
    ops.push({ t: 'line', x1: MARGIN, y1: y + 8, x2: PAGE.width - MARGIN, y2: y + 8, width: 0.25 });
  });

  if (y < 200) newPage();
  down(4);
  ops.push({ t: 'line', x1: MARGIN, y1: y + 10, x2: PAGE.width - MARGIN, y2: y + 10, width: 1 });
  text(COLUMNS[1].x, 10, `TOTAL (${list.rows.length} beneficiaries)`, { bold: true });
  text(COLUMNS[4].x, 10, (list.totalKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), { bold: true, align: 'right' });
  down(34);

  text(MARGIN, 10, 'Yours faithfully,');
  down(34);
  const slot = (PAGE.width - 2 * MARGIN) / Math.max(approvals.length, 1);
  approvals.forEach((entry, index) => {
    const x = MARGIN + index * slot;
    ops.push({ t: 'line', x1: x, y1: y + 10, x2: x + slot - 14, y2: y + 10, width: 0.5 });
    text(x, 9, entry.byName || '', { bold: true });
    ops.push({ t: 'text', x, y: y - 12, text: entry.label, size: 9 });
    ops.push({ t: 'text', x, y: y - 24, text: entry.at ? `Approved ${longDate(entry.at)}` : '', size: 8 });
  });
  pages.push(ops);

  // Page numbers go on last, when the count is known.
  const total = pages.length;
  pages.forEach((page, index) =>
    page.push({ t: 'text', x: PAGE.width / 2, y: 28, text: `${letterReference(period)}  -  page ${index + 1} of ${total}`, size: 8, align: 'center' }),
  );
  return buildPdf({ pages, title: `Bank payment instruction ${periodLabel(period)}` });
}

/** The same list as a spreadsheet, for banks that take an uploaded file. Account numbers stay text. */
export function buildBankListXlsx(data) {
  const { list, period } = data;
  const rows = [['S/N', 'Account name', 'Bank', 'Account number', 'Amount (NGN)', 'Narration']];
  list.rows.forEach((row, index) =>
    rows.push([index + 1, row.accountName, row.bankName, String(row.accountNumber), { v: row.amountKobo / 100, type: 'money' }, `Shepherd earnings ${periodLabel(period)}`]),
  );
  rows.push([null, { v: 'TOTAL', bold: true }, null, null, { v: list.totalKobo / 100, type: 'money', bold: true }, null]);
  return buildXlsx({
    sheets: [
      {
        name: 'Bank list',
        columns: [{ width: 6, type: 'int' }, { width: 32 }, { width: 22 }, { width: 18 }, { width: 18, type: 'money' }, { width: 36 }],
        rows,
      },
    ],
  });
}

export { textWidth };
