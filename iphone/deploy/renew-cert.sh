#!/usr/bin/env bash
# Renews the certificate of the iPhone app once it is due (run weekly by cron). Nginx Proxy Manager only renews its own.
sudo -n docker exec nginx_proxy_manager certbot renew --config /etc/letsencrypt.ini --work-dir /tmp/letsencrypt-lib --logs-dir /data/logs --cert-name earmark-iphone --deploy-hook "nginx -s reload" "$@" 2>&1 | tail -15 > ~/earmark-iphone/renew.log
