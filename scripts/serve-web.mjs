import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const types = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.map': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml; charset=utf-8',
};

function parseHeadersFile(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (line.startsWith('/')) {
      const directoryRule = line.endsWith('*');
      const pattern = directoryRule ? line.slice(0, -1) : line;
      const matches = directoryRule ? (path) => path.startsWith(pattern) : (path) => path === pattern;
      rules.push({ matches, headers: {} });
    } else {
      const index = line.indexOf(':');
      if (index < 1 || !rules.length) throw new Error('Invalid _headers file.');
      rules.at(-1).headers[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
  }
  return rules;
}

export async function startStaticServer({ directory, basePath = '', applyHeaders = true, port = 0, host = '127.0.0.1' }) {
  const root = resolve(directory);
  const rules = applyHeaders ? parseHeadersFile(await readFile(resolve(root, '_headers'), 'utf8')) : [];
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end();
      const url = new URL(request.url, 'http://localhost');
      if (basePath && url.pathname === basePath) return response.writeHead(308, { Location: `${basePath}/${url.search}` }).end();
      if (!url.pathname.startsWith(`${basePath}/`)) return response.writeHead(404).end();
      const path = decodeURIComponent(url.pathname.slice(basePath.length));
      if (path === '/_headers') return response.writeHead(404).end();
      const filename = resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`);
      if (!filename.startsWith(`${root}${sep}`)) return response.writeHead(404).end();
      const file = await stat(filename).catch(() => undefined);
      if (file?.isDirectory()) return response.writeHead(308, { Location: `${url.pathname}/${url.search}` }).end();
      if (!file?.isFile()) return response.writeHead(404).end();

      const headers = Object.assign({
        'Content-Type': types[extname(filename)] ?? 'application/octet-stream',
        'Content-Length': file.size,
        'Cache-Control': 'no-cache',
      }, ...rules.filter((rule) => rule.matches(path)).map((rule) => rule.headers));
      response.writeHead(200, headers);
      if (request.method === 'HEAD') response.end();
      else createReadStream(filename).on('error', () => response.destroy()).pipe(response);
    } catch {
      if (!response.headersSent) response.writeHead(400).end();
      else response.destroy();
    }
  });
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, done);
  });
  return { server, url: `http://${host}:${server.address().port}${basePath}/` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    directory: { type: 'string', default: 'apps/web/build' }, host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '4173' }, 'no-headers': { type: 'boolean' },
  } });
  const { url } = await startStaticServer({
    directory: values.directory, host: values.host, port: Number(values.port),
    basePath: process.env.VEILMETRY_BASE_PATH, applyHeaders: !values['no-headers'],
  });
  process.stdout.write(`${url}\n`);
}
