CREATE TABLE surveys (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL
) STRICT;
CREATE TABLE rooms (
  id TEXT PRIMARY KEY NOT NULL,
  survey_id TEXT NOT NULL REFERENCES surveys(id),
  version INTEGER NOT NULL CHECK (version > 0),
  archived INTEGER NOT NULL CHECK (archived IN (0,1)),
  UNIQUE (id, survey_id)
) STRICT;
CREATE TABLE room_revisions (
  room_id TEXT NOT NULL,
  room_version INTEGER NOT NULL CHECK (room_version > 0),
  survey_id TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  PRIMARY KEY (room_id, room_version),
  UNIQUE (room_id, room_version, survey_id),
  FOREIGN KEY (room_id, survey_id) REFERENCES rooms(id, survey_id)
) STRICT;
CREATE TABLE survey_documents (
  document_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  survey_id TEXT NOT NULL REFERENCES surveys(id),
  PRIMARY KEY (document_id, version),
  UNIQUE (document_id, version, survey_id),
  FOREIGN KEY (document_id, version) REFERENCES revisions(document_id, version)
) STRICT;
CREATE TABLE measure_links (
  document_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  survey_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 149),
  line_key TEXT NOT NULL,
  room_id TEXT NOT NULL,
  room_version INTEGER NOT NULL,
  calc_id TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  unit TEXT NOT NULL CHECK (unit IN ('m²','ml')),
  PRIMARY KEY (document_id, version, line_key),
  UNIQUE (document_id, version, ordinal),
  FOREIGN KEY (document_id, version, survey_id) REFERENCES survey_documents(document_id, version, survey_id),
  FOREIGN KEY (room_id, room_version, survey_id) REFERENCES room_revisions(room_id, room_version, survey_id)
) STRICT;
CREATE TABLE meter_requests (
  actor_id INTEGER NOT NULL REFERENCES users(id),
  request_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  document_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  response TEXT NOT NULL CHECK (json_valid(response)),
  PRIMARY KEY (actor_id, request_id),
  FOREIGN KEY (document_id, version) REFERENCES revisions(document_id, version)
) STRICT;
