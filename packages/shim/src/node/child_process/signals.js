const SIGNAL_NUMBERS = new Map([
  ["SIGHUP", 1],
  ["SIGINT", 2],
  ["SIGQUIT", 3],
  ["SIGILL", 4],
  ["SIGTRAP", 5],
  ["SIGABRT", 6],
  ["SIGBUS", 7],
  ["SIGFPE", 8],
  ["SIGKILL", 9],
  ["SIGUSR1", 10],
  ["SIGSEGV", 11],
  ["SIGUSR2", 12],
  ["SIGPIPE", 13],
  ["SIGALRM", 14],
  ["SIGTERM", 15],
  ["SIGCHLD", 17],
  ["SIGCONT", 18],
  ["SIGSTOP", 19],
  ["SIGTSTP", 20],
  ["SIGTTIN", 21],
  ["SIGTTOU", 22],
  ["SIGURG", 23],
  ["SIGXCPU", 24],
  ["SIGXFSZ", 25],
  ["SIGVTALRM", 26],
  ["SIGPROF", 27],
  ["SIGWINCH", 28],
  ["SIGIO", 29],
  ["SIGPWR", 30],
  ["SIGSYS", 31],
]);

const SIGNAL_NAMES = new Map(
  Array.from(SIGNAL_NUMBERS, ([name, number]) => [number, name]),
);

export function signalName(signal) {
  if (typeof signal === "number" && SIGNAL_NAMES.has(signal)) {
    return SIGNAL_NAMES.get(signal);
  }

  if (typeof signal === "string" && SIGNAL_NUMBERS.has(signal.toUpperCase())) {
    return signal.toUpperCase();
  }

  const err = new TypeError(`Unknown signal: ${signal}`);
  err.code = "ERR_UNKNOWN_SIGNAL";
  throw err;
}
