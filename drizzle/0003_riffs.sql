CREATE TABLE `riff` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` integer NOT NULL,
	`number` integer NOT NULL,
	`section` text NOT NULL,
	`key` text NOT NULL,
	`page` integer,
	`tempo` integer DEFAULT 120 NOT NULL,
	`swing` integer DEFAULT 50 NOT NULL,
	`abc` text NOT NULL,
	`checked` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `source`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `riff_source_number_unique` ON `riff` (`source_id`,`number`);