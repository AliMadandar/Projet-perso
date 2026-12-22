-- Uniquement dans la copie d'expérience. Les brouillons ont leur propre
-- écriture atomique et peuvent modifier ou retirer le rattachement.
CREATE TRIGGER carry_measure_provenance AFTER INSERT ON revisions
WHEN NEW.version > 1 AND NEW.status <> 'Brouillon'
BEGIN
  INSERT INTO survey_documents(document_id, version, survey_id)
    SELECT document_id, NEW.version, survey_id
    FROM survey_documents
    WHERE document_id = NEW.document_id AND version = NEW.version - 1;

  INSERT INTO measure_links(document_id, version, survey_id, ordinal, line_key,
    room_id, room_version, calc_id, source_hash, quantity, unit)
    SELECT document_id, NEW.version, survey_id, ordinal, line_key, room_id,
      room_version, calc_id, source_hash, quantity, unit
    FROM measure_links
    WHERE document_id = NEW.document_id AND version = NEW.version - 1;
END;
