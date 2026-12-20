CREATE TABLE IF NOT EXISTS `push_subscriptions` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`notify_hour` integer DEFAULT 9 NOT NULL,
	`kinds` text DEFAULT '["onThisDay"]' NOT NULL,
	`discreet` integer DEFAULT true NOT NULL,
	`last_sent_on` text,
	`label` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
