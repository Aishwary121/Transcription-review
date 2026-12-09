import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const assets = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['studio.css', 'text/css; charset=utf-8'],
  ['studio.js', 'text/javascript; charset=utf-8'],
  ['audio.js', 'text/javascript; charset=utf-8'],
  ['demo.js', 'text/javascript; charset=utf-8'],
  ['demo.wav', 'audio/wav'],
  ['transcript.js', 'text/javascript; charset=utf-8'],
  ['waveform.js', 'text/javascript; charset=utf-8'],
]);

const port = Number(process.env.VERBATIM_PORT || 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('VERBATIM_PORT must be between 1 and 65535.');
const origin = `http://127.0.0.1:${port}`;

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const name = request.url.split('?')[0].slice(1) || 'index.html';
  const contentType = assets.get(name);
  if (!contentType) { response.writeHead(404).end(); return; }
  const file = fileURLToPath(new URL(`./dist/${name}`, import.meta.url));
  try {
    const { size } = await stat(file);
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': size });
    if (request.method === 'HEAD') response.end();
    else {
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    }
  } catch { response.writeHead(404).end(); }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Open ${origin} if Verbatim is already running, or set VERBATIM_PORT to another port.`);
  else console.error(error.message);
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Verbatim is ready at ${origin}`);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    const browser = spawn('explorer.exe', [origin], { stdio: 'ignore', windowsHide: true });
    browser.on('error', () => console.log(`Open ${origin} in your browser.`));
    browser.unref();
  }
});
