CREATE TABLE `places` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'spot' NOT NULL,
	`parent_id` text,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`country_code` text,
	`country_name` text,
	`city_name` text,
	`osm_id` text,
	`wikidata_id` text,
	`photo_url` text,
	`photo_attribution` text,
	`photo_source` text,
	`photo_fetched_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `places_parent_idx` ON `places` (`parent_id`);--> statement-breakpoint
CREATE INDEX `places_kind_idx` ON `places` (`kind`);--> statement-breakpoint
CREATE INDEX `places_country_idx` ON `places` (`country_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `places_dedupe_idx` ON `places` (`kind`,`name`,`lat`,`lng`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`reset_at` integer NOT NULL,
	`blocked_until` integer
);
--> statement-breakpoint
CREATE INDEX `rate_limits_reset_idx` ON `rate_limits` (`reset_at`);--> statement-breakpoint
CREATE TABLE `trips` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`start_date` text,
	`end_date` text,
	`notes` text,
	`color` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `visits` (
	`id` text PRIMARY KEY NOT NULL,
	`place_id` text NOT NULL,
	`trip_id` text,
	`visited_on` text NOT NULL,
	`ended_on` text,
	`precision` text DEFAULT 'day' NOT NULL,
	`title` text,
	`notes` text,
	`rating` integer,
	`tags` text DEFAULT '[]' NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `visits_place_idx` ON `visits` (`place_id`);--> statement-breakpoint
CREATE INDEX `visits_trip_idx` ON `visits` (`trip_id`);--> statement-breakpoint
CREATE INDEX `visits_date_idx` ON `visits` (`visited_on`);--> statement-breakpoint
CREATE INDEX `visits_source_idx` ON `visits` (`source`);--> statement-breakpoint
CREATE TABLE `wishlist` (
	`id` text PRIMARY KEY NOT NULL,
	`place_id` text NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wishlist_place_idx` ON `wishlist` (`place_id`);