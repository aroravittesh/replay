-- Puts Aurex's TEST data back to the same starting point. Refuses to run anywhere but the test database
DO $$ BEGIN
  IF current_database() <> 'aurex_test' THEN RAISE EXCEPTION 'Not the test database: %', current_database(); END IF;
END $$;
BEGIN;
DELETE FROM portfolios;
UPDATE users SET risk_preference = 'MEDIUM';
INSERT INTO portfolios (id, user_id, name)
  SELECT '11111111-1111-4111-8111-111111111111', id, 'Growth' FROM users ORDER BY created_at LIMIT 1;
INSERT INTO holdings (portfolio_id, symbol, asset_type, quantity, avg_price) VALUES
  ('11111111-1111-4111-8111-111111111111', 'MSFT', 'STOCK', 5, 300),
  ('11111111-1111-4111-8111-111111111111', 'BTC', 'CRYPTO', 0.5, 40000);
COMMIT;
