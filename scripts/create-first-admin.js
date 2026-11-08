/**
 * Creates the very first account (the Pastor, highest authority) so someone can sign in and create
 * everybody else. Run it ONCE, after the database is set up:
 *
 *   FIRST_ADMIN_EMAIL=pastor@example.org FIRST_ADMIN_PASSWORD='ChooseSomething1' \
 *   FIRST_ADMIN_FIRST_NAME=Given FIRST_ADMIN_LAST_NAME=Family npm run create-first-admin
 *
 * It refuses to run if any account already exists, so it cannot be used later to add a back door.
 * The password is read from the environment of this one command and is never stored or printed.
 */
import 'dotenv/config';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { Person } from '../src/models/person.model.js';
import { UserAccount } from '../src/models/user-account.model.js';
import { passwordProblem } from '../src/services/password-policy.js';
import { permissionsForRoles } from '../src/services/role-permissions.js';
import { hashPassword } from '../src/utils/auth.js';

const {
  FIRST_ADMIN_EMAIL: email,
  FIRST_ADMIN_PASSWORD: password,
  FIRST_ADMIN_FIRST_NAME: firstName,
  FIRST_ADMIN_LAST_NAME: lastName,
} = process.env;

function stop(message) {
  console.error(`Not created: ${message}`);
  process.exitCode = 1;
}

if (!email || !password || !firstName || !lastName) {
  stop(
    'set FIRST_ADMIN_EMAIL, FIRST_ADMIN_PASSWORD, FIRST_ADMIN_FIRST_NAME and FIRST_ADMIN_LAST_NAME for this command.',
  );
} else if (passwordProblem(password, { email })) {
  stop(passwordProblem(password, { email }));
} else {
  await connectDatabase();
  try {
    if (await UserAccount.estimatedDocumentCount()) {
      stop('accounts already exist. This script only creates the first one.');
    } else {
      const person = await Person.create({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim().toLowerCase(),
      });
      await UserAccount.create({
        person: person._id,
        email: email.trim().toLowerCase(),
        passwordHash: await hashPassword(password),
        role: 'highest-authority',
        roles: ['highest-authority'],
        permissions: permissionsForRoles(['highest-authority']),
        status: 'active',
      });
      console.log(
        `Created the first account for ${email.trim().toLowerCase()}. Sign in, then create the other admins from the portal.`,
      );
    }
  } finally {
    await disconnectDatabase();
  }
}
