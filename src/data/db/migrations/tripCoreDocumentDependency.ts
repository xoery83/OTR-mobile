export const tripCoreDocumentDependencyMigration = {
  id: 88,
  name: "core_document_item_dependency",
  sql: `
    ALTER TABLE trip_core_pending_intents ADD COLUMN item_dependency_operation_id TEXT;
    CREATE INDEX trip_core_item_dependency ON trip_core_pending_intents(account_id,trip_id,item_dependency_operation_id)
      WHERE item_dependency_operation_id IS NOT NULL;
    CREATE TRIGGER trip_core_item_dependency_immutable
    BEFORE UPDATE OF item_dependency_operation_id ON trip_core_pending_intents
    BEGIN SELECT RAISE(ABORT,'CORE_INTENT_IMMUTABLE'); END;
  `,
};
