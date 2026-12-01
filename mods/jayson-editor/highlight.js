// A small line-by-line syntax highlighter for the diff view: comments, strings,
// numbers, keywords, function calls, types and constants, in IDE (One Dark) colors.
// One line at a time, so a comment or string spanning lines only colors its first line.

export const SYNTAX = {
  keyword: "#c678dd", string: "#98c379", comment: "#7f848e", number: "#d19a66",
  function: "#61afef", type: "#e5c07b", constant: "#56b6c2", tag: "#e06c75", plain: null,
};

const KEYWORDS = new Set(`
  abstract and as assert async await break case catch class const continue def default del delete do elif else
  enum except export extends final finally fn for from func function go goto if impl implements import in
  instanceof interface is lambda let loop match mod module mut namespace new not of or package pass private
  protected pub public raise return select static struct super switch then this throw throws trait try type
  typeof unsafe use var void where while with yield fi done esac local readonly declare echo
  SELECT FROM WHERE JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER HAVING LIMIT INSERT INTO VALUES UPDATE SET
  DELETE CREATE TABLE ALTER DROP AS AND OR NOT NULL IS IN WITH UNION DISTINCT CASE WHEN THEN ELSE END
`.trim().split(/\s+/));
const CONSTANTS = new Set("true false null undefined None True False nil NaN Infinity self".split(" "));

const FAMILY = {
  hash: ["py", "sh", "bash", "zsh", "fish", "rb", "r", "yml", "yaml", "toml", "pl", "conf", "env", "mk", "makefile", "dockerfile", "ini", "cfg"],
  sql: ["sql"],
  markup: ["html", "htm", "xml", "svg", "vue", "md", "markdown"],
};

function familyOf(path) {
  const base = (path ?? "").split("/").pop().toLowerCase();
  const ext = base.includes(".") ? base.split(".").pop() : base;
  for (const [f, exts] of Object.entries(FAMILY)) if (exts.includes(ext)) return f;
  return "c"; // JS/TS/JSON/Go/Rust/Java/C/C++/C#/Swift/Kotlin/PHP/CSS…
}

const COMMENT = { c: String.raw`\/\/.*$|\/\*.*?(?:\*\/|$)`, hash: String.raw`#.*$`, sql: String.raw`--.*$|\/\*.*?(?:\*\/|$)`, markup: String.raw`<!--.*?(?:-->|$)` };
const STRING = String.raw`"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|\x60(?:\\.|[^\x60\\])*\x60?`;
const NUMBER = String.raw`\b0x[0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b`;
const cache = new Map();
function master(f) {
  if (!cache.has(f)) {
    const tag = f === "markup" ? String.raw`|(<\/?[A-Za-z][\w:-]*)` : String.raw`|($^)`;
    cache.set(f, new RegExp(`(${COMMENT[f]})|(${STRING})|(${NUMBER})${tag}|([A-Za-z_$][\\w$]*)|(\\s+)|([^\\sA-Za-z_$\\d"'\\x60]+)`, "g"));
  }
  return cache.get(f);
}

// [{ text, kind }] for one line of code.
export function tokens(line, path) {
  const f = familyOf(path), re = master(f), out = [];
  re.lastIndex = 0;
  let m, last = 0;
  while ((m = re.exec(line)) !== null) {
    if (m[0] === "") { re.lastIndex++; continue; }
    if (m.index > last) out.push({ text: line.slice(last, m.index), kind: "plain" });
    const [, c, s, n, tg, w] = m;
    let kind = "plain";
    if (c) kind = "comment";
    else if (s) kind = "string";
    else if (n) kind = "number";
    else if (tg) kind = "tag";
    else if (w) {
      const after = line.slice(re.lastIndex).match(/^\s*\(/);
      kind = KEYWORDS.has(w) || (f === "sql" && KEYWORDS.has(w.toUpperCase())) ? "keyword"
        : CONSTANTS.has(w) ? "constant"
        : after ? "function"
        : /^[A-Z][a-z0-9]/.test(w) ? "type" : "plain";
    }
    out.push({ text: m[0], kind });
    last = re.lastIndex;
  }
  if (last < line.length) out.push({ text: line.slice(last), kind: "plain" });
  return out;
}
