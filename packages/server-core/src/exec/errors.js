class ExecError extends Error {
  constructor(message, code) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
  }
}

class ValidationError extends ExecError {
  constructor(message) {
    super(message, "EXEC_INVALID");
  }
}

class ShellRefused extends ExecError {
  constructor() {
    super("shell features aren't supported", "EXEC_SHELL_REFUSED");
  }
}

class PolicyDenied extends ExecError {
  constructor() {
    super("binary is not approved for execution", "EXEC_DENIED");
  }
}

class EnvDenied extends ExecError {
  constructor(name) {
    const variable = name.slice(0, 64);
    super(`environment variable ${variable} is not allowed`, "EXEC_ENV_DENIED");
    this.variable = variable;
  }
}

class ConcurrencyError extends ExecError {
  constructor() {
    super("too many concurrent commands", "EXEC_BUSY");
  }
}

class VaultNotFound extends ExecError {
  constructor() {
    super("vault not found", "EXEC_VAULT_NOT_FOUND");
  }
}

class CwdRejected extends ExecError {
  constructor() {
    super("working directory is not allowed", "EXEC_CWD_REJECTED");
  }
}

class BrokerClosed extends ExecError {
  constructor() {
    super("exec broker is shut down", "EXEC_SHUTDOWN");
  }
}

module.exports = {
  ExecError,
  ValidationError,
  ShellRefused,
  PolicyDenied,
  EnvDenied,
  ConcurrencyError,
  VaultNotFound,
  CwdRejected,
  BrokerClosed,
};
