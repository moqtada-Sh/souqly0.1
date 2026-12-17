-- Undo 001. 003 references users, so roll back 003 first (migrate.js down does it in order).
DROP TABLE IF EXISTS users;
