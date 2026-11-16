# MOXY PLAY — SOURCE DOCUMENT REGISTER

**Document Reference:** `docs/SOURCE_DOCUMENT_REGISTER.md`  
**Current Status:** Completed Baseline  
**Date of Audit:** 14 November 2026  
**Auditor:** Antigravity (Principal Software Architect & Lead Engineer)  
**Target Output Version:** MOXY PLAY v1.4 Consolidation

---

## 1. Document Inventory & Summary Matrix

The following source documents were provided in the root workspace `E:\projects\MOXYPLAYBot` and have been verified and read in their entirety:

| Document Filename                             | Version | Date / Status | Size (Bytes) | Lines | Authority Level                | Primary Scope                                                                                                                                |
| --------------------------------------------- | ------- | ------------- | ------------ | ----- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `MOXY_PLAY_ANTIGRAVITY_SPEC_v1.2.md`          | v1.2    | 13 Nov 2026   | 97,525       | 1,853 | Baseline Specification         | Complete technical architecture, game rules, DB schema, security, UI/UX, and execution plan                                                  |
| `MOXY_PLAY_v1.3_FINAL_VERIFICATION_PATCH.md`  | v1.3    | 13 Nov 2026   | 19,547       | 316   | Technical Amendment            | Critical corrections: phone normalization, grammY lock, actor schema, version ownership, canonical socket events, payout capability contract |
| `MOXY_PLAY_ANTIGRAVITY_MASTER_PROMPT_v1.4.md` | v1.4    | 14 Nov 2026   | 26,756       | 669   | Operational Master Instruction | Project identity (@MOXYPLAYBot, repo URL), consolidation directives, workspace safety, security protocols, phased lifecycle                  |

---

## 2. In-Depth Analysis of Source Documents

### 2.1 Baseline Specification — `MOXY_PLAY_ANTIGRAVITY_SPEC_v1.2.md`

- **File Location:** `E:\projects\MOXYPLAYBot\MOXY_PLAY_ANTIGRAVITY_SPEC_v1.2.md`
- **Authority:** Principal baseline source document. Contains the comprehensive product blueprint across 25 numbered sections.
- **Core Requirements & Architectural Decisions Provided:**
  1. **Product Positioning & Market:** Ethiopia-first multiplayer gaming platform inside Telegram (free-to-play launch).
  2. **Game Catalogue (MVP Target: 6 Games):**
     - XO / Tic-Tac-Toe (2 players, turn-based, win-line detection).
     - Ludo (2–4 players, data-driven board geometry, `standard-et-v1` ruleset with 8 safe squares, exact home entry, 6-bonus, triple-6 forfeit, and `quick-2p-v1` 2-token variant).
     - Chess (2 players, `chess.js` integration, server-side clock, standard FIDE rules).
     - Rock Paper Scissors (2 players, simultaneous hidden-choice submission).
     - Connect Four (2 players, gravity/column placement, win-line detection).
     - Quick Trivia (2–8 players, server-randomized original question bank, hidden answers during timer).
  3. **Locked Modular Monolith Stack:**
     - TypeScript, pnpm workspaces, Node.js LTS.
     - Frontend: React 19, Vite, Tailwind CSS, TanStack Query, Zustand, Zod.
     - Backend: Fastify 5, Socket.IO 4.8, PostgreSQL 16, Drizzle ORM, Redis 7, BullMQ.
  4. **Multiplayer Engine Principles:** Server-authoritative logic, pure deterministic reducers, server-side entropy generation (cryptographically secure, purpose-tagged), server-driven BullMQ timers, Redis hot state + Redis Streams + PostgreSQL durable persistence.
  5. **Core Database Schemas (13 Tables):** `users`, `user_consents`, `phone_verifications`, `games`, `rooms`, `room_players`, `matches`, `game_events`, `match_snapshots`, `user_stats`, `referrals`, `reports`, `admin_audit_logs`, plus approval-gated `payments` and `ledger_entries`.
  6. **Compliance & Legal Hard Gate:** Complete prohibition of real-money gambling, deposits, paid stakes, and cash withdrawals in MVP. Real-money models are hard-disabled until written legal, regulatory (Ethiopian Lottery Service), and Telebirr merchant category approvals exist.
- **Superseded / Legacy Elements to be Replaced:**
  - Active references to the legacy bot `@smartilot_bot` and repository `yohannes1230/smart-pilot_AI-Agent`.
  - Proposed username `@moxyplay_bot` (superseded by `@MOXYPLAYBot`).
  - Incomplete Ethiopian phone regex (covered only `+2519...`).
  - `game_events.actor_user_id` defined as non-nullable without `actor_type` (preventing SYSTEM timeouts).
  - Ambiguous ownership of `state_version` between `rooms` and `matches`.
  - Non-canonical socket event names (e.g., `MATCH_ACTION`, `ACTION_ACCEPTED`).
  - Deposit-only `PaymentProvider` interface.

---

### 2.2 Verification Patch — `MOXY_PLAY_v1.3_FINAL_VERIFICATION_PATCH.md`

- **File Location:** `E:\projects\MOXYPLAYBot\MOXY_PLAY_v1.3_FINAL_VERIFICATION_PATCH.md`
- **Authority:** Highest technical authority for targeted amendments. Takes precedence over v1.2 for the specific topics it refines.
- **Specific Refinements & Safeguards Introduced:**
  1. **Section 5.3 (Phone Normalization):**
     - Supports both Ethio telecom (`+2519XXXXXXXX`, `09XXXXXXXX`) and Safaricom Ethiopia (`+2517XXXXXXXX`, `07XXXXXXXX`).
     - Canonical storage in E.164 (`+2519...` / `+2517...`).
     - Decouples syntactic validation from carrier deliverability; enforces post-verification uniqueness and non-enumerating responses.
  2. **Section 8.1 & 9.1 (Telegram Bot Framework Lock):**
     - Explicitly locks the framework to `grammy` with Fastify's `webhookCallback(bot, "fastify", ...)` adapter.
     - Mandates pinned dependencies, server-only secret storage, and webhook mode in production (prohibiting `bot.start()`).
  3. **Section 11.1 (`game_events` Actor Schema):**
     - Schema update: `actor_type text NOT NULL CHECK (actor_type IN ('PLAYER', 'SYSTEM'))`, `actor_user_id uuid NULL REFERENCES users(id) ON DELETE RESTRICT`.
     - Database constraint:
       ```sql
       CHECK (
         (actor_type = 'PLAYER' AND actor_user_id IS NOT NULL)
         OR
         (actor_type = 'SYSTEM' AND actor_user_id IS NULL)
       )
       ```
     - Enforces unique `(match_id, sequence_number)`.
  4. **Section 11.1 (Version Ownership — Rooms vs. Matches):**
     - `rooms` is a persistent lobby container; `matches` is the authoritative game instance.
     - Adds `state_version`, `ruleset_version`, and `active_deadline_at` directly to the `matches` table.
     - Rematches create a new `matches` row with `state_version = 0`, keeping prior history immutable.
  5. **Sections 10.1 & 12.2 (Canonical Socket.IO Event Contract):**
     - Client -> Server: `game:action`, `matchmaking:queue_join`, `matchmaking:queue_leave`, `matchmaking:ready_confirm`, `matchmaking:ready_decline`, `room:join`, `room:leave`, `match:resync`.
     - Server -> Client: `game:action_accepted`, `game:action_rejected`, `game:state_updated`, `game:private_state_updated`, `game:timer_updated`, `game:completed`, `matchmaking:match_found`, `matchmaking:ready_check_state`, `matchmaking:ready_check_cancelled`, `matchmaking:queue_status`, `room:state_updated`, `match:resync_state`.
  6. **Section 13.1 & 13.5 (Payment Provider Capability & Payout Lifecycle):**
     - Introduces `PaymentProviderCapabilities` (`deposits`, `payouts`, `signedWebhooks`, `refunds`).
     - Explicit 11-step withdrawal lifecycle with two-phase balance reservation and server-to-server verification.
     - Hard-disabled in MVP.
  7. **Section 4 (Regression Test Suites):**
     - Mandatory test specifications for phone normalization, actor DB constraints, match/room version separation, socket contracts, and payout capability gates.

---

### 2.3 Master Operational Prompt — `MOXY_PLAY_ANTIGRAVITY_MASTER_PROMPT_v1.4.md`

- **File Location:** `E:\projects\MOXYPLAYBot\MOXY_PLAY_ANTIGRAVITY_MASTER_PROMPT_v1.4.md`
- **Authority:** Operational governance, project identity master, and consolidation workflow blueprint.
- **Key Requirements & Directives Introduced:**
  1. **Official Identity Lock:**
     - Product Name: **Moxy Play**
     - Telegram Display Name: **Moxy Play**
     - Telegram Username: **`@MOXYPLAYBot`**
     - Telegram URL: **`https://t.me/MOXYPLAYBot`**
     - Official GitHub Repository: **`https://github.com/yohannes1230/Moxy-Play`**
     - Approved Profile Description: _"Play Ludo, Chess, XO & more with friends right inside Telegram. Free multiplayer games — one tap away! 🎮"_
  2. **Security & Credential Boundaries:**
     - Prohibition against printing, committing, or echoing `.env` contents.
     - Placeholder-only `.env.example`.
     - Strict isolation: Telegram Bot token must never reach Vite/React client bundles.
  3. **Repository & Workspace Safety:**
     - Must audit workspace before code modification.
     - Prevent double git repo nesting; verify remotes; protect existing history.
  4. **Phased Lifecycle & Quality Gates (Stages 0–9 / Phases 0–5):**
     - Phase 0: Audit & Specification Consolidation (No application code generation).
     - Phase 1: Repository Foundation & Monorepo Setup.
     - Phase 2: First Playable Multiplayer Milestone (Two-player server-authoritative XO).
     - Phase 3: Game Expansion (Ludo, Chess, RPS, Connect Four, Trivia).
     - Phase 4: Security, Simulation, and Hardening.
     - Phase 5: Production Release Preparation.

---

## 3. Document Hierarchy and Consolidation Rules

To maintain strict architectural and requirement integrity, the consolidation hierarchy is established as follows:

```
┌─────────────────────────────────────────────────────────────┐
│ 1. Owner-Confirmed Decisions & Explicit Approvals           │
├─────────────────────────────────────────────────────────────┤
│ 2. MOXY PLAY Master Prompt v1.4 (Identity, Workflow, Gates) │
├─────────────────────────────────────────────────────────────┤
│ 3. Final Verification Patch v1.3 (Technical Amendments)    │
├─────────────────────────────────────────────────────────────┤
│ 4. Base Specification v1.2 (System Blueprint & Invariants)  │
└─────────────────────────────────────────────────────────────┘
```

### Consolidation Strategy into `MOXY_PLAY_ANTIGRAVITY_SPEC.md` (Target: v1.4)

1. **Preserve Baseline Invariants:** Retain the full 25 sections of v1.2 without truncation, summarization, or loss of technical detail.
2. **Apply Targeted In-Place Replacements:** Directly replace outdated sections of v1.2 with the v1.3 amendments (Sections 5.3, 8.1, 9.1, 10.1, 11.1, 12.2, 13.1, 13.5, and cross-section test matrices) rather than appending them as an isolated addendum.
3. **Update Official Identity & Repositories:** Globally update all references to `@MOXYPLAYBot`, `https://t.me/MOXYPLAYBot`, and `https://github.com/yohannes1230/Moxy-Play`.
4. **Purge Legacy Context:** Clearly label legacy SmartPilot references as historical context and remove them from active architectural designs.
5. **Establish Traceability:** Map every consolidated requirement to a unique identifier for downstream test and implementation tracking.
