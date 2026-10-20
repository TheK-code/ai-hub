const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'favicons');

// Retry failed ones with alternative URLs
const RETRIES = [
  { id: 'tongyi',  urls: [
    'https://tongyi.aliyun.com/favicon.ico',
    'https://www.google.com/s2/favicons?domain=tongyi.aliyun.com&sz=64',
    'https://tongyi.aliyun.com/img/logo.png',
  ]},
  { id: 'wenxin',  urls: [
    'https://yiyan.baidu.com/favicon.ico',
    'https://www.google.com/s2/favicons?domain=baidu.com&sz=64',
    'https://gips0.baidu.com/it/u=3294627200,1398530038&fm=3074&app=3074&size=f24,24&type=normal&func=0',
  ]},
  { id: 'zhipu',   urls: [
    'https://chatglm.cn/favicon.ico',
    'https://www.google.com/s2/favicons?domain=chatglm.cn&sz=64',
    'https://www.google.com/s2/favicons?domain=zhipu.cn&sz=64',
  ]},
  { id: 'copilot', urls: [
    'https://copilot.microsoft.com/favicon.ico',
    'https://www.google.com/s2/favicons?domain=microsoft.com&sz=64',
    'https://img-prod-cms-rt-microsoft-com.akamaized.net/cms/api/am/imageFileData/RE1Mu3b?ver=5c31',
  ]},
];

function download(url, filePath, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) return reject(new Error('Too many redirects'));
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } }, (res) => {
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
  for (const svc of RETRIES) {
    const outPath = path.join(OUT, `${svc.id}.png`);
    let success = false;
    for (const url of svc.urls) {
      try {
        console.log(`Downloading ${svc.id} from ${url}...`);
        await download(url, outPath);
        const stat = fs.statSync(outPath);
        if (stat.size < 100) {
          console.log(`  Too small (${stat.size} bytes), trying next...`);
          continue;
        }
        console.log(`  OK (${stat.size} bytes)`);
        success = true;
        break;
      } catch (e) {
        console.log(`  FAILED: ${e.message}`);
      }
    }
    if (!success) {
      console.log(`  ALL FAILED for ${svc.id}`);
    }
  }
  // List final results
  console.log('\nFinal results:');
  const files = fs.readdirSync(OUT).sort();
  files.forEach(f => {
    const stat = fs.statSync(path.join(OUT, f));
    console.log(`  ${f}: ${stat.size} bytes`);
  });
}

main().catch(console.error);
