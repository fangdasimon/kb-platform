// S1: 验证 Node 能否通过 gRPC 调通 docreader（proto 兼容性）
// 用法: node index.mjs <file.pdf|docx|md>
import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import fs from "node:fs/promises";
import path from "node:path";

const addr = process.env.DOCREADER_ADDR || "localhost:50051";
const protoPath = process.env.DOCREADER_PROTO || path.resolve(import.meta.dirname, "docreader.proto");
const file = process.argv[2];

if (!file) {
  console.error("usage: node index.mjs <file.pdf|docx|md>");
  process.exit(2);
}

const def = protoLoader.loadSync(protoPath, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const { docreader } = grpc.loadPackageDefinition(def);
const client = new docreader.DocReader(addr, grpc.credentials.createInsecure());

const call = (method, req) =>
  new Promise((resolve, reject) =>
    client[method](req, (err, res) => (err ? reject(err) : resolve(res)))
  );

try {
  const info = await call("GetInfo", {});
  console.log(`[ok] docreader reachable: version=${info.version} commit=${info.commit_id}`);

  const buf = await fs.readFile(file);
  const ext = path.extname(file).slice(1).toLowerCase();
  const started = Date.now();
  const resp = await call("Read", {
    file_content: buf,
    file_name: path.basename(file),
    file_type: ext,
    config: { parser_engine: "" },
    request_id: "spike-s1",
  });

  if (resp.error) {
    console.error(`[fail] docreader returned error: ${resp.error}`);
    process.exit(1);
  }

  const md = resp.markdown_content || "";
  console.log(
    `[ok] parsed in ${Date.now() - started}ms; markdown=${md.length} chars; images=${resp.image_refs?.length || 0}`
  );
  console.log("--- preview (first 300 chars) ---");
  console.log(md.slice(0, 300));
  console.log("--- end ---");
} catch (err) {
  console.error("[fail]", err?.message || err);
  process.exit(1);
}
