#!/bin/sh
# نسخة احتياطية يومية: قاعدة البيانات (pg_dump مضغوط) وملفات السير الذاتية (tar)،
# مع حذف النسخ الأقدم من BACKUP_KEEP_DAYS يومًا.
set -eu
mkdir -p /backups

run_backup() {
  stamp=$(date +%Y-%m-%d_%H%M)
  pg_dump --format=custom --file="/backups/db_${stamp}.dump.tmp" && mv "/backups/db_${stamp}.dump.tmp" "/backups/db_${stamp}.dump"
  tar -czf "/backups/files_${stamp}.tar.gz.tmp" -C /storage . && mv "/backups/files_${stamp}.tar.gz.tmp" "/backups/files_${stamp}.tar.gz"
  find /backups -type f \( -name 'db_*.dump' -o -name 'files_*.tar.gz' \) -mtime "+${BACKUP_KEEP_DAYS}" -delete
  echo "[backup] done ${stamp}"
}

# نسخة عند أول تشغيل، ثم يوميًا في الساعة BACKUP_HOUR
run_backup
while true; do
  now=$(date +%s)
  next=$(date -d "$(date +%Y-%m-%d) ${BACKUP_HOUR}:00" +%s 2>/dev/null || echo 0)
  [ "$next" -le "$now" ] && next=$((next + 86400))
  [ "$next" -eq 86400 ] && next=$((now + 86400))
  sleep $((next - now))
  run_backup || echo "[backup] failed"
done
