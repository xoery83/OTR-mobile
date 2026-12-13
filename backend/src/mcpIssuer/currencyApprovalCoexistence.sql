-- Install with the candidate currency approval. Existing Delete-only environments
-- keep their current function definitions until the joint candidate is qualified.
BEGIN;

DO $scope_delete$
DECLARE
  entry record;
  definition text;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    (
      'public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)'::regprocedure,
      'WHERE operation_id=(request->>''operationId'')::uuid ORDER BY',
      'WHERE operation_id=(request->>''operationId'')::uuid AND actor_id=p_actor AND resource=(p_context->>''resource'') AND context#>>''{call,capabilityId}''=''otr.trip.delete'' ORDER BY'
    ),
    (
      'public.mcp_managed_l3_assert_lifecycle(uuid,uuid,text,uuid,jsonb,jsonb)'::regprocedure,
      'WHERE operation_id=p_operation ORDER BY',
      'WHERE operation_id=p_operation AND actor_id=p_actor AND resource=p_resource AND context#>>''{call,capabilityId}''=''otr.trip.delete'' ORDER BY'
    )
  ) AS patch(signature, old_clause, new_clause)
  LOOP
    definition := pg_get_functiondef(entry.signature);
    IF coalesce(array_length(string_to_array(definition, entry.old_clause), 1), 0) <> 2 THEN
      RAISE EXCEPTION 'MCP_CURRENCY_DELETE_AUTHORITY_DEFINITION_CHANGED';
    END IF;
    EXECUTE replace(definition, entry.old_clause, entry.new_clause);
  END LOOP;
END;
$scope_delete$;

COMMIT;
