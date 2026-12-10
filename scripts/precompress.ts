import { brotliCompressSync, constants } from "node:zlib";

const dist = `${import.meta.dir}/../dist`;
const assets = new Bun.Glob("**/*.{html,js,css,svg}");

for await (const path of assets.scan(dist)) {
  const file = Bun.file(`${dist}/${path}`);
  const contents = await file.bytes();
  const encoded = brotliCompressSync(contents, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 10 },
  });
  if (encoded.byteLength < contents.byteLength) {
    await Bun.write(`${dist}/${path}.br`, encoded);
  }
}
