set -e
pkill -f "src/index.ts" || true
bash /home/user/demo/reset.sh
cd /home/user/whatsapp-gateway && . /tmp/env.sh && (nohup npx tsx src/index.ts > /tmp/server.log 2>&1 &) ; sleep 7
node /home/user/demo/crawl.mjs | tail -1
node /home/user/demo/slim.mjs | head -1
