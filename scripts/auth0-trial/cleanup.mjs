// Removes Auth0 resources created by the trial (#22224): users, connections, app, Action.
// Usage: node scripts/auth0-trial/cleanup.mjs [--dry-run]
// Deleting a trial connection also deletes all its users (trial-*), including bulk imports.
// Email factor and brute-force settings are left as they are (P5 restores its own change).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import console from 'node:console';
import { Auth0Client, Redactor, loadConfig, listAll, pickTrialResources } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function countUsers(client, connectionName) {
  const r = await client.mgmt('GET', '/api/v2/users', {
    query: { q: `identities.connection:"${connectionName}"`, search_engine: 'v3', per_page: 1, include_totals: true },
    allow: [400],
  });
  return r.ok ? (r.data?.total ?? null) : null;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  let config;
  try {
    config = loadConfig({ envFile: resolve(ROOT, 'backend/.env') });
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const redactor = new Redactor();
  const client = new Auth0Client({ ...config, redactor });
  const errors = [];
  const step = async (label, fn) => {
    try {
      return await fn();
    } catch (e) {
      errors.push(`${label}: ${redactor.apply(e.message)}`);
      return null;
    }
  };

  const clients = (await step('list clients', () =>
    listAll(client, '/api/v2/clients', { query: { fields: 'client_id,name', include_fields: true } }))) ?? [];
  const connections = (await step('list connections', () =>
    listAll(client, '/api/v2/connections', { query: { strategy: 'auth0' } }))) ?? [];
  const actions = (await step('list actions', () => listAll(client, '/api/v2/actions/actions', { key: 'actions' }))) ?? [];
  const bindingsRes = await step('list bindings', () => client.mgmt('GET', '/api/v2/actions/triggers/post-login/bindings'));
  const picked = pickTrialResources({ clients, connections, actions, bindings: bindingsRes?.data?.bindings ?? [] });

  for (const c of picked.connections) c.userCount = await step(`count users ${c.name}`, () => countUsers(client, c.name));

  console.log(`Trial resources on ${config.domain}${dryRun ? ' (dry run)' : ''}:`);
  for (const c of picked.connections) console.log(`  connection ${c.name} (users: ${c.userCount ?? 'unknown'})`);
  for (const c of picked.clients) console.log(`  app ${c.name}`);
  for (const a of picked.actions) console.log(`  action ${a.name}`);
  for (const b of picked.removeBindings) console.log(`  post-login binding ${b.display_name}`);

  if (!dryRun) {
    if (picked.removeBindings.length) {
      await step('update bindings', () =>
        client.mgmt('PATCH', '/api/v2/actions/triggers/post-login/bindings', {
          body: {
            bindings: picked.keepBindings.map((b) => ({ ref: { type: 'binding_id', value: b.id }, display_name: b.display_name })),
          },
        }));
    }
    for (const a of picked.actions) {
      await step(`delete action ${a.name}`, () => client.mgmt('DELETE', `/api/v2/actions/actions/${a.id}`, { query: { force: true } }));
    }
    for (const c of picked.connections) {
      await step(`delete connection ${c.name}`, () => client.mgmt('DELETE', `/api/v2/connections/${c.id}`));
    }
    for (const c of picked.clients) {
      await step(`delete app ${c.name}`, () => client.mgmt('DELETE', `/api/v2/clients/${c.client_id}`));
    }
  }

  for (const e of errors) console.log(`ERROR ${e}`);
  const verb = dryRun ? 'would remove' : 'removed';
  console.log(
    `Done: ${verb} ${picked.connections.length} connections, ${picked.clients.length} apps, ` +
      `${picked.actions.length} actions, ${picked.removeBindings.length} bindings; ${errors.length} errors.`,
  );
  console.log('Note: email MFA factor and brute-force settings were not changed.');
  if (errors.length) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
