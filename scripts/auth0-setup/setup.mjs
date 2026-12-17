// Idempotent Auth0 setup for the real login (#22228).
// Usage: node scripts/auth0-setup/setup.mjs [--users]
// Reads backend/.env: AUTH0_DOMAIN, AUTH0_MGMT_CLIENT_ID, AUTH0_MGMT_CLIENT_SECRET, AUTH0_CLIENT_ID,
// AUTH0_CONNECTION (optional), SEED_TEST_PASSWORD (only with --users). Prints no secrets.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import console from 'node:console';
import { Auth0Client, Redactor, loadSetupConfig, parseSetupArgs, runSetup } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function main() {
  let args;
  let config;
  try {
    args = parseSetupArgs(process.argv.slice(2));
    config = loadSetupConfig({ envFile: resolve(ROOT, 'backend/.env'), users: args.users });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const redactor = new Redactor();
  const client = new Auth0Client({
    domain: config.domain,
    clientId: config.mgmtClientId,
    clientSecret: config.mgmtClientSecret,
    redactor,
  });
  console.log(`Auth0 setup on ${config.domain}`);
  try {
    await runSetup(config, { client, users: args.users, log: (line) => console.log(line) });
  } catch (e) {
    console.error(redactor.apply(String(e?.message ?? e)));
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
