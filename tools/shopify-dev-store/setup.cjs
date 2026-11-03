// Fills a Shopify DEV store with what the GetPretty app needs from the clinic's real store:
//   - the consultation product (same handle, title, price and settings as the real one)
//   - one normal product (to test webhooks for orders that are NOT a consultation)
// Both are published to the Online Store, so the app's cart link works.
//
// Usage (after `shopify store auth`, see README.md):
//   node tools/shopify-dev-store/setup.cjs test-getpretty.myshopify.com
//
// How it works: this file does not talk to Shopify itself. It runs the Shopify CLI command
// `shopify store execute` once per step, with the .graphql files in queries/ and the product
// definitions in products/. The CLI holds the login token, so this script never sees a secret.
// Safe to run again: products are matched by handle and updated, never duplicated.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HERE = __dirname;
const PRODUCTS = ['consultation.json', 'normal-product.json'];
const CONSULTATION_HANDLE = 'online-cosmetologist-consultation';

const store = process.argv[2];
if (!store || !store.endsWith('.myshopify.com')) {
  console.error('Usage: node tools/shopify-dev-store/setup.cjs <store>.myshopify.com');
  process.exit(1);
}

// Stop with a message (and the raw CLI output, when there is one).
function fail(message, details) {
  console.error(`\nSTOPPED: ${message}`);
  if (details) console.error(details);
  process.exit(1);
}

// Runs one GraphQL file through `shopify store execute --json` and returns the `data` object.
// `variables` (optional) is written to a temp JSON file, so no JSON has to be quoted on the
// command line (Windows PowerShell breaks quotes inside arguments).
function execute(queryFile, variables, { mutation = false } = {}) {
  const args = ['store', 'execute', '--store', store, '--query-file', path.join(HERE, 'queries', queryFile), '--json', '--no-color', '--no-input'];
  // --no-input: never open a browser login from inside the script; when the login is missing or
  // expired the CLI returns an error, and the message says to run `shopify store auth` again.
  let varsPath = null;
  if (variables) {
    varsPath = path.join(os.tmpdir(), `gp-shopify-vars-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(varsPath, JSON.stringify(variables));
    args.push('--variable-file', varsPath);
  }
  if (mutation) args.push('--allow-mutations'); // the CLI refuses mutations without this flag

  // shell: true because on Windows the CLI is a .cmd file, which Node cannot start directly.
  // Every argument is quoted because paths can contain spaces.
  const res = spawnSync('shopify', args.map(a => `"${a}"`), { shell: true, encoding: 'utf8' });
  if (varsPath) fs.rmSync(varsPath, { force: true });

  let out;
  try {
    out = JSON.parse(res.stdout);
  } catch {
    fail(`could not read the CLI output of ${queryFile}.`, `${res.stdout || ''}\n${res.stderr || ''}`.trim());
  }
  if (out.error) fail(`${queryFile}: ${out.error.message}`, JSON.stringify(out.error, null, 2));
  if (!out.data) fail(`${queryFile}: no data returned.`, res.stdout);
  return out.data;
}

// 1. The store must use ILS: prices are saved in the store currency, and the real store is ILS.
const { shop } = execute('shop-info.graphql');
console.log(`Store: ${shop.name} (${shop.myshopifyDomain}), currency ${shop.currencyCode}, timezone ${shop.ianaTimezone}`);
if (shop.currencyCode !== 'ILS') {
  fail(`the store currency is ${shop.currencyCode}, not ILS. Change it in the Shopify admin (Settings > Store details > Store currency) and run again.`);
}
if (shop.ianaTimezone !== 'Asia/Jerusalem') {
  // Only a warning: the app never reads the Shopify time zone, but the real store uses Jerusalem.
  console.warn(`WARNING: time zone is ${shop.ianaTimezone}; the real store uses Asia/Jerusalem (Settings > General).`);
}

// 2. Find the Online Store sales channel.
const { publications } = execute('publications.graphql');
const onlineStore = publications.nodes.find(p => p.name === 'Online Store');
if (!onlineStore) fail('no "Online Store" sales channel found.', JSON.stringify(publications.nodes, null, 2));

// 3. Create or update each product, then publish it.
let consultationVariantId = null;
for (const file of PRODUCTS) {
  const input = JSON.parse(fs.readFileSync(path.join(HERE, 'products', file), 'utf8'));
  const { productSet } = execute('product-set.graphql', { identifier: { handle: input.handle }, input }, { mutation: true });
  if (productSet.userErrors.length) fail(`could not save ${file}.`, JSON.stringify(productSet.userErrors, null, 2));

  const product = productSet.product;
  const { publishablePublish } = execute('publish.graphql', { id: product.id, publicationId: onlineStore.id }, { mutation: true });
  if (publishablePublish.userErrors.length) fail(`could not publish ${file}.`, JSON.stringify(publishablePublish.userErrors, null, 2));

  const variant = product.variants.nodes[0];
  console.log(`Saved + published: ${product.handle} - variant ${variant.legacyResourceId}, price ${variant.price}`);
  if (product.handle === CONSULTATION_HANDLE) consultationVariantId = variant.legacyResourceId;
}

// 4. The values the app's server/.env needs to point at this dev store (not secrets).
console.log('\nFor the server .env that should use this dev store:');
console.log(`  SHOPIFY_STORE_URL=https://${shop.myshopifyDomain}`);
console.log(`  SHOPIFY_CONSULTATION_VARIANT_ID=${consultationVariantId}`);
console.log('\nTest cart link (the same shape the app builds in server/services/bookings.js):');
console.log(`  https://${shop.myshopifyDomain}/cart/${consultationVariantId}:1?attributes%5Bgetpretty_booking%5D=test-booking-id`);
