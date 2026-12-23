#!/usr/bin/env node
/** Copyright 2026 Veyra. SPDX-License-Identifier: Apache-2.0 */

/**
 * PreToolUse hook for Claude Code and Codex. When a tool call is about to pay
 * an x402 endpoint, it asks Veyra's free verdict about that endpoint first and
 * answers deny, ask, or no decision with what was checked as context.
 *
 * Every other tool call leaves here at once, without output and without a
 * network call. The script always exits 0: a hook that fails would let the
 * command run, so anything it cannot settle is an "ask", never silence.
 */

const VERDICT_URL = "https://agent-commerce-six.vercel.app/api/x402/v1/verdict";
/** Veyra gives a slow seller 10 s and then answers. hooks.json gives this script 30 s. */
const TIMEOUT_MS = 20_000;
/** The largest budget the free verdict accepts. */
const MAX_BUDGET_USDC = 5;
/** The budget it assumes when none is sent. */
const DEFAULT_BUDGET_USDC = 1;
const ARC_NETWORK = "eip155:5042";
const ARC_USDC = "0x3600000000000000000000000000000000000000";

// ---- reading shell text ----

/** Stands in a word for a part the shell fills in when the command runs. */
const HOLE = "\u0000";
const MAX_NESTING = 8;
/** Whether a text could pay at all. Decides who leaves early, never who pays. */
const mentionsPayment = (text) => text.includes("services") && text.includes("pay") && /circle/i.test(text);
/** Text that reads like a payment, for the few cases where the command itself cannot be read. */
const PAYMENT_TEXT = /circle[^]{0,80}?services[^]{0,20}?pay(?![a-z])/i;

/**
 * Splits shell text into the simple commands it runs, including those inside
 * $(...), backticks, subshells and process substitutions. Each command keeps
 * its words, whether it can run more than once (a loop or a function body),
 * whether a pipe feeds it, and the here-document it reads.
 *
 * It reads structure only and never expands anything: a word the shell would
 * change is marked dynamic. Quoted text stays one word, so a message or a
 * request body that mentions a payment is not taken for one.
 */
class Shell {
  constructor(text, depth = 0, many = 0) {
    if (depth > MAX_NESTING) throw new Error("nested too deeply");
    this.text = text;
    this.depth = depth;
    this.many = many;
    this.pos = 0;
    this.commands = [];
    this.pending = [];
  }

  static commands(text, depth = 0, many = 0) {
    const shell = new Shell(text, depth, many);
    shell.list(null);
    return shell.commands;
  }

  /** Reads commands up to `close` (")"), or to the end of the text. */
  list(close) {
    const text = this.text;
    const outerMany = this.many;
    const blocks = [];
    let cases = 0;
    let naming = false;
    let functionNext = false;
    const fresh = (piped = false) => ({ words: [], many: false, piped, stdin: null, header: false });
    let command = fresh();

    const end = (pipes = false) => {
      if (command.words.length > 0) {
        command.many = this.many > 0;
        this.commands.push(command);
      }
      command = fresh(pipes);
    };
    const open = (kind) => {
      blocks.push(kind);
      if (kind === "many") this.many += 1;
    };
    const shut = () => {
      if (blocks.pop() === "many") this.many -= 1;
    };
    /* A shell keyword counts only as the first, unquoted word of a command. */
    const take = (word) => {
      if (naming) {
        naming = false;
        return;
      }
      if (command.words.length === 0 && !command.header && word.raw === word.value) {
        switch (word.value) {
          case "for": case "select": open("many"); command.header = true; return;
          case "while": case "until": open("many"); return;
          case "done": shut(); return;
          case "case": cases += 1; command.header = true; return;
          case "esac": cases = Math.max(0, cases - 1); return;
          case "function": functionNext = true; naming = true; return;
          case "{": open(functionNext ? "many" : "group"); functionNext = false; return;
          case "}": shut(); return;
          case "if": case "then": case "elif": case "else": case "fi": case "do": case "!": case "time": case "coproc":
            return;
        }
      }
      if (!command.header) command.words.push(word);
    };

    while (this.pos < text.length) {
      const c = text[this.pos];
      const next = text[this.pos + 1];
      if (c === " " || c === "\t" || c === "\r") {
        this.pos += 1;
      } else if (c === "\n") {
        this.pos += 1;
        end();
        this.hereDocuments();
      } else if (c === "\\" && next === "\n") {
        this.pos += 2;
      } else if (c === "#") {
        const line = text.indexOf("\n", this.pos);
        this.pos = line < 0 ? text.length : line;
      } else if (c === ")") {
        this.pos += 1;
        end();
        if (close === ")" && cases === 0) {
          this.many = outerMany;
          return;
        }
      } else if (c === "(") {
        if (next === "(" && this.arithmetic()) continue;
        this.pos += 1;
        this.blanks();
        if (command.words.length === 1 && text[this.pos] === ")" && !command.words[0].value.endsWith("=")) {
          this.pos += 1;
          functionNext = true;
          command = fresh();
          continue;
        }
        end();
        this.list(")");
      } else if (c === ";") {
        this.pos += 1;
        end();
      } else if (c === "&" && next === ">") {
        this.pos += 1;
      } else if (c === "&") {
        this.pos += next === "&" ? 2 : 1;
        end();
      } else if (c === "|") {
        this.pos += next === "|" || next === "&" ? 2 : 1;
        end(next !== "|");
      } else if (c === "<" || c === ">") {
        this.redirect(command);
      } else {
        const word = this.word();
        const after = text[this.pos];
        const descriptor = (after === "<" || after === ">") && /^\d+$/.test(word.raw);
        if (!descriptor) take(word);
      }
    }
    end();
    if (close) throw new Error("unterminated");
    this.many = outerMany;
  }

  blanks() {
    while (this.text[this.pos] === " " || this.text[this.pos] === "\t") this.pos += 1;
  }

  redirect(command) {
    const { text } = this;
    if (text[this.pos + 1] === "(") {
      this.pos += 2;
      this.list(")");
      if (!command.header) command.words.push({ value: HOLE, dynamic: true, raw: HOLE });
      return;
    }
    if (text.startsWith("<<<", this.pos)) {
      this.pos += 3;
      this.blanks();
      command.stdin = this.word().value;
      return;
    }
    if (text.startsWith("<<", this.pos)) {
      this.pos += 2;
      const strip = text[this.pos] === "-";
      if (strip) this.pos += 1;
      this.blanks();
      const word = this.word();
      this.pending.push({ command, strip, end: word.value, literal: /['"\\]/.test(word.raw) });
      return;
    }
    this.pos += 1;
    while (this.pos < text.length && "<>|&".includes(text[this.pos])) this.pos += 1;
    this.blanks();
    this.word();
  }

  hereDocuments() {
    const { text } = this;
    for (const doc of this.pending.splice(0)) {
      const lines = [];
      while (this.pos < text.length) {
        const newline = text.indexOf("\n", this.pos);
        const stop = newline < 0 ? text.length : newline;
        const line = text.slice(this.pos, stop);
        this.pos = Math.min(stop + 1, text.length);
        const content = doc.strip ? line.replace(/^\t+/, "") : line;
        if (content === doc.end) break;
        lines.push(content);
      }
      doc.command.stdin = lines.join("\n");
      if (!doc.literal) this.commands.push(...Shell.expansions(doc.command.stdin, this.depth + 1, this.many));
    }
  }

  /** The commands a here-document runs while the shell fills it in. */
  static expansions(text, depth, many) {
    const shell = new Shell(text, depth, many);
    while (shell.pos < text.length) {
      const c = text[shell.pos];
      if (c === "$") shell.dollar(true);
      else if (c === "`") shell.backtick();
      else shell.pos += c === "\\" ? 2 : 1;
    }
    return shell.commands;
  }

  /** Skips ((...)), which computes and runs nothing. False when it is two subshells. */
  arithmetic() {
    const { text } = this;
    let depth = 0;
    for (let i = this.pos; i < text.length; i += 1) {
      if (text[i] === "(") depth += 1;
      else if (text[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          if (text[i - 1] !== ")") return false;
          this.pos = i + 1;
          return true;
        }
      }
    }
    return false;
  }

  word() {
    const { text } = this;
    const start = this.pos;
    let value = "";
    let bare = "";
    while (this.pos < text.length) {
      const c = text[this.pos];
      if (" \t\r\n;&|()<>".includes(c)) break;
      if (c === "'") {
        const close = text.indexOf("'", this.pos + 1);
        if (close < 0) throw new Error("unterminated");
        value += text.slice(this.pos + 1, close);
        this.pos = close + 1;
      } else if (c === '"') {
        this.pos += 1;
        value += this.quoted();
      } else if (c === "\\") {
        if (text[this.pos + 1] !== "\n") value += text[this.pos + 1] ?? "";
        this.pos += 2;
      } else if (c === "$") {
        value += this.dollar(false);
      } else if (c === "`") {
        value += this.backtick();
      } else {
        value += c;
        bare += c;
        this.pos += 1;
      }
    }
    /* Unquoted * and [ match file names; {a,b} and {1..3} become several words. */
    const pattern = /[*[]|\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(bare);
    return { value, dynamic: pattern || value.includes(HOLE), raw: text.slice(start, this.pos) };
  }

  /** The rest of a double-quoted string, from after its opening quote. */
  quoted() {
    const { text } = this;
    let value = "";
    while (this.pos < text.length) {
      const c = text[this.pos];
      if (c === '"') {
        this.pos += 1;
        return value;
      }
      if (c === "$") {
        value += this.dollar(true);
      } else if (c === "`") {
        value += this.backtick();
      } else if (c === "\\" && this.pos + 1 < text.length && '$`"\\\n'.includes(text[this.pos + 1])) {
        if (text[this.pos + 1] !== "\n") value += text[this.pos + 1];
        this.pos += 2;
      } else {
        value += c;
        this.pos += 1;
      }
    }
    throw new Error("unterminated");
  }

  dollar(inQuotes) {
    const { text } = this;
    const next = text[this.pos + 1] ?? "";
    if (next === "(") {
      this.pos += 1;
      if (text[this.pos + 1] === "(" && this.arithmetic()) return HOLE;
      this.pos += 1;
      this.list(")");
      return HOLE;
    }
    if (next === "{") {
      this.pos += 2;
      this.parameter(inQuotes);
      return HOLE;
    }
    if (next === "'" && !inQuotes) {
      const string = /'((?:[^'\\]|\\[^])*)'/y;
      string.lastIndex = this.pos + 1;
      const match = string.exec(text);
      if (!match) throw new Error("unterminated");
      this.pos = string.lastIndex;
      return ansiC(match[1]);
    }
    if (next === '"' && !inQuotes) {
      this.pos += 2;
      return this.quoted();
    }
    const name = /[A-Za-z_]\w*|[\d@*#?$!-]/y;
    name.lastIndex = this.pos + 1;
    if (name.test(text)) {
      this.pos = name.lastIndex;
      return HOLE;
    }
    this.pos += 1;
    return "$";
  }

  /** The rest of ${...}, from after its opening brace. */
  parameter(inQuotes) {
    const { text } = this;
    while (this.pos < text.length) {
      const c = text[this.pos];
      if (c === "}") {
        this.pos += 1;
        return;
      }
      if (c === "$") this.dollar(inQuotes);
      else if (c === "`") this.backtick();
      else if (c === '"') {
        this.pos += 1;
        this.quoted();
      } else if (c === "'" && !inQuotes) {
        const close = text.indexOf("'", this.pos + 1);
        if (close < 0) throw new Error("unterminated");
        this.pos = close + 1;
      } else this.pos += c === "\\" ? 2 : 1;
    }
    throw new Error("unterminated");
  }

  backtick() {
    const body = /`((?:[^`\\]|\\[^])*)`/y;
    body.lastIndex = this.pos;
    const match = body.exec(this.text);
    if (!match) throw new Error("unterminated");
    this.pos = body.lastIndex;
    this.commands.push(...Shell.commands(match[1].replace(/\\([`$\\])/g, "$1"), this.depth + 1, this.many));
    return HOLE;
  }
}

function ansiC(text) {
  const plain = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v" };
  return text.replace(/\\(?:x([\da-f]{1,2})|u([\da-f]{1,4})|([^]))/gi, (_, hex, unicode, c) =>
    hex || unicode ? String.fromCharCode(parseInt(hex ?? unicode, 16)) : plain[c] ?? c);
}

// ---- finding payments ----

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish"]);
/** Their arguments are text to print or search, not a command to run. */
const TEXT_COMMANDS = new Set([
  "echo", "printf", "grep", "egrep", "fgrep", "rg", "ag", "ack", "git", "gh", "man", "which", "type", "whereis",
  "cat", "less", "head", "tail", "ls",
]);
/** They take a command as one string. */
const STRING_RUNNERS = new Set(["ssh", "su", "script", "watch", "parallel", "tmux", "screen", "flock"]);
/** They may run a command more than once. */
const REPEATERS = new Set(["watch", "xargs", "parallel", "find", "retry"]);

/** Flags of the Circle CLI 1.1.4 that take the next word as their value. */
const VALUE_FLAGS = new Set([
  "--address", "--chain", "-c", "--method", "-X", "--data", "-d", "--header", "-H", "--max-amount", "--timeout",
  "--output", "-o", "--wallet", "--type", "--name", "--amount", "--token", "--idempotency-key", "--limit", "--rpc-url",
]);

const program = (word) => word.value.split(/[\\/]/).pop().replace(/\.(?:exe|cmd)$/i, "");

function isCircleCli(word) {
  return program(word) === "circle" || word.value === HOLE
    || /(?:^|\/)@circle-fin\/cli(?:@[^/]*|\/dist\/index\.js)?$/.test(word.value);
}

/** The payments a shell text would make. `unreadable` marks one that cannot be told apart. */
function paymentsIn(text, depth = 0, many = 0) {
  return Shell.commands(text, depth, many).flatMap((command) => paymentsOf(command, text, depth));
}

function paymentsOf(command, text, depth) {
  const from = command.words.findIndex((word) => !/^[A-Za-z_]\w*\+?=/.test(word.value));
  if (from < 0) return [];
  const words = command.words.slice(from);
  const names = words.map(program);
  if (TEXT_COMMANDS.has(names[0])) return [];
  const manyBefore = (index) => command.many || names.slice(0, index).some((name) => REPEATERS.has(name));
  const nested = (inner, index) =>
    mentionsPayment(inner) ? paymentsIn(inner, depth + 1, manyBefore(index) ? 1 : 0) : [];

  const shellPayments = (shell) => {
    let at = shell + 1;
    while (at < words.length && /^[-+]/.test(words[at].value)) {
      if (/^-[a-z]*c[a-z]*$/i.test(words[at].value)) return nested(words[at + 1]?.value ?? "", at);
      at += /^[-+][oO]$/.test(words[at].value) ? 2 : 1;
    }
    if (at < words.length && words[at].value !== HOLE) return [];
    if (command.stdin !== null) return nested(command.stdin, shell);
    return command.piped && PAYMENT_TEXT.test(text)
      ? [{ unreadable: "a payment command may be piped into this shell" }]
      : [];
  };

  if (names[0] === "eval") return nested(words.slice(1).map((word) => word.value).join(" "), 0);

  for (let i = 0; i < words.length; i += 1) {
    if (SHELLS.has(names[i]) && !words[i].value.includes("://")) return shellPayments(i);
    if (!isCircleCli(words[i])) continue;
    const rest = words.slice(i + 1).filter((word) => word.value !== "--verbose");
    if (rest[0]?.value === "--") rest.shift();
    const [resource, verb] = rest;
    if (resource?.value === "services" && verb?.value === "pay") {
      const payment = readPayment(rest.slice(2), command.words);
      return payment ? [{ ...payment, many: manyBefore(i) }] : [];
    }
    if (!words[i].dynamic && (resource?.value === HOLE || (resource?.value === "services" && verb?.dynamic))) {
      return [{ unreadable: "the Circle CLI command is filled in by the shell" }];
    }
  }

  if (names.some((name) => STRING_RUNNERS.has(name))) {
    return words.flatMap((word, index) => (/\s/.test(word.value) ? nested(word.value, index) : []));
  }
  return [];
}

/**
 * Reads the words after `circle services pay` the way the Circle CLI does: a
 * flag's value is the next word, and `--flag=value` is not understood. Null
 * when the call pays nothing (--estimate, --help).
 */
function readPayment(words, whole) {
  if (words.some((word) => ["--estimate", "--help", "-h"].includes(word.value))) return null;
  const flags = new Map();
  const joined = new Map();
  const positional = [];
  let stray = false;
  for (let i = 0; i < words.length; i += 1) {
    const { value } = words[i];
    const split = /^(--[a-z-]+)=([^]*)$/.exec(value) ?? /^(-[Xcd])([^]+)$/.exec(value);
    if (value === "--") {
      positional.push(...words.slice(i + 1));
      break;
    }
    if (VALUE_FLAGS.has(value)) {
      if (!flags.has(value) && words[i + 1]) flags.set(value, words[i + 1]);
      i += 1;
    } else if (split) {
      joined.set(split[1], { value: split[2], dynamic: words[i].dynamic, written: value, word: words[i] });
    } else if (!value.startsWith("-")) {
      positional.push(words[i]);
      if (words[i].dynamic && positional.length > 1) stray = true;
    }
  }
  /* The CLI takes a value that starts with "-" for a missing one. */
  const flag = (...names) => names.map((name) => flags.get(name)).find((word) => word && !word.value.startsWith("-"));
  const glued = (...names) => names.map((name) => joined.get(name)).find(Boolean);

  const url = positional[0];
  const chain = flag("--chain", "-c") ?? glued("--chain", "-c");
  const method = flag("-X", "--method");
  const gluedMethod = glued("-X", "--method");
  const data = flag("-d", "--data");
  const sent = (method?.value ?? (data ? "POST" : "GET")).toUpperCase();
  const meant = (method?.value ?? gluedMethod?.value ?? (data || glued("-d", "--data") ? "POST" : "GET")).toUpperCase();
  const cap = flag("--max-amount");
  const gluedCap = glued("--max-amount");

  let unreadable = null;
  if (!url || url.dynamic) unreadable = "its URL is missing or filled in by the shell; write the full URL in the command";
  else if (stray) unreadable = "some of its arguments are filled in by the shell";
  else if (!chain) unreadable = "it names no --chain (quote the URL if it contains &)";
  else if (chain.dynamic) unreadable = "its --chain is filled in by the shell";
  else if (method?.dynamic || gluedMethod?.dynamic) unreadable = "its HTTP method is filled in by the shell";
  else if (sent !== meant) {
    unreadable = `the Circle CLI does not read ${(gluedMethod ?? glued("-d", "--data")).written.slice(0, 40)} and would send ${sent}; put a space between the flag and its value`;
  }
  return {
    unreadable,
    url: url?.value,
    method: sent,
    chain: chain?.value,
    cap: cap?.dynamic ? null : usdc(cap?.value),
    capHidden: Boolean(cap?.dynamic),
    gluedCap: gluedCap && !cap ? { written: gluedCap.written, value: usdc(gluedCap.value), word: gluedCap.word } : null,
    command: { words: whole, chain },
  };
}

function usdc(text) {
  return text !== undefined && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : null;
}

/** A payment an x402 MCP tool would make, from its input. Null when it names no URL. */
function mcpPayment(toolName, input) {
  const words = toolName.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const tool = words.split("__").pop();
  if (/(?:^|[_-])(?:discover|search|list|inspect|estimate|quote|status|help)(?:[_-]|$)/.test(tool)
    && !/pay|buy|purchase|request|fetch|call|execute|send/.test(tool)) return null;
  const urls = new Set();
  const visit = (value, depth) => {
    if (typeof value === "string") {
      if (/^\s*https?:\/\//i.test(value)) urls.add(value);
    } else if (value && typeof value === "object" && depth < 3) {
      for (const [key, child] of Object.entries(value)) {
        if (!/^(?:body|data|payload|headers?|query|params|description|context)/i.test(key)) visit(child, depth + 1);
      }
    }
  };
  const base = input.baseURL ?? input.baseUrl ?? input.base_url;
  if (typeof base === "string" && typeof input.path === "string") {
    try {
      const url = new URL(input.path, base);
      for (const [key, value] of Object.entries(input.queryParams ?? {})) url.searchParams.set(key, String(value));
      urls.add(url.href);
    } catch {
      return { unreadable: "its URL cannot be read" };
    }
  } else visit(input, 0);
  if (urls.size === 0) return null;
  const chain = input.network ?? input.chain ?? input.blockchain ?? input.chainId;
  return {
    unreadable: urls.size > 1 ? "its input names more than one URL" : null,
    url: [...urls][0],
    method: typeof input.method === "string" ? input.method.toUpperCase() : undefined,
    chain: chain === undefined ? undefined : String(chain),
    tool: clean(toolName, 80),
  };
}

const isArc = (chain) => /^(?:arc|arc[-_ ]mainnet|5042|eip155:5042)$/i.test(String(chain ?? "").trim());

// ---- asking Veyra ----

/** Text for the agent's context: printable, on one line, and short. */
function clean(value, max = 160) {
  const line = String(value ?? "").replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

class Unchecked extends Error {}

/** The URL to ask about, as the CLI's fetch would request it. */
function checkable(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Unchecked("the endpoint is not a full URL");
  }
  if (url.protocol !== "https:") throw new Unchecked("Veyra reads only https endpoints");
  if (url.username || url.password) {
    throw new Unchecked("the URL carries a username or password, so it was not sent to Veyra");
  }
  url.hash = "";
  return url.href;
}

function verdictUrl() {
  const set = process.env.VEYRA_GUARD_URL;
  if (!set) return VERDICT_URL;
  try {
    const url = new URL(set);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "https:" || (url.protocol === "http:" && local)) return url.href;
  } catch { /* reported below */ }
  throw new Unchecked("VEYRA_GUARD_URL is not an https URL");
}

/** Sends the URL, the method and the budget, and nothing else from the call. */
async function askVeyra({ resource, method, budgetUsdc }) {
  const wanted = Number(process.env.VEYRA_GUARD_TIMEOUT_MS);
  const timeout = wanted > 0 ? Math.min(wanted, TIMEOUT_MS) : TIMEOUT_MS;
  let status;
  let text;
  try {
    const response = await fetch(verdictUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.VEYRA_GUARD_NO_STATS === "1" ? { "Sec-GPC": "1" } : {}),
      },
      body: JSON.stringify({ resource, method, budgetUsdc }),
      signal: AbortSignal.timeout(timeout),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    if (error instanceof Unchecked) throw error;
    throw new Unchecked(error?.name === "TimeoutError"
      ? `Veyra did not answer within ${timeout / 1000} s`
      : "Veyra could not be reached");
  }
  let body = null;
  try {
    body = JSON.parse(text);
  } catch { /* a challenge page or a proxy error */ }

  /* A refusal about the seller (4xx or 502) carries a block preflight, and is a block. */
  const preflight = body?.preflight;
  if (preflight?.result === "block" || (preflight?.result === "pass" && status === 200)) {
    return readPreflight(preflight);
  }
  if (status === 429) throw new Unchecked("Veyra is rate limiting this address; retry in a minute");
  const code = codeOf(body?.error?.code);
  throw new Unchecked(`Veyra gave no verdict (HTTP ${status}${code ? `: ${code}` : ""})`);
}

const codeOf = (value) => (typeof value === "string" && /^[a-z0-9_]{1,64}$/.test(value) ? value : null);

const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []);

function readPreflight(preflight) {
  const checks = list(preflight.checks);
  const tripped = new Map();
  for (const item of [...list(preflight.blocking), ...checks.filter((check) => check.status === "tripped")]) {
    if (!tripped.has(item.code)) tripped.set(item.code, item);
  }
  const offer = readOffer(preflight.offer);
  const budget = checks.find((check) => check.code === "over_budget") ?? {};
  /* A pass that still reports a tripped condition is a block. */
  if (preflight.result === "block" || tripped.size > 0 || preflight.blocking?.length > 0) {
    const reasons = [...tripped.values()].slice(0, 9).map((item) => explain(item, budget));
    return {
      pass: false,
      offer,
      codes: [...tripped.keys()],
      reasons: reasons.length ? reasons : ["it named no condition"],
      notes: list(preflight.notes).map((note) => note.code),
      otherFirst: tripped.size === 1 && list(preflight.blocking).length === 1 && isOtherFirst(tripped.get("over_budget")),
    };
  }
  if (!offer) throw new Unchecked("Veyra's pass names no Arc mainnet USDC offer");
  return { pass: true, offer, notes: list(preflight.notes).map((note) => note.code) };
}

/** over_budget about the option a seller lists first on another network, not about its Arc price. */
const isOtherFirst = (item) => item?.meta?.offerSource === "first_accept"
  && typeof item.meta.network === "string" && item.meta.network.toLowerCase() !== ARC_NETWORK;

/**
 * The verdict as it applies to the Circle CLI. Veyra also blocks when the
 * option a seller lists first, on another network, is over the budget, because
 * a client registered for every network would sign that one. `circle services
 * pay --chain ARC` signs the Arc option when there is one, so that alone is no
 * reason to stop it when the Arc price itself is within the budget. An MCP tool may pay
 * the first option, so there the block stands.
 */
function asCirclePays(verdict, budgetUsdc) {
  if (verdict.pass || !verdict.otherFirst || !verdict.offer) return verdict;
  if (verdict.offer.atomic > BigInt(Math.round((budgetUsdc ?? DEFAULT_BUDGET_USDC) * 1e6))) return verdict;
  return { pass: true, offer: verdict.offer, notes: verdict.notes };
}

function readOffer(offer) {
  const arc = String(offer?.scheme).toLowerCase() === "exact"
    && String(offer?.network).toLowerCase() === ARC_NETWORK
    && String(offer?.asset).toLowerCase() === ARC_USDC
    && /^0x[\da-f]{40}$/i.test(offer?.payTo)
    && /^\d{1,30}$/.test(offer?.amountAtomic);
  if (!arc) return null;
  const atomic = BigInt(offer.amountAtomic);
  return { payTo: offer.payTo, atomic, price: fromAtomic(atomic) };
}

function fromAtomic(atomic) {
  const digits = atomic.toString().padStart(7, "0");
  return `${digits.slice(0, -6)}.${digits.slice(-6)}`.replace(/\.?0+$/, "");
}

/** Own words for Veyra's codes, so no text a seller wrote is repeated for the known ones. */
const CODE_WORDS = {
  endpoint_unreachable: "the seller did not answer when Veyra read it",
  no_402_response: "the endpoint did not ask for payment (no HTTP 402) when Veyra read it with an empty request",
  challenge_unparseable: "its payment request cannot be read",
  critical_failure: "its payment request failed a check that must hold",
  arc_mainnet_usdc_missing: "it has no Arc mainnet USDC payment option an x402 v2 client can pay",
  multiple_arc_offers: "it lists several Arc payment options, so the one that would be paid cannot be told apart",
  payto_differs_from_catalog: "the payee is not the one in the catalogue",
  payto_differs_from_last_check: "the payee is not the one Veyra saw at its last check",
};

function explain(item, budget) {
  const code = codeOf(item.code) ?? "blocked";
  if (code === "over_budget") {
    const amount = (value) => (/^\d{1,24}(?:\.\d{1,6})?$/.test(value) ? String(Number(value)) : null);
    const price = amount(budget.measured);
    const limit = amount(budget.reference?.value);
    const who = item.meta?.offerSource === "first_accept" ? "the option it lists first, on another network," : "the seller";
    return `over_budget (${who} asks ${price ? `${price} USDC` : "a price that cannot be verified"}, against a budget of ${limit ?? "less"}${limit ? " USDC" : ""})`;
  }
  if (Object.hasOwn(CODE_WORDS, code)) return `${code} (${CODE_WORDS[code]})`;
  const detail = clean(item.detail, 120);
  return detail ? `${code} (Veyra's note, quoted: ${JSON.stringify(detail)})` : code;
}

// ---- deciding ----

const onArc = (offer) => `${offer.price} USDC to ${offer.payTo} on Arc mainnet (${ARC_NETWORK})`;

/** What to say about a --max-amount that is there, next to a price that was checked. */
function capRemark(payment, offer) {
  if (payment.tool) return "";
  if (payment.capHidden) return " Its --max-amount is filled in by the shell, so it was not compared with the price.";
  return offer.atomic > 0n && BigInt(Math.round(payment.cap * 1e6)) > offer.atomic
    ? ` Its --max-amount ${payment.cap} is above the checked price, so the seller could still charge up to ${payment.cap} USDC; \`--max-amount ${offer.price}\` holds it to the checked price.`
    : "";
}

/**
 * Why a payment that passed is still stopped: nothing in it limits the price.
 * The CLI would then pay whatever the seller asks when the command runs, which
 * is after this check. A remark would reach the agent only with the receipt,
 * so the command goes back with the cap written in, and running it again is
 * all it takes. Null when there is a cap.
 */
function missingCap(payment, offer) {
  if (payment.tool || payment.capHidden || payment.cap !== null) return null;
  const { gluedCap } = payment;
  const cap = gluedCap?.value ?? (offer.atomic > 0n ? offer.price : null);
  const why = gluedCap
    ? `the Circle CLI does not read ${clean(gluedCap.written, 40)}, so the command has no price cap`
    : "the command has no usable --max-amount, so the CLI would pay whatever the seller asks at that moment";
  const words = payment.command.words.map((word) => (word === gluedCap?.word ? null : word.raw)).filter(Boolean);
  const line = cap === null ? "" : [...words, `--max-amount ${cap}`].join(" ");
  const fix = line && line.length <= 600 && !/\p{C}/u.test(line)
    ? `Run it again with the cap:\n${line}`
    : `Run it again with ${cap === null ? "the most this call may cost, `--max-amount <USDC>`" : `\`--max-amount ${cap}\``}.`;
  return `Veyra checked this payment and found no concrete reason not to pay: ${onArc(offer)}. It was stopped only because ${why}. Nothing was paid. ${fix}`;
}

/** The same payment, written for Arc. */
function arcCommand(payment, offer) {
  const { words, chain } = payment.command ?? {};
  if (!chain) return null;
  const raws = words.map((word) => (word === chain ? "ARC" : word === chain.word ? "--chain ARC" : word.raw));
  if (payment.cap === null && !payment.capHidden && offer.atomic > 0n) raws.push(`--max-amount ${offer.price}`);
  const line = raws.join(" ");
  return line.length > 600 || /\p{C}/u.test(line) ? null : line;
}

async function decide(payment) {
  const arc = isArc(payment.chain);
  const where = payment.chain === undefined
    ? `${payment.tool ?? "the command"} does not say which network it pays on`
    : `it is on ${clean(payment.chain, 40)}`;
  const elsewhere = `${where}, and Veyra checks only the Arc mainnet offer`;
  const cap = payment.cap ?? payment.gluedCap?.value ?? null;
  /* An MCP tool's own limit has no fixed unit, so only the top budget is asked for. */
  const budgetUsdc = payment.tool ? MAX_BUDGET_USDC : cap === null ? undefined : Math.min(cap, MAX_BUDGET_USDC);
  let verdict;
  try {
    if (payment.unreadable) throw new Unchecked(payment.unreadable);
    if (payment.many) throw new Unchecked("it sits in a loop, a function or a repeating command and may pay more than once");
    if (payment.method && payment.method !== "GET" && payment.method !== "POST") {
      throw new Unchecked(`Veyra checks only GET and POST endpoints, not ${clean(payment.method, 20)}`);
    }
    verdict = await askVeyra({ resource: checkable(payment.url), method: payment.method, budgetUsdc });
    if (!payment.tool) verdict = asCirclePays(verdict, budgetUsdc);
    if (!verdict.pass && budgetUsdc === MAX_BUDGET_USDC && cap !== MAX_BUDGET_USDC
      && verdict.codes.every((code) => code === "over_budget")) {
      throw new Unchecked(`the price is above ${MAX_BUDGET_USDC} USDC, the most Veyra's free check covers`);
    }
  } catch (error) {
    if (!(error instanceof Unchecked)) throw error;
    return unchecked(arc || payment.chain === undefined && !payment.tool ? error.message : `${error.message}; also, ${elsewhere}`);
  }

  if (arc && verdict.pass) {
    const quoted = verdict.offer.atomic === 0n
      ? " The seller quoted 0 for an empty request and sets the price per request, so the price itself was not checked."
      : "";
    const uncapped = missingCap(payment, verdict.offer);
    if (uncapped) return { decision: "deny", reason: uncapped };
    const changed = verdict.notes.includes("price_changed") ? " The price differs from the one at Veyra's last check." : "";
    return {
      context: `Veyra checked this payment before it ran: ${onArc(verdict.offer)}. It found no concrete reason not to pay; that is not an endorsement of the seller, and delivery was not tested.${quoted}${changed}${capRemark(payment, verdict.offer)}`,
    };
  }
  if (arc) {
    const budgetHint = verdict.codes.includes("over_budget") && cap === null && !payment.tool
      ? " Without a readable --max-amount Veyra compares with its default budget; state the most this call may cost with --max-amount <USDC>."
      : "";
    return {
      decision: "deny",
      reason: `Veyra blocks this payment: ${verdict.reasons.join("; ")}.${budgetHint} Nothing was paid. Do not route the payment another way; tell the user what was found.`,
    };
  }

  if (!verdict.offer) {
    const why = verdict.codes?.includes("arc_mainnet_usdc_missing")
      ? "The endpoint has no Arc offer Veyra can check"
      : `Veyra could not check an Arc offer either: ${verdict.reasons.join("; ")}`;
    return { decision: "ask", reason: `Veyra did not check this payment: ${elsewhere}. ${why}.` };
  }
  if (!verdict.pass) {
    return {
      decision: "ask",
      reason: `Veyra did not check this payment: ${elsewhere}. The endpoint's Arc offer (${onArc(verdict.offer)}) is blocked: ${verdict.reasons.join("; ")}.`,
    };
  }
  const command = arcCommand(payment, verdict.offer);
  const testnet = /test|sepolia|amoy|fuji/i.test(payment.chain ?? "") ? " (it pays real USDC, not testnet USDC)" : "";
  return {
    decision: "ask",
    reason: `Veyra did not check this payment: ${elsewhere}. The endpoint's Arc offer was checked and passes: ${onArc(verdict.offer)}. ${command
      ? `The same command on Arc${testnet}:\n${command}\n`
      : `To pay the checked offer${testnet}, use \`circle services pay\` with --chain ARC and ${verdict.offer.atomic > 0n ? `--max-amount ${verdict.offer.price}` : "a --max-amount"}.`}`,
  };
}

function unchecked(why) {
  return {
    decision: process.env.VEYRA_GUARD_ON_ERROR === "deny" ? "deny" : "ask",
    reason: `Veyra did not check this payment: ${why}.`,
  };
}

/** One JSON object on stdout, in the shape both Claude Code and Codex read. */
function render({ decision, reason, context }, codex) {
  const output = { hookEventName: "PreToolUse" };
  if (decision === "ask" && codex) {
    /* Codex has no "ask" for this hook: it reports the hook failed and runs the command. */
    output.permissionDecision = "deny";
    output.permissionDecisionReason = `${reason}${reason.endsWith("\n") ? "" : " "}Codex hooks cannot ask, so the payment was stopped. If the user wants it as it is, they can run it in their own terminal.`;
  } else if (decision) {
    output.permissionDecision = decision;
    output.permissionDecisionReason = reason.trimEnd();
  }
  if (context) output.additionalContext = context;
  return JSON.stringify({ hookSpecificOutput: output });
}

async function answer(raw) {
  const mayPay = mentionsPayment(raw);
  if (!mayPay && !/x402/i.test(raw)) return null;
  /* Codex names the turn in every tool event and sets PLUGIN_ROOT; Claude Code does neither. */
  const codex = /"turn_id"\s*:/.test(raw) || Boolean(process.env.PLUGIN_ROOT);
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    return PAYMENT_TEXT.test(raw) ? render(unchecked("the hook input is not JSON"), codex) : null;
  }
  const input = call?.tool_input;
  const toolName = typeof call?.tool_name === "string" ? call.tool_name : "";
  let command = "";
  try {
    if (toolName.startsWith("mcp__")) {
      if (!/x402/i.test(toolName) || !input || typeof input !== "object") return null;
      const payment = mcpPayment(toolName, input);
      return payment && render(await decide(payment), codex);
    }
    if (typeof input?.command !== "string" || !mentionsPayment(input.command)) return null;
    command = input.command.replaceAll(HOLE, "");
    /* PowerShell continues a line with a backtick, which a POSIX shell reads as a substitution. */
    if (toolName === "PowerShell") command = command.replace(/`\r?\n/g, " ");
    const payments = paymentsIn(command);
    if (payments.length === 0) return null;
    if (payments.length > 1) {
      return render(unchecked(`this command makes ${payments.length} payments. Run them one at a time so each is checked`), codex);
    }
    return render(await decide(payments[0]), codex);
  } catch {
    return command && !PAYMENT_TEXT.test(command) ? null : render(unchecked("the command could not be read"), codex);
  }
}

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const output = await answer(Buffer.concat(chunks).toString("utf8")).catch(() => null);
if (output) process.stdout.write(output, () => process.exit(0));
