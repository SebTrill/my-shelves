// Minimal stand-in for iconv-lite, used only inside the Cloudflare Workers
// build (see wrangler.jsonc's "alias" field).
//
// Express unconditionally requires body-parser at module load time (even if
// you never call express.json()), which pulls in raw-body -> iconv-lite.
// iconv-lite's real implementation throws "require_streams(...) is not a
// function" under the Workers nodejs_compat runtime (a known gap — see
// https://github.com/cloudflare/workers-sdk/issues/9309). This app only
// ever needs to read UTF-8 JSON request bodies, so a full multi-charset
// transcoding library isn't actually needed — this stub implements just the
// handful of functions raw-body calls, treating everything as UTF-8.

function makeUtf8Decoder() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return '';
    },
    end() {
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}

function makeUtf8Encoder() {
  return {
    write(str) {
      return Buffer.from(String(str), 'utf8');
    },
    end() {
      return Buffer.alloc(0);
    },
  };
}

module.exports = {
  getDecoder: () => makeUtf8Decoder(),
  getEncoder: () => makeUtf8Encoder(),
  decode: (buf) => Buffer.from(buf).toString('utf8'),
  encode: (str) => Buffer.from(String(str), 'utf8'),
  encodingExists: () => true,
};
