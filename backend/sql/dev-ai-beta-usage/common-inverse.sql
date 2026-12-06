-- Run only after restoring both owning workloads.
DROP FUNCTION public.cp14_beta_owned_call_admission(
  public.external_integration_calls,public.flight_activation_scopes,bigint
);
DROP FUNCTION public.cp14_standing_beta_unlimited(public.flight_activation_scopes);
