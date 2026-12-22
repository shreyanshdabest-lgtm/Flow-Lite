# Security Policy

## Reporting a Vulnerability

Please report security issues privately rather than opening a public issue. Include reproduction steps and affected endpoints or nodes.

## Security Boundaries

- Filesystem nodes are strictly confined to `FLOWLITE_WORKSPACE_DIR` (`./data/workspace`).
- Expression evaluation uses a custom safe parser (`shared/safeExpression.ts`) without `eval()`.
- Outbound HTTP requests block loopback, private, and cloud metadata addresses by default.
- Command execution uses `execFile` without shell interpolation against an explicit allowlist.
- Integration credentials are encrypted separately from workflow JSON and redacted from execution logs.
