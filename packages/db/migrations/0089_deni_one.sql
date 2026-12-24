CREATE TABLE "one_agents" (
	"user_id" text PRIMARY KEY NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"mode" text,
	"instructions" text DEFAULT '' NOT NULL,
	"summary" jsonb,
	"context_from_seq" bigint DEFAULT 0 NOT NULL,
	"unread" boolean DEFAULT false NOT NULL,
	"computer" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "one_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"catalog_id" text,
	"secret" text,
	"oauth" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"always_allow" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "one_memories" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "one_messages" (
	"user_id" text NOT NULL,
	"id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "one_messages_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"role" text NOT NULL,
	"parts" jsonb NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "one_messages_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "one_oauth_states" (
	"state" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"payload" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "one_schedules" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"instructions" text NOT NULL,
	"cron" text NOT NULL,
	"timezone" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "one_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"title" text NOT NULL,
	"schedule_id" text,
	"input" jsonb NOT NULL,
	"result" text,
	"error" text,
	"idempotency_key" text NOT NULL,
	"locked_by" text,
	"lease_expires_at" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "one_agents" ADD CONSTRAINT "one_agents_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_connections" ADD CONSTRAINT "one_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_memories" ADD CONSTRAINT "one_memories_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_messages" ADD CONSTRAINT "one_messages_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_oauth_states" ADD CONSTRAINT "one_oauth_states_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_schedules" ADD CONSTRAINT "one_schedules_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "one_tasks" ADD CONSTRAINT "one_tasks_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_connections_user_name_uidx" ON "one_connections" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "one_connections_user_idx" ON "one_connections" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "one_memories_user_idx" ON "one_memories" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "one_messages_user_seq_idx" ON "one_messages" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "one_oauth_states_expires_idx" ON "one_oauth_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "one_schedules_user_idx" ON "one_schedules" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "one_schedules_due_idx" ON "one_schedules" USING btree ("next_run_at") WHERE "one_schedules"."enabled" AND "one_schedules"."next_run_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "one_tasks_user_idempotency_uidx" ON "one_tasks" USING btree ("user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "one_tasks_claim_idx" ON "one_tasks" USING btree ("created_at") WHERE "one_tasks"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "one_tasks_lease_idx" ON "one_tasks" USING btree ("lease_expires_at") WHERE "one_tasks"."status" = 'running';--> statement-breakpoint
CREATE INDEX "one_tasks_user_created_idx" ON "one_tasks" USING btree ("user_id","created_at");