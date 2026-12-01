BEGIN;

ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS cost_price numeric(10,2);

COMMIT;
