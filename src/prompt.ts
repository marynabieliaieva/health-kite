/** Reads one line from the terminal without echoing it (stars instead of letters). */
export function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return reject(new Error("Запустите команду в терминале: пароль вводится с клавиатуры"));
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let s = "";
    const onData = (ch: string) => {
      for (const c of ch) {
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
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}
