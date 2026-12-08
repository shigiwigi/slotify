# Development

## Local demo

Use Node 24 and npm for the frontend. The Firebase CLI and Java are required for the local Database emulator.

From `frontend/`:

```sh
npm ci
cp .env.example .env.local
firebase emulators:start --project demo-slotify --only auth,database
```

In a second terminal in `frontend/`:

```sh
node scripts/local-demo.mjs
npm run dev
```

Sign in with `admin@example.test` or `customer@example.test` and the local password printed by the script. The emulator starts with an empty database, and the dashboards display vacant defaults until there is data. Start with the customer reservation form and use a synthetic plate and an 8-, 14-, or 20-digit hexadecimal tag UID. The admin dashboard can then display and release that reservation. With no attached ESP32, command entries have no physical effect.

Run the access checks against the separate, disposable demo project:

```sh
firebase emulators:exec --project demo-slotify-check --only auth,database "node scripts/local-demo.mjs --check"
npm run lint
npm run build
```

The emulators use fixed loopback ports, so stop the interactive emulators before starting a second instance for the checks. The rules check resets the data in its disposable namespace.

## Isolated Firebase project for hardware

1. Create a separate Firebase test project with Realtime Database in locked mode. Enable Email/Password Auth, and Google Auth if needed. Keep the legacy project and its data outside the test setup.
2. From `frontend/`, have the test project owner apply `database.rules.json` explicitly to that test project with `firebase deploy --only database --project YOUR_TEST_PROJECT_ID`.
3. Create or invite separate administrator, customer and ESP32 accounts. Using a trusted Admin SDK session scoped to the test project, set `slotifyRole` to `admin`, `customer` or `device` on each account as appropriate. Preserve unrelated claims when setting it. After enrollment, sign out and back in to refresh the token. Prefer a unique account and password for each board. The browser denies access to unassigned accounts.
4. Copy that project's web app settings into `frontend/.env.local` and set `VITE_USE_FIREBASE_EMULATORS=false`. The Web SDK config identifies the project. The Firebase rules enforce data access and role boundaries.
5. Copy `firmware/include/secrets.h.example` to the ignored `firmware/include/secrets.h`. Provide the test Wi-Fi values, HTTPS RTDB URL without a trailing slash, Firebase Web API key, dedicated device credentials and the PEM trust roots for that project's Database host and Google's Identity Toolkit endpoint. Use the root certificates from the service's verified certificate chains. The ESP32 waits for Wi-Fi and a valid time before making authenticated, certificate-verified TLS requests. The master tag is disabled when its field is blank.
6. Build with `pio run` from `firmware/`. Use the [bench checklist](../hardware/README.md#bench-checklist) before connecting the servos or flashing either board. Credentials are compiled into the device image, so treat the built image and access to the board as credential access. For re-provisioning, disable the old test device account and rotate the configured password.

For example, an authorized Admin SDK session can grant a role using the account UID in the selected test project:

```js
const user = await testAuth.getUser(uid);
await testAuth.setCustomUserClaims(uid, {
  ...user.customClaims,
  slotifyRole: "customer",
});
```

See [Firebase custom claims](https://firebase.google.com/docs/auth/admin/custom-claims), [Auth REST endpoints](https://firebase.google.com/docs/reference/rest/auth/), and [Realtime Database REST authentication](https://firebase.google.com/docs/database/rest/auth).

## Existing data

The firmware and dashboards retain the established database path layout. Start the isolated test project with empty state and recreate bookings with synthetic data. If an authorized test fixture includes older reservations, an admin can release them or add the test owner's `ownerUid` before checking out as that customer. Automatic customer-side defaults now apply in the UI only, avoiding background database initialization writes.

The shared read paths expose reservation fields and recent scan data to invited customers. Use synthetic plates and test tags. Review data separation, RFID access design, device provisioning and gate interlocks before adapting the prototype for real parking.
