// Plain line logger. Keeps the last lines in memory so a failure alert can carry them.
const tail: string[] = [];
const MAX_TAIL = 200;

function write(level: string, msg: string, extra?: unknown) {
  const line = `${new Date().toISOString()} ${level} ${msg}${extra === undefined ? "" : " " + JSON.stringify(extra)}`;
  tail.push(line);
  if (tail.length > MAX_TAIL) tail.shift();
  (level === "ERROR" ? console.error : console.log)(line);
}

export const log = {
  info: (msg: string, extra?: unknown) => write("INFO", msg, extra),
  warn: (msg: string, extra?: unknown) => write("WARN", msg, extra),
  error: (msg: string, extra?: unknown) => write("ERROR", msg, extra),
  tail: (n = 100) => tail.slice(-n).join("\n"),
};
