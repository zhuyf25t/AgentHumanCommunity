-- Keep V1 immutable. Preserve only existing, retired data in the upgrading database.
-- No archive table remains on a fresh install. Application code never reads the archive.
LOCK TABLE player_cards, skin_grants, invite_codes, map_invisible IN ACCESS EXCLUSIVE MODE;

CREATE TABLE retired_v1 AS
  SELECT 'player_cards'::text AS source, to_jsonb(c) AS original
  FROM (SELECT account_id, college, campus_identity FROM player_cards
        WHERE college IS NOT NULL OR campus_identity IS NOT NULL) c
  UNION ALL SELECT 'skin_grants', to_jsonb(g) FROM skin_grants g
  UNION ALL SELECT 'invite_codes', to_jsonb(i) FROM invite_codes i
  UNION ALL SELECT 'map_invisible', to_jsonb(m) FROM map_invisible m;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM retired_v1) THEN
    DROP TABLE retired_v1;
  END IF;
END $$;

ALTER TABLE player_cards DROP COLUMN college, DROP COLUMN campus_identity;
DROP TABLE skin_grants, invite_codes, map_invisible;
