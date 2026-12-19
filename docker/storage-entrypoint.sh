#!/bin/sh
# يكتب صلاحيات S3 من متغيرات البيئة ثم يشغّل SeaweedFS بخادم واحد.
# لا يوجد وصول مجهول (anonymous): كل طلب يحتاج المفتاحين.
set -eu

mkdir -p /etc/seaweedfs
cat > /etc/seaweedfs/s3.json <<EOF
{
  "identities": [
    {
      "name": "app",
      "credentials": [
        { "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }
      ],
      "actions": ["Admin", "Read", "Write", "List", "Tagging"]
    }
  ]
}
EOF

exec weed server -dir=/data -s3 -s3.config=/etc/seaweedfs/s3.json -ip.bind=0.0.0.0
