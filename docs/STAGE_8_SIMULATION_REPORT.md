# MOXY PLAY — STAGE 8 PER-GAME SIMULATION REPORT

**Document Reference:** `docs/STAGE_8_SIMULATION_REPORT.md`  
**Date:** 3 December 2026  
**Branch:** `feature/stage-7-game-ui-frontend`  
**Controlling Specification:** `MOXY_PLAY_ANTIGRAVITY_SPEC.md` (v1.4 §20)

---

## 1. Methodology & Scope

Per Stage 8 Section 4.1:

- **Existing Automated Simulations Preserved (`pnpm simulate:all`):** 750 headless bot-vs-bot matches across all 6 engines (`>= 100` per game) with 100% deterministic replay verification (`0` state drift).
- **Stage 8 Edge-Case & Adversarial Suite (`packages/game-engine/src/stage8Simulations.test.ts`):** Targeted verification of legal/illegal actions, turn ownership, timeouts, simultaneous actions, Ludo Ethiopian ruleset, Chess Fischer clocks & draws, and Trivia masking + `NODE_ENV=production` `reviewed` gate.

---

## 2. Per-Game Results

| Game                       | Ruleset(s)                      | Automated Simulations |    Replay Pass Rate    | Stage 8 Edge Cases Verified (`stage8Simulations.test.ts`)                                                                                                                 |
| :------------------------- | :------------------------------ | :-------------------: | :--------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. XO (Tic-Tac-Toe)**    | `xo:v1`                         |          150          | **150 / 150 (100.0%)** | Out-of-turn rejection, occupied-cell rejection, `TIMEOUT_EXPIRED` completion, post-completion rejection, full replay determinism                                          |
| **2. Ludo**                | `standard-et-v1`, `quick-2p-v1` |    200 (100 + 100)    | **200 / 200 (100.0%)** | 6-to-exit yard rule, 6-bonus roll, triple-6 forfeit, 2-player/2-token `quick-2p-v1`, `TIMEOUT_EXPIRED` auto-pass, `DICE_ROLL` entropy replay                              |
| **3. Chess**               | `chess:standard-fide-v1`        |          100          | **100 / 100 (100.0%)** | Illegal move rejection, Fischer clock deduction + `+2000ms` increment, flag-fall timeout forfeit, threefold repetition (`chess.test.ts`)                                  |
| **4. Connect Four**        | `standard-7x6-v1`               |          100          | **100 / 100 (100.0%)** | Out-of-bounds column rejection, full-column (`COLUMN_FULL`) rejection, `TIMEOUT_EXPIRED` completion                                                                       |
| **5. Rock Paper Scissors** | `standard-commit-reveal-v1`     |          100          | **100 / 100 (100.0%)** | Dual-blind `COMMIT_CHOICE`, `maskStateForPlayer` opponent concealment, tampered `REVEAL_CHOICE` rejection, round scoring, `TIMEOUT_EXPIRED` forfeit                       |
| **6. Quick Trivia**        | `standard-5r-v1`                |          100          | **100 / 100 (100.0%)** | `NODE_ENV=production` `TRIVIA_REVIEW_REQUIRED` fail-closed gate, unique question selection, `correctOptionIndex` concealment (`null` in `ANSWERING`), speed bonus scoring |

**Total Automated Simulations:** `750 / 750` replays passed (`0` failed, `0` state drift, `12.88s` execution).  
**Stage 8 Adversarial Engine Suite:** `6 / 6` tests passed (`15ms`).
