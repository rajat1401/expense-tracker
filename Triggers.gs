// Triggers.gs — install/uninstall time-driven triggers.
//
// Two-script setup (yours + wife's, both writing the same shared Sheet):
//   • Run installTriggers()      in YOUR project  (ingest + daily + weekly digest).
//   • Run installIngestOnly()    in WIFE's project (ingest only — no digests,
//     otherwise you'd both get duplicate digest emails).

function installTriggers() {
  uninstallTriggers();
  ScriptApp.newTrigger('ingest').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('digest').timeBased().atHour(21).nearMinute(0).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('weeklyDigest').timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(20).nearMinute(30).inTimezone(TZ).create();
  Logger.log('Triggers installed: ingest every 15m, daily digest 21:00 IST, weekly digest Sunday 20:30 IST.');
}

function installIngestOnly() {
  uninstallTriggers();
  ScriptApp.newTrigger('ingest').timeBased().everyMinutes(15).create();
  Logger.log('Trigger installed: ingest every 15m (no digest on this account).');
}

function uninstallTriggers() {
  for (const t of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(t);
}
