# Shopify dev store for testing

A Shopify **development store** that copies the parts of the clinic's real store that the app uses,
so Shopify behaviour (cart link, checkout, `orders/paid` webhook, Admin API answers) can be tested
without touching the real store. Dev stores cannot take real money: checkouts use Shopify's test
("Bogus") payment gateway.

Our dev store: `test-getpretty.myshopify.com` (created 2026-11-03 in the Shopify Dev Dashboard).

## What the app uses from Shopify (all of it)
The app never calls a Shopify API. It only:
1. **Sends the customer to a cart link** - `server/services/bookings.js` `buildCheckoutUrl`:
   `{SHOPIFY_STORE_URL}/cart/{SHOPIFY_CONSULTATION_VARIANT_ID}:1?attributes[getpretty_booking]=<bookingId>&checkout[email]=<email>`
2. **Receives the `orders/paid` webhook** - `server/routes/payments.js`, path
   `/api/payments/shopify/orders-paid`, signed with `SHOPIFY_WEBHOOK_SECRET`. It answers one of three ways:
   in-app booking (has `getpretty_booking`), consultation bought directly in the store
   (no attribute, stored by `server/services/shopifyConsultations.js`), or any other product (ignored).

So the dev store needs: the consultation product, one normal product, the Online Store channel,
test payments, and (later) the webhook.

## Files
| File | What it is |
|---|---|
| `setup.cjs` | Creates/updates the two products and publishes them. Prints the `.env` values. |
| `products/consultation.json` | Copy of the real product `online-cosmetologist-consultation` (title, vendor, 350 ILS, no shipping, not taxable, stock not tracked). Hebrew title is written as `\u` escapes. |
| `products/normal-product.json` | "Test cream (normal product)", 149 ILS, ships, taxable - like the real store's normal products. Used to test the "not a consultation" webhook answer. |
| `queries/*.graphql` | The Admin API GraphQL used by `setup.cjs`, plus `recent-orders.graphql` for checking test orders by hand. |

## One-time setup
1. Install the Shopify CLI (once per computer): `npm install -g @shopify/cli`
2. Log in to the store (opens the browser; the token is kept by the CLI, never in this repo):
   ```
   shopify store auth --store test-getpretty.myshopify.com --scopes read_products,write_products,read_publications,write_publications,read_orders
   ```
   Re-run this when a command says the login is missing or expired.
3. In the Shopify admin of the dev store (not scriptable):
   - **Store currency = ILS** (Settings > Store details). `setup.cjs` stops when it is not ILS.
   - **Time zone = Asia/Jerusalem** (Settings > General) - like the real store. Only a warning in `setup.cjs`.
   - **Test payments**: turn on the Bogus gateway (Settings > Payments). Shopify's test cards:
     card number `1` = success, `2` = declined, `3` = gateway error; any name, any future date, any CVV.
   - **Store password** (Online Store > Preferences): dev stores are password protected; the cart
     link first shows the password page. Keep the password, testers need it.
4. Create the products:
   ```
   node tools/shopify-dev-store/setup.cjs test-getpretty.myshopify.com
   ```
   Safe to run again (products are matched by handle and updated, never duplicated).

## Using it
- **Admin API by hand** (any query you want to test):
  ```
  shopify store execute --store test-getpretty.myshopify.com --query-file tools/shopify-dev-store/queries/recent-orders.graphql --json
  ```
  Add `--allow-mutations` for mutations (the CLI blocks them by default). `shopify store graphiql --store ...`
  opens a GraphiQL page. The comments in `recent-orders.graphql` map the API field names to the webhook's names.
- **Point a server at the dev store**: put the two values `setup.cjs` prints in that server's `.env`:
  `SHOPIFY_STORE_URL=https://test-getpretty.myshopify.com` and `SHOPIFY_CONSULTATION_VARIANT_ID=<printed id>`.
  The variant id is NOT the real store's `45941521252564` - each store has its own ids.

## Not set up yet (postponed)
- **The `orders/paid` webhook** - waits for the staging server (user decision 2026-11-03). Plan: create it by
  hand in the dev store admin (Settings > Notifications > Webhooks, event "Order payment", format JSON,
  URL `https://<staging domain>/api/payments/shopify/orders-paid`) - that is how the real store does it -
  and put the signing key shown on that page in staging's `SHOPIFY_WEBHOOK_SECRET`.
  (Do NOT create it with `shopify store execute`: a webhook made that way is signed with the CLI's own
  app secret, which we cannot know, so the server would reject it as `invalid_signature`.)
- Before staging takes test orders: confirm staging has its OWN MongoDB and a TEST Google Calendar.
  A paid booking writes a calendar event to `GOOGLE_CALENDAR_ID`; the clinic's real calendar must not get test events.
- The thank-you page / order email text with `https://getpretty.app/?ref=consultation` (only needed to test that link).
