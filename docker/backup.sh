#!/bin/sh
# نسخة احتياطية يومية: قاعدة البيانات (pg_dump مضغوط) وملفات السير الذاتية (tar)،
# مع حذف النسخ الأقدم من BACKUP_KEEP_DAYS يومًا.
set -eu
mkdir -p /backups

# set -e لا يعمل داخل دالة تليها ||، فيُفحص كل أمر. نسخة لم تكتمل لا تُسجل ولا تحذف ما قبلها
run_backup() {
  stamp=$(date +%Y-%m-%d_%H%M)
  pg_dump --format=custom --file="/backups/db_${stamp}.dump.tmp" && mv "/backups/db_${stamp}.dump.tmp" "/backups/db_${stamp}.dump" || return 1
  tar -czf "/backups/files_${stamp}.tar.gz.tmp" -C /storage . && mv "/backups/files_${stamp}.tar.gz.tmp" "/backups/files_${stamp}.tar.gz" || return 1
  find /backups -type f \( -name 'db_*.dump' -o -name 'files_*.tar.gz' \) -mtime "+${BACKUP_KEEP_DAYS}" -delete
  # تظهر في صفحة حالة النظام. تعذر تسجيلها لا يُفشل النسخة
  psql -q -c "INSERT INTO \"SystemMark\" (key, at) VALUES ('backup', now() AT TIME ZONE 'UTC') ON CONFLICT (key) DO UPDATE SET at = excluded.at" || echo "[backup] not recorded"
  echo "[backup] done ${stamp}"
}

# نسخة عند أول تشغيل، ثم يوميًا في الساعة BACKUP_HOUR
run_backup || echo "[backup] failed"
while true; do
  now=$(date +%s)
  next=$(date -d "$(date +%Y-%m-%d) ${BACKUP_HOUR}:00" +%s 2>/dev/null || echo 0)
  [ "$next" -le "$now" ] && next=$((next + 86400))
  [ "$next" -eq 86400 ] && next=$((now + 86400))
  sleep $((next - now))
  run_backup || echo "[backup] failed"
done
