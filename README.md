# Student Management

A static HTML/CSS/JavaScript student and fee-management app hosted on GitHub Pages. Google Sheets stores the records; Google Apps Script enforces account allowlisting and roles. A small Cloudflare Worker provides the cross-origin API bridge between GitHub Pages and Apps Script.

## What is included

- Google account sign-in through Google Identity Services.
- Sheet-backed student list, search, add, edit, and delete.
- Fee plan setup with one-time, monthly, termly, and annual periods.
- Payment recording with student, fee plan, amount, date, method, and optional reference; payment history and total collected are shown.
- `admin`, `staff`, and `viewer` roles. Admins and staff manage fee plans and record payments; only admins can delete students.
- Google sign-in is verified by Apps Script, and only active accounts in the private `Users` sheet are accepted.

## 1. Create the Google Sheet and Apps Script backend

1. Create a Google Sheet and keep its sharing restricted to trusted administrators.
2. Open **Extensions → Apps Script** and paste `Code.gs` into the project.
3. Run `setupSheets()` from the Apps Script editor and authorize it. This creates any missing tabs and headers:
   - `Students`: `id`, `name`, `className`, `status`, `updatedAt`
   - `Users`: `email`, `role`, `active`
   - `FeePlans`: `id`, `name`, `amount`, `billingPeriod`, `description`, `status`, `updatedAt`
   - `Payments`: `id`, `studentId`, `studentName`, `feePlanId`, `feePlanName`, `feePlanAmount`, `billingPeriod`, `amount`, `paidAt`, `method`, `reference`, `recordedBy`, `createdAt`
   - `FeeSettings`: `key`, `value`, `updatedAt` (stores school identity and late-fee settings)
4. Add approved Google accounts to `Users`. Example rows:

   | email | role | active |
   | --- | --- | --- |
   | admin@example.com | admin | TRUE |
   | staff@example.com | staff | TRUE |
   | reader@example.com | viewer | TRUE |

5. In **Project Settings → Script properties**, add:
   - `GOOGLE_CLIENT_ID`: the OAuth web client ID created in the next section.
   - `API_SHARED_SECRET`: a long, randomly generated secret. Keep this value private.
6. Deploy as a **Web app**, executing as the Sheet owner and allowing access to **Anyone**. The public deployment is protected by the shared secret, Google ID-token validation, and the Sheet allowlist; do not share the Sheet itself publicly.
7. Copy the deployed `/exec` URL for the Worker configuration.

## 2. Configure Google sign-in

1. In Google Cloud Console, configure the OAuth consent screen for your intended audience.
2. Create an OAuth client ID of type **Web application**.
3. Add the exact GitHub Pages origin to **Authorized JavaScript origins**, for example `https://YOUR_GITHUB_USERNAME.github.io`.
4. Set the same client ID in Apps Script's `GOOGLE_CLIENT_ID` property and `googleClientId` in `config.js`.
5. If the OAuth app is in testing mode, add each approved Google account as a test user.

## 3. Deploy the API bridge

The browser cannot reliably call Apps Script cross-origin directly. The Worker adds the required CORS handling and keeps the shared secret out of the public frontend.

1. Install Wrangler and authenticate with Cloudflare.
2. From the `worker` folder, set the Apps Script URL and private secret:

   ```text
   npx wrangler secret put APPS_SCRIPT_URL
   npx wrangler secret put API_SHARED_SECRET
   ```

   Enter the Apps Script `/exec` URL and the exact secret stored in Script Properties.
3. Edit `worker/wrangler.toml` and set `ALLOWED_ORIGIN` to the exact GitHub Pages origin (no trailing slash).
4. Deploy from the `worker` folder:

   ```text
   npx wrangler deploy
   ```

5. Put the deployed Worker URL in `apiUrl` in `config.js`, for example `https://student-management-api.YOUR_SUBDOMAIN.workers.dev`.

## 4. Configure and publish the frontend

1. Set `schoolName`, `googleClientId`, and `apiUrl` in `config.js`. Admins can optionally set a custom school name and address under **Receipt & fee settings**; those details are saved in the `FeeSettings` sheet and printed on receipts and invoices.
2. Push the frontend files (`index.html`, `styles.css`, `app.js`, and `config.js`) to a GitHub repository.
3. In repository **Settings → Pages**, publish from the desired branch and folder.
4. If the site is published under a repository path, use the site origin (scheme, hostname, and optional port) as `ALLOWED_ORIGIN`; do not include the path.
5. Sign in with an active account from `Users` and test with non-sensitive sample records before entering real data.
6. After updating `Code.gs`, save and deploy a **new version** of the Apps Script web app. Run `setupSheets()` again so any missing tabs, including `FeeSettings`, are added to an existing spreadsheet.

## Fee and payment behavior

- Admins and staff can create or edit fee plans and mark plans inactive. Existing plans are retained so earlier payment records continue to resolve.
- Payments are append-only transaction records in the `Payments` tab; the app does not edit or delete them. Student and fee-plan names and plan terms are saved with each payment so later edits do not rewrite the history. To correct a recorded payment, have an administrator follow the school's accounting correction process and preserve the original record.
- A payment can be partial or greater than the listed plan amount. The app records money received; it does not calculate invoices, assign plans to students, or determine outstanding balances.
- Amounts are stored as numbers with up to two decimal places. To show a currency symbol, set a valid ISO 4217 currency code in `config.js`, for example `currency: "LKR"`. If omitted, amounts display without a currency symbol.
- A student with payment history cannot be deleted from the app. Mark the student inactive instead, preserving the payment ledger.

## Security notes

- The Sheet must remain private. GitHub Pages and its JavaScript are public; never put the shared secret or other credentials in frontend files.
- The Apps Script endpoint is internet-reachable because of the web-app deployment setting, but rejects calls without the Worker-held shared secret and a valid, allowlisted Google ID token.
- The Worker restricts browser calls to the configured site origin. Origin checks are not a substitute for authentication; the backend independently verifies the ID token and role.
- Use only the minimum student information needed. Confirm your school's privacy and retention requirements before storing real student data.
- Rotate the shared secret in both Apps Script properties and Cloudflare Worker secrets if it is exposed.
