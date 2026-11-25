-- Every statement the app runs has a 15 second deadline. Set on the database rather than on each
-- connection, because the pooled connection refuses startup parameters.
do $$
begin
  execute format('alter database %I set statement_timeout = %L', current_database(), '15s');
exception when insufficient_privilege then
  begin
    execute format('alter role %I set statement_timeout = %L', current_user, '15s');
  exception when insufficient_privilege then
    raise warning 'statement_timeout not set: the app role may not change it';
  end;
end $$;
