# MajorAudit login

MajorAudit uses the existing [Continue with Yalies](continue-with-yalies.md) endpoints.
Yalies handles Yale CAS and consent. MajorAudit never receives a CAS ticket.

## Handoff to Mateo

Send the exact production HTTPS callback and a separate localhost callback if needed.
Use a confidential server-side OpenID Connect client with ID `majoraudit`,
issuer `https://api.yalies.io`, discovery at
`https://api.yalies.io/.well-known/openid-configuration`, scopes `openid profile`,
authorization code with S256 PKCE, and `client_secret_basic`. Generate and verify
state and nonce per attempt. Use the library's ID token validation and identify
accounts by issuer and subject. The display name is for presentation only.
Login does not grant access to NetIDs, email, transcripts or course records.

## Operator

Confirm provider discovery and the migration first. Load DATABASE_URL and a fresh
OIDC_CLIENT_SECRET from secure storage, separate from all other clients and environments.
Set OIDC_CLIENT_REDIRECT_URIS to a JSON array containing only the confirmed production URL.
Run from the repo root.

```sh
npm run oidc:register -w yalies-backend -- --majoraudit
```

For a separate local database add --development and use the localhost URL.
Transfer the secret privately to Mateo's server operator. Never put it in a frontend
bundle or email. Test login, cancellation, mismatched redirect rejection and logout.
Disable by setting oauth_client.active to false for majoraudit only.
