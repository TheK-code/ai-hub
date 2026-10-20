const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'favicons');

const SERVICES = [
  { id: 'chatgpt',  favicon: 'https://chatgpt.com/favicon.ico' },
  { id: 'claude',   favicon: 'https://claude.ai/favicon.ico' },
  { id: 'gemini',   favicon: 'https://www.google.com/s2/favicons?domain=gemini.google.com&sz=64' },
  { id: 'doubao',   favicon: 'https://www.doubao.com/favicon.ico' },
  { id: 'kimi',     favicon: 'https://kimi.moonshot.cn/favicon.ico' },
  { id: 'tongyi',   favicon: 'https://img.alicdn.com/imgextra/i1/O1CN01AKUdEM1GlRajpmZnn_!!6000000000664-2-tps-512-512.png' },
  { id: 'wenxin',   favicon: 'https://www.google.com/s2/favicons?domain=yiyan.baidu.com&sz=64' },
  { id: 'zhipu',    favicon: 'https://chatglm.cn/img/assistant_logo.9b097e0a.png' },
  { id: 'deepseek', favicon: 'https://chat.deepseek.com/favicon.ico' },
  { id: 'poe',      favicon: 'https://poe.com/favicon.ico' },
  { id: 'grok',     favicon: 'https://grok.com/favicon.ico' },
  { id: 'copilot',  favicon: 'https://www.google.com/s2/favicons?domain=copilot.microsoft.com&sz=64' },
];

// Fallback: Google favicon service
function googleFavicon(domain) {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;
}

const FALLBACKS = {
  chatgpt:  googleFavicon('chatgpt.com'),
  claude:   googleFavicon('claude.ai'),
  doubao:   googleFavicon('doubao.com'),
  kimi:     googleFavicon('kimi.moonshot.cn'),
  deepseek: googleFavicon('chat.deepseek.com'),
  poe:      googleFavicon('poe.com'),
  grok:     googleFavicon('grok.com'),
};

function download(url, filePath, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) return reject(new Error('Too many redirects'));
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return download(res.headers.location, filePath, redirectCount + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const ws = fs.createWriteStream(filePath);
      res.pipe(ws);
      ws.on('finish', () => { ws.close(); resolve(); });
      ws.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(10000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

async function main() {
  for (const svc of SERVICES) {
    const outPath = path.join(OUT, `${svc.id}.png`);
    try {
      console.log(`Downloading ${svc.id} from ${svc.favicon}...`);
      await download(svc.favicon, outPath);
      const stat = fs.statSync(outPath);
      console.log(`  OK (${stat.size} bytes)`);
    } catch (e) {
      console.log(`  FAILED: ${e.message}`);
      // Try fallback
      if (FALLBACKS[svc.id]) {
        try {
          console.log(`  Trying fallback for ${svc.id}...`);
          await download(FALLBACKS[svc.id], outPath);
          const stat = fs.statSync(outPath);
          console.log(`  FALLBACK OK (${stat.size} bytes)`);
        } catch (e2) {
          console.log(`  FALLBACK FAILED: ${e2.message}`);
        }
      }
    }
  }
  // List results
  console.log('\nResults:');
  const files = fs.readdirSync(OUT);
  files.forEach(f => {
    const stat = fs.statSync(path.join(OUT, f));
    console.log(`  ${f}: ${stat.size} bytes`);
  });
}

main().catch(console.error);
