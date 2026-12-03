# Quick Trivia Editorial Review Checklist

All questions in `packages/game-engine/src/trivia/questions.ts` ship with `reviewed: false` until verified by a human editor. Outside `development` and `test` environments, the Trivia engine only serves questions with `reviewed: true`.

## Before Setting `reviewed: true`

1. **Factual Accuracy**: Verify the answer against two independent authoritative sources (encyclopedia, official statistical/historical record, or recognized textbook).
2. **Unambiguous Wording**: Confirm that exactly one of the four options is defensibly correct and that distractors are plausible but clearly false.
3. **Language & Orthography**:
   - **English (`en`)**: Check spelling, grammar, and clear phrasing for international and Ethiopian players.
   - **Amharic (`am`)**: Verify Ge'ez (Ethiopic) script spelling, terminology, and readability on mobile Telegram WebView fonts.
4. **Cultural & Regional Sensitivity**: Confirm no offensive stereotypes, partisan political framing, or region-locked ambiguity.
5. **Time-Stability**: Avoid time-sensitive facts (e.g., "current officeholder") unless anchored to a specific year or historical milestone.
6. **Schema & Lint Check**: Run `pnpm --filter @moxy-play/game-engine exec vitest run src/trivia/questions.test.ts` after flipping `reviewed: true`.
