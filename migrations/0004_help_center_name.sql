-- The default site name uses American spelling. A site still on the old default gets the new one.
alter table settings alter column site_name set default 'Help center';
update settings set site_name = 'Help center' where site_name = 'Help centre';
