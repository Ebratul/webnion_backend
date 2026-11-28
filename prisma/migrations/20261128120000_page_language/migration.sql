-- AlterTable
ALTER TABLE `pages` ADD COLUMN `language` VARCHAR(4) NOT NULL DEFAULT 'en';

-- Pages written before this showed the English text on the Bangla site when their Bangla was missing. A page with both a
-- Bangla title and Bangla content keeps both languages and the language button; any other page is an English page.
UPDATE `pages`
SET `language` = 'both'
WHERE COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`title`, '$.bn')), '') <> ''
  AND COALESCE(JSON_LENGTH(JSON_EXTRACT(`content`, '$.bn')), 0) > 0;
