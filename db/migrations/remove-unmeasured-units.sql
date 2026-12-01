BEGIN;

LOCK TABLE measurement_unit, ingredients, product_ingredients, products IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE removed_units ON COMMIT DROP AS
SELECT id FROM measurement_unit
WHERE name IN (
  'A gosto', 'Caixa (cx)', 'Colher de café', 'Colher de chá (cc)',
  'Colher de sobremesa', 'Colher de sopa (cs)', 'Copo americano',
  'Fatia', 'Lata', 'Pitada', 'Xícara de chá (xíc)'
);

CREATE TEMP TABLE removed_ingredients ON COMMIT DROP AS
SELECT id FROM ingredients
WHERE id_measurement_unit IN (SELECT id FROM removed_units)
   OR id_recipe_measurement_unit IN (SELECT id FROM removed_units);

UPDATE products p SET cost_price = NULL, updated_at = NOW()
WHERE EXISTS (
  SELECT 1 FROM product_ingredients pi
  WHERE pi.product_id = p.id AND pi.ingredient_id IN (SELECT id FROM removed_ingredients)
)
AND NOT EXISTS (
  SELECT 1 FROM product_ingredients pi
  WHERE pi.product_id = p.id AND pi.ingredient_id NOT IN (SELECT id FROM removed_ingredients)
);

DELETE FROM product_ingredients
WHERE ingredient_id IN (SELECT id FROM removed_ingredients);

UPDATE ingredients SET deleted_at = NOW(), updated_at = NOW()
WHERE deleted_at IS NULL AND id IN (SELECT id FROM removed_ingredients);

UPDATE measurement_unit SET deleted_at = NOW()
WHERE deleted_at IS NULL AND id IN (SELECT id FROM removed_units);

COMMIT;
