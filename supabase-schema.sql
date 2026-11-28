-- Merkley Mayhem — Supabase Schema
-- Run this in the Supabase SQL editor to set up the database.
-- WARNING: drops and recreates all tables.

DROP TABLE IF EXISTS answers CASCADE;
DROP TABLE IF EXISTS players CASCADE;
DROP TABLE IF EXISTS games   CASCADE;

-- ============================================================
-- Tables
-- ============================================================

CREATE TABLE games (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code            TEXT        UNIQUE NOT NULL,
  status               TEXT        NOT NULL DEFAULT 'waiting',  -- waiting | active | ended
  current_question     INT         NOT NULL DEFAULT 0,
  question_phase       TEXT        NOT NULL DEFAULT 'voting',   -- voting | reveal
  questions            JSONB       NOT NULL DEFAULT '[]',       -- [{text, choices:[a,b], duration}]
  timer_ends_at        TIMESTAMPTZ,
  timer_paused         BOOLEAN     NOT NULL DEFAULT false,
  timer_remaining_secs INT         NOT NULL DEFAULT 0,
  resolved_through     INT         NOT NULL DEFAULT -1          -- last question index with scores applied
);

CREATE TABLE players (
  id          UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     UUID    NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  device_id   TEXT    NOT NULL,
  score       NUMERIC NOT NULL DEFAULT 0,
  last_delta  NUMERIC NOT NULL DEFAULT 0,
  UNIQUE(game_id, device_id)
);

CREATE TABLE answers (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id         UUID        NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id       UUID        NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  question_index  INT         NOT NULL,
  choice          INT         NOT NULL,   -- 0 or 1
  submitted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(game_id, player_id, question_index)
);

-- ============================================================
-- Realtime
-- ============================================================

ALTER PUBLICATION supabase_realtime ADD TABLE games;
ALTER PUBLICATION supabase_realtime ADD TABLE players;
ALTER PUBLICATION supabase_realtime ADD TABLE answers;

-- ============================================================
-- Row Level Security (permissive — party game, no auth needed)
-- ============================================================

ALTER TABLE games   ENABLE ROW LEVEL SECURITY;
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE answers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "games_all"   ON games   FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "players_all" ON players FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "answers_all" ON answers FOR ALL USING (true) WITH CHECK (true);

-- ============================================================
-- RPC: create_game
-- Creates a new game with the given questions and returns the room code.
-- p_questions: JSONB array, e.g. [{"text":"...","choices":["A","B"],"duration":30}]
-- ============================================================

CREATE OR REPLACE FUNCTION create_game(p_questions JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_code    TEXT;
  v_attempt INT := 0;
BEGIN
  LOOP
    v_code := upper(substring(md5(random()::text || clock_timestamp()::text), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM games WHERE room_code = v_code);
    v_attempt := v_attempt + 1;
    IF v_attempt > 20 THEN RAISE EXCEPTION 'Could not generate unique room code'; END IF;
  END LOOP;

  INSERT INTO games (room_code, questions) VALUES (v_code, p_questions);
  RETURN v_code;
END;
$$;

GRANT EXECUTE ON FUNCTION create_game(JSONB) TO anon, authenticated;
