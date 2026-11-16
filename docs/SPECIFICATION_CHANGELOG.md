# MOXY PLAY — SPECIFICATION REVISION CHANGELOG

**Document Reference:** `docs/SPECIFICATION_CHANGELOG.md`  
**Current Specification Version:** 1.4  
**Date:** 14 November 2026

---

## Specification History Summary

| Version  | Date        | Status               | Author / Source     | Key Contributions                                                                                                                                                               |
| -------- | ----------- | -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **v1.2** | 13 Nov 2026 | Baseline Document    | Architecture Team   | Comprehensive product blueprint, 6 MVP games, modular monolith architecture, full SQL schemas, game rules, and execution plan                                                   |
| **v1.3** | 13 Nov 2026 | Technical Amendment  | Verification Review | Critical safeguards: multi-carrier phone normalization, grammY lock, actor schema DB constraints, match version ownership, canonical socket events, payout capability contract  |
| **v1.4** | 14 Nov 2026 | Authoritative Master | Antigravity & Owner | Full consolidation of v1.2, v1.3, and Master Prompt v1.4. Locked dedicated bot `@MOXYPLAYBot`, official repository URL, 10-stage gated lifecycle, and requirements traceability |

---

## Detailed Version Changelogs

### Version 1.4.1 (16 November 2026) — Stage 2 Final Hardening & Verification Pass

- **Audit Resolution & Security Hardening:**
  - Fastify Telegram bot webhook mounts safe 503 check on uninitialized bot identity.
  - Replaced reversible referral tokens with 32-byte cryptographically secure random opaque tokens (`crypto.randomBytes(32)`), stored via SHA-256 hashes (`referral_tokens` schema table).
  - Enforced standard claims (`HS256`, `iss: moxy-play-api`, `aud: moxy-play-client`, `expiresIn: SESSION_EXPIRY_SECONDS`) across auth tokens and Socket.IO middleware with session expiration disconnect timers.
  - Implemented comprehensive duplicate query parameter rejection across all auth parameter keys (`ERR_DUPLICATE_AUTH_PARAM`).
  - Verified migrations and live database engine constraints against PostgreSQL 16.15 (`verify-postgres16.mjs`).
  - Implemented three-tier `updated_at` strategy (application helper `withUpdatedAt`, Drizzle schema `$onUpdate`, PostgreSQL triggers).
  - Removed unsupported gameplay/rules claims from bot handlers and web catalog.
  - Restricted Docker database ports to `127.0.0.1` and aligned CI runner engine to Node 24.

---

### Version 1.4 (14 November 2026) — Authoritative Master Consolidation

#### 1. Official Project Identity & Governance

- **Bot Username:** Globally updated from legacy `@smartilot_bot` and preliminary `@moxyplay_bot` to official dedicated username **`@MOXYPLAYBot`**.
- **Telegram Direct URL:** Set to `https://t.me/MOXYPLAYBot`.
- **GitHub Repository:** Canonical URL locked to `https://github.com/yohannes1230/Moxy-Play`.
- **Profile Description:** Approved exact text incorporated: _"Play Ludo, Chess, XO & more with friends right inside Telegram. Free multiplayer games — one tap away! 🎮"_.
- **Purge of Legacy Assets:** Decommissioned all active references to SmartPilot AI writing assistant workflows and previous local directories.

#### 2. Technical Safeguards Integrated from v1.3 Patch

- **Section 5.3 (Phone Normalization):**
  - Integrated multi-carrier support covering Ethio telecom (`+2519...`, `09...`) and Safaricom Ethiopia (`+2517...`, `07...`).
  - Enforced canonical E.164 storage and decoupled format validation from carrier deliverability.
  - Added non-enumerating responses and post-verification uniqueness rules.
- **Section 8.1 & 9.1 (Telegram Bot Framework Lock):**
  - Explicitly locked framework to `grammy` with Fastify's `webhookCallback(bot, "fastify", ...)` adapter.
  - Mandated pinned dependencies, server-only secret storage, and webhook mode in production (prohibiting `bot.start()`).
- **Section 11.1 (`game_events` Actor Schema & DB Constraint):**
  - Added `actor_type text NOT NULL CHECK (actor_type IN ('PLAYER', 'SYSTEM'))`.
  - Made `actor_user_id` nullable (`uuid NULL REFERENCES users(id)`).
  - Added database constraint `CHECK ((actor_type = 'PLAYER' AND actor_user_id IS NOT NULL) OR (actor_type = 'SYSTEM' AND actor_user_id IS NULL))`.
  - Preserved unique `(match_id, sequence_number)` and `(match_id, action_id)`.
- **Section 6.5, 10.1 & 11.1 (State Version Ownership):**
  - Established `rooms` as the persistent lobby container (owning `room_version`).
  - Established `matches` as the authoritative game instance owning `state_version`, `ruleset_version`, and `active_deadline_at`.
  - Defined that rematches create a fresh `matches` row with `state_version = 0`.
- **Section 12.2 (Canonical Socket.IO Event Contract):**
  - Standardized canonical event names across client and server.
  - Replaced legacy aliases (`MATCH_ACTION`, `ACTION_ACCEPTED`) with `game:action`, `game:action_accepted`, `matchmaking:queue_join`, etc.
- **Section 13 (Payment Provider Capability & Withdrawal Lifecycle):**
  - Integrated `PaymentProviderCapabilities` interface (`deposits`, `payouts`, `signedWebhooks`, `refunds`).
  - Integrated 11-step withdrawal lifecycle with two-phase balance reservation and server-to-server status verification.
  - Reconfirmed hard-disabled state for all real-money features in MVP.
- **Section 18.1A (Regression Test Suites):**
  - Added explicit test suites for phone normalization, actor integrity constraints, version ownership, and payout capabilities.

#### 3. Development Lifecycle & Process

- **Stage Alignment:** Realigned development phases into 10 formal stages (Stage 0 to Stage 9) with explicit exit gates.
- **Requirements Traceability:** Established `docs/REQUIREMENTS_TRACEABILITY.md` tracking all 31 system requirements from specification to test evidence.
- **Section Numbering Integrity:** Restored exact 1:1 section numbering matching v1.2 (§0 through §25).

---

### Version 1.3 (13 November 2026) — Final Verification Patch

- Proposed and specified the 7 critical technical amendments documented above.

---

### Version 1.2 (13 November 2026) — Baseline Specification

- Established the comprehensive technical foundation: 6 MVP games, modular monolith architecture, PostgreSQL schemas, pure deterministic reducers, BullMQ timers, and compliance gates.
