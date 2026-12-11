/** Reads one line from the terminal: stars instead of letters, or the letters themselves with `show`. */
export function askHidden(question: string, show = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error("Запустите команду в терминале: пароль вводится с клавиатуры"));
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let s = "";
    const onData = (chunk: string) => {
      // Arrow keys, Home/End etc. arrive as escape sequences ("\x1b[D"): they must not become part of the password.
      const ch = chunk.replace(/\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]/g, "");
      for (const c of ch) {
        if (c !== "\r" && c !== "\n" && c !== "\u0003" && c !== "\u007f" && c !== "\b" && (c < " " || c === "\x1b")) continue;
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(s);
        }
        if (c === "\u0003") {
          process.stdout.write("\n");
          process.exit(130);
        }
        if (c === "\u007f" || c === "\b") {
          if (s.length) {
            s = s.slice(0, -1);
            process.stdout.write("\b \b");
          }
        } else {
          s += c;
          process.stdout.write(show ? c : "*");
        }
      }
    };
    stdin.on("data", onData);
  });
}
