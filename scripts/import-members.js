/**
 * Creates the church's people, shepherd records, church structure and sign-in accounts from the
 * information-form answers. It runs in two steps so nothing is saved until you have seen everybody's login details:
 *
 *   1. npm run import-members:prepare
 *        Reads  private/Celestial_Church_Information_Forms_.xlsx   (the form answers)
 *        Writes private/member-logins.xlsx                          (name, email, password, region, parish for each person)
 *        Touches NO database. If member-logins.xlsx already exists, each person keeps the password already in it.
 *
 *   2. npm run import-members:commit            (add  -- --dry-run  to only list what it would do)
 *        For every row whose Action is "create":
 *          - creates or UPDATES the person (details, bank account, marked confirmed),
 *          - creates or updates the shepherd record (rank, parish, service history),
 *          - creates the regions and parishes (see below) and appoints the person as head of their own parish
 *            (assistants are not made heads),
 *          - creates the sign-in account with the password in the sheet (an existing account keeps its password).
 *        Safe to run again: nothing is duplicated, and anything missing is filled in.
 *
 * Church structure: each region gets one vacant general superintendency, superintendency and archdiocese above
 * its parishes (the form does not say which officer sits over which parish; a vacant level's share stays central).
 * Officers are NOT put in charge of those levels here. That comes with the administrative form.
 *
 * Options:  --form <file.xlsx>   --logins <file.xlsx>   (defaults are in the private/ folder)
 * The private/ folder is ignored by git: it holds passwords and bank details. Never commit or email it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import 'dotenv/config';
import { buildXlsx } from '../src/services/xlsx-writer.js';
import { cleanMember, parishHeadFields, fillMissingFields, planImport } from '../src/services/member-import.js';
import { passwordProblem } from '../src/services/password-policy.js';
import { readXlsx, sheetObjects } from '../src/services/xlsx-reader.js';

const [command, ...rest] = process.argv.slice(2);
const option = (name, fallback) => {
  const at = rest.indexOf(`--${name}`);
  return at >= 0 && rest[at + 1] ? rest[at + 1] : fallback;
};
const FORM = resolve(option('form', 'private/Celestial_Church_Information_Forms_.xlsx'));
const LOGINS = resolve(option('logins', 'private/member-logins.xlsx'));
const DRY_RUN = rest.includes('--dry-run');
const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
const SHEET = 'Login details';
const HEAD = [
  'Action', 'Name', 'Email (they sign in with this)', 'Temporary password', 'Role on the platform',
  'Shepherd number', 'Position on the form', 'Region it is placed in', 'Parish', 'Church post on the platform', 'Phone', 'Bank details saved?', 'Needs attention', 'Submission ID',
];

function stop(message) {
  console.error(message);
  process.exitCode = 1;
}

const formRows = () => {
  const book = readXlsx(readFileSync(FORM));
  return sheetObjects(book.sheet('Main Information'));
};

function prepare() {
  const knownPasswords = new Map();
  try {
    for (const row of sheetObjects(readXlsx(readFileSync(LOGINS)).sheet(SHEET))) {
      const mail = String(row['Email (they sign in with this)'] ?? '').trim().toLowerCase();
      const pass = String(row['Temporary password'] ?? '').trim();
      if (mail && pass) knownPasswords.set(mail, pass);
    }
    console.log(`Keeping the ${knownPasswords.size} passwords already in ${LOGINS}.`);
  } catch {
    // first run: no earlier sheet
  }
  const plan = planImport(formRows(), { knownPasswords });
  const rows = plan.map((m) => [
    m.action,
    [m.firstName, m.middleName, m.lastName].filter(Boolean).join(' '),
    m.email,
    m.password,
    'Parish Shepherd (no church post yet)',
    m.shepherdNumber,
    m.position || '',
    m.region.name,
    m.parish,
    m.headsParish ? `Head of ${m.parishName}` : `Assistant at ${m.parishName} (no post)`,
    m.phone,
    m.bankAccount ? 'Yes (confirmed automatically)' : 'No',
    [...m.problems, ...m.notes].join(' '),
    m.submissionId,
  ]);
  const sheet = {
    name: SHEET,
    columns: [8, 30, 36, 18, 30, 16, 22, 28, 40, 40, 14, 30, 70, 38].map((width) => ({ width })),
    rows: [HEAD, ...rows],
  };
  const help = {
    name: 'Read me',
    columns: [{ width: 110 }],
    rows: [
      ['How to use this sheet'],
      ['Nothing has been saved to the database yet.'],
      ['Action "create": this person will get an account when you run  npm run import-members:commit.'],
      ['Action "skip": this person is left out (a repeat form, a missing or invalid email, or already has an account). Change it to "create" after fixing the email.'],
      ['You may edit the Email or Temporary password of any row. A password needs at least 8 characters and must not contain the email name.'],
      ['Give each person their email and password yourself. They can change it under Change password. Lost passwords are reset by the Pastor or the Director of Admin.'],
      ['Keep this file private. Do not email it, upload it or commit it to GitHub.'],
    ],
  };
  mkdirSync(dirname(LOGINS), { recursive: true });
  writeFileSync(LOGINS, buildXlsx({ sheets: [sheet, help] }));
  const created = plan.filter((m) => m.action === 'create').length;
  console.log(`${plan.length} form answers read. ${created} accounts ready to create, ${plan.length - created} skipped.`);
  console.log(`Written: ${LOGINS}\nCheck it, then run:  npm run import-members:commit`);
}

async function commit() {
  const logins = sheetObjects(readXlsx(readFileSync(LOGINS)).sheet(SHEET));
  const allForms = formRows();
  const forms = new Map(allForms.map((row) => [String(row['Submission ID']).trim(), row]));
  const plannedBySubmission = new Map(planImport(allForms).map((member) => [member.submissionId, member]));
  const todo = [];
  for (const row of logins) {
    if (String(row.Action ?? '').trim().toLowerCase() !== 'create') continue;
    const email = String(row['Email (they sign in with this)'] ?? '').trim().toLowerCase();
    const password = String(row['Temporary password'] ?? '').trim();
    const id = String(row['Submission ID'] ?? '').trim();
    const form = forms.get(id);
    if (!form) { console.log(`Row ${row.__row}: not in the form file, skipped.`); continue; }
    if (!EMAIL.test(email)) { console.log(`Row ${row.__row}: "${email}" is not a valid email, skipped.`); continue; }
    const problem = passwordProblem(password, { email });
    if (problem) { console.log(`Row ${row.__row} (${email}): ${problem} Skipped.`); continue; }
    const shepherdNumber = String(row['Shepherd number'] ?? '').trim().toUpperCase();
    const planned = plannedBySubmission.get(id);
    const member = planned ? { ...planned, email, shepherdNumber } : cleanMember(form);
    todo.push({ member, email, password, shepherdNumber });
  }
  console.log(`${todo.length} accounts to create.`);
  if (DRY_RUN) {
    todo.forEach(({ member, email }) => console.log(`  would create ${member.firstName} ${member.lastName} <${email}>`));
    return;
  }
  const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
  const { Person } = await import('../src/models/person.model.js');
  const { Shepherd } = await import('../src/models/shepherd.model.js');
  const { UserAccount } = await import('../src/models/user-account.model.js');
  const { OrganisationUnit } = await import('../src/models/organisation-unit.model.js');
  const { Appointment } = await import('../src/models/appointment.model.js');
  const { createUnit, appoint } = await import('../src/services/organisation.service.js');
  const { permissionsForRoles } = await import('../src/services/role-permissions.js');
  const { hashPassword } = await import('../src/utils/auth.js');
  await connectDatabase();
  const done = { created: 0, updated: 0, failed: 0, parishes: 0, heads: 0, units: 0 };
  try {
    // Whoever "made" the structure and the bank confirmations: the Pastor's account.
    const boss = await UserAccount.findOne({ role: 'highest-authority', status: 'active' });
    if (!boss) {
      console.error('No Pastor account found. Create the first admin (npm run create-first-admin) and run this again.');
      process.exitCode = 1;
      return;
    }
    const actor = { id: boss._id };

    const unitCache = new Map();
    async function ensureUnit(code, input) {
      if (unitCache.has(code)) return unitCache.get(code);
      let unit = await OrganisationUnit.findOne({ code });
      if (!unit) {
        const view = await createUnit({ ...input, code });
        unit = await OrganisationUnit.findById(view.id);
        done.units += 1;
      }
      unitCache.set(code, unit);
      return unit;
    }
    async function ensureChain(region) {
      const key = region.key;
      const reg = await ensureUnit(key, { type: 'region', name: region.name });
      const gsup = await ensureUnit(`${key}-GS`, { type: 'general-superintendency', name: `${region.name}: General Superintendency (to be named)`, parentId: reg._id });
      const sup = await ensureUnit(`${key}-SU`, { type: 'superintendency', name: `${region.name}: Superintendency (to be named)`, parentId: gsup._id });
      return ensureUnit(`${key}-AR`, { type: 'archdiocese', name: `${region.name}: Archdiocese (to be named)`, parentId: sup._id });
    }

    for (const { member, email, password, shepherdNumber } of todo) {
      try {
        let account = await UserAccount.findOne({ email });
        let person = account ? await Person.findById(account.person) : null;
        const fields = {
          firstName: member.firstName, lastName: member.lastName, middleName: member.middleName, email,
          phone: member.phone, gender: member.gender, dateOfBirth: member.dateOfBirth,
        };
        if (!person) person = await Person.create(fields);
        else person.set(fields);
        if (member.bankAccount) {
          person.bankAccount = {
            ...member.bankAccount,
            last4: member.bankAccount.accountNumber.slice(-4),
            confirmedAt: new Date(),
            confirmedBy: boss._id,
          };
        }
        await person.save();

        let shepherd = await Shepherd.findOne({ person: person._id });
        const shepherdFields = { appointment: member.appointment, currentParish: member.parish, status: member.status, serviceHistory: member.serviceHistory };
        if (!shepherd) {
          shepherd = await Shepherd.create({
            person: person._id, shepherdNumber, ...shepherdFields,
            appointmentHistory: [{ appointment: member.appointment, currentParish: member.parish, status: member.status, effectiveAt: new Date() }],
          });
        } else {
          shepherd.set(shepherdFields);
          await shepherd.save();
        }

        // The parish, under its region's (vacant) archdiocese.
        const archdiocese = await ensureChain(member.region);
        const parishCode = (member.code || shepherdNumber).slice(0, 30);
        const before = unitCache.has(parishCode) || (await OrganisationUnit.exists({ code: parishCode }));
        const parish = await ensureUnit(parishCode, { type: 'parish', name: member.parishName || member.parish || parishCode, parentId: archdiocese._id });
        if (!before) done.parishes += 1;
        if (member.headsParish) {
          // Copy the head's details only into fields that are still empty.
          fillMissingFields(parish, parishHeadFields(member, email));
          await parish.save();
          const already = await Appointment.exists({ person: person._id, position: 'priest', endDate: null });
          const held = await Appointment.exists({ unit: parish._id, position: 'priest', endDate: null });
          if (!already && !held) {
            await appoint({ unitId: parish._id, personId: person._id }, actor);
            done.heads += 1;
          }
        }

        if (!account) {
          account = await UserAccount.create({
            person: person._id, email, passwordHash: await hashPassword(password),
            role: 'parish-priest', roles: ['parish-priest'], permissions: permissionsForRoles(['parish-priest']), status: 'active',
          });
          done.created += 1;
        } else {
          done.updated += 1;
        }
      } catch (error) {
        done.failed += 1;
        console.log(`  FAILED ${email}: ${error.message}`);
      }
    }
  } finally {
    await disconnectDatabase();
  }
  console.log(`Done. New accounts ${done.created}, existing people updated ${done.updated}, failed ${done.failed}.`);
  console.log(`Church structure: ${done.units} units created (regions and their vacant levels), ${done.parishes} new parishes, ${done.heads} people appointed head of their parish.`);
}

try {
  if (command === 'prepare') prepare();
  else if (command === 'commit') await commit();
  else stop('Use:  npm run import-members:prepare   then   npm run import-members:commit');
} catch (error) {
  stop(`Stopped: ${error.message}`);
}
