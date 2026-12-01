BEGIN;

ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS conversion_factor numeric;

COMMIT;
