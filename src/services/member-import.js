import { excelSerialToDate } from './xlsx-reader.js';
import { generateTemporaryPassword } from './admin-password-reset.js';
import { passwordProblem } from './password-policy.js';

/**
 * Turns the church's information-form answers into people, shepherd records and sign-in accounts.
 * Everything here is pure (no database), so it can be tested and its result checked in an Excel file
 * BEFORE anything is saved.
 */

const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** "ADEYEMI" -> "Adeyemi"; names already in mixed case are left alone. */
export function tidyName(value) {
  const text = clean(value);
  if (!text) return '';
  if (text !== text.toUpperCase() && text !== text.toLowerCase()) return text;
  return text.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_m, lead, letter) => lead + letter.toUpperCase());
}

/** Nigerian mobile number as 0XXXXXXXXXX, or '' when none can be read. Excel drops the leading 0. */
export function tidyPhone(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    const digits = String(Math.round(value));
    return digits.length === 10 ? `0${digits}` : digits.length === 11 ? digits : '';
  }
  const first = clean(value).split(/[\s/,*;&]+(?=\+?\d)/)[0].replace(/[^\d+]/g, '');
  if (first.startsWith('+234') && first.length === 14) return `0${first.slice(4)}`;
  if (first.startsWith('234') && first.length === 13) return `0${first.slice(3)}`;
  if (/^0\d{10}$/.test(first)) return first;
  if (/^\d{10}$/.test(first)) return `0${first}`;
  return '';
}

export const BANKS = [
  { test: /gt|guarant|guranty|gtco/, name: 'Guaranty Trust Bank', code: '058' },
  { test: /fir[st]*\s*bank|frist|firtst|^first/, name: 'First Bank of Nigeria', code: '011' },
  { test: /access/, name: 'Access Bank', code: '044' },
  { test: /\buba\b|united bank/, name: 'United Bank for Africa', code: '033' },
  { test: /zenith/, name: 'Zenith Bank', code: '057' },
  { test: /union/, name: 'Union Bank', code: '032' },
  { test: /wema/, name: 'Wema Bank', code: '035' },
  { test: /fidelity/, name: 'Fidelity Bank', code: '070' },
  { test: /fcmb|first city/, name: 'First City Monument Bank', code: '214' },
  { test: /sterling/, name: 'Sterling Bank', code: '232' },
  { test: /polaris/, name: 'Polaris Bank', code: '076' },
  { test: /keystone/, name: 'Keystone Bank', code: '082' },
  { test: /eco\s*bank/, name: 'Ecobank Nigeria', code: '050' },
  { test: /stanbic/, name: 'Stanbic IBTC Bank', code: '221' },
  { test: /o\.?\s*pay/, name: 'OPay', code: '100004' },
  { test: /palm\s*pay/, name: 'PalmPay', code: '100033' },
  { test: /kuda/, name: 'Kuda Microfinance Bank', code: '090267' },
  { test: /moniepoint/, name: 'Moniepoint MFB', code: '090405' },
];

export function bankFor(text) {
  const name = clean(text).toLowerCase();
  if (!name || name === 'none') return null;
  // "first bank & opay account": the first bank named wins.
  return BANKS.find((bank) => bank.test.test(name)) ?? null;
}

/** 10-digit account number. Excel drops leading zeros, so 7 to 9 digits are padded and flagged. */
export function tidyAccountNumber(value) {
  if (value === null || value === undefined || value === '') return { number: '', padded: false };
  const digits = typeof value === 'number' ? String(Math.round(value)) : clean(value).replace(/\D/g, '');
  if (/^\d{10}$/.test(digits)) return { number: digits, padded: false };
  if (/^\d{7,9}$/.test(digits) && (typeof value === 'number' || /^\d+$/.test(clean(value)))) {
    return { number: digits.padStart(10, '0'), padded: true };
  }
  return { number: '', padded: false };
}

/** Obvious typos in an email's ending: "@gmail" -> "@gmail.com", "@gmil.com" -> "@gmail.com". */
export function fixEmail(value) {
  let email = clean(value).toLowerCase().replace(/\s+/g, '');
  const before = email;
  email = email.replace(/@(gmil|gmai|gmal|gamil|gmial)\.com$/, '@gmail.com');
  email = email.replace(/@(gmail|yahoo|outlook|hotmail)$/, '@$1.com');
  email = email.replace(/\.con$/, '.com');
  return { email, original: before, fixed: email !== before };
}

/**
 * The region comes from the NAME the church gave it, not from the state: "Oyo Central", "Oyo North" and "Oyo"
 * are three regions. The answer is tidied ("OYO STATE CENTRAL REGIONAL HQ" and "Oyo central region" are both
 * "Oyo Central"), and each distinct tidied name is one region. `slug` is that tidied name.
 */
const FILLER = new Set(['region', 'regional', 'state', 'hq', 'headquarters', 'nigeria', 'diocese', 'zone', 'area', 'the', 'of', 'in', 'and', 'fct', 's']);
const SYNONYM = { northern: 'north', southern: 'south', eastern: 'east', western: 'west' };
const ADDRESS_WORDS = /\b(road|street|lane|avenue|estate|local|government|lga|close|crescent)\b/;

/** Older state-based grouping, used only when the answer is an address or a local government, not a region. */
const STATE_FALLBACK = [
  { slug: 'north abuja', name: 'Northern and Abuja Region', test: /abuja|\bfct\b|damaturu|northern|gauraka|tafa|kaduna|kano|\bjos\b|yobe|borno|bauchi|sokoto/ },
  { slug: 'south south', name: 'South-South Region', test: /delta|edo\b|south south|rivers|bayelsa|warri|benin|calabar/ },
  { slug: 'lagos', name: 'Lagos Region', test: /lagos|ikorodu|igbogbo|bayeku|badagry|\bepe\b|ajah|surulere/ },
  { slug: 'ogun', name: 'Ogun Region', test: /ogun|remo|ogijo|ijede|eletu|ijebu|abeokuta|sagamu|\bifo\b/ },
  { slug: 'osun kwara', name: 'Osun and Kwara Region', test: /osun|kwara|ilorin|osogbo|ilesa|\bife\b/ },
  { slug: 'oyo', name: 'Oyo Region', test: /oyo|ibadan|egbeda|ogbomos|iseyin/ },
  { slug: 'ondo ekiti kogi', name: 'Ondo, Ekiti and Kogi Region', test: /ondo|ekiti|kogi|apoi|ese.?odo|akure|ado.?ekiti|okitipupa/ },
];

const titleCase = (word) => (word.length === 1 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1));

function tidyRegion(text) {
  const head = clean(text).toLowerCase().split(/\.\s|\n/)[0];
  if (!head || ADDRESS_WORDS.test(head)) return null;
  const words = head
    .replace(/[&/,()_-]+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .split(' ')
    .filter(Boolean)
    .map((word) => SYNONYM[word] ?? word)
    .filter((word) => !FILLER.has(word));
  if (words.length === 0 || words.length > 4) return null;
  return { slug: words.join(' '), name: `${words.map(titleCase).join(' ')} Region` };
}

export function regionFor(...texts) {
  for (const entry of texts.slice(0, 1)) {
    const tidy = tidyRegion(entry);
    if (tidy) return tidy;
  }
  for (const entry of texts) {
    const text = clean(entry).toLowerCase();
    const found = text && STATE_FALLBACK.find((region) => region.test.test(text));
    if (found) return { slug: found.slug, name: found.name };
  }
  return { slug: 'to be confirmed', name: 'Region to be confirmed' };
}

/** Short region code: first two letters of the first word plus the initials of the rest ("oyo central" -> OYC). */
export function regionCodeFor(slug, taken = new Set()) {
  const words = slug.split(' ');
  const base = (words[0].slice(0, 2) + words.slice(1).map((word) => word[0]).join('')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'REG';
  let code = base;
  for (let n = 2; taken.has(code); n += 1) code = `${base.slice(0, 4)}${n}`;
  return code;
}

/** A short church name: the part before the first comma or dash, tidied, at most 120 characters. */
export function parishName(value) {
  const full = clean(value);
  const head = clean(full.split(/\s*[,;|]\s*|\s+-\s+/)[0]);
  return (head.length >= 6 ? head : full).slice(0, 120);
}

/** Details to copy from the person who filled the form onto their parish. */
export function parishHeadFields(member, email) {
  const fields = {};
  if (member.position) fields.headTitle = member.position;
  if (member.firstName || member.lastName) {
    fields.headName = [member.firstName, member.middleName, member.lastName].filter(Boolean).join(' ');
  }
  if (member.phone) fields.headPhone = member.phone;
  if (email) fields.headEmail = email;
  return fields;
}

/** Fill a unit's empty fields only, so a manual edit is never overwritten. */
export function fillMissingFields(unit, fields) {
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    if (String(unit[key] ?? '').trim()) continue;
    unit[key] = value;
  }
  return unit;
}

const POSITION_TO_APPOINTMENT = {
  'parish shepherd': 'priest',
  assistant: 'assistant',
  'archdiocese head': 'archdiocese',
  superintendent: 'superintendent',
  'general superintendent': 'general-superintendent',
  'regional head': 'regional-head',
};

const toDate = (value) => (typeof value === 'number' && value > 1000 ? excelSerialToDate(value) : null);

function serviceHistoryOf(text) {
  let list;
  try {
    list = JSON.parse(String(text ?? '[]'));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const yearDate = (year) => (/^\d{4}$/.test(String(year ?? '').trim()) ? new Date(`${String(year).trim()}-01-01`) : null);
  return list
    .map((entry) => ({
      title: clean([entry.post, entry.parish].filter(Boolean).join(', ')).slice(0, 200),
      startDate: yearDate(entry.fromDate),
      endDate: yearDate(entry.toDate),
      notes: clean([entry.region, entry.notes].filter(Boolean).join('. ')).slice(0, 300),
    }))
    .filter((entry) => entry.title);
}

/**
 * One form answer -> a cleaned record plus a list of things the church should look at.
 * `form` is a row object keyed by the form's column headings.
 */
export function cleanMember(form) {
  const notes = [];
  const firstName = tidyName(form['First Name']);
  const lastName = tidyName(form['Last Name']);
  const { email, original: emailOriginal, fixed: emailFixed } = fixEmail(form['Email Address']);
  if (emailFixed) notes.push(`Email ending corrected to ${email}. Check it.`);
  const position = clean(form['Current Position / Office in the Church']);
  const phone = tidyPhone(form['Phone Number']);
  if (clean(form['Phone Number']) && !phone) notes.push('Phone number could not be read.');

  const bank = bankFor(form['Bank Name']);
  const account = tidyAccountNumber(form['Bank Account Number']);
  const accountName = clean(form["Account Holder's Name"]);
  let bankAccount = null;
  if (bank && account.number && accountName.length >= 2) {
    bankAccount = { bankCode: bank.code, bankName: bank.name, accountName, accountNumber: account.number };
    if (account.padded) notes.push('Account number had fewer than 10 digits: a leading 0 was added. Check it.');
  } else if (clean(form['Bank Name']) || form['Bank Account Number']) {
    notes.push(
      `Bank details not saved (${!bank ? 'bank not recognised' : !account.number ? 'account number is not 10 digits' : 'no account name'}).`,
    );
  }

  const status = clean(form['Current Service Status']).toLowerCase();
  const appointment = POSITION_TO_APPOINTMENT[position.toLowerCase()] ?? 'member';
  if (position && appointment === 'member') notes.push(`Position "${position}" is saved as a plain shepherd (no title yet).`);

  return {
    submissionId: clean(form['Submission ID']),
    submittedAt: clean(form['Submitted At']),
    sourceRow: form.__row,
    firstName,
    middleName: tidyName(form['Middle Name']),
    lastName,
    email,
    emailOriginal,
    phone,
    gender: { male: 'male', female: 'female' }[clean(form.Gender).toLowerCase()] ?? 'prefer-not-to-say',
    dateOfBirth: toDate(form['Date of Birth']),
    parish: clean(form['Name of Your Church / Parish']).slice(0, 150),
    parishName: parishName(form['Name of Your Church / Parish']),
    region: regionFor(form['Region Where Your Parish Is Located'], form['Name of Your Church / Parish'], form['Parish Address / Location']),
    headsParish: appointment !== 'assistant',
    code: clean(form['Generated Parish Code']).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    position,
    appointment,
    status: status === 'transfer' ? 'transfer' : 'active',
    serviceHistory: serviceHistoryOf(form['Previous Service and Appointment History']),
    bankAccount,
    notes,
  };
}

/**
 * Plans the import: drops repeat submissions (keeps the newest per email), numbers the shepherds,
 * makes a password for each person, and marks rows that cannot be created.
 * `knownPasswords` (email -> password) keeps the passwords from an earlier sheet, so running prepare again
 * does not change anybody's password. People who already have an account are UPDATED by commit, not skipped.
 */
export function planImport(
  forms,
  { makePassword = generateTemporaryPassword, knownPasswords = new Map() } = {},
) {
  const members = forms.map(cleanMember);
  const byEmail = new Map();
  for (const member of members) {
    if (!member.email) continue;
    const key = member.email;
    const previous = byEmail.get(key);
    if (!previous || member.submittedAt >= previous.submittedAt) {
      if (previous) member.notes.push(`Filled the form more than once (row ${previous.sourceRow}); this newest answer is used.`);
      byEmail.set(key, member);
    }
  }
  const usedCodes = new Set();
  const regionCodes = new Map();
  for (const member of members) {
    if (!regionCodes.has(member.region.slug)) {
      regionCodes.set(member.region.slug, regionCodeFor(member.region.slug, new Set(regionCodes.values())));
    }
    member.region = { ...member.region, key: regionCodes.get(member.region.slug) };
  }
  return members.map((member) => {
    const problems = [];
    if (!member.firstName || !member.lastName) problems.push('First or last name missing.');
    if (!EMAIL.test(member.email)) problems.push('Email is missing or not valid. Fix it in the sheet and change Action to create.');
    else if (byEmail.get(member.email) !== member) problems.push('Repeat submission: a newer answer from the same email is used.');

    let shepherdNumber = member.code || `SHP${String(member.sourceRow).padStart(4, '0')}`;
    if (usedCodes.has(shepherdNumber)) {
      let suffix = 2;
      while (usedCodes.has(`${shepherdNumber}-${suffix}`)) suffix += 1;
      member.notes.push(`Parish code ${shepherdNumber} is used by someone else: shepherd number is ${shepherdNumber}-${suffix}.`);
      shepherdNumber = `${shepherdNumber}-${suffix}`;
    }
    const create = problems.length === 0;
    if (create) usedCodes.add(shepherdNumber);
    let password = '';
    if (create && knownPasswords.get(member.email)) password = knownPasswords.get(member.email);
    else if (create) {
      do password = makePassword();
      while (passwordProblem(password, { email: member.email }));
    }
    return { ...member, shepherdNumber, password, action: create ? 'create' : 'skip', problems };
  });
}
