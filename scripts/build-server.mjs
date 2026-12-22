// Compiles the Node server and every shared lib/ file it imports into .server/.
// Follows relative imports from server/index.ts, so new shared files are picked up automatically.
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

const entry = "server/index.ts";
const seen = new Set();
const queue = [entry];
const resolveImport = (from, spec) => {
  const base = normalize(join(dirname(from), spec)).replace(/\.(js|ts)$/, "");
  for (const candidate of [base + ".ts", base + ".tsx", join(base, "index.ts")])
    if (existsSync(candidate)) return candidate;
  throw new Error(`Cannot resolve ${spec} from ${from}`);
};

while (queue.length) {
  const file = queue.shift();
  if (seen.has(file)) continue;
  seen.add(file);
  const source = readFileSync(file, "utf8");
  const result = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: false,
    },
    fileName: file,
  });
  // Rewrite relative specifiers ("./x", "./x.ts", "../lib/x.js") to the compiled ".js" files,
  // and queue the files they point at.
  const output = result.outputText.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{1,2}\/[^"']+)\2/g,
    (match, lead, quote, spec) => {
      const target = resolveImport(file, spec);
      queue.push(target);
      let rel = relative(dirname(file), target)
        .replace(/\\/g, "/")
        .replace(/\.tsx?$/, ".js");
      if (!rel.startsWith(".")) rel = "./" + rel;
      return lead + quote + rel + quote;
    },
  );
  const out = join(".server", file).replace(/\.tsx?$/, ".js");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, output);
}
console.log(`Server built: ${seen.size} files in .server/`);
