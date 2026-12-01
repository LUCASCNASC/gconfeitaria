BEGIN;

ALTER TABLE ingredients
  ADD COLUMN IF NOT EXISTS id_recipe_measurement_unit bigint REFERENCES measurement_unit(id) ON DELETE RESTRICT;

COMMIT;
