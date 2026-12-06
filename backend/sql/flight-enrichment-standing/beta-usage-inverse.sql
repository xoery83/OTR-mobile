SET LOCAL search_path=public;
DO $flight_beta_inverse$
BEGIN
 IF encode(sha256(convert_to(pg_get_functiondef('public.cp_enrichment_validate_model_binding(jsonb,public.external_integration_calls,jsonb,boolean)'::regprocedure),'UTF8')),'hex') IS DISTINCT FROM '80486e1b7b9adb6d4d6a63d0fc1f5fb4aadd233082bbb1e67e59ef2cb81faddd' THEN RAISE EXCEPTION 'FLIGHT_BETA_USAGE_INVERSE_DRIFT: cp_enrichment_validate_model_binding'; END IF;
 IF encode(sha256(convert_to(pg_get_functiondef('public.flight_enrichment_mark_dispatch(jsonb,jsonb)'::regprocedure),'UTF8')),'hex') IS DISTINCT FROM 'bacb3e1ab5ae5de3e54e9ef427969f8171e135d34e872fc49eaac8d5f114e996' THEN RAISE EXCEPTION 'FLIGHT_BETA_USAGE_INVERSE_DRIFT: flight_enrichment_mark_dispatch'; END IF;
 IF encode(sha256(convert_to(pg_get_functiondef('public.flight_enrichment_reserve_step(jsonb,jsonb)'::regprocedure),'UTF8')),'hex') IS DISTINCT FROM '5641f06796058ca1481d607cb590149a4d569f11983abd6c18f2a927ff068827' THEN RAISE EXCEPTION 'FLIGHT_BETA_USAGE_INVERSE_DRIFT: flight_enrichment_reserve_step'; END IF;
END
$flight_beta_inverse$;
CREATE OR REPLACE FUNCTION public.cp_enrichment_validate_model_binding(b jsonb, r external_integration_calls, e jsonb, live boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare q jsonb:=b->'request'; p jsonb:=q->'policy_snapshot'; cfg public.intelligence_provider_configs;
 j public.flight_enrichment_requests; descriptor jsonb:=public.cp_enrichment_output_schema();
begin
 if not coalesce(public.cp14_keys(b,array['version','request','request_sha256','profile','profile_sha256'],array[]::text[])
 and b->'version'='1'::jsonb and octet_length(b::text)<=24576
 and b->'profile'=public.cp_enrichment_profile() and b->>'profile_sha256'=public.cp14_hash(b->'profile'),false)
 then raise exception 'ENRICHMENT_MODEL_PROFILE';end if;
 if not coalesce(public.cp14_keys(q,array['contract_version','task_id','logical_request_id','logical_idempotency_key','consumer_id','consumer_version','input','schema','policy_snapshot','policy_sha256'],array[]::text[])
 and q->>'contract_version'='otr-model-task-v1' and q->>'consumer_id'='flight-enrichment' and q->'consumer_version'='1'::jsonb
 and (q->>'task_id')::uuid=r.task_id and (q->>'logical_request_id')::uuid=r.task_id and (q->>'logical_idempotency_key')::uuid=r.task_id
 and b->>'request_sha256'=public.cp14_hash(q),false) then raise exception 'ENRICHMENT_MODEL_BINDING';end if;
 select * into j from public.flight_enrichment_requests where logical_request_id=r.task_id;
 if not found or j.account_id is distinct from r.account_id or j.actor_id is distinct from r.user_id
 or j.trip_id is distinct from r.trip_id or (live and j.state<>'CLAIMED') then raise exception 'ENRICHMENT_MODEL_PARENT';end if;
 if not coalesce(public.cp14_keys(q->'input',array['reference','sha256','byte_count'],array[]::text[])
 and (q->'input'->>'reference')::uuid=r.call_id and q->'input'->>'sha256'=r.input_sha256 and r.request_sha256=r.input_sha256
 and r.input_sha256 ~ '^[a-f0-9]{64}$' and jsonb_typeof(q->'input'->'byte_count')='number'
 and q->'input'->>'byte_count' ~ '^[0-9]+$' and (q->'input'->>'byte_count')::numeric between 1 and 24000
 and q->'schema'=jsonb_build_object('id',descriptor->>'id','version',1,'dialect',descriptor->>'dialect','sha256',public.cp14_hash(descriptor))
 and r.schema_sha256=public.cp14_hash(descriptor) and e->>'output_schema_sha256'=r.schema_sha256
 and e->>'envelope_sha256'=public.cp_enrichment_profile()->>'package_sha256'
 and e->>'policy_sha256'=public.cp14_hash(public.cp_enrichment_profile()),false)
 then raise exception 'ENRICHMENT_MODEL_INPUT_SCHEMA';end if;
 if not coalesce(public.cp14_keys(p,array['version','privacy','network_required','region','budget_currency','budget_nanos','route','max_attempts','deadline'],array[]::text[])
 and p->'version'='1'::jsonb and p->>'privacy'='REMOTE_ALLOWED' and p->'network_required'='true'::jsonb
 and p->'max_attempts'='1'::jsonb and p->>'budget_currency'='USD' and jsonb_typeof(p->'budget_nanos')='string'
 and p->>'budget_nanos' ~ '^[0-9]{1,60}$' and (p->>'budget_nanos')::numeric between 1 and 10000000
 and q->>'policy_sha256'=public.cp14_hash(p)
 and p->>'deadline' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$'
 and isfinite((p->>'deadline')::timestamptz) and (p->>'deadline')::timestamptz>j.created_at
 and (p->>'deadline')::timestamptz<=j.created_at+interval '13 seconds',false)
 then raise exception 'ENRICHMENT_MODEL_POLICY';end if;
 select * into cfg from public.intelligence_provider_configs where provider_config_id=r.provider_config_id;
 if not coalesce(cfg.integration_id=r.integration_id and cfg.provider_class='COMMERCIAL_REMOTE' and cfg.network_required
 and cfg.privacy_policy='REMOTE_ALLOWED' and cfg.data_region=p->>'region' and cfg.routing_class=p->>'route'
 and cfg.schema_output and exists(select 1 from jsonb_array_elements(cfg.schema_contracts) registered where registered='{"id":"flight-enrichment","version":1,"dialect":"otr"}'::jsonb)
 and 'TEXT'=any(cfg.modalities) and 'EXTRACT'=any(cfg.capabilities) and r.capability='EXTRACT'
 and r.environment='DEV' and r.integration_id='otr-flight-enrichment-v1' and r.task_class='FLIGHT_ENRICHMENT_V1'
 and r.call_kind='OUTBOUND_MODEL' and not r.shadow and r.shadow_of_call_id is null and r.import_id is null and r.invocation_id is null
 and r.attempt_sequence=1 and r.provider_id='DeepSeek' and r.model_id='deepseek-flash'
 and cfg.provider_id=r.provider_id and cfg.model_id=r.model_id and cfg.model_version=r.model_version
 and cfg.adapter_version=r.adapter_version and e->>'adapter_version'=r.adapter_version
 and r.model_version=public.cp_enrichment_profile()->>'expected_family',false)
 then raise exception 'ENRICHMENT_MODEL_SCOPE';end if;
 if live and (p->>'deadline')::timestamptz<=clock_timestamp() then raise exception 'ENRICHMENT_MODEL_DEADLINE';end if;
end $function$;
CREATE OR REPLACE FUNCTION public.flight_enrichment_mark_dispatch(context jsonb, command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s public.flight_activation_scopes;g public.flight_activation_account_grants;j public.flight_enrichment_requests;
 r public.external_integration_calls;h public.flight_call_resource_holds;m public.model_task_admissions; unpriced boolean;
begin
 if not public.cp14_keys(command,array['version','environment','request_id','request_sha256','integration_id','account_id','actor_id','trip_id','call_id','expected_revision','publication_fence'],array[]::text[])
 or command->>'environment' is distinct from 'DEV' or command->>'integration_id' is distinct from 'otr-flight-enrichment-v1'
 then raise exception 'ENRICHMENT_DISPATCH_INPUT';end if;
 perform public.cp14_context(context,command,'flight_enrichment_mark_dispatch',array['otr_external_integration_call_gateway'],null);
 s:=public.cp_enrichment_live_scope((command->>'actor_id')::uuid,(command->>'account_id')::uuid,(command->>'trip_id')::uuid);
 select * into r from public.external_integration_calls where call_id=(command->>'call_id')::uuid and integration_id=s.integration_id
 and account_id=(command->>'account_id')::uuid and user_id=(command->>'actor_id')::uuid and trip_id=(command->>'trip_id')::uuid for update;
 if not found or r.task_class<>'FLIGHT_ENRICHMENT_V1' or r.dispatch_state<>'RESERVED' or r.execution_certainty<>'NOT_STARTED'
 or r.row_revision is distinct from (command->>'expected_revision')::bigint or r.publication_fence is distinct from (command->>'publication_fence')::bigint
 then raise exception 'ENRICHMENT_DISPATCH_FENCE';end if;
 select * into j from public.flight_enrichment_requests where logical_request_id=r.task_id for update;
 if not found or j.account_id is distinct from r.account_id or j.actor_id is distinct from r.user_id or j.trip_id is distinct from r.trip_id
 or j.state<>'CLAIMED' or j.created_at+interval '13 seconds'<=clock_timestamp() then raise exception 'ENRICHMENT_DISPATCH_PARENT';end if;
 select * into h from public.flight_call_resource_holds where call_id=r.call_id;
 if s.expires_at = 'infinity'::timestamptz then
  g.revision := 0;
 else
  select * into g from public.flight_activation_account_grants where scope_id=s.scope_id and account_id=r.account_id;
 end if;
 unpriced:=r.capability='EXTRACT' AND r.price_schedule_id IS NULL AND (session_user='otr_external_integration_call_gateway' AND coalesce(current_setting('otr.ai_cost_guard',true)='off',false)); if h.call_id is null or h.scope_id is distinct from s.scope_id or h.scope_revision is distinct from s.revision
 or h.scope_sha256 is distinct from s.scope_sha256 or h.grant_revision is distinct from g.revision
 or h.currency is distinct from 'USD' or (CASE WHEN unpriced THEN h.worst_cost_nanos<>0 OR h.price_schedule_id IS DISTINCT FROM s.price_schedule_id ELSE h.worst_cost_nanos>s.call_cost_nanos OR h.price_schedule_id IS DISTINCT FROM r.price_schedule_id END)
 or h.execution_pins is distinct from s.pins or h.execution_pins_sha256 is distinct from public.cp14_hash(h.execution_pins)
 then raise exception 'ENRICHMENT_DISPATCH_HOLD';end if;
 if r.capability='SEARCH' then
  if r.call_kind<>'GENERIC_API' or r.model_id is not null or r.provider_config_id is not null
  or r.price_schedule_id is distinct from (s.pins->>'search_price_schedule_id')::uuid or h.input_ceiling<>0 or h.output_ceiling<>0
  then raise exception 'ENRICHMENT_SEARCH_SCOPE';end if;
 elsif r.capability='EXTRACT' then
  select * into m from public.model_task_admissions where call_id=r.call_id and account_id=r.account_id and integration_id=r.integration_id and task_id=r.task_id;
  if not found or h.input_ceiling<>24000 or h.output_ceiling<>1200 or r.provider_config_id is distinct from s.provider_config_id
  or m.currency is distinct from 'USD' OR (NOT unpriced AND (r.price_schedule_id IS DISTINCT FROM s.price_schedule_id OR h.worst_cost_nanos>m.max_cost_nanos))
  then raise exception 'ENRICHMENT_MODEL_ADMISSION_REQUIRED';end if;
  perform public.cp_enrichment_validate_model_binding(jsonb_build_object('version',1,'request',m.request_snapshot,'request_sha256',m.request_sha256,'profile',m.profile_snapshot,'profile_sha256',m.profile_sha256),r,h.execution_pins,true);
 else raise exception 'ENRICHMENT_DISPATCH_CAPABILITY';end if;
 perform public.cp14_call_admission(r,false);
 update public.external_integration_calls set dispatch_state='MAY_HAVE_STARTED',execution_certainty='RUNNING',row_revision=row_revision+1,
 dispatch_marked_at=clock_timestamp() where call_id=r.call_id returning * into r;
 return to_jsonb(r);
end $function$;
CREATE OR REPLACE FUNCTION public.flight_enrichment_reserve_step(context jsonb, command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s public.flight_activation_scopes;g public.flight_activation_account_grants;j public.flight_enrichment_requests;
 r public.external_integration_calls;u public.external_integration_usage_events;p public.intelligence_provider_configs;
 dto jsonb:=command->'advisory_request';body jsonb;user_body jsonb;kind text:=command->>'kind';cap text;
 now_at timestamptz;day date;price_id uuid;worst numeric;input_rate numeric;output_rate numeric;remaining numeric;
 policy jsonb;q jsonb;binding jsonb;parent_search public.external_integration_calls; unpriced boolean := kind='EXTRACTION' AND (session_user='otr_external_integration_call_gateway' AND coalesce(current_setting('otr.ai_cost_guard',true)='off',false));
begin
 if not public.cp14_keys(command,array['version','environment','request_id','request_sha256','integration_id','account_id','actor_id','trip_id','idempotency_key','logical_sha256','kind','step_id','call_id','input_reference','input_sha256','input_byte_count','provider_body','advisory_request','scope_id','scope_revision','scope_sha256','grant_revision'],array[]::text[])
 or command->>'environment' is distinct from 'DEV' or command->>'integration_id' is distinct from 'otr-flight-enrichment-v1'
 or kind not in ('SEARCH','EXTRACTION') or kind is null
 or (command->>'call_id')::uuid is null or (command->>'input_reference')::uuid is distinct from (command->>'call_id')::uuid
 or jsonb_typeof(command->'provider_body') is distinct from 'string'
 or octet_length(command->>'provider_body') not between 1 and 24000
 or jsonb_typeof(command->'input_byte_count') is distinct from 'number'
 or command->>'input_byte_count' !~ '^[0-9]+$'
 or (command->>'input_byte_count')::integer<>octet_length(command->>'provider_body')
 or command->>'input_sha256' is distinct from encode(extensions.digest(convert_to(command->>'provider_body','UTF8'),'sha256'),'hex')
 then raise exception 'ENRICHMENT_STEP_INPUT';end if;
 perform public.cp14_context(context,command,'flight_enrichment_reserve_step',array['otr_external_integration_call_gateway'],null);
 s:=public.cp_enrichment_live_scope((command->>'actor_id')::uuid,(command->>'account_id')::uuid,(command->>'trip_id')::uuid);
 if s.expires_at = 'infinity'::timestamptz then
  g.revision := 0;
 else
  select * into g from public.flight_activation_account_grants where scope_id=s.scope_id and account_id=(command->>'account_id')::uuid;
 end if;
 if s.scope_id is distinct from (command->>'scope_id')::uuid or s.revision is distinct from (command->>'scope_revision')::bigint
 or s.scope_sha256 is distinct from command->>'scope_sha256' or g.revision is distinct from (command->>'grant_revision')::bigint
 then raise exception 'ENRICHMENT_STEP_SCOPE_CHANGED';end if;
 select * into j from public.flight_enrichment_requests where account_id=(command->>'account_id')::uuid and actor_id=(command->>'actor_id')::uuid and idempotency_key=command->>'idempotency_key' for update;
 if not found or j.trip_id is distinct from (command->>'trip_id')::uuid or j.logical_sha256 is distinct from command->>'logical_sha256'
 or j.state<>'CLAIMED' or j.created_at+interval '13 seconds'<=clock_timestamp()
 or j.logical_sha256 is distinct from public.cp14_hash(dto)
 or command->>'step_id' is distinct from encode(extensions.digest(convert_to(j.account_id::text||':'||j.actor_id::text||':'||j.logical_sha256||':'||kind,'UTF8'),'sha256'),'hex')
 then raise exception 'ENRICHMENT_STEP_PARENT';end if;
 if not coalesce(public.cp14_keys(dto,array['version','requestId','idempotencyKey','mode','draft','flightNumber','departureLocalDate','knownFields'],array['context'])
 and dto->>'version'='otr-flight-enrichment/1' and dto->>'idempotencyKey'=j.idempotency_key
 and dto->>'requestId' ~ '^[A-Za-z0-9._:-]{1,128}$' and dto->>'mode' in ('CREATE','EDIT')
 and dto->>'flightNumber' ~ '^[A-Z0-9]{2,3}[0-9]{1,5}[A-Z]?$'
 and dto->>'departureLocalDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 and to_char((dto->>'departureLocalDate')::date,'YYYY-MM-DD')=dto->>'departureLocalDate'
 and jsonb_typeof(dto->'knownFields')='object' and octet_length(dto::text)<=8192,false)
 then raise exception 'ENRICHMENT_ADVISORY_REQUEST';end if;
 cap:=case when kind='SEARCH' then 'SEARCH' else 'EXTRACT' end;
 if exists(select 1 from public.external_integration_calls where account_id=j.account_id and integration_id=s.integration_id and task_id=j.logical_request_id and capability=cap and task_class='FLIGHT_ENRICHMENT_V1')
 then raise exception 'ENRICHMENT_STEP_ALREADY_RESERVED';end if;
 body:=(command->>'provider_body')::jsonb;
 if kind='SEARCH' then
  if not coalesce(public.cp14_keys(body,array['query','count','need_content'],array[]::text[])
  and jsonb_typeof(body->'query')='string' and length(body->>'query') between 1 and 128
  and left(body->>'query',length(dto->>'flightNumber')+11)=(dto->>'flightNumber')||' '||(dto->>'departureLocalDate')
  and body->'count'='5'::jsonb and body->'need_content'='true'::jsonb,false)
  then raise exception 'ENRICHMENT_SEARCH_PROTOCOL';end if;
  price_id:=(s.pins->>'search_price_schedule_id')::uuid;
  select ceil(price_per_quantity*1000000000/unit_quantity) into strict worst from public.external_integration_price_schedule_units
  where price_schedule_id=price_id and measurement_unit='successful_search_requests';
 else
  select * into parent_search from public.external_integration_calls where account_id=j.account_id and integration_id=s.integration_id and task_id=j.logical_request_id and capability='SEARCH' and task_class='FLIGHT_ENRICHMENT_V1';
  if not found or parent_search.dispatch_state<>'TERMINAL' or parent_search.execution_certainty<>'TERMINAL'
  or not exists(select 1 from public.external_integration_usage_events where call_id=parent_search.call_id and observation_kind='COMPLETION' and status='SUCCEEDED')
  then raise exception 'ENRICHMENT_SEARCH_NOT_COMPLETE';end if;
  if not coalesce(public.cp14_keys(body,array['model','max_tokens','response_format','messages'],array[]::text[])
  and body->>'model'='deepseek-flash' and body->'max_tokens'='1200'::jsonb and body->'response_format'='{"type":"json_object"}'::jsonb
  and jsonb_typeof(body->'messages')='array' and jsonb_array_length(body->'messages')=2
  and public.cp14_keys(body->'messages'->0,array['role','content'],array[]::text[])
  and public.cp14_keys(body->'messages'->1,array['role','content'],array[]::text[])
  and body->'messages'->0->>'role'='system' and body->'messages'->1->>'role'='user'
  and encode(extensions.digest(convert_to(body->'messages'->0->>'content','UTF8'),'sha256'),'hex')=public.cp_enrichment_prompt_sha256(),false)
  then raise exception 'ENRICHMENT_EXTRACTION_PROTOCOL';end if;
  user_body:=(body->'messages'->1->>'content')::jsonb;
  if not coalesce(public.cp14_keys(user_body,array['query','evidence'],array[]::text[])
  and user_body->'query'=(dto-array['version','requestId','idempotencyKey','mode','draft'])
  and jsonb_typeof(user_body->'evidence')='array' and jsonb_array_length(user_body->'evidence') between 1 and 5,false)
  then raise exception 'ENRICHMENT_EXTRACTION_QUERY';end if;
  IF unpriced THEN price_id:=NULL; worst:=0;
  ELSE
  price_id:=s.price_schedule_id;
  select greatest(max(price_per_quantity*1000000000/unit_quantity) filter(where measurement_unit='input_tokens'),max(price_per_quantity*1000000000/unit_quantity) filter(where measurement_unit='cached_input_tokens')),
  max(price_per_quantity*1000000000/unit_quantity) filter(where measurement_unit='output_tokens') into input_rate,output_rate
  from public.external_integration_price_schedule_units where price_schedule_id=price_id;
  if input_rate is null or output_rate is null then raise exception 'ENRICHMENT_PRICE_DIMENSION';end if;
  worst:=ceil(24000*input_rate+1200*output_rate);
  END IF;
 end if;
 IF unpriced THEN remaining:=10000000;
 ELSE
 remaining:=10000000-coalesce((select sum(h.worst_cost_nanos) from public.flight_call_resource_holds h join public.external_integration_calls c using(call_id)
 where c.account_id=j.account_id and c.integration_id=s.integration_id and c.task_id=j.logical_request_id),0);
 END IF;
 now_at:=clock_timestamp();day:=(now_at at time zone 'UTC')::date;
 if NOT unpriced AND (worst>remaining or worst>s.call_cost_nanos
 or worst+coalesce((select sum(worst_cost_nanos) from public.flight_call_resource_holds where account_id=j.account_id and admission_day=day),0)>s.account_day_cost_nanos
 or worst+coalesce((select sum(worst_cost_nanos) from public.flight_call_resource_holds where admission_day=day),0)>s.dev_day_cost_nanos)
 then raise exception 'ENRICHMENT_BUDGET';end if;
 if (select count(*) from public.flight_call_resource_holds h join public.external_integration_calls c using(call_id) where h.account_id=j.account_id and (c.dispatch_state<>'TERMINAL' or c.execution_certainty='UNKNOWN'))>=s.concurrent_account
 or (select count(*) from public.flight_call_resource_holds where account_id=j.account_id and admission_day=day)>=s.account_daily
 or (select count(*) from public.flight_call_resource_holds where admission_day=day)>=s.dev_daily
 or (select count(*) from public.flight_call_resource_holds where provider_id='DeepSeek' and admission_day=day)>=s.provider_daily
 then raise exception 'ENRICHMENT_RESOURCE_LIMIT';end if;
 r:=jsonb_populate_record(null::public.external_integration_calls,jsonb_build_object(
 'call_id',(command->>'call_id')::uuid,'integration_id',s.integration_id,'environment','DEV',
 'provider_config_id',case when kind='EXTRACTION' then s.provider_config_id else null end,'provider_id','DeepSeek',
 'model_id',case when kind='EXTRACTION' then 'deepseek-flash' else null end,'model_version',case when kind='EXTRACTION' then s.expected_family else null end,
 'adapter_version','otr-flight-enrichment-v1','config_version',s.integration_version,'configuration_sha256',s.configuration_sha256,
 'account_id',j.account_id,'user_id',j.actor_id,'trip_id',j.trip_id,'task_id',j.logical_request_id,'attempt_id',(command->>'call_id')::uuid,
 'fallback_chain_id',j.logical_request_id,'attempt_sequence',1,'request_id',(command->>'request_id')::uuid,'idempotency_key',(command->>'call_id')::uuid,
 'request_sha256',command->>'input_sha256','input_sha256',command->>'input_sha256','schema_sha256',case when kind='EXTRACTION' then public.cp14_hash(public.cp_enrichment_output_schema()) else null end,
 'capability',cap,'task_class','FLIGHT_ENRICHMENT_V1','call_kind',case when kind='EXTRACTION' then 'OUTBOUND_MODEL' else 'GENERIC_API' end,
 'shadow',false,'price_schedule_id',price_id,'admitted_at',now_at,'admission_sha256',context->>'request_sha256',
 'publication_fence',1,'row_revision',1,'dispatch_state','RESERVED','execution_certainty','NOT_STARTED'));
 perform public.cp14_call_admission(r,true);
 insert into public.external_integration_calls select r.*;
 u:=jsonb_populate_record(null::public.external_integration_usage_events,jsonb_build_object(
 'observation_id',r.call_id,'call_id',r.call_id,'observation_key','start','observation_version',1,'observation_kind','START','measurement_mode','NONE',
 'observed_at',now_at,'received_at',now_at,'status','STARTED','other_units','{}'::jsonb,'provider_extension','{}'::jsonb,
 'usage_quality','UNKNOWN','unit_quality','{}'::jsonb,'price_schedule_id',price_id,'currency','USD','cost_quality','UNKNOWN',
 'observation_sha256',public.cp14_hash(jsonb_build_object('call_id',r.call_id,'request_sha256',r.request_sha256,'kind',kind))));
 insert into public.external_integration_usage_events select u.*;
 insert into public.flight_call_resource_holds values(r.call_id,s.scope_id,s.revision,s.scope_sha256,j.account_id,g.revision,'DeepSeek',day,
 case when kind='EXTRACTION' then 24000 else 0 end,case when kind='EXTRACTION' then 1200 else 0 end,worst,'USD',CASE WHEN unpriced THEN s.price_schedule_id ELSE price_id END,s.pins,public.cp14_hash(s.pins));
 if kind='EXTRACTION' then
  select * into p from public.intelligence_provider_configs where provider_config_id=s.provider_config_id;
  policy:=jsonb_build_object('version',1,'privacy','REMOTE_ALLOWED','network_required',true,'region',p.data_region,'route',p.routing_class,
  'budget_currency','USD','budget_nanos',(remaining::numeric(60,0))::text,'max_attempts',1,'deadline',to_char((j.created_at+interval '13 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  q:=jsonb_build_object('contract_version','otr-model-task-v1','task_id',j.logical_request_id,'logical_request_id',j.logical_request_id,'logical_idempotency_key',j.logical_request_id,
  'consumer_id','flight-enrichment','consumer_version',1,'input',jsonb_build_object('reference',r.call_id,'sha256',r.input_sha256,'byte_count',(command->>'input_byte_count')::integer),
  'schema',jsonb_build_object('id',public.cp_enrichment_output_schema()->>'id','version',1,'dialect',public.cp_enrichment_output_schema()->>'dialect','sha256',r.schema_sha256),
  'policy_snapshot',policy,'policy_sha256',public.cp14_hash(policy));
  binding:=jsonb_build_object('version',1,'request',q,'request_sha256',public.cp14_hash(q),'profile',public.cp_enrichment_profile(),'profile_sha256',public.cp14_hash(public.cp_enrichment_profile()));
  insert into public.model_task_admissions values(j.account_id,s.integration_id,j.logical_request_id,j.logical_request_id,j.logical_request_id,'otr-model-task-v1',q,public.cp14_hash(q),public.cp_enrichment_profile(),public.cp14_hash(public.cp_enrichment_profile()),public.cp14_hash(policy),'USD',remaining,(policy->>'deadline')::timestamptz,r.call_id,now_at);
 end if;
 return jsonb_build_object('call',to_jsonb(r),'hold_nanos',worst::text,'model_binding',binding);
end $function$;
