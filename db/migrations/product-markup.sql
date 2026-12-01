BEGIN;

ALTER TABLE products ADD COLUMN IF NOT EXISTS markup numeric NOT NULL DEFAULT 0
  CHECK (markup >= 0 AND markup <> 'NaN'::numeric AND markup <> 'Infinity'::numeric AND markup < 1e10000::numeric AND markup = trunc(markup, 2));

COMMIT;
