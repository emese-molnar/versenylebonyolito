-- adatbázis-séma (MySQL 8)
-- futtatás: mysql -u root -p < database/schema.sql
-- figyelem: a meglévő adatbázist törli és újra létrehozza!

DROP DATABASE IF EXISTS versenylebonyolito;
CREATE DATABASE versenylebonyolito
  CHARACTER SET utf8mb4 COLLATE utf8mb4_hungarian_ci;
USE versenylebonyolito;

-- lebonyolítási formátumok (referenciatábla)
CREATE TABLE tournament_formats (
  format_id        INT          NOT NULL,
  code             VARCHAR(20)  NOT NULL,
  name             VARCHAR(60)  NOT NULL,
  description      VARCHAR(255) NULL,
  min_participants INT          NOT NULL DEFAULT 2,
  is_elimination   TINYINT(1)   NOT NULL DEFAULT 0,  -- kieséses ágrajz-e
  individual_entry TINYINT(1)   NOT NULL DEFAULT 0,  -- egyéni nevezés (DYP)
  PRIMARY KEY (format_id),
  UNIQUE KEY uq_format_code (code)
) ENGINE=InnoDB;

INSERT INTO tournament_formats
  (format_id, code, name, description, min_participants, is_elimination, individual_entry) VALUES
  (1, 'SKO',    'Egyenes kiesés',          'Egy vereség után kiesik a résztvevő.', 2, 1, 0),
  (2, 'DKO',    'Kétvereséges kiesés',     'A második vereség után esik ki a résztvevő; fő ág és vigaszág.', 3, 1, 0),
  (3, 'DYP',    'Monster-DYP',             'Egyéni nevezés, fordulónként új párok 2v2-ben, utána opcionális rájátszás.', 4, 0, 1),
  (4, 'RR',     'Körmérkőzés',             'Mindenki mindenkivel játszik (egy- vagy kétkörös).', 2, 0, 0),
  (5, 'SWISS',  'Svájci rendszer',         'Fix számú forduló, azonos pontszámúak játszanak egymással.', 2, 0, 0),
  (6, 'GROUPS', 'Csoportkör + rájátszás',  'Körmérkőzéses csoportok, a legjobbak kieséses ágrajzra kerülnek.', 4, 0, 0);

-- felhasználók
CREATE TABLE users (
  user_id    INT          NOT NULL AUTO_INCREMENT,
  username   VARCHAR(50)  NOT NULL,
  lastname   VARCHAR(50)  NOT NULL,
  firstname  VARCHAR(50)  NOT NULL,
  email      VARCHAR(100) NOT NULL,
  password   VARCHAR(255) NOT NULL,   -- scrypt hash
  privacy_accepted_at TIMESTAMP NULL, -- ÁSZF és tájékoztató elfogadása
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB;

-- versenyek
CREATE TABLE tournaments (
  tournament_id     INT          NOT NULL AUTO_INCREMENT,
  name              VARCHAR(100) NOT NULL,
  format_id         INT          NOT NULL,
  status            TINYINT      NOT NULL DEFAULT 0,  -- 0 előkészület, 1 folyamatban, 2 lezárult
  organizer_id      INT          NULL,
  public_code       CHAR(8)      NOT NULL,            -- publikus link kódja
  sport             VARCHAR(50)  NULL,
  description       VARCHAR(500) NULL,
  event_date        DATE         NULL,
  registration_open TINYINT(1)   NOT NULL DEFAULT 1,  -- online nevezés nyitva
  -- pontozás
  sets_to_win       TINYINT      NULL,                -- nyert szettek száma (NULL = szabad)
  points_win        TINYINT      NOT NULL DEFAULT 3,
  points_draw       TINYINT      NOT NULL DEFAULT 1,
  points_loss       TINYINT      NOT NULL DEFAULT 0,
  allow_draw        TINYINT(1)   NOT NULL DEFAULT 0,
  -- formátumfüggő beállítások
  rounds_count      INT          NULL,   -- fordulók száma, körmérkőzésnél a körök (1 vagy 2)
  group_count       INT          NULL,   -- csoportok száma (csoportkör)
  advance_count     INT          NULL,   -- továbbjutók száma
  playoff_format_id INT          NULL,   -- rájátszás formátuma (1 = SKO, 2 = DKO)
  current_stage     TINYINT      NOT NULL DEFAULT 1,  -- 1 = alapszakasz, 2 = rájátszás
  created_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tournament_id),
  UNIQUE KEY uq_tournaments_code (public_code),
  KEY idx_tournaments_organizer (organizer_id),
  CONSTRAINT fk_tournaments_format   FOREIGN KEY (format_id)         REFERENCES tournament_formats (format_id),
  CONSTRAINT fk_tournaments_playoff  FOREIGN KEY (playoff_format_id) REFERENCES tournament_formats (format_id),
  CONSTRAINT fk_tournaments_organizer FOREIGN KEY (organizer_id)     REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- verseny résztvevői (user_id NULL = vendég)
CREATE TABLE tournament_participants (
  participant_id INT         NOT NULL AUTO_INCREMENT,
  tournament_id  INT         NOT NULL,
  user_id        INT         NULL,
  display_name   VARCHAR(101) NOT NULL,  -- teljes név (fióktörlés után is megmarad)
  created_at     TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (participant_id),
  UNIQUE KEY uq_participant_user (tournament_id, user_id),
  KEY idx_participants_user (user_id),
  CONSTRAINT fk_participants_tournament FOREIGN KEY (tournament_id) REFERENCES tournaments (tournament_id) ON DELETE CASCADE,
  CONSTRAINT fk_participants_user       FOREIGN KEY (user_id)       REFERENCES users (user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- csapatok (DYP-nél ideiglenesek is)
CREATE TABLE teams (
  team_id       INT         NOT NULL AUTO_INCREMENT,
  tournament_id INT         NOT NULL,
  team_name     VARCHAR(210) NULL,
  seed_position INT         NULL,
  group_number  INT         NULL,                -- csoport sorszáma
  stage         TINYINT     NOT NULL DEFAULT 1,  -- szakasz
  is_temporary  TINYINT(1)  NOT NULL DEFAULT 0,  -- DYP: egy meccsre sorsolt páros
  PRIMARY KEY (team_id),
  KEY idx_teams_tournament (tournament_id),
  CONSTRAINT fk_teams_tournament FOREIGN KEY (tournament_id) REFERENCES tournaments (tournament_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- csapattagok (kapcsolótábla)
CREATE TABLE teammates (
  team_id        INT NOT NULL,
  participant_id INT NOT NULL,
  PRIMARY KEY (team_id, participant_id),
  KEY idx_teammates_participant (participant_id),
  CONSTRAINT fk_teammates_team        FOREIGN KEY (team_id)        REFERENCES teams (team_id) ON DELETE CASCADE,
  CONSTRAINT fk_teammates_participant FOREIGN KEY (participant_id) REFERENCES tournament_participants (participant_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- mérkőzések (winner/loser_next_match: továbbjutási élek)
CREATE TABLE matches (
  match_id           INT        NOT NULL AUTO_INCREMENT,
  tournament_id      INT        NOT NULL,
  stage              TINYINT    NOT NULL DEFAULT 1,
  group_number       INT        NULL,
  round_number       INT        NOT NULL,
  bracket_position   INT        NOT NULL DEFAULT 0,   -- sorrend a fordulón belül
  team1_id           INT        NULL,                 -- NULL = erőnyerő / még nem ismert
  team2_id           INT        NULL,
  score1             INT        NULL,                 -- NULL = még nincs eredmény
  score2             INT        NULL,
  status             TINYINT    NOT NULL DEFAULT 0,   -- 0 = lejátszandó, 1 = lezárt
  is_loosers_bracket TINYINT(1) NOT NULL DEFAULT 0,   -- DKO vigaszág
  is_grand_final     TINYINT    NOT NULL DEFAULT 0,   -- DKO: 1 = nagydöntő, 2 = újrajátszott döntő
  winner_next_match  INT        NULL,
  winner_next_slot   TINYINT    NULL,                 -- 1 = team1 hely, 2 = team2 hely
  loser_next_match   INT        NULL,
  loser_next_slot    TINYINT    NULL,
  updated_at         TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (match_id),
  KEY idx_matches_tournament (tournament_id, stage, round_number),
  KEY idx_matches_team1 (team1_id),
  KEY idx_matches_team2 (team2_id),
  KEY idx_matches_wnext (winner_next_match),
  KEY idx_matches_lnext (loser_next_match),
  CONSTRAINT fk_matches_tournament FOREIGN KEY (tournament_id)     REFERENCES tournaments (tournament_id) ON DELETE CASCADE,
  CONSTRAINT fk_matches_team1      FOREIGN KEY (team1_id)          REFERENCES teams (team_id) ON DELETE SET NULL,
  CONSTRAINT fk_matches_team2      FOREIGN KEY (team2_id)          REFERENCES teams (team_id) ON DELETE SET NULL,
  CONSTRAINT fk_matches_wnext      FOREIGN KEY (winner_next_match) REFERENCES matches (match_id) ON DELETE SET NULL,
  CONSTRAINT fk_matches_lnext      FOREIGN KEY (loser_next_match)  REFERENCES matches (match_id) ON DELETE SET NULL
) ENGINE=InnoDB;
