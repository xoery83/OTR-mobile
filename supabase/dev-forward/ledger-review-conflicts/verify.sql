-- Read-only preflight and postflight. Returns aggregate function metadata, no business rows.
SELECT expected.signature,
       p.oid IS NOT NULL AS exists,
       CASE encode(sha256(convert_to(pg_get_functiondef(p.oid), 'UTF8')), 'hex')
         WHEN expected.before_sha256 THEN 'EXPECTED_PREIMAGE'
         WHEN expected.after_sha256 THEN 'EXPECTED_POSTIMAGE'
         ELSE 'DIFFERS_OR_MISSING'
       END AS definition_state,
       pg_get_userbyid(p.proowner) AS owner,
       p.proacl AS execute_acl,
       p.prosecdef AS security_definer,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec
FROM (VALUES
    ('public.act_on_ledger_review_finding(uuid,uuid,uuid,text,bigint,text,text)', '652b0e81c6589b4aa818443c1bf272f59e480aed159a2ba3e1e0d2a2ccd4cda7', 'cc26671175258510cd2429eb729ad4c3d8da1e2101c6e728f4c7f5000f083cb0'),
    ('public.act_on_ledger_review_finding_v2(uuid,uuid,uuid,text,bigint,bigint,text,text)', '3df64883d1a735246fec212e8388a1a4db3ce5b55b9ac558bb9f060b7e211dad', 'a90e536ca227322a838319277a429af8ada6a67fd5f60ad36d71ecc8fe7ed21d'),
    ('public.reconcile_ledger_review_v2(uuid,jsonb,jsonb)', 'edb67ae4ea6d540802da25a548685fdd1d3478f4902f049861aff056455e0ec2', '4311803cc57b328147dc11517eeb01236dd88f1331411d661189b6abfeba7c54'),
    ('public.ledger_raise_human_review_finding_3a(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid,bigint,text,uuid)', '1fac52d317833b5989c9613bd47f31531685c7f102e6a3f91dfcac976c51ebea', '03de840ae187b97f506d3340224b5aa7f24659ab4b8e54b6486953a2baf93cd4')
) AS expected(signature, before_sha256, after_sha256)
LEFT JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)
ORDER BY expected.signature;
