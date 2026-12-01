-- CreateTable
CREATE TABLE `blog_topics` (
    `id` VARCHAR(191) NOT NULL,
    `topic` VARCHAR(300) NOT NULL,
    `category` JSON NULL,
    `selected` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(10) NOT NULL DEFAULT 'waiting',
    `postId` VARCHAR(191) NULL,
    `error` VARCHAR(500) NULL,
    `startedAt` DATETIME(3) NULL,
    `doneAt` DATETIME(3) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `blog_topics_selected_status_sortOrder_idx`(`selected`, `status`, `sortOrder`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
