-- Uniquement dans la copie EXP-014.
-- Le marqueur de connexion indique que le code sait conserver la provenance.
-- Les sauvegardes et lectures restent possibles, y compris au retour en incident.
CREATE TRIGGER measure_writer_document_insert BEFORE INSERT ON documents
WHEN EXISTS(SELECT 1 FROM survey_documents) AND NOT EXISTS(
  SELECT 1 FROM pragma_function_list WHERE name='rivqo_meter_writer' AND builtin=0
)
BEGIN
  SELECT RAISE(ABORT, 'MEASURES_WRITER_REQUIRED');
END;

CREATE TRIGGER measure_writer_document_update BEFORE UPDATE ON documents
WHEN EXISTS(SELECT 1 FROM survey_documents) AND NOT EXISTS(
  SELECT 1 FROM pragma_function_list WHERE name='rivqo_meter_writer' AND builtin=0
)
BEGIN
  SELECT RAISE(ABORT, 'MEASURES_WRITER_REQUIRED');
END;

CREATE TRIGGER measure_writer_document_delete BEFORE DELETE ON documents
WHEN EXISTS(SELECT 1 FROM survey_documents) AND NOT EXISTS(
  SELECT 1 FROM pragma_function_list WHERE name='rivqo_meter_writer' AND builtin=0
)
BEGIN
  SELECT RAISE(ABORT, 'MEASURES_WRITER_REQUIRED');
END;
