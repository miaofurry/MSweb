#!/bin/bash
# Prepare the MSweb component mirror on this NAS.
set -euo pipefail

DIR=/vol1/msweb-downloads
mkdir -p "$DIR"
chown user:Users "$DIR"
chmod 755 "$DIR"

cat > /etc/systemd/system/msweb-download.service <<'UNIT'
[Unit]
Description=MSweb component mirror (static downloads on :13141)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=user
Group=Users
WorkingDirectory=/vol1/msweb-downloads
ExecStart=/usr/bin/python3 -m http.server 13141 --bind 0.0.0.0 --directory /vol1/msweb-downloads
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable msweb-download.service
systemctl restart msweb-download.service
sleep 1
systemctl is-active msweb-download.service
ss -ltnp | grep 13141 || true
