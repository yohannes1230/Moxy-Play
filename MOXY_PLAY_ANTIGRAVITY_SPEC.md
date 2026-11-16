# MOXY PLAY
## Product, Technical Architecture & Antigravity Master Build Specification

**Document Version:** 1.4  
**Status:** Authoritative Master Specification  
**Consolidation Date:** 14 November 2026  
**Baseline Documents Reconciled:**  
- `MOXY_PLAY_ANTIGRAVITY_SPEC_v1.2.md` (Comprehensive Technical Baseline, 13 Nov 2026)  
- `MOXY_PLAY_v1.3_FINAL_VERIFICATION_PATCH.md` (Technical Amendments & Verification Safeguards, 13 Nov 2026)  
- `MOXY_PLAY_ANTIGRAVITY_MASTER_PROMPT_v1.4.md` (Operational Master Prompt & Identity Lock, 14 Nov 2026)  

**Official Project Identity:**  
- **Product Name:** Moxy Play  
- **Display Name:** Moxy Play  
- **Tagline:** Play. Challenge. Win.  
- **Telegram Username:** `@MOXYPLAYBot`  
- **Telegram URL:** `https://t.me/MOXYPLAYBot`  
- **Official GitHub Repository:** `https://github.com/yohannes1230/Moxy-Play`  
- **Primary Market:** Ethiopia (English launch, Amharic localization-ready architecture)  
- **Primary Platform:** Telegram Bot (`@MOXYPLAYBot`) + Telegram Mini App  
- **Business Model Direction:** Free-to-play launch. Future real-money peer-to-peer match model strictly disabled pending written legal, regulator (Ethiopian Lottery Service), and Telebirr merchant approvals.  

**Approved Telegram Profile Description:**  
> Play Ludo, Chess, XO & more with friends right inside Telegram. Free multiplayer games — one tap away! 🎮

---

# 0. Executive Decision and Non-Negotiable Launch Conditions

Moxy Play is a mobile-first social multiplayer gaming platform built natively for Telegram. The platform provides quick, accessible, and fair multiplayer board, card, strategy, and party games to players in Ethiopia and beyond. Telegram serves as the discovery, identity, viral invitation, notification, and community layer, while a high-performance Telegram Mini App provides the rich graphical game lobby, interactive board interfaces, and real-time multiplayer gameplay.

The backend is engineered as a server-authoritative modular monolith in TypeScript, owning identity, rooms, game state transitions, matchmaking, ranking, dispute logging, and administrative controls.

### Critical Legal & Product Launch Invariants
1. **100% Free-to-Play Public Launch:** All games, matchmaking queues, private rooms, community leaderboards, and public tournaments in the MVP launch strictly free-to-play. No user deposits, paid stakes, cash prize pools, cash-outs, or transferable cash-equivalent balances are active.
2. **Approval-Gated Future Model:** The owner has designed an optional future peer-to-peer real-money model in which players deposit ETB, stake agreed amounts in eligible matches, the winner receives the entire combined stake pool, Moxy Play charges a separate match service commission, and a disclosed fixed withdrawal fee is applied. **This is a product specification for future evaluation, NOT authorization to launch.**
   - Paid Ludo is particularly sensitive because dice introduce chance; pooled player stakes and cash payouts may fall under gambling, lottery, betting, payment custody, or regulated banking activities.
   - The exact regulatory classification must be determined in writing by qualified Ethiopian legal counsel and the relevant national authorities (including the Ethiopian Lottery Service).
   - The exact use case and merchant category must be formally accepted in writing by Ethio telecom (Telebirr) before implementation can be activated. A standard payment merchant account is not authorization to operate escrow, staking, or cash prize pools.
3. **Disabled Payment Abstraction:** The codebase contains a strictly disabled payment provider abstraction and sandbox simulation harness for architectural readiness. No real customer funds will be accepted, held, staked, or paid out until every legal, regulatory, and provider gate in Section 5 is documented in writing and confirmed by the owner.
4. **No Financial Claims:** All promotional copy, bot onboarding text, and UI messaging must strictly celebrate gaming, skill, and friendly competition. No claims regarding "earning money", "cash prizes", or "investment" may appear.
5. **Clean Project Identity:** The active product is Moxy Play (`@MOXYPLAYBot`). The previous SmartPilot bot (`@smartilot_bot`), preliminary proposed username `@moxyplay_bot`, and old AI writing repository are legacy history only and have been purged from active configurations.

---

# 1. Existing Assets, Repository Assessment, and Clean Initialization

### 1.1 Dedicated Telegram Bot Identity
* **Official Bot Username:** `@MOXYPLAYBot`
* **Bot Profile Name:** Moxy Play
* **Direct Bot URL:** `https://t.me/MOXYPLAYBot`
* **Historical Context:** The project originally referenced a legacy bot (`@smartilot_bot`) and a preliminary handle (`@moxyplay_bot`). The owner has provisioned a clean, dedicated Telegram bot under `@MOXYPLAYBot`. The old bot token and SmartPilot AI writing workflows are completely decommissioned and must never be linked or reused.

### 1.2 Official GitHub Repository
* **Repository URL:** `https://github.com/yohannes1230/Moxy-Play`
* **Default Branch:** `main`
* **Initial Commit:** `0b4f5ed Initial commit` (containing `.gitattributes` and `.gitignore`).
* **Clean Monorepo Foundation:** The repository represents a clean greenfield project. No legacy AI writing code or unvetted scripts are present. All development proceeds strictly under the planned pnpm monorepo structure.

### 1.3 Clean Workspace Architecture
The project is organized in the official Git repository directory (`Moxy-Play`). The root directory hosts the monorepo configuration, environment templates, and documentation:
- Sensitive credentials reside in an uncommitted, Git-ignored `.env` file at the root.
- A placeholder template `.env.example` documents required keys without leaking values.
- Development occurs in controlled, reviewable phases. No application code is generated without prior specification and audit approval.

---

# 2. Product Vision and Positioning

### 2.1 Vision
To establish Moxy Play as the most engaging, responsive, and visually polished social gaming arena inside Telegram for Ethiopian youth and international players, allowing friends to challenge each other in seconds without app installs or friction.

### 2.2 Positioning
> “Your friends are one tap away from a game.”

Moxy Play is designed to feel:
- **Social & Frictionless:** Zero registration forms; instant entry via Telegram authentication; frictionless room sharing.
- **Fast & Lightweight:** Tailored for mid-range Android smartphones and fluctuating 3G/4G networks common in regional Ethiopia.
- **Original & Distinctive:** A modern "night arcade" aesthetic with rich purple/blue gradients and subtle Ethiopian design accents, using 100% original graphics and assets.
- **Fair & Trustworthy:** 100% server-authoritative game validation, cryptographic server-side dice generation, seamless reconnection, and dispute-proof event history.

### 2.3 Core Value Propositions
1. **Instant Play:** Launch directly from a chat link or bot menu button in under 3 seconds.
2. **Play with Friends:** Instant private rooms with Telegram native share sheets, short room codes, or direct deep links.
3. **Diverse Game Choice:** Board (Ludo, Checkers), Strategy (Chess, Connect Four), Quick Duels (XO, Rock Paper Scissors), and Party/Group games (Quick Trivia).
4. **Rock-Solid Fair Play:** Server validates every legal move, turn timer, and win condition; clients cannot forge moves, scores, or dice results.
5. **Community Engagement:** Daily challenges, competitive leaderboards, non-cash tournaments, and achievement badges.

### 2.4 Product Principles
- **Thumb-Friendly Ergonomics:** Minimum 44×44 px touch targets (48×48 px for board cells). Core actions reachable in single-hand mobile use.
- **Cognitive Clarity:** A user must comprehend their current turn, time remaining, and legal actions in under 3 seconds.
- **Zero Privacy Abuse:** No address-book harvesting, no unsolicited promotional broadcast spam, and no public exposure of user phone numbers.
- **Resilient Connectivity:** Disconnections do not abort matches; players can seamlessly reconnect to an ongoing match within a configurable grace period.
- **Accessibility & Performance:** High contrast ratios, reduced-motion preferences, dark-mode default, and smooth operation on 320 px wide viewports.

---

# 3. Game Market Research and Recommended Catalogue

### 3.1 Market Evaluation and Strategy
Global and regional market signals (2025–2026 data from YPulse, Adjust, and Telegram app directories) demonstrate massive engagement around short-session, turn-based PvP and casual board games. Turn-based and discrete-step games are ideal for mobile Telegram Mini Apps because they require minimal network bandwidth, tolerate latency spikes, and permit robust server-authoritative validation without heavy physics engines.

### 3.2 Game Selection Scorecard
Every candidate game is evaluated across 10 explicit criteria:
1. Familiarity and explainability in the target market.
2. Multiplayer quality (optimized for 2 to 4 players).
3. Average session length (ideal: 1 to 15 minutes).
4. Ease of implementing robust server-authoritative rules.
5. Low bandwidth and low mobile device processing requirements.
6. Replayability and viral social invitation potential.
7. Cultural and localization resonance (English and Amharic).
8. Intellectual property safety (100% original assets, zero copyright risk).
9. Abuse and moderation risk profile.
10. Low latency sensitivity over mobile networks.

### 3.3 Complete Game Catalogue

#### Tier 1 — MVP Launch Catalogue (6 Games)
| Game | Players | Avg Session | Classification | MVP Implementation Focus |
|---|---:|---:|---|---|
| **XO (Tic-Tac-Toe)** | 2 | 1–2 min | Turn-based / Grid | **First Playable Milestone.** 3×3 grid, turn alternations, line checks, fast rematches. |
| **Ludo** | 2–4 | 10–20 min | Board / Dice Race | Data-driven board map, `standard-et-v1` ruleset (8 safe squares, exact finish, 6-bonus, triple-6 forfeit), and `quick-2p-v1`. |
| **Chess** | 2 | 5–20 min | Turn-based / Strategy | Server-side validation via `chess.js`, authoritative chess clocks, FIDE rules, draw detection. |
| **Rock Paper Scissors** | 2 | <1 min | Simultaneous Choice | Dual-blind choice submission, simultaneous reveal, streak counter, instant rematch. |
| **Connect Four** | 2 | 3–6 min | Turn-based / Grid | 7×6 vertical grid, server gravity physics, 4-in-a-row diagonal/orthogonal win check. |
| **Quick Trivia** | 2–8 | 2–5 min | Group / Speed Quiz | Original verified question bank, server-driven synchronized question timer, secret answer isolation. |

#### Tier 2 — Post-MVP Games (Scheduled for Follow-Up Releases)
- **Checkers / Draughts (2 players):** English and International 10×10 variants.
- **Sea Battle / Battleship (2 players):** Hidden grid placement, blind fire, secret coordinate isolation.
- **Word Duel (2 players):** English vocabulary duel, moving to Amharic Fidel word matching.
- **Crazy Eights / Uno-Style Card Game (2–4 players):** Turn-based matching, action cards.
- **Dominoes (2–4 players):** Regional block and draw domino rules.
- **Memory Match (2–4 players):** Shared deck state and turn logic.
- **Drawing & Guessing (3–8 players):** High social energy with moderation controls.

#### Tier 3 — Experimental / Community-Requested
- Mini golf, reaction-time duel, daily puzzle duel, Sudoku speed race, team trivia, free tournament brackets.

#### Explicitly Prohibited in All Phases
- Real-money casino games: slots, roulette, crash games, blackjack, coin flips, or lotteries.
- Unmoderated user-generated scripting or unvetted external game embeds.
- Games requiring copyright-infringing characters, brand assets, or proprietary maps.

### 3.4 First Playable Milestone: Two-Player Server-Authoritative XO
Development begins with the implementation of **XO / Tic-Tac-Toe** to validate the complete end-to-end stack:
1. Room creation and invitation flow.
2. Two-player matchmaking and ready-check confirmation.
3. Socket.IO connection authentication and state synchronization.
4. Pure deterministic game reducer execution on Fastify.
5. Redis hot-state caching and BullMQ turn timers.
6. Match event persistence to PostgreSQL.
7. Seamless disconnect recovery and rematch initialization.

### 3.5 Local Demand Validation
Before expanding beyond the MVP catalogue, track 10 core engagement telemetry metrics:
1. Game card impressions.
2. "Play" CTA clicks.
3. Room creation rate.
4. Invite acceptance rate.
5. Match completion rate.
6. Rematch rate.
7. Day-1 and Day-7 player retention.
8. Average time to first match.
9. Crash and reconnect frequency.
10. User-reported latency and mobile network drops.

---

# 4. Business Model and Ethical Product Architecture

### 4.1 Launch Model (MVP): 100% Free-to-Play
- **Universal Free Access:** Zero cost to open the Mini App, browse games, create private rooms, join random matchmaking, participate in tournaments, or view leaderboards.
- **Zero Stake/Deposit Gate:** No deposit requirement, no mandatory wallet creation, and no commercial barriers to social play.
- **Future Cosmetic Exploration:** Non-pay-to-win avatar cosmetics, custom board themes, and victory animations may be evaluated post-launch subject to platform policies.

#### Owner-Selected Future Model (Approval-Gated; Strictly Disabled):
- Players may choose an eligible paid match and agree to a clearly displayed stake amount, subject to game-specific legal approval.
- The system reserves each participant's stake before a match starts. A match cannot begin unless every participant's funds and any separately disclosed service fee are verified and reserved.
- On a validly completed match, the winner is entitled to the entire combined stake pool. The platform's match service commission is a separate charge and must NOT be deducted from the winner's combined-stake prize. The final fee payer, rate, and collection timing remain configurable business decisions and must be shown before confirmation.
- The winner's prize is credited only after the server-authoritative result is final and dispute/void rules are applied.
- Withdrawals may be requested for the user's full available withdrawable balance. A fixed or configurable withdrawal fee is displayed before confirmation. Never apply a hidden fee.
- If a user withdraws their full balance, they can continue using free games. To enter a future paid match, the account must have at least that game's minimum stake plus service fee.
- No user may spend or withdraw reserved funds. Cancelled, abandoned, disputed, or void matches must follow published rules and produce auditable ledger entries.
- Public tournaments involving entry fees or cash prizes remain disabled until the format receives written approval. Free tournaments can launch immediately.

### 4.2 Ethical Onboarding & Player Protection
Use a transparent 7-step sequence:
1. Welcome screen explaining the platform in one short paragraph.
2. Preview carousel of games and player counts.
3. Explicit statement that games are free during launch.
4. Terms and Privacy Notice acceptance.
5. Optional phone verification for account recovery.
6. Immediate access to free games.
7. Future paid upgrades presented with clear price, benefits, and refund terms.

#### Explicit "Never" Protections:
- Never hide prices or conditions.
- Never pretend a deposit is a prize or guaranteed earning opportunity.
- Never block a user from withdrawing money legally due.
- Never use fake social proof, fake "players online" counters, or fabricated winner notices.
- Never send unsolicited invitations to a user's contacts or harvest address books.
- Never create manipulative "near-miss" or loss-chasing mechanics.

### 4.3 Referral System
- **Attribution Channels:**
  - Bot start link: `https://t.me/MOXYPLAYBot?start=ref_<signed_code>`
  - Mini App direct link: `https://t.me/MOXYPLAYBot/arena?startapp=ref_<opaque_code>`
  - Native Telegram share sheet with prewritten invitation copy.
- **Rewards:** Aesthetic badges, profile XP, and leaderboard recognition. No cash incentives, deposit commissions, or wagering kickbacks.
- **Abuse Mitigation:** Rate limiting on referral generation, device fingerprint sanity checks, and IP clustering detection to prevent referral farming.

---

# 5. Legal, Regulatory, Payment, and Privacy Gates (Ethiopia)

> [!CRITICAL]
> All real-money wagering, stakes, cash prize pools, and withdrawal mechanisms are strictly **DISABLED** in the MVP codebase. The presence of payment abstractions does not authorize commercial deployment.

### 5.1 Legal & Regulatory Prerequisites
Before any real-money feature (including player-funded stakes or cash prizes) can be enabled, the business must satisfy 9 mandatory prerequisites:
1. **Written Legal Opinion:** Formal assessment from qualified Ethiopian legal counsel detailing the regulatory classification of peer-to-peer skill staking vs. chance-based wagering (specifically addressing Ludo dice randomness vs. Chess skill).
2. **Regulator Clarification:** Written authorization or formal license from the **Ethiopian Lottery Service (ELS)** or relevant national authority.
3. **Telebirr Approval:** Explicit merchant category approval from Ethio telecom for peer-to-peer gaming transactions. Ordinary e-commerce merchant contracts do not constitute permission to operate escrow or prize payouts.
4. **Consumer Disclosures:** Approved consumer disclosures, age controls (18+), dispute resolution policies, and complaint procedures.
5. **Compliance Documentation:** Document all signed approvals in `docs/compliance/` and block release until all approvals are present.
6. **Operating Authority:** Explicit written confirmation that the operator may accept deposits, hold/reserve player funds, facilitate peer-to-peer stakes, pool stakes, charge a separate match commission, pay cash prizes, and charge withdrawal fees.
7. **Game-by-Game Classification:** Written decision on whether Ludo/dice, chess/skill, random matchmaking, and tournaments are treated differently. Approval for one game does not approve another.
8. **Fund Custody & Safeguarding:** Confirmation of who legally holds customer funds, segregation requirements, settlement timing, KYC/AML duties, payout limits, tax withholding, and dispute resolution.
9. **Financial Limits:** Written confirmation of minimum/maximum deposit, stake, payout, and withdrawal amounts, plus exact withdrawal fees.

### 5.2 Telebirr Payment Architecture (Approval-Gated Specification)
When legally authorized, Telebirr integration must follow 12 strict implementation rules:
1. The backend creates a unique payment order via Telebirr's developer API.
2. The frontend redirects/opens the official payment flow using `openLink()`.
3. The user enters credentials exclusively inside Telebirr's official interface.
4. The backend verifies the transaction using the official verification mechanism.
5. A browser "success" screen is never sufficient proof of payment.
6. Verify callback signature/authenticity, amount, currency, merchant, order ID, and final status.
7. Make payment processing strictly idempotent.
8. Store provider transaction ID and sanitized request/response metadata.
9. Never store PIN, OTP, password, or full payment credentials.
10. Provide clear pending, success, failed, cancelled, expired, and refund states.
11. Reconcile provider settlement reports daily against internal payment records.
12. Never scrape SMS notifications or rely on screenshots as payment confirmation.

### 5.3 Phone Number Verification and Ethiopian Normalization
Phone verification is **optional** for free play and used primarily for account recovery and advanced anti-abuse.

#### Multi-Carrier Ethiopian Mobile Normalization Rules:
The system must normalize and validate mobile numbers across both active Ethiopian telecom operators:
- **Ethio telecom:** Numbers starting with `+2519...` or local `09...`.
- **Safaricom Ethiopia:** Numbers starting with `+2517...` or local `07...`.

#### Implementation Requirements:
1. **Canonical E.164 Storage:** Accept user inputs such as `0911234567` or `0712345678` and normalize to `+251911234567` and `+251712345678`.
2. **Numbering Plan Validation:** Validate syntax against a maintained metadata source rather than a fragile static regex. Separate syntax validation from carrier deliverability.
3. **Privacy & Security:**
   - Store normalized numbers encrypted at rest (`phone_e164_encrypted`) alongside an HMAC lookup hash (`phone_hash`).
   - Phone numbers must never be displayed publicly, exposed in match rooms, shared with opponents, or emitted in client logs.
4. **Anti-Enumeration:** The API must not reveal whether a phone number is already registered during verification attempts. Strict rate limits apply to OTP requests.
5. **Configurable Range Allowlist:** Maintain an external configuration allowlist of supported country and mobile prefixes so future regulatory or carrier changes do not require code refactoring.

### 5.4 Age Restrictions and Responsible Play
- Minimum account age set to 18 for initial release.
- Self-regulation session reminders and optional break controls.
- Published support and complaint channel.

### 5.5 Privacy Notice and Data Protection
- Published privacy notice detailing Telegram data, optional contact data, gameplay history, and retention schedules.
- Minimum data collection principle; TLS 1.3 in transit and encryption at rest.
- Account deletion and data export requests supported.

---

# 6. User Journeys and Functional Specifications

### 6.1 Entry Points
1. Bot `/start`.
2. Telegram channel promotion post.
3. Referral deep link (`?startapp=ref_...`).
4. Direct Mini App link (`https://t.me/MOXYPLAYBot/arena`).
5. Bot profile "Open App" button.
6. Group chat game invitation card.

### 6.2 Bot Flow & Greeting Copy
When a user launches `@MOXYPLAYBot`, the bot replies with an interactive greeting:

```text
Welcome to Moxy Play! 🎮
Your friends are one tap away from a game. Challenge friends, play quick matches, and climb the leaderboard — right inside Telegram.

⚡ Quick matches
👥 Private rooms with friends
🏆 Community leaderboards
🎲 Free multiplayer games

Tap below to enter the Arena!
```

#### Bot Keyboard Buttons:
- `🎮 Open Moxy Play` (Web App Button launching the Mini App)
- `👥 Invite Friends` (Telegram native share prompt)
- `📢 Community Channel` (Link to official channel)
- `📜 Rules & Fair Play` (Help and terms)
- `❓ Help` (Support flow)

### 6.3 Onboarding States
Server-authoritative player states:
- `NEW`: Account created via Telegram `initData`; pending terms acceptance.
- `TERMS_PENDING`: Prompted with terms and privacy notice.
- `ACTIVE`: Full access to free games, rooms, and matchmaking.
- `SUSPENDED`: Temporarily restricted due to abuse reports.
- `DELETION_PENDING`: User requested account removal; 30-day grace period.
- `DELETED`: Personal data scrubbed; aggregated stats retained.

Phone verification states: `NOT_PROVIDED`, `PENDING`, `VERIFIED`, `FAILED`, `REVOKED`.

### 6.4 Game Lobby Interface
The home screen includes 11 core elements:
1. User greeting, avatar, and XP level.
2. "Play with a Friend" primary CTA.
3. "Quick Match" secondary CTA.
4. Featured games carousel.
5. Game categories: Board, Party, Strategy, Quick Games.
6. "Recently played" tray.
7. Active rooms tray (where privacy permits).
8. Daily free challenge banner.
9. Leaderboard preview (Top 3).
10. Community announcements card.
11. Profile & settings entry point.

Every game card shows 8 attributes: icon/art, name, one-line description, player range, duration, skill tag, Play button, and rules modal affordance.

### 6.5 Match Creation & Lifecycle
User selects a game and chooses:
- `Play with a friend` (creates private room)
- `Quick match` (random matchmaking)
- `Create private room` (custom settings)
- `Join with room code` (alphanumeric entry)

#### Room Lifecycle:
`WAITING` -> `READY` -> `IN_PROGRESS` -> `COMPLETED`  
Terminal alternatives: `CANCELLED`, `EXPIRED`, `ABANDONED`, `DISPUTED`.

- **Room vs. Match Ownership:** `rooms` is the persistent lobby (owns `room_version`). `matches` is the authoritative game session (owns `state_version`). Rematches create a new `matches` record starting at version 0, keeping prior match history immutable.
- **Room Expiry:** Inactive waiting rooms expire after 15 minutes of inactivity.

### 6.6 Invitations and Deep Links
- Room invitation links encode an opaque, signed token: `?startapp=room_<token>`.
- Tokens expire in 60 minutes and become invalid if the room reaches capacity or cancels.
- The server validates the token, extracts the target room ID, verifies player eligibility, and joins the user.
- Never put personal data, phone numbers, or secrets in deep-link parameters.

### 6.7 In-Game Experience
Every game interface provides 11 essential elements:
1. Dedicated board/table canvas with clear player seating.
2. Current-turn indicator and turn timer.
3. Valid-action affordances (highlighted cells, movable tokens).
4. Connection health indicator and reconnecting overlay.
5. In-game rules modal.
6. Exit confirmation dialog.
7. In-game report player action.
8. Interactive game sound toggle (default OFF).
9. Game move history log (where applicable).
10. Post-match summary card.
11. Instant rematch CTA.

### 6.8 Profile and Progression
Includes 9 elements: display name, Telegram avatar fallback, original avatar presets, match records (W/L/D), favorite games, achievements, cosmetic inventory, privacy toggles, and account deletion request.

### 6.9 Staff Moderation Dashboard
Protected staff portal (`apps/admin`) with 11 tools: user lookup, account status/abuse flags, active rooms monitor, match history audit, game catalogue toggles, announcement composer, trivia question bank manager, reports queue, audit log viewer, operational metrics, and role-based permissions.

---

# 7. UI/UX Design System and Telegram Experience

### 7.1 Visual Direction
- **Atmosphere:** Modern "Night Arcade" — energetic, sleek, premium.
- **Color Palette:**
  - **Base Background:** Deep Midnight Navy (`#0A0E1A` to `#121829`).
  - **Surface & Cards:** Dark Indigo Glass (`#1A2238` with subtle border `#2A3656`).
  - **Primary Accent:** Radiant Violet / Periwinkle Gradient (`#7C3AED` to `#6366F1`).
  - **Secondary Accents:** Electric Cyan (`#06B6D4`), Coral Rose (`#F43F5E`), Warm Amber (`#F59E0B`).
  - **Text:** High-contrast White (`#F8FAFC`) and Muted Slate (`#94A3B8`).

### 7.1A Primary Visual Reference Contract
The UI implementation faithfully reproduces the approved multi-screen design language:
- Rounded glassmorphic cards with subtle ambient glow.
- Bold, expressive typography for game titles; crisp sans-serif for UI labels.
- Rich original game board artwork; zero use of generic unstyled admin templates.
- Strict compliance with Telegram theme variables without washing out brand identity.
- Clickable prototype required before full UI buildout, covering desktop and 320–390 px Android layouts.

### 7.2 Navigation
Fixed bottom navigation with tactile haptics:
1. `Home` (Dashboard & Quick Play)
2. `Games` (Full Catalogue & Rules)
3. `Friends` (Private Rooms & Active Invites)
4. `Leaderboard` (Weekly Rankings)
5. `Profile` (Stats & Settings)

### 7.3 Responsive Breakpoints
- **320–359 px:** Compact phones (single-column cards, condensed board margins).
- **360–430 px:** Standard smartphones (primary optimization target).
- **431–767 px:** Large phones & phablets.
- **768–1023 px:** Tablets (centered game canvas with expanded player panels).
- **1024 px+:** Desktop Telegram (768 px centered viewport with ambient backdrop).

### 7.4 Interaction Details
- Minimum touch target: 44×44 CSS px (48×48 px for board cells).
- Optimistic UI is limited strictly to reversible animations (e.g., button press). Game moves display a subtle pending state until acknowledged by the server.
- Skeleton loading screens for lobby data and player profiles.
- Audio defaults to OFF; users must explicitly opt-in to game sound effects.

### 7.5 Complete List of Required UI Screens (19 Screens)
1. Splash / Loading Screen
2. First-Time Welcome Modal
3. Terms & Privacy Acceptance View
4. Game Lobby (Home Dashboard)
5. Category Browser Screen
6. Game Details & Rules Modal
7. Create Room Configuration Modal
8. Join Room Code Input View
9. Waiting Room / Lobby Seat View
10. XO Gameplay Screen
11. Ludo Gameplay Screen
12. Chess Gameplay Screen
13. Rock Paper Scissors Gameplay Screen
14. Connect Four Gameplay Screen
15. Quick Trivia Gameplay Screen
16. Match Result & Rematch Screen
17. Global & Weekly Leaderboard Screen
18. Friends & Referral Management Screen
19. Player Profile & Settings View

### 7.6 Copywriting Tone
Short, energetic, positive, and competitive. Never employ passive language or financial promises.
*Examples:* "Ready for a rematch?" / "Your room is ready. Bring your people." / "One move can change everything." / "Nice game. Run it back?" / "Connection lost — your match is safe. Reconnecting…"

---

# 8. Technical Architecture

### 8.1 Locked Technology Stack
The platform uses a strict, unified modular monolith architecture in TypeScript. No framework substitutions are permitted without written architectural approval.

| Layer | Selected Technology | Architecture & Constraints |
|---|---|---|
| **Language** | TypeScript 5.x | Strict mode enabled across all packages and apps (`noImplicitAny`, `strictNullChecks`). |
| **Workspace** | pnpm 10.x | Monorepo structure with shared internal packages and strict dependency hoisting. |
| **Runtime** | Node.js LTS (v24.x verified) | Unified asynchronous I/O runtime across API, workers, and bot. |
| **Frontend Framework** | React 19 + Vite | Fast, modern client bundle. Pure SVG and CSS transforms for board rendering. |
| **Styling** | Tailwind CSS 4.x | Design tokens, responsive utilities, CSS variables for Telegram dynamic theming. |
| **Client State & Data** | TanStack Query + Zustand | TanStack Query for REST cache/server state; Zustand for lightweight local UI state. |
| **Validation** | Zod | Single source of truth for runtime validation at API boundaries and socket payloads. |
| **Backend API** | Fastify 5.x | High-performance modular HTTP server with native schema validation and JSON serialization. |
| **Telegram Bot** | `grammy` | **Locked Framework:** TypeScript-first bot library integrated with Fastify using `webhookCallback(bot, "fastify", ...)`. Webhook mode in production; no `bot.start()` when webhook configured. |
| **Primary Database** | PostgreSQL 16 | Relational durable system of record with strict foreign keys and transactional integrity. |
| **ORM & Migrations** | Drizzle ORM + `drizzle-kit` | Type-safe SQL query builder and automated, reproducible migration pipelines. |
| **In-Memory Cache & Hot State**| Redis 7 | Atomic Lua state transitions, active match cache, presence tracking, and Redis Streams. |
| **Real-Time WebSockets** | Socket.IO 4.8 | Authenticated real-time transport with room isolation, heartbeat monitoring, and automatic reconnect. |
| **Background Queues** | BullMQ | Redis-backed delayed jobs for turn timeouts, match expiry, and stream event persistence. |
| **Chess Engine** | `chess.js` | Server-authoritative FEN/PGN legality validation and check/draw detection. |

### 8.2 Architectural Topology

```text
               Telegram User / Client
                         │
                         ▼
        ┌──────────────────────────────────┐
        │        Telegram Mini App         │
        │     (React 19 + Tailwind)        │
        └─────────────────┬────────────────┘
                          │ HTTPS REST + WSS (Socket.IO)
                          ▼
        ┌──────────────────────────────────┐
        │      Fastify 5 Modular API       │
        │  ├── Auth & initData Verifier    │
        │  ├── Rooms & Matchmaking         │
        │  ├── grammY Bot Webhook Handler  │
        │  └── Socket.IO Gateway           │
        └───┬─────────────┬──────────────┬─┘
            │             │              │
    State & Lua   BullMQ Delayed Jobs    │ Durable Queries
            ▼             ▼              ▼
     ┌─────────────┐ ┌─────────┐  ┌─────────────┐
     │   Redis 7   │ │ BullMQ  │  │ PostgreSQL  │
     │  Hot State  │ │ Worker  │  │  16 (Drizzle│
     │  & Streams  │ │ Daemon  │  │     ORM)    │
     └──────┬──────┘ └────┬────┘  └──────┬──────┘
            │             │              │
            └─────────────┴──────────────┘
              Event Flush & Persistence
```

### 8.3 Monorepo Directory Layout

```text
Moxy-Play/
├── apps/
│   ├── web/                    # React 19 Telegram Mini App
│   ├── bot/                    # grammY Telegram Bot handlers & commands
│   ├── api/                    # Fastify 5 REST API & Socket.IO server
│   ├── worker/                 # BullMQ timeout & persistence worker
│   └── admin/                  # Staff moderation & audit portal
├── packages/
│   ├── shared/                 # Shared TypeScript types, constants, error codes
│   ├── validation/             # Shared Zod schemas for API & Socket payloads
│   ├── game-engine/            # Pure deterministic reducers (XO, Ludo, Chess, etc.)
│   ├── game-ui/                # Reusable React SVG board components
│   └── config/                 # Shared tsconfig, ESLint, and Tailwind presets
├── docs/                       # Authoritative documentation, specs, and changelogs
├── infra/                      # Docker Compose, deployment scripts, nginx configs
├── .env.example                # Placeholder environment template
├── package.json                # Root package manifest
├── pnpm-workspace.yaml         # pnpm workspace definition
└── tsconfig.base.json          # Base TypeScript configuration
```

### 8.4 Backend Modules (15 Domains)
- `auth`: Telegram `initData` validation, session tokens, dev mock auth.
- `users`: Profile management, consent tracking, player preferences.
- `phone`: Ethiopian phone normalization and optional verification.
- `catalog`: Game metadata, active rulesets, difficulty parameters.
- `rooms`: Room creation, invite token generation, member lifecycle.
- `matchmaking`: Atomic Redis queues, candidate pairing, 5s ready check.
- `games`: Active match coordinators and pure reducer execution.
- `realtime`: Socket.IO gateway, presence heartbeats, room channels.
- `leaderboards`: ELO/rating calculations and weekly aggregations.
- `referrals`: Signed referral attribution and anti-abuse.
- `notifications`: Telegram bot messages.
- `moderation`: Misconduct reports, automated chat filters, staff actions.
- `admin`: Staff roles and audit actions.
- `payments`: Interface only in MVP; provider implementation disabled until legal/provider approval.
- `health`: Liveness and readiness probes for infrastructure monitoring.

---

# 9. Authentication and Telegram Integration

### 9.1 Bot Setup & Commands
Configure via BotFather:
- Commands: `/start`, `/games`, `/invite`, `/rules`, `/privacy`, `/help`, `/language`.
- Mini App URL configured to the WebApp domain.
- Menu button set to launch the Mini App.
- Webhook configured to production HTTPS endpoint.
- Framework locked strictly to `grammy` with Fastify adapter.

### 9.2 Mini App Authentication
Client authentication relies exclusively on Telegram's official cryptographic handshake:
1. Mini App sends raw query string (`initData`) via `Authorization: Bearer <initData>` header.
2. Compute `secret_key = HMAC_SHA256("WebAppData", TELEGRAM_BOT_TOKEN)`.
3. Sort key-value pairs alphabetically (excluding `hash`), joined with `\n`.
4. Compute `HMAC_SHA256(secret_key, data_check_string)` and constant-time compare against client `hash`.
5. Check `auth_date` freshness (tolerance: 300 seconds).
6. Issue short-lived application session JWT (15-minute expiry).
7. Never trust `initDataUnsafe` as authentication.

### 9.2A Development Mock Authentication Safeguards
- Development-only mock signer generates HMAC-signed payloads for `TestUser_1` through `TestUser_4`.
- Mock authentication routes and query parameters (`?mockUser=1`) are **hard-blocked** unless `NODE_ENV === 'development'`.
- Production startup throws an unrecoverable exception if mock auth flags or dummy tokens are configured.
- UI displays a prominent `LOCAL MOCK USER` banner during development.

### 9.3 Deep Linking Architecture
- `/start ref_<code_hash>`: Attributed referral link.
- `?startapp=room_<room_token>`: Direct room invitation.
- Parameters are validated server-side for length, signature, and expiration. Never put personal data or secrets in parameters.

### 9.4 Telegram Mini App Platform Features
- **Fullscreen API:** Invokes `Telegram.WebApp.requestFullscreen()` on supported clients when entering matches.
- **Orientation Lock:** Calls `lockOrientation()` (when current orientation is portrait) for board games.
- **Vertical Swipe Lock:** Calls `disableVerticalSwipes()` during active gameplay to eliminate gesture conflict.
- **Haptics:** Triggers `HapticFeedback.impactOccurred()` for captures and dice rolls; `notificationOccurred()` for victories.
- **Prepared Messages:** Uses `bot.api.savePreparedInlineMessage` to facilitate one-tap room invites into Telegram chats.
- **Home-Screen Shortcut:** Offers `addToHomeScreen()` after positive player engagement.
- **External Checkout Boundary:** Telebirr checkout opened via `openLink()`; payment confirmed only by backend webhook/polling.

### 9.5 Bot Webhook Delivery
- Production operations use HTTPS webhooks exclusively.
- Webhooks validate the `X-Telegram-Bot-Api-Secret-Token` header.
- Inbound updates are acknowledged within 2,000 ms; heavy tasks are dispatched to BullMQ.

---

# 10. Multiplayer Game Engine Design

### 10.1 Server-Authoritative Action Lifecycle
For each player action, the server executes 9 sequential steps:
1. Authenticate session and authorize room membership.
2. Validate action schema and `actionId`.
3. Load current match state and verify `expectedVersion`.
4. Check match status, actor turn, and deadline using server time.
5. Validate player action or verify authorized system timeout.
6. Generate server entropy and attach to authoritative `ActionEnvelope`.
7. Apply pure reducer and derive state/deadline changes.
8. Atomically commit new state version and event via Redis Lua.
9. Broadcast accepted public projection and acknowledge client.

### 10.2 Pure Deterministic Reducer Contract
Reducers are 100% pure functions: zero DB, Redis, network, clock (`Date.now()`), or math (`Math.random()`) calls.

```typescript
export type ActorType = 'PLAYER' | 'SYSTEM';

export interface ActionEnvelope<A> {
  readonly actionId: string;
  readonly actorType: ActorType;
  readonly actorUserId: string | null; // NULL for SYSTEM actions
  readonly clientAction: A | SystemAction;
  readonly serverTimestampMs: number;
  readonly expectedVersion: number;
  readonly entropy: ReadonlyArray<{
    readonly purpose: string;
    readonly values: readonly number[];
  }>;
}

export type SystemAction =
  | { readonly type: 'TIMEOUT_EXPIRED'; readonly matchId: string; readonly deadlineId: string; readonly turnVersion: number }
  | { readonly type: 'ROOM_EXPIRED'; readonly roomId: string };

export interface GameDefinition<State, Action, PublicState> {
  readonly id: string;
  readonly rulesetVersion: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;

  createInitialState(players: readonly PlayerRef[], setup?: GameSetup): State;
  validateAction(state: State, actorUserId: string, action: Action | SystemAction): ValidationResult;
  reduce(state: State, envelope: ActionEnvelope<Action>): State;
  getPublicState(state: State, viewerUserId: string): PublicState;
  getLegalActions(state: State, playerId: string): readonly Action[];
  getOutcome(state: State): GameOutcome | null;
  getNextDeadline(state: State): DeadlineSpec | null;
}
```

### 10.3 Deterministic Randomness & Secret State Isolation
- Cryptographic entropy generated via Node `crypto.randomInt()` immediately before transition.
- Purpose-tagged entropy recorded in private event log for exact deterministic replay.
- `getPublicState` redacts unrevealed random values and secret opponent state.

### 10.4 Server-Driven Timers (BullMQ)
- Scheduled BullMQ delayed jobs with deterministic key `timer:<matchId>:<deadlineId>:<stateVersion>`.
- Stale jobs safely no-op when state version or deadline changes.
- Player move vs timeout race conditions resolved by atomic version check: exactly one commits.

### 10.5 Concurrency, Hot State, and Durable Persistence

#### Active Move Path:
1. Each active match has a Redis state key and monotonically increasing `stateVersion`.
2. A Redis Lua script verifies expected version, checks idempotency key, updates active state, and appends to Redis Stream atomically.
3. Broadcast accepted move only after atomic Redis operation succeeds.
4. Worker consumes stream entries in order and batch-writes to PostgreSQL `game_events`.
5. Write PostgreSQL snapshots periodically (every 10 moves) and on match completion.

#### Durability Safeguards:
- Configure Redis AOF persistence and replica health; never use eviction policies that can evict active match keys or unflushed streams.
- Monitor oldest unflushed stream entry, consumer lag, failed writes, and active match keys.
- Do not trim stream entries until PostgreSQL write is confirmed and checkpoint is durable.
- On worker restart, resume pending stream entries and process in original stream order. PostgreSQL writes must be idempotent by event ID/action ID.
- On Redis loss, restore latest PostgreSQL snapshot and replay all durably persisted events after it. If latest moves did not survive, mark affected matches `RECOVERY_REVIEW` and apply documented fair-void policy.
- PostgreSQL remains the source of truth for accounts, match results, moderation, and future financial ledgers.
- Future financial operations must use synchronous ACID PostgreSQL double-entry ledgers, never asynchronous Redis streams alone.

### 10.6 Disconnect, Reconnect, and Presence
- Player sockets maintain heartbeat pings every 2,000 ms.
- Reconnect restores public state, `state_version`, legal actions, and remaining deadline.
- Presence is advisory; it never determines game outcomes.
- Configurable reconnect grace period (default: 45 seconds).

### 10.6A Matchmaking & Two-Stage Ready-Check
- Atomic pairing in Redis via queue reservations.
- 5-second ready-check window requiring explicit `READY` confirmation from both players.
- Decline or timeout cancels proposal, returns responsive players to queue priority, and applies 30-second cooldown to unresponsive player.

### 10.7 Game-Specific Requirements & Rulesets

#### XO (Tic-Tac-Toe)
- **Players:** 2 (`X` and `O`). `X` moves first.
- **Board:** 3×3 grid (indices 0 to 8).
- **Turn Timeout:** 15 seconds. Timeout forfeits turn or auto-passes.
- **Win Conditions:** 3 matching marks horizontally, vertically, or diagonally.
- **Draw Condition:** All 9 cells occupied with no winning line.
- **Rematch:** Creates a new match row (`state_version = 0`), alternating first mover.

#### Ludo — Locked Rulesets
- **Primary Baseline: `standard-et-v1`:**
  1. **Geometry:** 4 colored player arms (Red, Green, Yellow, Blue). 52 main-track squares, 4 home-stretch columns of 5 squares each, leading to a central home triangle.
  2. **Safe Squares (Exactly 8):** 4 Starting Squares (where tokens enter track) + 4 Star Squares (8 squares ahead of each start).
  3. **Exiting Base:** A token requires a server-generated roll of **6** to move from yard to starting safe square.
  4. **Six Bonus:** Rolling a 6 awards 1 extra roll. **Triple-Six Rule:** Rolling three consecutive 6s in a single turn forfeits the third move and immediately ends the player's turn.
  5. **Captures:** Landing on a single opponent token on any non-safe square captures it, sending it back to yard and awarding **1 bonus roll**. Stacks of 2+ same-color tokens are safe from capture.
  6. **No Blockades:** Token stacks do not prevent other players from passing.
  7. **Exact Home Finish:** Tokens must enter home triangle with an **exact roll**. Bringing a token home awards **1 bonus roll**.
  8. **Turn Advancement:** If no legal moves exist for a roll, the roll is forfeited and turn passes.
  9. **Victory:** First player to bring all 4 tokens home wins.
- **Variant: `quick-2p-v1`:**
  - 2 players; 2 tokens per player pre-positioned on starting safe squares (no 6 required to exit yard). First to bring both tokens home wins. Same capture and bonus rules as `standard-et-v1`.
- **Engine Invariants:** Data-driven board geometry; server dice entropy; legal choice filtering returned to client; property tests for all paths.

#### Chess
- **Ruleset:** Standard FIDE rules powered by server-side `chess.js`.
- **Clocks:** Rapid (10+0) and Blitz (3+2, 5+0) server-authoritative clocks.
- **Validation:** Move validation, check, checkmate, stalemate, three-fold repetition, 50-move rule, en passant, castling, and pawn promotion handled server-side.
- **Outcome:** Decided by checkmate, clock expiration, resignation, mutual draw agreement, or rule draw.

#### Rock Paper Scissors
- **Players:** 2.
- **Rounds:** Best of 3 or Best of 5.
- **Simultaneous Submission:** Players select Rock, Paper, or Scissors within a 10-second window. Selections remain secret until both lock in.
- **Timeout Rule:** If one player fails to submit, the active player wins the round. If both fail, round ties.

#### Connect Four
- **Board:** 7 columns × 6 rows.
- **Turn Timeout:** 20 seconds.
- **Mechanics:** Players drop tokens into columns. Server applies gravity to place token in lowest unoccupied cell.
- **Win Condition:** First to form an unbroken orthogonal or diagonal line of 4 tokens.
- **Draw Condition:** Grid filled with 42 tokens without a 4-in-a-row.

#### Quick Trivia
- **Players:** 2 to 8.
- **Questions:** 5 to 10 questions per match from verified question banks.
- **Round Timer:** 15 seconds per question.
- **Scoring:** Points awarded based on answer correctness and remaining time.
- **Security:** Correct answers are held in server memory and only transmitted after question timer expires.

---

# 11. Database Design and Integrity Constraints

All tables are managed via Drizzle ORM in PostgreSQL 16. Primary keys use UUIDv4; all timestamps are stored in UTC (`timestamptz`).

### 11.1 Core Tables & Schemas

```sql
-- 1. Users
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_user_id bigint UNIQUE NOT NULL,
  telegram_username text NULL,
  display_name text NOT NULL,
  avatar_url text NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('NEW', 'TERMS_PENDING', 'ACTIVE', 'SUSPENDED', 'DELETED')),
  locale text NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

-- 2. User Consents
CREATE TABLE user_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_type text NOT NULL,
  policy_version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL
);

-- 3. Phone Verifications
CREATE TABLE phone_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone_e164_encrypted text NOT NULL,
  phone_hash text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'FAILED', 'REVOKED')),
  verified_at timestamptz NULL,
  provider_reference text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_phone_verifications_hash ON phone_verifications(phone_hash);

-- 4. Games Catalogue
CREATE TABLE games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  min_players integer NOT NULL DEFAULT 2,
  max_players integer NOT NULL DEFAULT 2,
  category text NOT NULL CHECK (category IN ('BOARD', 'STRATEGY', 'QUICK', 'PARTY', 'CARD')),
  rules_version text NOT NULL DEFAULT 'v1',
  is_enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0
);

-- 5. Rooms (Persistent Social & Lobby Container)
CREATE TABLE rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games(id),
  host_user_id uuid NOT NULL REFERENCES users(id),
  room_code_hash text UNIQUE NOT NULL,
  invite_token_hash text UNIQUE NOT NULL,
  status text NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'READY', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
  visibility text NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
  max_players integer NOT NULL,
  room_version integer NOT NULL DEFAULT 0, -- For lobby membership concurrency
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NULL,
  ended_at timestamptz NULL
);

-- 6. Room Players
CREATE TABLE room_players (
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat integer NOT NULL,
  status text NOT NULL DEFAULT 'JOINED' CHECK (status IN ('JOINED', 'READY', 'PLAYING', 'LEFT', 'DISCONNECTED')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz NULL,
  PRIMARY KEY (room_id, user_id),
  UNIQUE (room_id, seat)
);

-- 7. Matches (Authoritative Game Sessions)
CREATE TABLE matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  ruleset_version text NOT NULL,
  state_version integer NOT NULL DEFAULT 0, -- Monotonic game state version
  active_deadline_at timestamptz NULL,       -- Server turn deadline in UTC
  status text NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'ABANDONED', 'DISPUTED')),
  result jsonb NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz NULL
);
CREATE INDEX idx_matches_room_id ON matches(room_id);

-- 8. Game Events (Immutable Event Log with Actor Integrity)
CREATE TABLE game_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  sequence_number integer NOT NULL,
  action_id text NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('PLAYER', 'SYSTEM')),
  actor_user_id uuid NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  payload_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_match_sequence UNIQUE (match_id, sequence_number),
  CONSTRAINT uq_match_action UNIQUE (match_id, action_id),
  CONSTRAINT chk_actor_integrity CHECK (
    (actor_type = 'PLAYER' AND actor_user_id IS NOT NULL)
    OR
    (actor_type = 'SYSTEM' AND actor_user_id IS NULL)
  )
);
CREATE INDEX idx_game_events_replay ON game_events(match_id, sequence_number);

-- 9. Match Snapshots
CREATE TABLE match_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  state_version integer NOT NULL,
  state_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, state_version)
);

-- 10. User Stats
CREATE TABLE user_stats (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  games_played integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  draws integer NOT NULL DEFAULT 0,
  rating integer NOT NULL DEFAULT 1200,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);

-- 11. Referrals
CREATE TABLE referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referral_code_hash text NOT NULL,
  attributed_at timestamptz NOT NULL DEFAULT now(),
  qualified_at timestamptz NULL,
  CONSTRAINT uq_referred_user UNIQUE (referred_user_id)
);

-- 12. Reports (Abuse & Moderation)
CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id uuid NULL REFERENCES rooms(id) ON DELETE SET NULL,
  reason text NOT NULL,
  details text NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RESOLVED', 'DISMISSED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid NULL REFERENCES users(id),
  reviewed_at timestamptz NULL
);

-- 13. Admin Audit Logs
CREATE TABLE admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES users(id),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  reason text NOT NULL,
  metadata_json jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 14. Payments (Approval-Gated Schema — Feature Hard-Disabled in MVP)
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  provider text NOT NULL,
  provider_order_id text UNIQUE NOT NULL,
  provider_transaction_id text NULL,
  amount_minor bigint NOT NULL,
  currency text NOT NULL DEFAULT 'ETB',
  product_code text NOT NULL,
  status text NOT NULL CHECK (status IN ('CREATED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
  verified_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 15. Ledger Entries (Double-Entry Accounting — Feature Hard-Disabled in MVP)
CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  payment_id uuid NULL REFERENCES payments(id),
  entry_type text NOT NULL CHECK (entry_type IN ('DEPOSIT', 'FEE', 'STAKE_RESERVATION', 'PRIZE_PAYOUT', 'REFUND', 'WITHDRAWAL')),
  amount_minor bigint NOT NULL,
  currency text NOT NULL DEFAULT 'ETB',
  reference text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

### 11.2 Database Rules & Invariants
- Foreign keys enforce cascade deletions for ephemeral user data, but `RESTRICT` deletions on matches, game events, and ledger records to preserve an immutable audit trail.
- All currency calculations use 64-bit integer minor units (cents/santim). Floating-point representations for monetary calculations are strictly prohibited.
- Schema changes are managed exclusively through versioned Drizzle migrations; manual schema modifications are strictly forbidden.

---

# 12. API and Canonical Real-Time Event Contracts

### 12.1 REST API Routes (`/api/v1`)
All endpoints enforce Zod request validation and standard JSON response envelopes:

```text
# Authentication & User
POST   /api/v1/auth/telegram             # Validates initData and issues JWT
GET    /api/v1/me                        # Current player profile and preferences
PATCH  /api/v1/me                        # Update display name or language
POST   /api/v1/me/consents               # Submit terms/privacy acceptance
POST   /api/v1/me/phone/otp/request      # Request SMS verification OTP (optional)
POST   /api/v1/me/phone/otp/verify       # Confirm phone OTP

# Catalog & Rooms
GET    /api/v1/games                     # Active games catalogue
GET    /api/v1/games/:slug               # Game details and ruleset metadata
POST   /api/v1/rooms                     # Create private room
GET    /api/v1/rooms/:id                 # Room details and member list
POST   /api/v1/rooms/:id/join            # Join room by ID or code
POST   /api/v1/rooms/:id/leave           # Leave room

# Matchmaking
POST   /api/v1/matchmaking/:slug/join    # Enter 2-player random queue
DELETE /api/v1/matchmaking/:slug         # Cancel queue search

# Social & Safety
GET    /api/v1/leaderboards              # Global and game-specific rankings
POST   /api/v1/reports                   # Submit player misconduct report
GET    /api/v1/health/live               # Service liveness check
GET    /api/v1/health/ready              # DB and Redis readiness probe
```

### 12.2 Canonical Socket.IO Event Map
To guarantee zero contract drift across backend engines, frontend clients, and integration tests, event names are strictly locked.

#### Client → Server Events
| Event Name | Payload Description | Purpose |
|---|---|---|
| `game:action` | `{ matchId, actionId, expectedVersion, action }` | Submit a player move or interaction. |
| `matchmaking:queue_join` | `{ gameSlug }` | Enter matchmaking queue for a game. |
| `matchmaking:queue_leave` | `{ gameSlug }` | Leave matchmaking queue. |
| `matchmaking:ready_confirm` | `{ matchId }` | Confirm participation during 5s ready check. |
| `matchmaking:ready_decline` | `{ matchId }` | Decline candidate match during ready check. |
| `room:join` | `{ roomId, password? }` | Join authorized room channel. |
| `room:leave` | `{ roomId }` | Leave room channel. |
| `match:resync` | `{ matchId, lastKnownVersion }` | Request full state resync after reconnect. |

#### Server → Client Events
| Event Name | Payload Description | Purpose |
|---|---|---|
| `game:action_accepted` | `{ matchId, actionId, newVersion }` | Confirms action was committed to state. |
| `game:action_rejected` | `{ matchId, actionId, code, message }` | Typed rejection (`STALE_STATE`, `NOT_YOUR_TURN`, etc.). |
| `game:state_updated` | `{ matchId, stateVersion, publicState }` | Broadcasts filtered public game state. |
| `game:private_state_updated` | `{ matchId, privateState }` | Direct message with player-specific private data. |
| `game:timer_updated` | `{ matchId, deadlineAtMs, remainingMs }` | Authoritative countdown display. |
| `game:completed` | `{ matchId, result, finalState }` | Terminal match summary and outcomes. |
| `matchmaking:match_found` | `{ matchId, deadlineMs }` | Alerts player that candidate match was found. |
| `matchmaking:ready_check_state` | `{ matchId, readyPlayers, totalPlayers }` | Broadcasts ready-check progress. |
| `matchmaking:ready_check_cancelled` | `{ matchId, reason }` | Informs players that match proposal was cancelled. |
| `matchmaking:queue_status` | `{ gameSlug, playersInQueue, waitTimeSec }` | Periodic queue telemetry. |
| `room:state_updated` | `{ roomId, roomVersion, players, status }` | Lobby membership and readiness changes. |
| `match:resync_state` | `{ matchId, stateVersion, fullState }` | Full authoritative state projection for recovery. |

### 12.3 Standardized Error Response Format
All API and socket rejections use a predictable JSON envelope:
```json
{
  "error": {
    "code": "STALE_STATE",
    "message": "The match has advanced. Authoritative state reloaded.",
    "requestId": "req_01HPX7Y9Z"
  }
}
```
Stack traces and raw database errors are strictly stripped from client-facing errors.

---

# 13. Payments: Capability Contract and Approval-Gated Architecture

> [!WARNING]
> This payment abstraction is strictly hard-disabled in the MVP release. Its inclusion in the architecture establishes clean interfaces for future compliance and prevents uncoordinated ad-hoc integrations.

### 13.1 Adapter Boundary & Capability Interface
```typescript
export interface PaymentProviderCapabilities {
  readonly deposits: boolean;
  readonly payouts: boolean;
  readonly signedWebhooks: boolean;
  readonly refunds: boolean;
}

export interface PaymentProvider {
  readonly providerName: string;
  readonly capabilities: PaymentProviderCapabilities;

  createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession>;
  verifyCheckout(input: VerifyCheckoutInput): Promise<VerifiedCheckout>;

  initiatePayout?(input: PayoutInput): Promise<PayoutSession>;
  verifyPayout?(input: VerifyPayoutInput): Promise<VerifiedPayout>;
  verifyWebhook?(input: VerifyWebhookInput): Promise<VerifiedProviderWebhook>;
}
```

### 13.2 Payment Lifecycle
`CREATED` -> `PENDING` -> `SUCCEEDED`  
Terminal alternatives: `FAILED`, `CANCELLED`, `EXPIRED`, `REFUNDED`, `DISPUTED`.

### 13.3 Reconciliation and Idempotency
- Unique internal order ID and provider transaction ID.
- Ignore duplicate webhook deliveries after recording.
- Verify status server-to-server.
- Daily settlement reconciliation against internal payment records.
- Admin exception queue with dual-authorization for adjustments.

### 13.4 No Client-Trusted Balance
The frontend never submits balance changes or payment claims. It displays only backend-verified entitlements.

### 13.5 Future Wallet and Match Accounting (Approval-Gated Specification)
- Logical balance buckets: `available_balance`, `reserved_balance`, `withdrawable_balance`.
- 11-Step Withdrawal Lifecycle:
  1. Authenticate user session and verify withdrawals are enabled.
  2. Validate KYC, age verification, and account risk state.
  3. Calculate disclosed fixed withdrawal fee and net payout.
  4. In one transaction, create withdrawal request and reserve gross balance.
  5. Submit payout request to provider with unique idempotency key.
  6. Persist provider reference as `PENDING_PROVIDER`.
  7. Await signed webhook or verify status server-to-server.
  8. On confirmed success: finalize ledger and release reservation.
  9. On confirmed failure: release reservation back to available balance.
  10. On ambiguous status: keep funds reserved and route to manual review.
  11. Notify user only after backend state is finalized.

---

# 14. Security, Abuse Prevention, and Fairness

### 14.1 Baseline Security Standards
- HTTPS & WSS everywhere with TLS 1.3.
- Strict headers (CSP, frame protection for Telegram, HSTS).
- Telegram `initData` signature validation.
- Session expiry (15m JWT) and safe rotation.
- Secrets in server environment variables only; zero secrets in bundles.
- Input validation on every API route and socket event via Zod.
- SQL parameterization via Drizzle ORM.
- Rate limits on auth, OTP, room creation, invites, and game actions.
- Principle of least privilege for database and staff roles.

### 14.2 Anti-Cheat Controls
- Server-side legal action validation; clients never submit outcomes.
- Move rate limits (max 5 actions/s per socket).
- No hidden game state in client payloads.
- Impossible move sequence detection.
- Append-only event history with server timestamps.

### 14.3 Moderation
- In-game player reporting and blocking.
- Profanity screening on display names.
- Admin review queue with documented suspension reasons.

### 14.4 Privacy and Data Protection
- No public phone numbers or location data.
- No address-book harvesting.
- Documented data retention and deletion workflows.

---

# 15. Performance and Reliability Requirements

### 15.1 Target Service Level Objectives (SLOs)
- **API Read Latency:** p95 < 300 ms under baseline MVP load.
- **WebSocket Action Acknowledgement:** < 250 ms (excluding regional user network transit).
- **Lobby Initial Load:** < 2.5 seconds on mid-range Android devices over 3G/4G.
- **Match Reconnect Time:** < 5.0 seconds from network restoration.
- **Zero Lost Actions:** 100% of accepted actions committed to Redis hot-state and persisted to PostgreSQL.
- **Availability Target:** 99.5% monthly uptime.

### 15.2 Performance Implementation
- Paginate leaderboards and match history.
- Cache game catalogue and static assets; use CDN for artwork.
- Keep game state payloads small; avoid sending full history on every move.
- Database indexes matched to query plans.
- Load-test room creation, concurrent matches, and reconnect storms.

---

# 16. Analytics and Product Metrics

### 16.1 Tracked Telemetry Events
`bot_started`, `miniapp_opened`, `terms_accepted`, `game_catalog_viewed`, `game_card_clicked`, `room_created`, `room_joined`, `invite_shared`, `invite_accepted`, `match_started`, `match_completed`, `match_abandoned`, `rematch_requested`, `report_submitted`, `phone_verification_started`, `phone_verification_completed`.

### 16.2 Core Product Metrics
- Start-to-Mini-App conversion.
- First-game completion rate.
- Time to first match.
- Room fill and invite acceptance rate.
- Match completion and rematch velocity.
- D1, D7, and D30 player retention.
- Crash-free sessions and reconnect success rate.

---

# 17. Telegram Channel and Launch Marketing

### 17.1 Official Community Channel
- Clear product name, icon, and description.
- Pinned "Start playing" post with bot deep link.
- Admin-only broadcast channel; moderated comments if capacity permits.

### 17.2 Promotion Content & Strategy
- 10–15 second gameplay clips.
- "Challenge a friend" social posts.
- Weekly game spotlight and leaderboard highlights.
- Free tournament announcements with clear rules.

### 17.3 Referral Campaign
- Share link for every user.
- Accurate referral counts; rewards for legitimate invites only.
- Rate-limited invite generation; anti-farming detection.

### 17.4 Sample Channel Launch Post
```text
🎮 Meet Moxy Play!
Your friends. Your games. One tap away.

Challenge your friends in Ludo, XO, Chess, Connect Four, Trivia and more — right inside Telegram!

⚡ Quick matches
👥 Private rooms with friends
🏆 Community leaderboards
🎯 Free multiplayer games

Tap to enter the Arena: https://t.me/MOXYPLAYBot?start=channel_launch

Free games at launch. Play fair, respect other players, and have fun!
```

---

# 18. Testing Strategy and Acceptance Criteria

### 18.1 Required Testing Layers
1. **Unit Tests (Vitest):** Pure reducers, phone normalizers, Zod schemas. Target: 100% coverage on game engines.
2. **Integration Tests:** Fastify endpoints, database constraints, actor schema validation, Socket.IO event handshakes.
3. **Property-Based Tests:** Invariant testing on board geometries and safe squares.
4. **E2E Tests:** Telegram WebApp mock authentication, room joining, game play-through.

### 18.1A Mandatory Engine & Telegram Integration Tests
- **Timeout Worker Tests:** On-time action invalidates old job; stale job safely no-ops; timeout/action race condition commits exactly one transition; duplicate job delivery is idempotent.
- **Entropy Invariance Tests:** Replay of recorded action envelope produces byte-equivalent state; client cannot inject entropy; public state projection redacts hidden random values.
- **Redis Concurrency Tests:** Concurrent moves with identical `expectedVersion` result in exactly 1 accepted move and 1 `STALE_STATE` rejection; worker drain handles consumer group restarts.
- **Matchmaking Tests:** Simultaneous queue arrivals cannot double-pair a candidate; ready-check cancellation releases queue leases.
- **Mock Auth Safety Test:** Automated CI test proving that production configuration (`NODE_ENV=production`) throws an unrecoverable error if mock auth flags or dummy tokens are configured.
- **Telegram Client Fallback Tests:** Fullscreen failure, orientation unsupported, swipe disable/enable lifecycle, haptics no-op, sharing cancel.
- **Ludo Simulation Gate:** At least 100 seeded headless matches per supported ruleset in CI with zero invariant violations.

### 18.2 Game-Specific Test Cases (11 Standard Tests per Game)
1. Valid action accepted.
2. Invalid action rejected.
3. Wrong player rejected.
4. Duplicate action is idempotent.
5. Stale state version rejected.
6. Win condition correct.
7. Draw condition correct.
8. Timeout/abandon behavior correct.
9. Disconnect and reconnect preserve state.
10. Hidden information is not leaked.
11. Match result is consistent across all clients.

### 18.3 Release Acceptance Checklist
A deployment is not accepted for release unless:
- [ ] Bot `/start` responds with interactive menu and Mini App launch button.
- [ ] Mini App opens and validates real Telegram `initData` server-side.
- [ ] Development mock auth is completely impossible in production builds.
- [ ] All 6 MVP games pass unit tests, integration tests, and 100+ headless simulations.
- [ ] Two independent devices can join a private room, play a match, and rematch.
- [ ] Mobile disconnect and reconnection restores state and clock accurately.
- [ ] All database constraints (`chk_actor_integrity`, unique sequences) are enforced.
- [ ] Real-money features remain completely disabled.
- [ ] Zero secrets appear in Git diffs or client bundles.
- [ ] Channel links and bot links are configured to `@MOXYPLAYBot`.
- [ ] Privacy, Terms, and support routes are live.
- [ ] Staging environment has passed full QA.

---

# 19. Deployment, Operations, and Runbooks

### 19.1 Environments
- `local`: Developer workstation with Docker Compose (Postgres 16 + Redis 7).
- `staging`: Automated preview environment with dedicated staging bot.
- `production`: High-availability managed PostgreSQL, managed Redis, and Fastify instances behind TLS reverse proxy.

### 19.2 CI/CD Pipeline
- **On Each Pull Request:**
  1. Install locked dependencies (`pnpm install --frozen-lockfile`).
  2. Run formatting and linting (`pnpm lint`).
  3. Run TypeScript typecheck (`pnpm typecheck`).
  4. Run unit tests (`pnpm test:unit`).
  5. Run integration tests (`pnpm test:integration`).
  6. Build bot, API, worker, and Mini App (`pnpm build`).
  7. Run security dependency audit (`pnpm audit`).
  8. Publish preview build if configured.
- **Production Deployment:**
  1. Require manual approval.
  2. Backup database.
  3. Run backward-compatible Drizzle migrations.
  4. Deploy API and BullMQ worker.
  5. Deploy frontend static bundle.
  6. Verify `/health/live` and `/health/ready` endpoints.
  7. Verify Telegram bot webhook health.
  8. Smoke-test a full XO match.
  9. Monitor error logs and p95 latency.
  10. Automated rollback if health probes fail.

### 19.3 Monitoring, Telemetry, and Operational Runbooks
- **Monitored Telemetry:** API error rate, p95 latency, active WebSocket connections, queue backlog, DB connection pool, Redis memory, bot webhook errors, match creation/completion ratio, crash reports, suspicious auth attempts.
- **Operational Runbooks:**
  - *Bot Webhook Outage:* Verify TLS certificate, check Fastify webhook route logs, re-register webhook via `setWebhook`.
  - *Redis Node Failover:* Verify replica promotion, restart BullMQ worker daemon, replay uncheckpointed stream events from PostgreSQL snapshots.
  - *Database Saturation:* Scale pool via PgBouncer, review slow query plans, kill long-running connections.
  - *Stuck Rooms:* Trigger BullMQ cleanup daemon to expire abandoned rooms past 15 minutes.
  - *Match Version Desync:* Force client state refresh via `match:resync` returning latest snapshot.
  - *Abuse Incident:* Suspend offending player via admin portal, revoke session tokens, terminate active rooms.
  - *Data Deletion Request:* Scrub personal fields from `users` and cascade-delete ephemeral rows.
  - *Payment Discrepancy:* If payments are later approved, review settlement logs and exception queue.

### 19.4 Backup and Disaster Recovery
- Automated daily PostgreSQL backups at minimum; WAL archiving for point-in-time recovery (PITR).
- Encrypted offsite backup storage; quarterly restore drills.
- Documented Recovery Point Objective (RPO < 1 hour) and Recovery Time Objective (RTO < 2 hours).

---

# 20. Step-by-Step Development Execution Plan

Development is organized into 10 strictly gated sequential stages:

```
Stage 0: Audit & Baseline Discovery (COMPLETED)
   │
   ▼
Stage 1: Specification Consolidation (COMPLETED — v1.4 Master Spec Delivered)
   │
   ▼
Stage 2: Monorepo Foundation & Toolchain (pnpm monorepo, Fastify, grammY, Drizzle, Redis, BullMQ, React 19 shell)
   │
   ▼
Stage 3: Authentication & Player Baseline (Telegram initData auth, local mock users, profiles, basic lobby)
   │
   ▼
Stage 4: Multiplayer Foundation (Socket.IO rooms, matchmaking 5s ready-check, state versioning, reconnect)
   │
   ▼
Stage 5: First Playable Game: XO (Full 2-player server-authoritative XO with rematches & timeouts)
   │
   ▼
Stage 6: Game Expansion (Ludo standard-et-v1/quick-2p-v1, Chess, RPS, Connect Four, Quick Trivia)
   │
   ▼
Stage 7: UI & UX Hardening (Responsive design, Android testing, safe areas, animations, haptics)
   │
   ▼
Stage 8: Security, Stress Testing, & Simulations (100+ simulations/game, concurrency stress, OWASP review)
   │
   ▼
Stage 9: Production Release Preparation (Production webhook deployment, monitoring, backups, legal gates)
```

Each stage requires explicit verification and review before advancing.

---

# 21. Mandatory Antigravity Working Rules

1. **Strict Authority Hierarchy:** Owner decisions > Consolidated Spec v1.4 > v1.3 Patch > v1.2 Baseline.
2. **Small Task Loop:** Read relevant spec section -> Formulate plan -> Implement slice -> Run tests -> Run typecheck/lint -> Update documentation -> Present findings.
3. **No False Completion:** A feature is never marked complete without working automated tests.
4. **Zero Secret Exposure:** Never echo, log, or commit `.env` values or private keys.
5. **No Blind Code Generation:** Wait for stage approval before advancing to the next development phase.
6. **Pure Reducer Invariant:** Never allow game engine reducers to call DB, Redis, clocks, or PRNGs directly.
7. **Authoritative Timers:** All timeouts must be scheduled via BullMQ; browser timers are visual only.
8. **Durable Persistence:** Acknowledge moves only after atomic Redis commit; flush events to PostgreSQL.
9. **Mock Auth Boundary:** Local mock signer is strictly forbidden outside `NODE_ENV=development`.
10. **Headless Simulation Gate:** Game engines must pass 100+ simulated matches before UI integration.
11. **Ludo Ruleset Strictness:** Adhere to `standard-et-v1` and `quick-2p-v1`; do not invent unapproved rules.
12. **Telegram SDK Feature Detection:** Progressively enhance; always provide graceful fallbacks.
13. **Clean Phase Reports:** Deliver structured phase reports at every milestone using the mandatory template below.
14. **No Unapproved Dependencies:** Only use dependencies specified in the locked stack.
15. **Migrations Required:** All database changes require versioned Drizzle migrations.
16. **Immutable History:** Rematches create new match records; prior match events are never overwritten.
17. **Anti-Cheat Validation:** All actions must validate player identity, turn order, and legal board moves.
18. **Multi-Carrier Support:** Validate both Ethio telecom (`+2519...`) and Safaricom (`+2517...`).
19. **Privacy Invariant:** Never log or expose user phone numbers in public responses.
20. **Double-Entry Architecture:** If payments are approved in future, use synchronous ACID ledgers.
21. **Zero Financial Promises:** Keep all UI copy and marketing strictly free-to-play.
22. **Clean Monorepo Workspace:** Work exclusively within `Moxy-Play/`.
23. **Preserve Documentation:** Keep specifications and decision records synchronized with code.
24. **Stop at Discrepancies:** Report conflicting requirements immediately rather than guessing.

### Mandatory Phase Report Template:
```text
Phase:
Summary:
Files created/changed:
Architecture decisions:
Commands executed:
Tests:
Test results:
Security/privacy considerations:
Known limitations:
Owner decisions required:
Next phase:
```

---

# 22. Owner Decisions Required Before Public Launch

1. **Mini App Short Name:** BotFather `/newapp` short name (Recommended: `arena`).
2. **Production Hosting Domain:** Target domain for Fastify API and Vite static build.
3. **Official Community Channel:** Target Telegram channel handle.
4. **Primary Launch Language:** Confirm English UI launch with Amharic toggle.
5. **Support Channel:** Support bot or admin handle for user inquiries.
6. **Written Legal Approvals:** Formal sign-off on free-to-play tournament terms and future payment models.
7. **Ludo Ruleset Confirmation:** Confirm `standard-et-v1` baseline and `quick-2p-v1` variant.
8. **Primary Brand Direction:** Confirmed as Moxy Play (`@MOXYPLAYBot`).
9. **Hosting Infrastructure Provider:** Confirmation of VPS/Cloud provider for PostgreSQL and Redis.
10. **Terms & Privacy Final Text:** Approval of legal text before public launch.

---

# 23. Research and Official Documentation References

1. **Telegram Mini Apps Documentation:** `https://core.telegram.org/bots/webapps`
2. **Telegram Bot API Changelog:** `https://core.telegram.org/bots/api-changelog`
3. **Telegram Gaming Platform:** `https://core.telegram.org/bots/games`
4. **Telegram Stars & Digital Payments:** `https://core.telegram.org/bots/payments-stars`
5. **Telegram FAQ & Privacy:** `https://telegram.org/faq`
6. **Ethio telecom Developer Portal (Telebirr):** `https://developer.ethiotelecom.et/docs/H5%20C2B%20Web%20Payment%20Integration%20Quick%20Guide/Introduction`
7. **Ethiopian Lottery Service (ELS):** `https://els.gov.et/`
8. **Ethiopian Ministry of Justice:** `https://justice.gov.et/en/sector/licensing-permits/`
9. **CMS Expert Guide to African Gambling Laws (Ethiopia):** `https://cms.law/en/int/expert-guides/cms-expert-guide-to-gambling-laws-in-africa/ethiopia/`
10. **grammY Documentation & Webhook Guide:** `https://grammy.dev/guide/deployment-types#fastify`
11. **Fastify 5 Documentation:** `https://fastify.dev/docs/latest/`
12. **Socket.IO 4.8 Documentation:** `https://socket.io/docs/v4/`
13. **Drizzle ORM Documentation:** `https://orm.drizzle.team/`
14. **BullMQ Guide:** `https://docs.bullmq.io/`
15. **YPulse Gen Z Gaming Report 2026 & Adjust Mobile Trends 2026**

---

# 24. Antigravity Agent-Execution Controls and Context Management

### 24.1 Source of Truth
This specification (`Moxy-Play/MOXY_PLAY_ANTIGRAVITY_SPEC.md` v1.4) is the authoritative product and architectural source of truth. All design decisions must trace back to this document. Any deviation must be recorded in `Moxy-Play/docs/DECISIONS.md` with explicit owner approval.

### 24.2 Small Task Loop Discipline
To maintain absolute stability and quality:
1. Review specification section and trace requirements.
2. Formulate focused implementation plan.
3. Implement isolated code slice.
4. Execute unit and integration tests.
5. Run lint and typecheck.
6. Update documentation and traceability matrices.
7. Present verified results in handoff report.

### 24.3 Context Drift Prevention
At the start of every session:
- Read `Moxy-Play/MOXY_PLAY_ANTIGRAVITY_SPEC.md`.
- Read `Moxy-Play/docs/PROJECT_STATUS.md`.
- Read `Moxy-Play/docs/DECISIONS.md`.
- Inspect Git working tree.
- Resume from verified project state.

### 24.4 No False Completion
A phase is never declared complete because code exists or looks convincing. It is complete only when automated tests pass, invariants are validated, and evidence is recorded in `docs/PROJECT_STATUS.md`.

---

# 25. Final Product Recommendation

Moxy Play is engineered to become the premier social multiplayer gaming platform inside Telegram. By anchoring the architecture in server-authoritative validation, pure deterministic reducers, cryptographic server-side randomness, and atomic matchmaking, Moxy Play guarantees uncompromising fairness and resilience.

By launching 100% free-to-play with 6 polished, high-replayability games (XO, Ludo, Chess, RPS, Connect Four, and Quick Trivia), the platform eliminates onboarding friction, builds viral friend networks, and establishes community trust. The technical foundation is modular, typed, scalable, and audit-proof, ready to support millions of matches across Ethiopia and the world.
