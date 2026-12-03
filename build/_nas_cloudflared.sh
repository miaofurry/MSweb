#!/bin/bash
# Install cloudflared from Cloudflare's apt repo and register the managed tunnel.
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
chmod 644 /usr/share/keyrings/cloudflare-main.gpg
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list
apt-get update -qq
apt-get install -y -qq cloudflared

cloudflared --version
# Managed tunnel: ingress/routes come from the Cloudflare dashboard.
cloudflared service install 'eyJhIjoiNWNjZjVlNzM0Mzc3YzliYzI4M2ZiOGViZDI3YzBjNDQiLCJ0IjoiZjQyNGJlMTctZTc2Zi00MTlhLWJlY2MtYWMzM2QzMjk0MzgwIiwicyI6IllqVTRNak14TW1ZdE1qUTFOaTAwTTJWaExUa3pabUV0TkdRNU56QXlNMlkyWldVeiJ9'
sleep 3
systemctl is-active cloudflared
systemctl status cloudflared --no-pager -l | head -20
