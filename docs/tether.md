# Tether

Tether manages one set of product and endpoint choices per student. It checks
both products, the requested source endpoint and the developer registry for each
interaction. Only identity is privileged. Signing in through Yalies does not
enable Yalies as a participant. The API integration defaults to off.
The code lives in `apps/api/src/helpers/tether/`. `/connections`
shows the current status. No menu links to it.

## Identity handoff

Tether generates independent random state and PKCE verifier values server-side
(use 32 random bytes each encoded as unpadded base64url). Bind them to the
initiating browser, expire them and consume state once on both success and denial.

1. Navigate to `GET https://api.yalies.io/v3/tether/authorize` with exactly
   `client_id=tether`, `state` (22–256 unreserved characters),
   `code_challenge_method=S256`, `code_challenge=base64url(SHA256(verifier))`
   and `redirect_uri=https://tether.yalies.io/auth/yalies/callback`.
2. A signed-in student returns immediately. Otherwise the API uses a ten-minute
   PostgreSQL transaction and an independent path-scoped HttpOnly browser proof
   per tab. The existing Passport CAS strategy uses the internal
   `/v3/tether/login/<id>` service URL. The API consumes the transaction before
   Passport rotates the session and saves the new session before redirecting.
   The configured callback receives `code` and unchanged `state`, or
   `error=access_denied` and `state`. Invalid requests do not redirect.
3. Tether checks state and sends `POST /v3/tether/exchange` with
   `Authorization: Bearer <YALIES_TETHER_CLIENT_SECRET>`, JSON content type
   and exactly `client_id`, `redirect_uri`, `code` and `code_verifier`
   (43–128 unreserved characters). The 2 KiB limit applies before handling.
   A single conditional PostgreSQL delete redeems the SHA-256 code digest within
   60 seconds. Success returns only `{"netId":"abc123"}`. Bad client credentials
   return 401 and invalid requests or grants return 400.
4. Establish a separate host-only Tether session. Use a clean redirect immediately.
   No identity consent screen or OIDC registration is involved.

## Connections popup

`TetherInvitation` opens a second after a page loads for a student who has neither
connected nor chosen Not Now. It waits for all nine icons and never opens without them.

- Connected means `tether_token` has a row for the student. `/v3/profile/me/full` returns
  this, so page loads do not use Tether's rate limit. It is left out when Tether is off.
- Not Now saves the first time it was pressed in `user_profile.tether_declined_at`, through
  `PUT /v3/profile/me/tether-declined`. The popup then stays closed until a friend search fails.
- Approve connections hides the popup in that browser for an hour while the token arrives.
  A failed friend search waits only two minutes, then opens it again.
- A failed friend search opens it, unless the failure is a rate limit, or an outage for a connected student.

The API adds the column at startup. Only the owner's full profile returns these fields.

## Universal management and private reads

Set up connections and Manage connections both open the bare management origin
(`NEXT_PUBLIC_TETHER_URL`, default `https://tether.yalies.io`). Students make
all choices there. Yalies sends no requested scopes, destination or student ID.
There is no per-app consent transaction, consumer callback or local permission store.

`apps/api/src/helpers/tether/reader.ts` collects one token per approving student with
`TETHER_API_KEY` (Secret Manager `tether-yalies-api-key`). Tether has no lookup by
NetID, so the API reads its `/connections` delivery stream every 30 seconds, and
right away when a student without a token opens `/connections` or searches friends.

- `tether_sync` holds the cursor and a lease, so one instance redeems at a time.
  The cursor advances only after a whole page is stored.
- `tether_token` holds tokens encrypted with a key derived from `TETHER_API_KEY` and
  bound to the NetID. A rejected token is replaced from its own delivery, or removed.
- Tether allows 120 requests a minute for all of Yalies. A 429 pauses collection for a minute.
  Friend searches then return 429, never 403, and the site says to try again in a minute.
  It does not open the popup or show earlier results, which could outlive a student's choice.
- Tether must list `coursetable/friends` in `COURSETABLE_SCOPES`. Students who saved
  before it was listed have no delivery and must save their choices again.
- After replacing the API key, restoring Tether's database, or switching an endpoint
  off and on, collect everything again:
  ```sql
  UPDATE tether_sync SET cursor = 0;
  ```

Without `TETHER_API_KEY`, or before the token migration, private reads return 503 while
identity and provider routes keep working.

- `GET /v3/tether/status` returns verified participation and friends availability
  only when the SDK supplies that metadata. Settings never fetch private records
  just to infer status. The management link works independently of the SDK.
- `POST /v3/tether/friends` accepts ordinary JSON directory filters and pagination.
  The server derives the owner from the authenticated session. Disabled or
  revoked access returns 403. Rate limits return 429. Outages return 503 without stale results.
  The service skips friends whose names CourseTable withheld and intersects the
  remaining NetIDs with the masked directory view before matching and pagination.
  Searches bypass history, discovery logging, bulk list matching, prefetch and
  result caches. No relationship data goes to an AI provider.
- Trusted background code can call `friendsFor(reader, owner)` without a browser
  session. Each call requests a fresh decision from Tether. No jobs run by default.
  Worksheet and wishlist methods are dormant. YaleClubs descriptors remain
  unregistered. Private following is independent of membership and public leadership.

## Yalies as a provider

Follow [CourseTable PR 2065](https://github.com/coursetable/coursetable/pull/2065)
and [Tether assertions](https://github.com/YaleComputerSociety/tether/blob/aryan/initial-tether/sdk/assertion.ts).
Set both `TETHER_PUBLIC_KEY` (base64 DER SPKI Ed25519) and
`TETHER_PROVIDER_GRANTS` (comma-separated exact app and endpoint pairs, for
example `demo:academic,demo:college` in a test environment only). Register each
approved scope in Tether with provider origin `https://api.yalies.io` and
`user: true`. No endpoint accepts query parameters.

| Scope | GET path | Visible fields |
| --- | --- | --- |
| yalies/profile | /api/tether/profile | first_name, last_name |
| yalies/academic | /api/tether/academic | year, major |
| yalies/college | /api/tether/college | college |

Tether must withhold assertions whenever the student disables either product
or the requested endpoint. Yalies has no local copy of those settings. Previously
issued assertions remain valid until expiration (at most 60 seconds).

Only a signed bearer JWT with EdDSA, issuer `tether`, audience `yalies`, approved
`app`, exact `path`, NetID `sub`, current `iat` and valid `exp` within 60 seconds
can read the subject's masked fields. Null values are omitted. No session or
directory API key fallback exists.

## Deployment

1. Apply the additive migrations from the repository root against the intended
   database with a migration role. The API needs read/write access to
   `tether_login`, `tether_code`, `tether_token` and `tether_sync`. Workers sweep expired entries every five
   minutes. The migrations do not drop existing data.
   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/api/migrations/20261230_tether.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/api/migrations/20261231_tether_tokens.sql
   ```
2. Generate independent secrets of at least 32 random bytes for `SESSION_SECRET`
   and `YALIES_TETHER_CLIENT_SECRET`. Supply them through backend secret management.
   Configure the API as follows. Leave provider settings unset until approved.
   ```dotenv
   NODE_ENV=production
   AUTH_MODE=cas
   FRONTEND_URL=https://yalies.io
   TETHER_ENABLED=true
   TETHER_PUBLIC_URL=https://tether.yalies.io
   TETHER_CALLBACK_URL=https://tether.yalies.io/auth/yalies/callback
   ```
3. Preserve the API host and HTTPS scheme at the trusted proxy. Verify Yale CAS
   accepts the new service path. Route both API prefixes directly to Yalies.
   Suppress query strings, redirect locations, bodies, cookies and sensitive
   headers in ingress, Cloud Run, tracing and error logs on both sides. Exclude
   callback pages from analytics. Remove upstream subject logging before rollout.
4. Coordinate the identity callback, SDK issuance, endpoint registration and
   developer allowlists with Tether. Validate the matrix below in staging.
   `TETHER_ENABLED=false` disables the API integration globally. It is an
   operational switch, separate from student choices.

## Local verification

Use Node 22 and the local directory setup in ONBOARDING.md. Apply the migration
to a disposable database. Run the targeted tests from the repository root.

```sh
npm run build -w yalies-backend
TETHER_TEST_DATABASE_URL="$DATABASE_URL" OIDC_TEST_DATABASE_URL="$DATABASE_URL" node --test apps/api/tests/{tether,oidc,yalemojiAuth,yalemojiVisibility,searchPrivacy}.test.mjs
node --test apps/web/tests/searchQuery.test.mjs
```

The Tether tests use isolated PostgreSQL tables, mocked CAS and an injected
reader simulating Tether decisions. Real issuance and central policy enforcement
require the updated Tether service. For a joint test once available:

1. Use the commented values in `config/examples/external/.env.backend.development`
   and `.env.web` in the corresponding `.config/external` files. Enable Tether,
   use `AUTH_MODE=dev` and a synthetic directory NetID. Run `npm run dev:api`
   and `npm run dev:web` separately. Use localhost for both Yalies hosts and
   127.0.0.1:4000 for Tether because cookies do not isolate ports.
2. Configure Tether's first-party callback and the same handoff secret. Register
   the local Yalies app and the signed mock CourseTable provider from Tether's
   `examples/coursetable.ts`. Use synthetic directory NetIDs and one null name.
   Set up the SDK according to the new release. The initial demo cannot test
   universal permissions.
3. With Yalies participation off, open Tether and verify sign-in succeeds but
   private reads fail and Tether issues no Yalies provider assertions. Repeat
   with an existing Yalies session. Confirm both entry links open the root URL.
4. Enable Yalies, CourseTable and friends centrally. Verify friend search and
   a background read work immediately. Check hidden majors, null names and
   `my friends in Berkeley`. Disable friends alone and verify a separately
   approved synthetic worksheet remains accessible. Disable either product
   and verify private reads stop. Re-enable, revoke and repeat without a
   consent redirect. Stop Tether and check ordinary directory search still works.
