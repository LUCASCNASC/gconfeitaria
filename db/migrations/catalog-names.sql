BEGIN;

LOCK TABLE categories, brands, menus IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM categories WHERE deleted_at IS NULL GROUP BY name COLLATE "C" HAVING COUNT(*) > 1)
    OR EXISTS (SELECT 1 FROM brands WHERE deleted_at IS NULL GROUP BY name COLLATE "C" HAVING COUNT(*) > 1)
    OR EXISTS (SELECT 1 FROM menus WHERE deleted_at IS NULL GROUP BY name COLLATE "C" HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'Há nomes duplicados em categorias, marcas ou menus não excluídos. Resolva-os antes de aplicar esta migração.';
  END IF;
END $$;

CREATE UNIQUE INDEX categories_name_live_exact_idx ON categories (name COLLATE "C") WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX brands_name_live_exact_idx ON brands (name COLLATE "C") WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX menus_name_live_exact_idx ON menus (name COLLATE "C") WHERE deleted_at IS NULL;

COMMIT;
