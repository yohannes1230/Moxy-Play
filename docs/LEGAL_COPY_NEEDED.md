# Legal Copy & Policy URLs Required Before Public Launch

Moxy Play is a free-to-play (`MVP_MONETIZATION_ENABLED=false`) multiplayer gaming platform. Before opening public registration beyond internal testing, the product owner must publish and configure the following environment variables:

1. `TERMS_URL` — Public HTTPS URL to the finalized Terms of Service.
2. `PRIVACY_URL` — Public HTTPS URL to the finalized Privacy Policy.

When `TERMS_URL` and `PRIVACY_URL` are configured in the API environment, `GET /api/v1/lobby` surfaces `onboarding.termsUrl` and `onboarding.privacyUrl`, and the web onboarding modal renders clickable links to both documents. Until configured, the onboarding modal displays a neutral fair-play and privacy summary without draft/placeholder labels.
