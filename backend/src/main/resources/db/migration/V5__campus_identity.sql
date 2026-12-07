-- D-068：名片上的校园身份，全部可空（不填 = 不公开）。
ALTER TABLE player_cards
    ADD COLUMN campus_title text,
    ADD COLUMN college text,
    ADD COLUMN grade text,
    ADD COLUMN about text;
