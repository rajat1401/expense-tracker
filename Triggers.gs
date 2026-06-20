// Triggers.gs — install/uninstall time-driven triggers. Run installTriggers() once.

function installTriggers() {
  uninstallTriggers();
  ScriptApp.newTrigger('ingest').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('digest').timeBased().atHour(21).nearMinute(0).everyDays(1).inTimezone(TZ).create();
  Logger.log('Triggers installed: ingest every 15m, digest daily 21:00 IST.');
}

function uninstallTriggers() {
  for (const t of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(t);
}
