ALTER TABLE "api_key" ADD COLUMN "kind" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
-- Until now every browser sign-in of a Flixa client created a key with this fixed name and
-- took one of the account's five key slots. Move those out of the manual quota. A key a user
-- created by hand under the same name moves too: it keeps working and stays revocable, and is
-- listed under "Connected apps".
UPDATE "api_key" SET "kind" = 'device' WHERE "name" = 'Flixa Extension';
