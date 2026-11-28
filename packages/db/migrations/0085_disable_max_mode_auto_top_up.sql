-- Max Mode credits are no longer sold and auto top-up no longer runs (the usage
-- engine has no top-up hook). Turn the setting off where it was left on, so the stored
-- state matches: the settings UI that could turn it off is gone.
UPDATE "max_mode_credit_account" SET "auto_top_up_enabled" = false WHERE "auto_top_up_enabled" = true;
