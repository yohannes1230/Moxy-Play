-- 0005_canonical_games.sql: Seed six canonical games with deterministic IDs
INSERT INTO "games" ("id", "slug", "name", "description", "category", "min_players", "max_players", "rules_version", "is_enabled", "sort_order")
VALUES
  ('10000000-0000-0000-0000-000000000001', 'xo', 'XO (Tic-Tac-Toe)', 'Classic 3x3 Tic-Tac-Toe', 'QUICK', 2, 2, 'v1', true, 1),
  ('10000000-0000-0000-0000-000000000002', 'ludo', 'Ludo', 'Classic Board Race Game', 'BOARD', 2, 4, 'standard-et-v1', true, 2),
  ('10000000-0000-0000-0000-000000000003', 'chess', 'Chess', 'Standard FIDE Chess', 'STRATEGY', 2, 2, 'standard-fide-v1', true, 3),
  ('10000000-0000-0000-0000-000000000004', 'connect-four', 'Connect Four', '7x6 Vertical Disc Drop', 'STRATEGY', 2, 2, 'standard-7x6-v1', true, 4),
  ('10000000-0000-0000-0000-000000000005', 'rps', 'Rock Paper Scissors', 'Dual-blind simultaneous moves', 'QUICK', 2, 2, 'standard-commit-reveal-v1', true, 5),
  ('10000000-0000-0000-0000-000000000006', 'trivia', 'Quick Trivia', 'Fast-paced multiplayer trivia', 'PARTY', 2, 8, 'standard-5r-v1', true, 6)
ON CONFLICT ("id") DO UPDATE SET
  "slug" = EXCLUDED."slug",
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "category" = EXCLUDED."category",
  "min_players" = EXCLUDED."min_players",
  "max_players" = EXCLUDED."max_players",
  "rules_version" = EXCLUDED."rules_version",
  "is_enabled" = true,
  "sort_order" = EXCLUDED."sort_order";
