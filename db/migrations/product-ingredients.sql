BEGIN;

-- Execute ingredient-cost-price.sql first.
SELECT cost_price FROM ingredients LIMIT 0;
ALTER TABLE products ALTER COLUMN sale_price DROP NOT NULL;
ALTER TABLE products ALTER COLUMN cost_price DROP NOT NULL;

CREATE TABLE IF NOT EXISTS product_ingredients (
  product_id bigint NOT NULL REFERENCES products(id),
  ingredient_id bigint NOT NULL REFERENCES ingredients(id),
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (product_id, ingredient_id)
);
CREATE INDEX IF NOT EXISTS product_ingredients_ingredient_idx ON product_ingredients (ingredient_id);

COMMIT;
