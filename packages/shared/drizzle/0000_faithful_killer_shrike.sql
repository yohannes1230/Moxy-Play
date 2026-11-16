CREATE TABLE "admin_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"reason" text NOT NULL,
	"metadata_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"sequence_number" integer NOT NULL,
	"action_id" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" uuid,
	"event_type" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_match_sequence" UNIQUE("match_id","sequence_number"),
	CONSTRAINT "uq_match_action" UNIQUE("match_id","action_id"),
	CONSTRAINT "chk_actor_integrity" CHECK (("game_events"."actor_type" = 'PLAYER' AND "game_events"."actor_user_id" IS NOT NULL) OR ("game_events"."actor_type" = 'SYSTEM' AND "game_events"."actor_user_id" IS NULL)),
	CONSTRAINT "chk_game_events_actor_type" CHECK ("game_events"."actor_type" IN ('PLAYER', 'SYSTEM')),
	CONSTRAINT "chk_game_events_sequence" CHECK ("game_events"."sequence_number" >= 0)
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"min_players" integer DEFAULT 2 NOT NULL,
	"max_players" integer DEFAULT 2 NOT NULL,
	"category" text NOT NULL,
	"rules_version" text DEFAULT 'v1' NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "games_slug_unique" UNIQUE("slug"),
	CONSTRAINT "chk_games_players" CHECK ("games"."min_players" > 0 AND "games"."max_players" >= "games"."min_players"),
	CONSTRAINT "chk_games_category" CHECK ("games"."category" IN ('BOARD', 'STRATEGY', 'QUICK', 'PARTY', 'CARD')),
	CONSTRAINT "chk_games_sort_order" CHECK ("games"."sort_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"payment_id" uuid,
	"entry_type" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text DEFAULT 'ETB' NOT NULL,
	"reference" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ledger_entries_type" CHECK ("ledger_entries"."entry_type" IN ('DEPOSIT', 'FEE', 'STAKE_RESERVATION', 'PRIZE_PAYOUT', 'REFUND', 'WITHDRAWAL')),
	CONSTRAINT "chk_ledger_entries_amount" CHECK ("ledger_entries"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "match_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"state_version" integer NOT NULL,
	"state_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_match_snapshot_version" UNIQUE("match_id","state_version"),
	CONSTRAINT "chk_match_snapshots_state_version" CHECK ("match_snapshots"."state_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"ruleset_version" text NOT NULL,
	"state_version" integer DEFAULT 0 NOT NULL,
	"active_deadline_at" timestamp with time zone,
	"status" text DEFAULT 'IN_PROGRESS' NOT NULL,
	"result" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "chk_matches_status" CHECK ("matches"."status" IN ('IN_PROGRESS', 'COMPLETED', 'ABANDONED', 'DISPUTED')),
	CONSTRAINT "chk_matches_state_version" CHECK ("matches"."state_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_order_id" text NOT NULL,
	"provider_transaction_id" text,
	"amount_minor" bigint NOT NULL,
	"currency" text DEFAULT 'ETB' NOT NULL,
	"product_code" text NOT NULL,
	"status" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_provider_order_id_unique" UNIQUE("provider_order_id"),
	CONSTRAINT "chk_payments_status" CHECK ("payments"."status" IN ('CREATED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
	CONSTRAINT "chk_payments_amount" CHECK ("payments"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "phone_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"phone_e164_encrypted" text NOT NULL,
	"phone_hash" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"verified_at" timestamp with time zone,
	"provider_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_phone_verifications_status" CHECK ("phone_verifications"."status" IN ('PENDING', 'VERIFIED', 'FAILED', 'REVOKED'))
);
--> statement-breakpoint
CREATE TABLE "referrals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referrer_user_id" uuid NOT NULL,
	"referred_user_id" uuid NOT NULL,
	"referral_code_hash" text NOT NULL,
	"attributed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"qualified_at" timestamp with time zone,
	CONSTRAINT "referrals_referred_user_id_unique" UNIQUE("referred_user_id")
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reporter_user_id" uuid NOT NULL,
	"reported_user_id" uuid NOT NULL,
	"room_id" uuid,
	"reason" text NOT NULL,
	"details" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "chk_reports_status" CHECK ("reports"."status" IN ('PENDING', 'RESOLVED', 'DISMISSED'))
);
--> statement-breakpoint
CREATE TABLE "room_players" (
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"status" text DEFAULT 'JOINED' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "room_players_room_id_user_id_pk" PRIMARY KEY("room_id","user_id"),
	CONSTRAINT "uq_room_seat" UNIQUE("room_id","seat"),
	CONSTRAINT "chk_room_players_status" CHECK ("room_players"."status" IN ('JOINED', 'READY', 'PLAYING', 'LEFT', 'DISCONNECTED')),
	CONSTRAINT "chk_room_players_seat" CHECK ("room_players"."seat" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"host_user_id" uuid NOT NULL,
	"room_code_hash" text NOT NULL,
	"invite_token_hash" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"visibility" text DEFAULT 'PUBLIC' NOT NULL,
	"max_players" integer NOT NULL,
	"room_version" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "rooms_room_code_hash_unique" UNIQUE("room_code_hash"),
	CONSTRAINT "rooms_invite_token_hash_unique" UNIQUE("invite_token_hash"),
	CONSTRAINT "chk_rooms_status" CHECK ("rooms"."status" IN ('WAITING', 'READY', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
	CONSTRAINT "chk_rooms_visibility" CHECK ("rooms"."visibility" IN ('PUBLIC', 'PRIVATE')),
	CONSTRAINT "chk_rooms_max_players" CHECK ("rooms"."max_players" >= 2),
	CONSTRAINT "chk_rooms_room_version" CHECK ("rooms"."room_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "user_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"consent_type" text NOT NULL,
	"policy_version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "user_stats" (
	"user_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"games_played" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"draws" integer DEFAULT 0 NOT NULL,
	"rating" integer DEFAULT 1200 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_stats_user_id_game_id_pk" PRIMARY KEY("user_id","game_id"),
	CONSTRAINT "chk_user_stats_non_negative" CHECK ("user_stats"."games_played" >= 0 AND "user_stats"."wins" >= 0 AND "user_stats"."losses" >= 0 AND "user_stats"."draws" >= 0 AND "user_stats"."rating" >= 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"telegram_user_id" bigint NOT NULL,
	"telegram_username" text,
	"display_name" text NOT NULL,
	"avatar_url" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_telegram_user_id_unique" UNIQUE("telegram_user_id"),
	CONSTRAINT "chk_users_status" CHECK ("users"."status" IN ('NEW', 'TERMS_PENDING', 'ACTIVE', 'SUSPENDED', 'DELETED'))
);
--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_snapshots" ADD CONSTRAINT "match_snapshots_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_verifications" ADD CONSTRAINT "phone_verifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_user_id_users_id_fk" FOREIGN KEY ("referrer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referred_user_id_users_id_fk" FOREIGN KEY ("referred_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reported_user_id_users_id_fk" FOREIGN KEY ("reported_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_players" ADD CONSTRAINT "room_players_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_players" ADD CONSTRAINT "room_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_host_user_id_users_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_consents" ADD CONSTRAINT "user_consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_stats" ADD CONSTRAINT "user_stats_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_admin_audit_logs_admin_user_id" ON "admin_audit_logs" USING btree ("admin_user_id");--> statement-breakpoint
CREATE INDEX "idx_admin_audit_logs_target" ON "admin_audit_logs" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "idx_game_events_actor_user_id" ON "game_events" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "idx_game_events_replay" ON "game_events" USING btree ("match_id","sequence_number");--> statement-breakpoint
CREATE INDEX "idx_ledger_entries_user_id" ON "ledger_entries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_ledger_entries_payment_id" ON "ledger_entries" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "idx_matches_room_id" ON "matches" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "idx_matches_game_id" ON "matches" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "idx_payments_user_id" ON "payments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_phone_verifications_user_id" ON "phone_verifications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_phone_verifications_hash" ON "phone_verifications" USING btree ("phone_hash");--> statement-breakpoint
CREATE INDEX "idx_referrals_referrer_user_id" ON "referrals" USING btree ("referrer_user_id");--> statement-breakpoint
CREATE INDEX "idx_reports_reporter_user_id" ON "reports" USING btree ("reporter_user_id");--> statement-breakpoint
CREATE INDEX "idx_reports_reported_user_id" ON "reports" USING btree ("reported_user_id");--> statement-breakpoint
CREATE INDEX "idx_reports_room_id" ON "reports" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "idx_reports_reviewed_by" ON "reports" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX "idx_room_players_user_id" ON "room_players" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_rooms_game_id" ON "rooms" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "idx_rooms_host_user_id" ON "rooms" USING btree ("host_user_id");--> statement-breakpoint
CREATE INDEX "idx_user_consents_user_id" ON "user_consents" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_user_stats_game_id" ON "user_stats" USING btree ("game_id");