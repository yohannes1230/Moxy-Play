# MOXY PLAY — ARCHITECTURAL & PRODUCT DECISIONS REGISTER

**Document Reference:** `docs/DECISIONS.md`  
**Current Version:** 1.2  
**Last Updated:** 22 November 2026  
**Status:** Active Governance Document

---

## 1. Confirmed & Approved Decisions

### ADR-001: Official Project Identity & Dedicated Bot

- **Category:** Owner-Confirmed Decision
- **Decision:**
  - Product Name: **Moxy Play**
  - Tagline: _Play. Challenge. Win._
  - Telegram Username: **`@MOXYPLAYBot`**
  - Telegram URL: `https://t.me/MOXYPLAYBot`
  - Official GitHub Repository: `https://github.com/yohannes1230/Moxy-Play`
- **Rationale:** Establishes a clean, dedicated consumer gaming brand. Deprecates the legacy AI writing assistant bot (`@smartilot_bot`) and the preliminary proposed handle (`@moxyplay_bot`).
- **Specification Reference:** Spec v1.4 §0, §1.1, §1.2

---

### ADR-002: Strict Free-to-Play Launch Policy

- **Category:** Locked Architectural Policy
- **Decision:** The initial public MVP launch is 100% free-to-play. Deposits, paid stakes, pooled cash prizes, and withdrawals are **hard-disabled**.
- **Rationale:** Regulatory and compliance safeguards. Under Ethiopian law, peer-to-peer wagering and chance-based games (such as Ludo) require formal written assessment from legal counsel, licensing from the Ethiopian Lottery Service (ELS), and specific merchant category approval from Telebirr. No real money will be accepted or paid out without complete written authorization.
- **Specification Reference:** Spec v1.4 §0, §4.1, §5.1, §13.1

---

### ADR-003: Modular Monolith Architecture

- **Category:** Locked Technical Architecture
- **Decision:** The platform is built as a TypeScript modular monolith inside a `pnpm` monorepo (`apps/web`, `apps/bot`, `apps/api`, `apps/worker`, `apps/admin`, `packages/shared`, `packages/game-engine`, `packages/game-ui`, `packages/config`, `packages/validation`).
- **Rationale:** Provides clean domain separation without the operational overhead, network latency, and deployment complexity of microservices or Kafka.
- **Specification Reference:** Spec v1.4 §8.1, §8.3, §8.4

---

### ADR-004: Telegram Bot Framework Locked to grammY

- **Category:** Locked Technology Stack Choice
- **Decision:** Use `grammy` with Fastify's native `webhookCallback(bot, "fastify", ...)` adapter.
- **Rationale:** grammY is TypeScript-first, high-performance, and provides official Fastify webhook integration. In production, the bot operates in webhook mode; `bot.start()` polling is prohibited.
- **Specification Reference:** Spec v1.4 §8.1, §9.1, §9.5

---

### ADR-005: Server-Authoritative Logic & Deterministic Reducers

- **Category:** Locked Engineering Invariant
- **Decision:** The backend Fastify server owns all game state, turn timers, and move legality. Game reducers in `packages/game-engine` are 100% pure functions that receive all time and cryptographic entropy via explicit `ActionEnvelope` structures.
- **Rationale:** Prevents cheating, ensures deterministic replay for dispute resolution, and enables automated testing via headless bot-vs-bot simulation.
- **Specification Reference:** Spec v1.4 §10.1, §10.2, §10.3

---

### ADR-006: Game Event Actor Schema & Database Integrity Constraint

- **Category:** Locked Database Architecture
- **Decision:** Update `game_events` table with:
  ```sql
  actor_type text NOT NULL CHECK (actor_type IN ('PLAYER', 'SYSTEM')),
  actor_user_id uuid NULL REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_actor_integrity CHECK (
    (actor_type = 'PLAYER' AND actor_user_id IS NOT NULL)
    OR
    (actor_type = 'SYSTEM' AND actor_user_id IS NULL)
  )
  ```
- **Rationale:** Corrects a defect where system-generated timeout events could not be recorded because `actor_user_id` was previously non-nullable.
- **Specification Reference:** Spec v1.4 §11.1

---

### ADR-007: State Version Ownership (Rooms vs. Matches)

- **Category:** Locked Data Model
- **Decision:**
  - `rooms` represents the persistent social lobby and owns `room_version` for membership concurrency.
  - `matches` represents an individual gameplay session and owns `state_version`, `ruleset_version`, and `active_deadline_at`.
  - Every rematch creates a new `matches` row with `state_version = 0`, keeping prior match history immutable.
- **Rationale:** Cleanly separates lobby lifecycle from match turn state and prevents rematch race conditions.
- **Specification Reference:** Spec v1.4 §6.5, §10.1, §11.1

---

### ADR-008: Canonical Socket.IO Event Contract

- **Category:** Locked Communication Protocol
- **Decision:** Standardize all real-time event names across client and server:
  - Client -> Server: `game:action`, `matchmaking:queue_join`, `matchmaking:queue_leave`, `matchmaking:ready_confirm`, `matchmaking:ready_decline`, `room:join`, `room:leave`, `match:resync`.
  - Server -> Client: `game:action_accepted`, `game:action_rejected`, `game:state_updated`, `game:private_state_updated`, `game:timer_updated`, `game:completed`, `matchmaking:match_found`, `matchmaking:ready_check_state`, `matchmaking:ready_check_cancelled`, `matchmaking:queue_status`, `room:state_updated`, `match:resync_state`.
- **Rationale:** Eliminates contract mismatches between game engine reducers, Fastify gateway, React client, and test suites.
- **Specification Reference:** Spec v1.4 §12.2

---

### ADR-009: Multi-Carrier Ethiopian Mobile Normalization

- **Category:** Locked Validation Requirement
- **Decision:** Support both Ethio telecom (`+2519...`, `09...`) and Safaricom Ethiopia (`+2517...`, `07...`) ranges. Store canonically in E.164. Decouple syntax validation from carrier deliverability.
- **Rationale:** Reflects Ethiopia's multi-operator telecommunications landscape and prevents artificial exclusion of Safaricom subscribers.
- **Specification Reference:** Spec v1.4 §5.3

---

### ADR-010: First Playable Milestone (XO)

- **Category:** Locked Implementation Sequence
- **Decision:** Implement **XO / Tic-Tac-Toe** as the first complete playable multiplayer milestone before implementing more complex games.
- **Rationale:** Proves the full end-to-end stack (room creation, matchmaking, Socket.IO sync, pure reducer, Redis caching, BullMQ turn timeouts, PostgreSQL persistence, and rematch) with minimal game-rule complexity.
- **Specification Reference:** Spec v1.4 §3.4, §10.7, §20

---

### ADR-011: Project Repository Root as Authoritative Monorepo Location

- **Category:** Confirmed Architecture
- **Decision:** The authoritative codebase, monorepo packages, and supporting documentation reside inside `Moxy-Play/` (the Git repository root).
- **Rationale:** Resolves workspace nesting ambiguity and ensures that all source files and documentation are tracked by Git under `https://github.com/yohannes1230/Moxy-Play`.
- **Specification Reference:** Spec v1.4 §1.3, §8.3

---

### ADR-012: Decoupled Player Application UUID & Privacy-Preserving Session Identity

- **Category:** Locked Security & Privacy Architecture
- **Decision:** Authenticated session tokens use the player's internal PostgreSQL UUID (`users.id`) as the JWT `sub` claim rather than raw Telegram User ID (`telegram_user_id`). Telegram user IDs are treated as private credentials; public endpoints (`GET /api/v1/players/:id/public`) and social projections strictly omit `telegram_user_id`, phone numbers, and consent records.
- **Rationale:** Ensures relational integrity with PostgreSQL foreign keys (`matches`, `game_events.actor_user_id`), prevents leak of Telegram account numbers across public multiplayer profiles, and aligns with zero-trust data protection principles.
- **Specification Reference:** Spec v1.4 §5.3, §9.2, §11.1

---

### ADR-013: Server-Authoritative Player Onboarding Lifecycle

- **Category:** Locked Lifecycle Architecture
- **Decision:** Players transition through an explicit server-authoritative lifecycle: `NEW` -> `TERMS_PENDING` -> `ACTIVE`, with administrative states `SUSPENDED`, `DELETION_PENDING`, and `DELETED`. Initial account bootstrap creates users in `NEW` status. Access to active multiplayer operations and social features requires passing the `requireActivePlayer` preHandler hook.
- **Rationale:** Guarantees that players explicitly acknowledge platform terms and legal guidelines before participating in rooms or matchmaking.
- **Specification Reference:** Spec v1.4 §5.1, §6.1, §11.1

---

### ADR-014: Draft Legal Terms Notice & Boundary

- **Category:** Product & Governance Boundary
- **Decision:** In the MVP Stage 3 build, legal terms and privacy disclosures are surfaced via a clearly marked draft placeholder (`TERMS_DRAFT_2026_V1`) in `OnboardingModal` and backend consent tracking.
- **Rationale:** Allows end-to-end technical verification of consent storage and status transitions while explicitly isolating owner/legal counsel approval of final legal prose as a pre-launch gateway.
- **Specification Reference:** Spec v1.4 §5.1, §6.1

---

### ADR-015: Two-Tier Multiplayer Architecture (Room Container vs. Match Execution)

- **Category:** Locked Multiplayer Architecture
- **Decision:** Rooms and Matches are decoupled into two distinct tiers:
  1. `rooms` table / repository: acts as the persistent social lobby container (host ownership, public/private visibility, 6-character unguessable room code, 32-byte invite token, seat allocation, monotonic `room_version`, and room player status).
  2. `matches` table: acts as the game engine execution instance (`state_version`, sequence number, turn timeout, pure reducer states).
- **Rationale:** Allows seamless rematches, spectator support, host transfer, and room persistence without coupling game state versioning to lobby membership.
- **Specification Reference:** Spec v1.4 §6.5, §10.6, §11.1

---

### ADR-016: Server-Authoritative 5-Second Matchmaking Ready Check & Requeue Priority

- **Category:** Locked Matchmaking & Real-Time Architecture
- **Decision:** When matching players from game queues (`matchmaking:queue:${gameSlug}`), the server initiates an authoritative 5-second ready-check window (`READY_CHECK_DURATION_MS = 5000`). If all players confirm, the match transitions to READY. If any player declines or times out, the check is cancelled immediately; players who confirmed are placed at the front of the queue, while the decliner/timed-out player is removed. Disconnected sockets enter a 60-second grace period (`GRACE_PERIOD_MS = 60000`) before forfeiture or ejection.
- **Rationale:** Prevents AFK players from stalling games, guarantees immediate requeue for active players, and tolerates transient mobile network interruptions.
- **Specification Reference:** Spec v1.4 §10.6A, §12.2

---

### ADR-017: Multi-Game Pure Reducer Architecture & Server-Injected Entropy

- **Category:** Locked Game Engine Architecture
- **Decision:** Every game engine implements `GameDefinition<TState, TAction, TPublicState>` with pure, side-effect-free reducer functions. Reducers contain zero database queries, zero Redis calls, zero network I/O, zero clock (`Date.now()`) calls, and zero pseudo-random generation (`Math.random()`). All non-deterministic inputs (dice rolls, starting player selections, trivia question sets) are injected authoritatively at the server boundary via `ActionEnvelope.entropy`.
- **Rationale:** Guarantees 100% deterministic replayability, enables instant client-side prediction without state divergence, allows zero-drift headless simulation testing, and eliminates non-authoritative client manipulation.
- **Specification Reference:** Spec v1.4 §10.1, §10.2

---

### ADR-018: Ludo Ethiopian Ruleset (`standard-et-v1`) and Fast Casual (`quick-2p-v1`)

- **Category:** Game Ruleset Specification
- **Decision:** The Ludo engine provides two distinct variants:
  1. `standard-et-v1`: 4 players, 4 tokens per player, 8 designated safe squares (starting positions and star squares), token exit requiring a 6, rolling a 6 grants a bonus turn, rolling three consecutive 6s forfeits the turn, capturing opponent tokens returns them to yard, exact roll required for home entry.
  2. `quick-2p-v1`: 2 players, 2 tokens per player for high-velocity casual play suitable for mobile sessions.
- **Rationale:** Matches player expectations across the Ethiopian and regional gaming communities while providing a fast mobile format for quick matchmaking.
- **Specification Reference:** Spec v1.4 §10.7

---

### ADR-019: Encapsulated Pure Chess Adapter with Authoritative Clock Deduction

- **Category:** Game Ruleset Specification
- **Decision:** The Chess engine encapsulates `chess.js` inside a pure functional wrapper. Full FIDE rules (castling, en passant, promotion, check, checkmate, stalemate, 50-move rule, threefold repetition) are validated deterministically. Turn clocks are managed authoritatively: each player has an active clock (default 300,000ms) with Fischer increments (+2,000ms per move). Clock time is deducted based on `serverTimestampMs - lastMoveTimestampMs`. If the active player's clock reaches 0, the engine enforces immediate flag fall timeout forfeit.
- **Rationale:** Offloads complex chess rule validation to a tested industry standard while maintaining strict server authority over move timestamps, time control, and forfeit logic.
- **Specification Reference:** Spec v1.4 §10.7

---

### ADR-020: Cryptographic Commit/Reveal for Simultaneous Dual-Blind RPS

- **Category:** Game Ruleset Specification & Fair Play
- **Decision:** Rock Paper Scissors implements a dual-blind simultaneous commit/reveal pattern. In the `COMMIT` phase, each player submits `SHA-256(choice + ":" + nonce)`. The engine's public state masks choices. In the `REVEAL` phase, players submit raw choice and nonce; the engine verifies cryptographic consistency with the commitment. Tampered reveals result in immediate forfeit. Best-of-3 rounds determine match winner.
- **Rationale:** Prevents front-running, network packet sniffing, and server-side cheating in simultaneous turns.
- **Specification Reference:** Spec v1.4 §10.7

---

### ADR-021: Server-Authoritative Trivia Answer Masking & Speed Bonus

- **Category:** Game Ruleset Specification & Anti-Cheat
- **Decision:** Quick Trivia executes across 5 fixed rounds. The question pool is selected deterministically from server entropy. During the active `ANSWERING` phase, the engine's public state strictly omits correct answers and explanations. Players submit answers accompanied by server timestamps; scoring includes a speed bonus for rapid answers. The correct answer and round scores are revealed only during the `ROUND_RESULT` phase.
- **Rationale:** Completely eliminates client-side DOM inspection and data-mining of correct answers from WebSocket state.
- **Specification Reference:** Spec v1.4 §10.7

---

### ADR-022: Multi-Game Frontend UI Architecture & Server-Authoritative Socket Gateway

- **Category:** Frontend Architecture & Real-Time Gateway
- **Decision:** All 6 games are implemented as dedicated React components within the shared package `@moxy-play/game-ui` (`XOGameView`, `ConnectFourGameView`, `RPSGameView`, `TriviaGameView`, `ChessGameView`, `LudoGameView`), rendered dynamically inside the Telegram Mini App by `ActiveMatchView` in `apps/web`. Real-time multiplayer synchronization is coordinated server-side by `MultiGameMatchCoordinator` in `apps/api/src/socket/multiGameCoordinator.ts`. The coordinator interfaces with the pure engine `GAME_REGISTRY`, validates action envelopes, enforces monotonic version increments (`stateVersion`), rejects stale actions (`STALE_STATE`), persists match records and snapshots durably via `IMatchRepository`, and enforces per-player state masking (`getPublicState` / `maskStateForPlayer`) before broadcasting to `room:${matchId}` and direct `user:${playerId}` channels.
- **Rationale:** Separates visual presentation from deterministic simulation rules, guarantees client responsiveness with optimistic UI interactions backed by authoritative validation, prevents state drift via monotonic version checks, and prevents information leakage in games with hidden knowledge (RPS and Quick Trivia).
- **Specification Reference:** Spec v1.4 §7.2, §7.3, §10.1, §10.7, §12.2

---

## 2. Proposed Architectural Enhancements (Pending Staged Approval)

_The following items are proposals for future phases. They are NOT active requirements for the MVP launch._

- **PROP-001 (Amharic Localization):** Introduce `packages/shared/locales/am.json` with standard Amharic translations for core UI terms and game controls during Stage 7 (UI Hardening).
- **PROP-002 (WebRTC Audio Rooms):** Potential future evaluation of opt-in voice chat for private Ludo rooms, strictly deferred post-MVP.

---

## 3. Unresolved Decisions Requiring Owner Confirmation

_The following items require explicit owner decisions before public launch:_

- **DEC-001:** Mini App Short Name for BotFather (`/newapp` registration). Recommended: `arena` (yielding `https://t.me/MOXYPLAYBot/arena`).
- **DEC-002:** Production Domain and Hosting Provider for Fastify API and Mini App ingress.
- **DEC-003:** Official Telegram Community Channel URL.
