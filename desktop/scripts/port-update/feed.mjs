// The update pair's feed on 127.0.0.1 (run-pair.mjs, run-deb.mjs): one latest.json offering N+1
// under each key given, each key's own file at /file/<key>, every request kept. On Linux the one
// feed carries both of N+1's files, the AppImage under `linux-x86_64-appimage` and the .deb under
// `linux-x86_64-deb`: the updater looks for `{os}-{arch}-{bundle}` first, then `{os}-{arch}`
// (tauri-plugin-updater, updater.rs `get_urls`), so each install takes its own file, and which one
// it took is read from the requests.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

/**
 * `files`: { [platform key]: path of the artifact, its signature beside it as <path>.sig }.
 * `hold`: a promise the answer to latest.json waits for (the walk's own timing: the app asks once,
 * a few seconds after its start), or none.
 */
export async function serveFeed(version, files, { hold } = {}) {
  const seen = [];
  const server = createServer(async (req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    const port = server.address().port;
    if (req.url.startsWith('/latest.json')) {
      if (hold) await hold;
      const platforms = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, { signature: readFileSync(file + '.sig', 'utf8').trim(), url: `http://127.0.0.1:${port}/file/${key}` }]));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version, notes: 'trial', pub_date: new Date().toISOString(), platforms }));
    } else if (req.url.startsWith('/file/') && files[req.url.slice('/file/'.length)]) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(readFileSync(files[req.url.slice('/file/'.length)]));
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}/latest.json`,
    seen,
    /** The keys whose file was downloaded. */
    taken: () => seen.filter(r => r.url.startsWith('/file/')).map(r => r.url.slice('/file/'.length)),
    close: () => server.close(),
  };
}
