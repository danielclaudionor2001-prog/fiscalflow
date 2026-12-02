ALTER TABLE "NfeHomologationDocument" DROP CONSTRAINT "NfeHomologationDocument_key_check";
ALTER TABLE "NfeHomologationDocument" ADD CONSTRAINT "NfeHomologationDocument_key_check" CHECK ("accessKey" ~ '^(35|42)[0-9]{18}55[0-9]{22}$');
ALTER INDEX "NfeHomologationDocument_organizationId_environment_series_numbe" RENAME TO "NfeDocument_environment_series_number_key";
ALTER INDEX "NfeHomologationDocument_organizationId_environment_accessKey_ke" RENAME TO "NfeDocument_environment_accessKey_key";
ALTER INDEX "NfeHomologationDocument_organizationId_id_environment_key" RENAME TO "NfeDocument_environment_id_key";
ALTER INDEX "NfeHomologationAction_organizationId_environment_identifier_key" RENAME TO "NfeAction_environment_identifier_key";
-- Never relabel a stored note/event as the other fiscal environment.
CREATE FUNCTION "nfe_environment_immutable"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
  IF NEW."environment" IS DISTINCT FROM OLD."environment" THEN
    RAISE EXCEPTION 'NF-e environment is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$body$;
CREATE TRIGGER "NfeDocument_environment_immutable" BEFORE UPDATE OF "environment" ON "NfeHomologationDocument" FOR EACH ROW EXECUTE FUNCTION "nfe_environment_immutable"();
CREATE TRIGGER "NfeAction_environment_immutable" BEFORE UPDATE OF "environment" ON "NfeHomologationAction" FOR EACH ROW EXECUTE FUNCTION "nfe_environment_immutable"();
