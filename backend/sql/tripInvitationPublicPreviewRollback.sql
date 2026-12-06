-- Close the public preview runtime before removing its sole database entry point.
BEGIN;
DROP FUNCTION public.trip_invitation_public_preview(uuid,uuid,text);
COMMIT;
