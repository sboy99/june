ALTER TABLE `memory_ops` ADD `op_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `memory_ops_user_key_idx` ON `memory_ops` (`user_id`,`op_key`);