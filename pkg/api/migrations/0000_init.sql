CREATE TABLE `fetches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`dt` text NOT NULL,
	`fetch` text NOT NULL,
	`status` text NOT NULL,
	`trigger` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`error` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fetches_partition` ON `fetches` (`dt`,`fetch`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`fetch_id` integer NOT NULL,
	`table_name` text NOT NULL,
	`filename` text NOT NULL,
	`bytes` integer NOT NULL,
	`rows` integer NOT NULL,
	FOREIGN KEY (`fetch_id`) REFERENCES `fetches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `files_filename` ON `files` (`filename`);