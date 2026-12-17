-- Relay Service Desk — MySQL 8 database bootstrap
-- Run once as a MySQL administrator, e.g.:
--   mysql -u root -p < database/create_database.sql
-- Change the password below (and DATABASE_URL in backend/.env) before using outside local development.

CREATE DATABASE IF NOT EXISTS itsm_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'itsm_user'@'localhost' IDENTIFIED BY 'itsm_password';
GRANT ALL PRIVILEGES ON itsm_db.* TO 'itsm_user'@'localhost';
FLUSH PRIVILEGES;
