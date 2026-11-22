ALTER TABLE "users" DROP CONSTRAINT "chk_users_status";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'NEW';--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "chk_users_status" CHECK ("users"."status" IN ('NEW', 'TERMS_PENDING', 'ACTIVE', 'SUSPENDED', 'DELETION_PENDING', 'DELETED'));