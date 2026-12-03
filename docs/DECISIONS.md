# MOXY PLAY — ARCHITECTURAL & PRODUCT DECISIONS REGISTER

**Document Reference:** `docs/DECISIONS.md`  
**Current Version:** 1.3  
**Last Updated:** 23 November 2026  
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

### ADR-023: Canonical Game Registry & Production Match Database Foreign Keys

- **Category:** Database Architecture & Data Integrity
- **Decision:** All official games are catalogued in `KNOWN_GAMES` (`packages/shared/src/db/matches.ts`) mapping stable canonical UUIDs to game slugs (`xo`, `ludo`, `chess`, `connect-four`, `rps`, `trivia`). On application startup, `ensureCanonicalGames()` guarantees these records exist in PostgreSQL. In production, `PostgresMatchRepository` is mandated (`PRODUCTION_DATABASE_REQUIRED`); passing zero-UUID placeholders (`00000000-0000-0000-0000-000000000000`) is strictly prohibited. Every match creation explicitly references an active database room foreign key.
- **Rationale:** Satisfies PostgreSQL foreign key constraints (`fk_matches_game_id`, `fk_matches_room_id`), prevents runtime database insertion errors, and ensures relational integrity for history and analytics.
- **Specification Reference:** Spec v1.4 §11.1

---

### ADR-024: Server-Authoritative Ready-Check Match Activation (`matchmaking:match_ready`)

- **Category:** Multiplayer Lifecycle & Gateway Architecture
- **Decision:** Upon mutual confirmation of all matched players in `matchmaking:ready_confirm`, the server creates a persistent database room via `roomRepo.createRoom()`, boots the match in `MultiGameMatchCoordinator`, and emits `matchmaking:match_ready` containing the authoritative `matchId`, `gameSlug`, `initialState`, and `players` list directly to each participant's private channel (`user:${p.userId}`). The frontend Mini App transitions to `ActiveMatchView` exclusively upon receipt of `matchmaking:match_ready`. Client-generated temporary IDs (`match-${Date.now()}`) and premature transitions are completely eliminated.
- **Rationale:** Prevents race conditions where clients render unbacked match screens before backend initialization, guarantees that every active match is bound to a valid database entity, and preserves clean lifecycle state transitions.
- **Specification Reference:** Spec v1.4 §10.6A, §12.2

---

### ADR-025: Authoritative Event Sourcing Metadata & Deterministic State Reconstruction

- **Category:** Game Engine & Durability Architecture
- **Decision:** In `MultiGameMatchCoordinator.handleAction()`, server entropy (`envelope.entropy`) and server timestamps (`envelope.serverTimestampMs`) are computed _prior_ to reducer execution. When logging actions via `matchRepo.recordEvent()`, the event payload encapsulates `{ action, expectedVersion, serverTimestampMs, entropy }`. When restoring matches via `restoreMatch(matchId)`, the coordinator replays historical events using the persisted entropy and timestamp, resolving the appropriate engine definition dynamically from `matchRecord.gameId` via `KNOWN_GAMES`.
- **Rationale:** Ensures 100% deterministic state reconstruction during recovery, eliminates state drift on recovery from re-generated random values, and guarantees that server crashes or node restarts leave match state completely recoverable.
- **Specification Reference:** Spec v1.4 §10.2, §11.1

---

### ADR-026: Authoritative Resync Validation, Participant Access Control & Private State Masking

- **Category:** Network Protocol & Information Security
- **Decision:** Client resync requests (`match:resync`) must strictly validate against `matchResyncSchema` (UUID format for `matchId`, optional integer `lastKnownVersion`). The server verifies that the requesting socket's authenticated user ID belongs to the match's roster; unauthorized sockets receive `UNAUTHORIZED_PARTICIPANT`. Prior to emitting `match:resync_state`, the match coordinator executes `engine.maskStateForPlayer(state, playerId)` so that hidden information (RPS choice secrets, active Trivia answers) is never revealed.
- **Rationale:** Prevents unauthorized eavesdropping on game states, eliminates information leaks of hidden gameplay knowledge across sockets, and prevents malformed payload attacks.
- **Specification Reference:** Spec v1.4 §10.6, §10.7, §12.2

---

### ADR-027: Mandatory Web Crypto Nonce Generation & Client Secret Protection for RPS

- **Category:** Application Security & Fair Play
- **Decision:** Client-side commitment nonces in `RPSGameView` are generated strictly using `globalThis.crypto.getRandomValues(new Uint8Array(24))` (48-character hex string). In environments lacking standard Web Crypto API, commitment generation fails closed with `INSECURE_CONTEXT_CRYPTO_REQUIRED`. Secret choices and nonces awaiting reveal are stored in browser `sessionStorage` scoped by match, player, and round (`moxy:rps:${matchId}:${playerId}:${currentRound}`), surviving accidental Mini App reloads without exposing plaintext secrets to other tabs or permanent storage.
- **Rationale:** Eliminates cryptographic vulnerabilities from predictable PRNGs (`Math.random()`), prevents choice front-running, and protects player moves during mobile network blips.
- **Specification Reference:** Spec v1.4 §10.7

---

### ADR-028: Complete 15x15 Interactive Ludo Grid & State Synchronization UX

- **Category:** Frontend UI/UX Architecture
- **Decision:** The Ludo frontend component (`LudoGameView`) provides a complete 15x15 grid layout with accurately mapped coordinates for all 52 track cells, 8 designated safe squares with shield indicators, 4 colored home stretches, and central triumph zone. Movable tokens are visually highlighted with pulse animations and support click-to-move directly on board cells and via quick-select mobile cards. In `ActiveMatchView`, a synchronization spinner is displayed until the authoritative server state arrives, and socket listener callbacks utilize stable refs to eliminate component re-subscription churn.
- **Rationale:** Delivers an authentic, high-quality Ethiopian Ludo experience compliant with regional rulesets, eliminates layout rendering discrepancies, and prevents UI flickering during WebSocket reconnects.
- **Specification Reference:** Spec v1.4 §7.2, §10.7

---

### ADR-029: Production Canonical Game Database Lifecycle Initialization & Fail-Closed Startup

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-23
- **Context:** Independent review identified that matches and rooms reference `games.id`. If canonical game records are not seeded prior to production room and match creation, foreign key constraints (`fk_matches_game_id`, `fk_rooms_game_id`) reject insertions. Furthermore, relying purely on manual or ad-hoc seeding poses a risk of silent startup in misconfigured environments.
- **Decision:**
  1. Canonical games are registered in code with deterministic UUIDs (`10000000-0000-0000-0000-000000000001` through `0006`) via `CANONICAL_GAMES_LIST` and `KNOWN_GAMES` in `@moxy-play/shared`.
  2. Drizzle migration `0005_canonical_games.sql` seeds all 6 games directly at the database migration tier with `ON CONFLICT (id) DO UPDATE`.
  3. `ensureCanonicalGames()` is executed during `runMigrations()` and explicitly during Fastify server bootstrap in `apps/api/src/server.ts`.
  4. In production (`NODE_ENV === 'production'`), failure to verify or seed canonical game records throws `DATABASE_INIT_FAILED` and halts server startup immediately (fail-closed).
- **Rationale:** Eliminates foreign key violations, guarantees relational integrity across all environments, and prevents half-initialized production API instances from accepting traffic.
- **Specification Reference:** Spec v1.4 §6.3, §10.7, §11.1

---

### ADR-030: Synchronous Server-Authoritative Match Persistence Before Activation

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-23
- **Context:** Review noted that match activation previously registered matches in-memory before database persistence completed, or attempted asynchronous fire-and-forget saving. In failure scenarios (e.g. database disconnect or foreign key rejection), the match remained in memory while unpersisted in PostgreSQL, leading to unrecoverable orphaned matches.
- **Decision:**
  1. `startMatch()` in both `MultiGameMatchCoordinator` and `XOMatchCoordinator` is strictly `async`.
  2. Input validation mandates valid, non-zero UUIDs for `matchId`, `roomId`, and `gameId`.
  3. The initial match record (`createMatch`) and initial snapshot (`saveSnapshot`) must be awaited and succeed against PostgreSQL before the match is registered in the in-memory active match registry (`this.matches.set(matchId, entry)`).
  4. Any database failure throws and aborts activation immediately.
  5. In `matchmaking:ready_confirm`, a persistence failure triggers structured logging, cancels the ready check with `INITIALIZATION_FAILED`, rejects actions with `INITIALIZATION_FAILED`, and prevents emission of `matchmaking:match_ready`.
- **Rationale:** Guarantees durability and zero orphaned matches. A match is never announced or activated to players unless it is fully persisted in PostgreSQL.
- **Specification Reference:** Spec v1.4 §10.6A, §11.1

---

### ADR-031: Atomic Initial Match & Snapshot Creation (`createMatchWithInitialSnapshot`)

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-25
- **Context:** Independent review of `MoxyPlay_Review(9).zip` noted that awaiting `createMatch()` and `saveSnapshot()` as separate queries could leave a partial `matches` row without an initial `match_snapshots` row if the second write failed.
- **Decision:**
  1. Added `createMatchWithInitialSnapshot(input, initialState)` to `IMatchRepository`, `PostgresMatchRepository`, and `InMemoryMatchRepository`.
  2. `PostgresMatchRepository.createMatchWithInitialSnapshot()` wraps both the `matches` insert and the `match_snapshots` (`stateVersion: 0`) insert in a single `this.db.transaction(...)` block, verifying both `.returning()` results before committing.
  3. Any failure in either write rolls back the entire PostgreSQL transaction.
  4. `MultiGameMatchCoordinator.startMatch()` and `XOMatchCoordinator.startMatch()` exclusively call `createMatchWithInitialSnapshot()` before registering the match in memory or allowing `matchmaking:match_ready` emission.
- **Rationale:** Guarantees all-or-nothing relational durability on match initialization and enables safe retries after transient failures.
- **Specification Reference:** Spec v1.4 §10.6A, §11.1

---

### ADR-032: Atomic Event Persistence, Conditional Version Advancement & Canonical Identity Consistency

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-25
- **Context:** `PostgresMatchRepository.recordEvent()` previously executed the `game_events` insert and the `matches.state_version` update as two separate statements, risking split-brain state on partial failure or concurrent stale actions. Additionally, matchmaking ready-check had a fallback-to-XO behavior for unknown game slugs.
- **Decision:**
  1. Refactored `PostgresMatchRepository.recordEvent()` to execute inside a single `this.db.transaction(...)` block: insert into `game_events`, perform a conditional update on `matches` (`WHERE id = matchId AND state_version = expectedVersion`), and require `updated.length === 1`, throwing `STALE_VERSION` (rolling back the event insert) otherwise.
  2. Preserved unique constraints `uq_match_sequence` and `uq_match_action` with clear error mapping (`DUPLICATE_ACTION` vs `STALE_STATE`).
  3. Added `resolveCanonicalGame(gameSlug)` in `@moxy-play/shared` and enforced canonical `gameSlug` ↔ `gameId` consistency in `MultiGameMatchCoordinator.startMatch()` and `XOMatchCoordinator.startMatch()`.
  4. Removed the fallback-to-XO behavior in `apps/api/src/socket/index.ts` so unsupported game slugs fail closed with `UNSUPPORTED_GAME` / `INITIALIZATION_FAILED`.
- **Rationale:** Enforces the invariant that an action is either durably accepted in full (event + version advancement) or not recorded at all, serializes concurrent writers at the database boundary, and prevents cross-game identity corruption.
- **Specification Reference:** Spec v1.4 §10.1, §10.2, §10.6A, §11.1

---

### ADR-033: Timeout Envelope Durability, Atomic Terminal Persistence & Failed Activation Compensation

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-26
- **Context:** Independent review of `MoxyPlay_Review(10).zip` identified that `applyTimeout()` persisted timeout events before reducer execution with incomplete payloads and a zero-UUID `actorUserId`, terminal status/snapshot writes occurred outside the event transaction, and failed `matchmaking:ready_confirm` activations could leave an unused room open.
- **Decision:**
  1. `applyTimeout()` constructs the complete `SYSTEM` `ActionEnvelope` (`actorUserId: null`, `serverTimestampMs`, `expectedVersion`, `entropy: []`), runs `engine.reduce()` before persistence, persists `{ action, expectedVersion, serverTimestampMs, entropy }`, and updates memory only after persistence succeeds.
  2. Added `IMatchRepository.recordTerminalEvent()` executing event insertion, conditional `matches` status/version/result update, and final `match_snapshots` insertion inside one PostgreSQL transaction for both player actions and timeout completions.
  3. In `matchmaking:ready_confirm`, failures after `roomRepo.createRoom()` trigger compensating `roomRepo.cancelRoom({ roomId, hostUserId })` inside a safe `try/catch` (limitation: non-transactional across repositories; worst-case fallback if `cancelRoom` fails is TTL expiry via `expires_at`).
- **Specification Reference:** Spec v1.4 §10.2, §10.4, §10.6A, §11.1

---

### ADR-034: Production BullMQ Match Timer Scheduling, Worker Timeout Execution & Strict Canonical Recovery

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-26
- **Context:** Final Stage 7 review noted that `apps/worker/src/index.ts` only logged timer jobs, `createTimerQueue()` had no production callers, and `MultiGameMatchCoordinator.restoreMatch()` still contained a fallback to `'xo'` when `gameEntry` was missing.
- **Decision:**
  1. Extracted `MultiGameMatchCoordinator` and `createMatchTimeoutHandler()` into `@moxy-play/game-engine` (`packages/game-engine/src/coordinator.ts`, re-exported by `apps/api/src/socket/multiGameCoordinator.ts`) so both `apps/api` and `apps/worker` execute the identical authoritative coordinator and `applyTimeout()` logic.
  2. Added `IMatchTimerScheduler` and `MATCH_EVENTS_CHANNEL` in `@moxy-play/shared`. Implemented `BullMQMatchTimerScheduler` in `apps/api/src/services/timerScheduler.ts` (wired in `apps/api/src/server.ts`) and `BullMQWorkerTimerScheduler` in `apps/worker/src/queues/timers.ts`.
  3. `MultiGameMatchCoordinator` schedules BullMQ timer jobs (`timer_${matchId}_${deadlineId}_${turnVersion}`) via `engine.getNextDeadline()` on `startMatch()`, `handleAction()`, and non-terminal `applyTimeout()`, cancelling superseded jobs when turns advance.
  4. `apps/worker/src/index.ts` executes `createMatchTimeoutHandler()` (`coordinator.applyTimeout()` -> `restoreMatch()` from PostgreSQL 16 -> `recordTerminalEvent()`/`recordEvent()`) and publishes `TIMEOUT_APPLIED` on `MATCH_EVENTS_CHANNEL` (`moxy:match:events`). `apps/api` subscribes to `MATCH_EVENTS_CHANNEL`, reloads the match from PostgreSQL, and broadcasts spectator-masked (`room:${matchId}`) and player-masked (`user:${p.id}`) Socket.IO updates.
  5. Removed the `'xo'` fallback from `restoreMatch()`; unknown or mismatched canonical `gameId`s log a diagnostic and return `null` without registering any in-memory match.
- **Specification Reference:** Spec v1.4 §10.2, §10.4, §11.1, §12.2

---

### ADR-035: Recoverable Deadline Scheduling, Bounded BullMQ Retry, Reconciliation & Policy Validation

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-26
- **Context:** Independent review of `MoxyPlay_Review(20261126-193757).zip` identified that `syncDeadlineTimer()` swallowed scheduling errors, BullMQ lacked an explicit retry/backoff policy, no reconciliation mechanism existed for unscheduled/exhausted deadlines, and `MatchTimeoutJobPayload.policy` needed explicit authoritative validation.
- **Decision:**
  1. **Recoverable Scheduling (`MultiGameMatchCoordinator`):**
     - `startMatch()` sets `throwOnScheduleFailure: true` — if initial BullMQ scheduling fails, the match is removed from memory and throws `TIMER_SCHEDULING_FAILED`, preventing `matchmaking:match_ready` emission.
     - `handleAction()` and non-terminal `applyTimeout()` set `throwOnScheduleFailure: false` — committed PostgreSQL actions are preserved (never retried/duplicated by clients), while `entry.deadlineScheduled = false` and `timerScheduleError` are surfaced for operational monitoring and reconciliation.
  2. **Bounded Retry & Permanent Failure Distinction:**
     - `BullMQMatchTimerScheduler`, `createTimerQueue()`, and `BullMQWorkerTimerScheduler` configure `attempts: 5`, `backoff: { type: 'exponential', delay: 1000 }`, `removeOnComplete: true`, `removeOnFail: false`.
     - Invalid Zod payloads, unsupported canonical game IDs (`UNSUPPORTED_GAME` / `GAME_IDENTITY_MISMATCH`), and `POLICY_MISMATCH` throw `UnrecoverableError` (no retries). Stale/superseded timeouts (`TIMEOUT_SUPERSEDED`) acknowledge cleanly. Transient PostgreSQL/Redis errors rethrow for exponential retry; exhausted jobs remain diagnosable in BullMQ's failed set.
  3. **Deadline Reconciliation (`reconcileMissingDeadlines`):**
     - Reads `IN_PROGRESS` matches via `IMatchRepository.listActiveMatches()`, reconstructs exact authoritative state from PostgreSQL (`match_snapshots` + `game_events`, which retain `deadlineAtMs` without needing a schema change), checks `IMatchTimerScheduler.hasTimer()`, and schedules missing jobs without duplicating existing ones or touching completed/unsupported matches. Executed on worker startup and available on demand.
  4. **Authoritative Policy Validation:**
     - `MatchTimeoutJobPayload.policy` (`AUTO_PASS`, `FORFEIT`, `RESOLVE_DEFAULT`, `END_MATCH`) is validated against `engine.getNextDeadline(currentState).policy` in `applyTimeout()` before reducing; contradicting policies are rejected with `POLICY_MISMATCH` (`PermanentTimeoutError`).
- **Specification Reference:** Spec v1.4 §10.2, §10.4, §11.1

---

### ADR-036: Failed-Activation Lifecycle Isolation, Periodic Deadline Reconciliation & Permanent Reducer Classification

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-27
- **Context:** Independent review of `MoxyPlay_Review(20261126-205127).zip` identified three remaining lifecycle and reliability gaps: (1) failed initial `startMatch()` activations persisted an `IN_PROGRESS` row in PostgreSQL before throwing on Redis scheduling failure, allowing `reconcileMissingDeadlines()` to treat them as active matches; (2) `reconcileMissingDeadlines()` ran only once at worker startup; and (3) deterministic `REDUCER_ERROR` failures in `applyTimeout()` were retried instead of being isolated as permanent.
- **Decision:**
  1. **Explicit `FAILED_ACTIVATION` Lifecycle State (`0006_match_failed_activation_status.sql`):**
     - Added `'FAILED_ACTIVATION'` to `matches.status` and `chk_matches_status`.
     - `MultiGameMatchCoordinator.startMatch()` calls `matchRepo.markActivationFailed(matchId, errMsg)` on initial `TIMER_SCHEDULING_FAILED`, atomically transitioning the match to `FAILED_ACTIVATION` and cancelling its associated room in one PostgreSQL transaction.
     - Temporary PG outages during `markActivationFailed()` are queued in `pendingActivationCleanups` and retried via `retryPendingActivationCleanups()`, alongside `cleanupOrphanedFailedActivations()` (reconciling orphaned `state_version = 0` `IN_PROGRESS` matches on `CANCELLED`/`EXPIRED` rooms).
     - `restoreMatch()` enforces `matchRecord.status` onto replayed state, `reconcileMissingDeadlines()` ignores `FAILED_ACTIVATION` matches, and `applyTimeout()` rejects timeouts on `FAILED_ACTIVATION` with `permanent: true` (`MATCH_FAILED_ACTIVATION`).
  2. **Periodic Deadline Reconciliation (`PeriodicDeadlineReconciler` in `apps/worker`):**
     - Added `PeriodicDeadlineReconciler` configured via `RECONCILE_INTERVAL_MS` (default `30_000` ms) with an in-flight non-overlap guard, structured result logging, resilience across temporary PostgreSQL/Redis outages without restarting the worker, and clean `await reconciler.stop()` shutdown.
  3. **Permanent Reducer Classification:**
     - `MultiGameMatchCoordinator.applyTimeout()` returns `permanent: true` for `REDUCER_ERROR` so `createMatchTimeoutHandler` throws `PermanentTimeoutError` -> BullMQ `UnrecoverableError` on attempt 1.
- **Specification Reference:** Spec v1.4 §10.2, §10.4, §10.6A, §11.1

---

### ADR-037: Consolidated Stage 7 Multi-Process State, Scalable Cleanup, Failed-Job Dispute, Incremental Reconciliation & Auth/Room/Redis Hardening

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-27
- **Context:** Consolidated independent Stage 7 review identified multi-process worker cache staleness (`applyTimeout`), `IN (...)` bind-parameter scaling limits in `cleanupOrphanedFailedActivations`, blocked deterministic BullMQ `jobId`s on failed jobs, full-history event replay during reconciliation, missing session refresh/revocation (`P0-2`), unenforced private-room passwords/authorization (`P0-3`), stale-cache `match:resync` (`P0-4`), non-atomic Redis ready-check mutations (`P0-5`), Trivia/Chess P1 defects, and CI live-service parity gaps.
- **Decision:**
  1. `MultiGameMatchCoordinator.applyTimeout()` checks `matchRepo.getMatch(matchId)` and reloads via `reloadMatchFromRepository()` whenever cached state is missing or behind DB, without wiping healthy cache entries.
  2. `PostgresMatchRepository.cleanupOrphanedFailedActivations()` uses a single set-based SQL `EXISTS` predicate (validated across 70,000+ cancelled/expired rooms).
  3. `IMatchTimerScheduler` exposes `getTimerJobState()` / `getFailedTimerInfo()`; `scheduleTimer()` rejects `FAILED_TIMER_JOB_EXISTS` rather than silently succeeding; `reconcileMissingDeadlines()` transitions permanently failed timeout jobs to `DISPUTED` via `markMatchDisputed()` and emits `MATCH_DISPUTED` player notifications.
  4. `reconcileMissingDeadlines()` uses `getEvents(matchId, afterSequence)`, cursor-paginated `listActiveMatches()`, lightweight `getTimerJobState` fast-path checks, and configurable `batchSize` / `budgetMs`.
  5. Added migration `0007_private_rooms_and_auth_sessions.sql` (`auth_sessions` rotating SHA-256 refresh tokens with replay-family revocation + `rooms.password_hash` salted `scrypt`), private-room authorization on REST & Socket.IO, authoritative `match:resync` reload, and atomic Redis Lua scripts in `RedisMatchmakingService`.
  6. Fixed Trivia seeded question selection, $O(1)$ Chess threefold repetition (`positionCounts`), terminal match cache eviction, and `.github/workflows/ci.yml` live PG16/Redis 7 parity.
- **Specification Reference:** Spec v1.4 §6.5, §9.2, §10.2, §10.4, §10.6A, §10.7, §11.1, §12.2

---

### ADR-038: Private Room Locator Auth, End-to-End Session Grace/Cap/Purge & Resync Hardening

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-28
- **Context:** Stage 7 closure review identified that caller-asserted `authorizedByInviteOrCode` could bypass private room checks, DTOs needed strict hash omission (`roomCodeHash`, `inviteTokenHash`), refresh token rotation needed a lost-response grace window + per-user family cap + expired-session purge, sockets needed in-band JWT refresh, and `match:resync` needed outer error handling and flood protection.
- **Decision:**
  1. Removed `authorizedByInviteOrCode` from `IRoomRepository.joinRoom()`; `PostgresRoomRepository` and `InMemoryRoomRepository` verify `roomId` + `roomCode`/`inviteToken` + `scrypt` password inside the `FOR UPDATE` join transaction using `constantTimeHexEqual`, returning `SafeRoomDto` without secret hashes.
  2. Added Redis-backed fixed-window rate limiters (`apps/api/src/utils/rateLimiter.ts`) on `POST /rooms/join`, socket `room:join`, `POST /auth/refresh`, `POST /auth/logout`, and `match:resync` (`5/10s` per socket + 30s unknown-ID cache), and restricted active-match channel joins to authorized participants.
  3. Added migration `0008_auth_sessions_grace_and_index_cleanup.sql`, 30s lost-response grace window (only while successor is unused), 5-family active cap per user, hourly worker purge (>7 days), socket `session:expiring` + `auth:refresh`, and client `sessionManager.ts` + 3-state `ReconnectBanner`.
- **Specification Reference:** Spec v1.4 §6.5, §9.2, §10.2

---

### ADR-039: Transient vs Permanent Timer Failure Policy, Dispute Auto-Close & Complete Cache Eviction

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-28
- **Context:** Reconciling any failed BullMQ timer job directly to `DISPUTED` risked disputing healthy matches during transient PostgreSQL/Redis outages, `DISPUTED` matches lacked an automatic cleanup window, and completed match entries needed guaranteed eviction.
- **Decision:**
  1. Permanent failures (`PermanentTimeoutError`, invalid job payloads) throw BullMQ `UnrecoverableError` prefixed with `PERMANENT:`. Transient failures are requeued by `PeriodicDeadlineReconciler` via `requeueFailedTimer()` for up to `5` generations (`TIMER_REQUEUE_BASE_DELAY_MS`, default `5000ms * generation` capped at `30s`) before transitioning to `DISPUTED`.
  2. `autoCloseStaleDisputedMatches(15 * 60 * 1000)` transitions `DISPUTED` matches older than 15 minutes to `ABANDONED` (`reason: 'AUTO_CLOSED_DISPUTE'`) and closes their rooms (`COMPLETED`); `ActiveMatchView.tsx` renders a `Match Paused for Review` screen on `MATCH_DISPUTED`.
  3. `MultiGameMatchCoordinator.finalizeMatch(matchId)` schedules a `5`-minute `unref()`ed eviction timer from all terminal paths, bounds `restoreFailureCodes` and `pendingActivationCleanups` (`maxTrackedFailures = 500`), exposes `cacheStats()`, and removes the legacy `xoCoordinator` fallback from `socket/index.ts`.
- **Specification Reference:** Spec v1.4 §10.4, §10.6A, §11.1

---

### ADR-040: CI Parity, Trivia Content Gate, User-Copy Linter & Single-Node Redis Boundaries

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-11-28
- **Context:** Stage 7 closure required zero silent skips in CI integration suites, a large reviewed-gated trivia bank, removal of placeholder/stage user copy, unified deadline ID generation, and explicit operational boundary documentation.
- **Decision:**
  1. Exported `requireIntegration(ctx, dependencyName, available)` from `@moxy-play/shared` across all integration suites (throwing when `FAIL_ON_SKIPPED_INTEGRATION=1` or `CI=true`), honored `process.env.REDIS_URL` in `vitest.config.ts`, made `pnpm typecheck` build workspace libraries first, and added `pnpm audit --prod --audit-level=high` + Vitest JSON artifact upload in `.github/workflows/ci.yml`.
  2. Moved trivia questions to `packages/game-engine/src/trivia/questions.ts` (152 validated EN/AM questions, `reviewed: false` blocked outside `development`/`test`, `docs/TRIVIA_REVIEW_CHECKLIST.md`, seeded option-order shuffle).
  3. Updated `/start`, `/games`, onboarding legal notice (`TERMS_URL`/`PRIVACY_URL`, `docs/LEGAL_COPY_NEEDED.md`), removed `(Stage 7)` UI banner, added `scripts/lint-user-strings.mjs` to `pnpm lint`, and unified all 6 engines + reconciler on `buildDeadlineId()`.
  4. **Operational Boundaries (Single-Node Redis & Ready-Check Timers):** `RedisMatchmakingService` Lua `EVAL` scripts operate across `mm:queue:*` and `mm:session:*` keys and therefore require a single-node Redis / non-clustered Redis topology (Redis Cluster multi-key hash-slot routing is out of scope until Stage 8). Ready-check `setTimeout` callbacks run in-process on the API node alongside the BullMQ ready-check worker; horizontal multi-node API scaling requires `@socket.io/redis-adapter` in Stage 8.
- **Specification Reference:** Spec v1.4 §9.1, §10.2, §12.1, §12.2

---

### ADR-041: Stage 7 Adaptive Final Correctness & Security Remediation

- **Status:** ACCEPTED & IMPLEMENTED
- **Date:** 2026-12-03
- **Context:** Final Stage 7 source inspection identified missing participant authorization in `declineReady`, non-authoritative ready-check deadlines in Redis Lua scripts, non-atomic `joinQueue` matching, an unapproved 15-minute `DISPUTED -> ABANDONED` auto-close contradicting Spec v1.4, and deferred 30-day `DELETION_PENDING` PII scrubbing.
- **Decision:**
  1. **Redis Ready-Check Authorization, Deadlines & Atomicity:** Updated `RedisMatchmakingService` (`apps/api/src/services/redisMatchmaking.ts`), `InMemoryMatchmakingService` (`apps/api/src/services/matchmaking.ts`), and `matchmaking:ready_decline` (`apps/api/src/socket/index.ts`) so `declineReady` verifies participant membership before any state mutation (`NOT_PARTICIPANT`), `joinQueue` executes in a single atomic Lua script (`joinAndMatchScript`), and `confirmReady`/`declineReady`/`resolveExpiredCheck` enforce Redis server `TIME` deadlines (with `mm:deadlines` ZSET and `recoverExpiredReadyChecks()` preserving original deadlines).
  2. **Preservation of `DISPUTED` Matches:** Removed `autoCloseStaleDisputedMatches` from `IMatchRepository`, `PostgresMatchRepository`, `InMemoryMatchRepository`, and `PeriodicDeadlineReconciler`. Per Spec v1.4 §184, §344, §829, and §1275, the 15-minute cleanup window applies only to stuck rooms, while `DISPUTED` matches remain preserved in dispute review until explicitly resolved.
  3. **30-Day `DELETION_PENDING` PII Scrub:** Added `purgeExpiredDeletionPendingUsers(now)` in `packages/shared/src/db/players.ts` (wired into `apps/worker/src/index.ts` hourly maintenance) to scrub personal fields (`status = 'DELETED'`, `display_name = 'Deleted User'`, `telegram_username = NULL`, `avatar_url = NULL`, unique negative `telegram_user_id`), delete `auth_sessions` and `user_consents`, and preserve `users.id` alongside `matches`, `game_events`, and `ledger` audit records.
- **Specification Reference:** Spec v1.4 §314, §829, §946, §1275, §1278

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
