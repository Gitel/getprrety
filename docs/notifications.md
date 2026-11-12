# Phone notifications

## Behavior

Server-driven push replaces local repeating alarms. This requires an installed
Android/iPhone build, permission and internet; the website does not register for push.
The app manifest explicitly removes the exact-alarm permission contributed by the
legacy local-notification plugin, which remains installed for migration cleanup.
The server generates and dispatches every 60 seconds in the existing single PM2
process. Event alerts therefore normally queue for at most one sweep before sending.
Direct Shopify/calendar appointment changes also depend on the existing five-minute
calendar matcher. OS settings and provider delivery can introduce further delay.

| Notification | Trigger / destination |
| --- | --- |
| Morning/evening routine | User's enabled time and weekdays; opens the matching Home tab |
| Clinic message | New saved clinic message; opens Messages |
| Confirmed/cancelled appointment | Successful booking/payment or direct Shopify calendar match change; opens Booking |
| Appointment reminders | 24h and 2h before start; omitted if confirmed after that reminder's due time |
| Payment issue | Saved payment attention flag; opens Messages |
| Hold expiry | Five minutes before unpaid hold expires; opens Booking |
| Reading ready | A newly persisted analysis; opens Profile, including the main analysis flow |
| Plan updated | Actual clinic edit to a result/routine/products/reading; opens Profile |
| Missed routine | Three inactive days, at most weekly; opens Home |
| Weekly check-in | Seven days without a check-in; opens Home's check-in sheet |
| Reassessment invitation | Latest analysis at least 30 days old; opens Settings, never automatically starts a retake |

All categories respect editable quiet hours (initially 22:00-07:00). Events can
defer until quiet hours end. Short-lived alerts expire if deferral makes them
irrelevant. Timed alerts normally have a one-hour validity window (hold alerts end
with the hold; appointment reminders never outlive the appointment). Ordinary event
alerts expire after 24 hours. No late backlog of old routines is delivered after downtime.

Morning/evening switches initially stay off. Users choose their own times/days.
Messages, appointments, results and the three optional encouragement categories
initially have their switches on, but no phone receives anything without OS permission
and registration. The three nudge categories share a budget: one per local day,
two in a rolling seven-day window. Monthly invitations have priority so the two
weekly categories cannot permanently consume that budget. A successful invitation
is not repeated for the same analysis while its delivery record is retained.

Completed routines are skipped only when all current displayed steps are ticked,
the routine signature matches, and the date is today's date in the selected zone.
The most recently seen registered phone's timezone wins, then the account's quiz
timezone, then Asia/Jerusalem. This is one account schedule shared across phones.
The same time on a repeated DST day is deduplicated; nonexistent DST times are skipped.
A routine tap offers one 15-minute snooze for that notification. A later snoozed
notification can itself be snoozed if still relevant and inside the original expiry.

Permission, save and snooze failures appear in accessible inline notices. The app
uses React Native Web inside Capacitor; its `Alert.alert` implementation displays
nothing, so notification errors must not depend on that API.

Notification titles/bodies are fixed EN/HE text, rendered at sending time. They do
not contain names, scores, concerns, product names or message bodies. Hebrew copy
needs a native-speaker editorial review before public release.

## Reusing the existing Firebase project

Do not create another project merely to add push. In the existing project's Firebase
Console, register/select Android and iOS apps using `com.getpretty.app`. A web app
registration alone is insufficient; an app registered under the old typo id cannot
serve the renamed native builds.

The id rename creates a separate installation from any old `com.getprrety.app`
debug build. OS sandboxing prevents the new package from reading/cancelling that
other package's preferences or alarms. Uninstall/disable reminders in any old debug
build before using the renamed app; set reminder times again if they were never
synced. Automatic legacy-setting migration covers preferences retained under the
same app identity, not a transfer between two different application ids.

1. Download Android configuration to `android/app/google-services.json`.
2. Download iOS configuration to `ios/App/App/GoogleService-Info.plist` (already
   referenced in the Xcode target's resources). Both paths are ignored by Git.
3. In Apple Developer, enable Push Notifications for the bundle id. Upload its APNs
   authentication key to Firebase Cloud Messaging. Keep the `.p8` private and outside Git.
4. Configure the server FCM HTTP v1 sender with permission to send in that Firebase
   project. Use a separately authorized service account; do not assume that the
   existing calendar service account has this permission. Never paste keys into chat.
5. Ensure the published privacy notice covers notification registration tokens and
   Google/Apple processing. This task does not publish or change legal policies.

The Firebase CLI must be able to authenticate before downloading configuration.
`firebase projects:list` lists available projects; `firebase login --reauth` is the
normal recovery for a stale login. A known project id is enough to identify the
existing project, but project access is still required to fetch native config.

## Server settings and activation

Only placeholder names are committed in `server/.env.example`:

```dotenv
PUSH_ENABLED=false
PUSH_SENDER=fcm
FCM_PROJECT_ID=
FCM_SERVICE_ACCOUNT_JSON_B64=
```

Set values privately on the intended test server. Start with push off, then restart
the existing PM2 process after setting the values. The startup line lists status or
missing variable names only. The droplet is the test server, not production.
`PUSH_SENDER=mock` records a mocked acceptance and never contacts FCM; it cannot
demonstrate actual phone delivery.

After the native files are present:

Set the frontend's public `VITE_API_URL` to the HTTPS test-server API, and include
`https://localhost` (Android) and `capacitor://localhost` (iOS) in that server's
existing `CORS_ORIGINS` allowlist alongside the website. Do not disable CORS.
QA builds made with `api.e2e.test` are test-only and must not be distributed.

```sh
npm ci
npm run cap:sync
```

Use JDK 21 for this repository's Gradle/Capacitor combination; the newer Android
Studio JBR can be too new for the checked-in Gradle wrapper. Build Android with
`android/gradlew :app:assembleDebug` (Windows: `gradlew.bat`). Release signing/store
submission still follows the app-store release plan.

On macOS run `npx cap sync ios` before opening Xcode. The messaging plugin uses a
generated SwiftPM symlink to avoid a package identity collision. Windows may report
EPERM creating it even while the Capacitor command exits 0: that is not a successful
iOS dependency setup. The checked-in manifest declares the plugin, but regenerate
the symlink on macOS. Debug APNs uses development; Release uses production through
the `APS_ENVIRONMENT` build setting and the supplied provisioning profile.

`/admin/notifications` shows setup status, a global switch, per-type switches,
filtered history and per-device outcome codes. The global switch AND `PUSH_ENABLED`
must be on. A user's account page links to phone registrations, account preferences,
history and an audited fixed-text test button. No registration token is rendered.
Tests still respect quiet hours/preferences; a queued test is not necessarily immediate.
Switch changes and test queueing use existing admin auth, CSRF and audit logging.

## API and persistence

All routes below require the normal app JWT. Owner identity always comes from it.

| Method | Path | Purpose |
| --- | --- | --- |
| GET/PATCH | `/api/notifications/prefs` | Read/partially update account preferences |
| POST | `/api/notifications/migrate` | Conditional first-device legacy routine migration |
| POST | `/api/notifications/devices` | Register/refresh an installation's FCM token and login session |
| DELETE | `/api/notifications/devices/:installationId/:sessionId` | Deactivate only the caller's matching session |
| POST | `/api/notifications/snooze` | Snooze an owned, delivered, unexpired routine notification |

New collections: Notification (outbox/history), DeviceToken and NotificationConfig
(admin singleton). User adds optional preference fields; direct Shopify appointments
add `scheduledAt`, preserving their first observation across calendar sweeps. Old
accounts read defaults; no migration/backfill script is needed. The application
creates indexes through its normal Mongoose startup. Notification history expires
180 days after creation. Account deletion removes notification rows and device tokens.

Each business event has an insert-only unique dedupe key. Each dispatch uses an
atomic two-minute claim and renews it as device results are saved. Stale claims
recover after a crash. Temporary failures retry at 1, 5 and 30 minutes; successful
devices are excluded from later attempts, and UNREGISTERED tokens are deactivated.
Other invalid-payload errors never invalidate a device. Run one PM2 server process:
the nudge budget and sweep guard are designed for that existing deployment topology.
Generation handles up to 200 active accounts per sweep with a rotating cursor;
review capacity before scaling beyond the current small deployment.

"Sent" means FCM accepted at least one request. It does not prove display/opening.
FCM has no exactly-once transaction with MongoDB: a crash after provider acceptance
but before saving that outcome can duplicate that attempt. Persistent outcome records
prevent resending successes already saved, but cannot remove that external crash window.

On login/resume, legacy settings migrate conditionally before token registration,
then the old local AM/PM IDs are cancelled. A second installation cannot overwrite
already-configured account preferences with its older local settings. Logout clears
local alarms/delivered notifications, deactivates the matching session and deletes
the provider token even if server deactivation fails offline. Stale account/session
taps are ignored. Raw tokens/provider exceptions are never logged by our sender.

## Verification

Use only the affected Jest and Playwright specs, including:

```sh
npm test -- --runInBand --runTestsByPath src/lib/notifications.test.js src/lib/push.test.js src/lib/settingsNotifications.test.js src/lib/notificationRoutineContract.test.js
npx playwright test e2e/notifications.spec.js e2e/messages-settings.spec.js e2e/home-profile.spec.js e2e/quiz-onboarding.spec.js
npx playwright test -c playwright.notifications-admin.config.js
```

Server tests cover policy/templates, enqueue/claim/retry, validation, actual auth/CSRF,
business-event failure isolation, direct Shopify changes and account deletion. All
verification uses injected in-memory persistence; no DB-changing script or real
notification send is needed. The standalone admin browser config deliberately does
not use the real-DB admin harness. Native-bridge browser fakes prove UI/navigation,
not Android/iOS operating-system delivery.

Before enabling for other users, verify on installed Android and iPhone builds:
permission granted/denied, token registration, a user-requested test push, app closed/
background/foreground taps, completed-routine skip, 15-minute snooze, quiet hours,
timezone/language changes, account switch/logout (also offline), clinic messages,
booking payment/cancellation, and invalid-token cleanup. iOS needs macOS signing and
an APNs-enabled provisioned build. Record actual phone results separately from mocks.

Rollback: turn the admin global switch off; for a process-level stop, disable
`PUSH_ENABLED` and restart PM2. Do not restore the old repeating local alarms alongside
the new server schedule. No deployment, push, merge or external send is implied by
running these source tests.
