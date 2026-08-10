CREATE TABLE `pins` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`icon` text DEFAULT 'pin' NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`city_name` text,
	`country_code` text,
	`country_name` text,
	`is_home` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pins_home_idx` ON `pins` (`is_home`);