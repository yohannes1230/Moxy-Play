UPDATE "referral_tokens" SET "expires_at" = "created_at" + interval '30 days' WHERE "expires_at" IS NULL;--> statement-breakpoint
ALTER TABLE "referral_tokens" ALTER COLUMN "expires_at" SET NOT NULL;
