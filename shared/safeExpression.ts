/**
 * Safe recursive-descent expression parser and evaluator.
 * Never uses eval() or new Function(). Blocks prototype traversal.
 */

type TokenType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'null'
  | 'identifier'
  | 'operator'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'dot'
  | 'comma'
  | 'question'
  | 'colon'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
}

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype', '__defineGetter__', '__defineSetter__']);
const MAX_EXPRESSION_LENGTH = 2000;
const MAX_DEPTH = 40;

function tokenize(input: string): Token[] {
  if (input.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters`);
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] ?? ''))) {
      let num = '';
      while (i < input.length && /[0-9.]/.test(input[i])) {
        num += input[i++];
      }
      if (isNaN(Number(num))) {
        throw new Error(`Invalid number literal: ${num}`);
      }
      tokens.push({ type: 'number', value: num });
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i++;
          const esc = input[i];
          if (esc === 'n') str += '\n';
          else if (esc === 't') str += '\t';
          else if (esc === 'r') str += '\r';
          else str += esc;
        } else {
          str += input[i];
        }
        i++;
      }
      if (input[i] !== quote) {
        throw new Error('Unterminated string literal');
      }
      i++;
      tokens.push({ type: 'string', value: str });
      continue;
    }

    // Multi-char operators
    const three = input.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      tokens.push({ type: 'operator', value: three });
      i += 3;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||', '??'].includes(two)) {
      tokens.push({ type: 'operator', value: two });
      i += 2;
      continue;
    }

    // Single-char operators & punctuation
    if ('+-*/%<>!'.includes(ch)) {
      tokens.push({ type: 'operator', value: ch });
      i++;
      continue;
    }

    const singleMap: Record<string, TokenType> = {
      '(': 'lparen',
      ')': 'rparen',
      '[': 'lbracket',
      ']': 'rbracket',
      '.': 'dot',
      ',': 'comma',
      '?': 'question',
      ':': 'colon',
    };
    if (ch in singleMap) {
      tokens.push({ type: singleMap[ch], value: ch });
      i++;
      continue;
    }

    // Identifiers and keywords
    if (/[a-zA-Z_$]/.test(ch)) {
      let id = '';
      while (i < input.length && /[a-zA-Z0-9_$]/.test(input[i])) {
        id += input[i++];
      }
      if (id === 'true' || id === 'false') {
        tokens.push({ type: 'boolean', value: id });
      } else if (id === 'null' || id === 'undefined') {
        tokens.push({ type: 'null', value: id });
      } else if (id === 'and') {
        tokens.push({ type: 'operator', value: '&&' });
      } else if (id === 'or') {
        tokens.push({ type: 'operator', value: '||' });
      } else if (id === 'not') {
        tokens.push({ type: 'operator', value: '!' });
      } else {
        tokens.push({ type: 'identifier', value: id });
      }
      continue;
    }

    throw new Error(`Unexpected character '${ch}' at position ${i}`);
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

type SafeFn = (...args: unknown[]) => unknown;

const SAFE_FUNCTIONS: Record<string, SafeFn> = {
  len: (v) => {
    if (typeof v === 'string' || Array.isArray(v)) return v.length;
    if (v && typeof v === 'object') return Object.keys(v).length;
    return 0;
  },
  lower: (v) => String(v ?? '').toLowerCase(),
  upper: (v) => String(v ?? '').toUpperCase(),
  trim: (v) => String(v ?? '').trim(),
  contains: (haystack, needle) => {
    if (Array.isArray(haystack)) return haystack.includes(needle);
    return String(haystack ?? '').includes(String(needle ?? ''));
  },
  startsWith: (v, prefix) => String(v ?? '').startsWith(String(prefix ?? '')),
  endsWith: (v, suffix) => String(v ?? '').endsWith(String(suffix ?? '')),
  replace: (v, search, rep) => String(v ?? '').split(String(search ?? '')).join(String(rep ?? '')),
  split: (v, sep) => String(v ?? '').split(String(sep ?? ',')),
  join: (arr, sep) => (Array.isArray(arr) ? arr.join(String(sep ?? ',')) : String(arr ?? '')),
  abs: (v) => Math.abs(Number(v)),
  round: (v, digits = 0) => {
    const factor = Math.pow(10, Number(digits) || 0);
    return Math.round(Number(v) * factor) / factor;
  },
  floor: (v) => Math.floor(Number(v)),
  ceil: (v) => Math.ceil(Number(v)),
  min: (...args) => Math.min(...args.map(Number)),
  max: (...args) => Math.max(...args.map(Number)),
  toNumber: (v) => Number(v),
  toString: (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)),
  toBoolean: (v) => Boolean(v),
  coalesce: (...args) => args.find((a) => a !== null && a !== undefined && a !== ''),
  keys: (obj) => (obj && typeof obj === 'object' ? Object.keys(obj) : []),
  values: (obj) => (obj && typeof obj === 'object' ? Object.values(obj) : []),
  now: () => new Date().toISOString(),
  slice: (v, start, end) => {
    if (Array.isArray(v)) return v.slice(Number(start), end !== undefined ? Number(end) : undefined);
    return String(v ?? '').slice(Number(start), end !== undefined ? Number(end) : undefined);
  },
};

function safeGet(obj: unknown, key: string | number): unknown {
  if (obj === null || obj === undefined) return undefined;
  const k = String(key);
  if (BLOCKED_KEYS.has(k)) {
    throw new Error(`Access to property '${k}' is disallowed`);
  }
  if (typeof obj !== 'object' && typeof obj !== 'string') return undefined;
  if (typeof obj === 'string' && typeof key === 'number') return obj[key];
  if (!Object.prototype.hasOwnProperty.call(obj, k)) return undefined;
  return (obj as Record<string, unknown>)[k];
}

class Parser {
  private pos = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[], private readonly context: Record<string, unknown>) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'eof', value: '' };
  }

  private consume(expectedType?: TokenType, expectedValue?: string): Token {
    const tok = this.peek();
    if (expectedType && tok.type !== expectedType) {
      throw new Error(`Expected ${expectedType} but got ${tok.type} ('${tok.value}')`);
    }
    if (expectedValue && tok.value !== expectedValue) {
      throw new Error(`Expected '${expectedValue}' but got '${tok.value}'`);
    }
    this.pos++;
    return tok;
  }

  parse(): unknown {
    const result = this.parseTernary();
    if (this.peek().type !== 'eof') {
      throw new Error(`Unexpected token '${this.peek().value}'`);
    }
    return result;
  }

  private enter(): void {
    this.depth++;
    if (this.depth > MAX_DEPTH) {
      throw new Error('Expression nesting depth exceeded');
    }
  }

  private exit(): void {
    this.depth--;
  }

  private parseTernary(): unknown {
    this.enter();
    try {
      const cond = this.parseNullish();
      if (this.peek().type === 'question') {
        this.consume('question');
        const whenTrue = this.parseTernary();
        this.consume('colon');
        const whenFalse = this.parseTernary();
        return cond ? whenTrue : whenFalse;
      }
      return cond;
    } finally {
      this.exit();
    }
  }

  private parseNullish(): unknown {
    let left = this.parseOr();
    while (this.peek().type === 'operator' && this.peek().value === '??') {
      this.consume('operator', '??');
      const right = this.parseOr();
      left = left !== null && left !== undefined ? left : right;
    }
    return left;
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.peek().type === 'operator' && this.peek().value === '||') {
      this.consume('operator', '||');
      const right = this.parseAnd();
      left = Boolean(left) ? left : right;
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseEquality();
    while (this.peek().type === 'operator' && this.peek().value === '&&') {
      this.consume('operator', '&&');
      const right = this.parseEquality();
      left = Boolean(left) ? right : left;
    }
    return left;
  }

  private parseEquality(): unknown {
    let left = this.parseComparison();
    while (
      this.peek().type === 'operator' &&
      ['==', '!=', '===', '!=='].includes(this.peek().value)
    ) {
      const op = this.consume('operator').value;
      const right = this.parseComparison();
      if (op === '==') left = left === right || String(left) === String(right);
      else if (op === '!=') left = !(left === right || String(left) === String(right));
      else if (op === '===') left = left === right;
      else left = left !== right;
    }
    return left;
  }

  private parseComparison(): unknown {
    let left = this.parseAdditive();
    while (this.peek().type === 'operator' && ['<', '>', '<=', '>='].includes(this.peek().value)) {
      const op = this.consume('operator').value;
      const right = this.parseAdditive();
      if (op === '<') left = (left as number) < (right as number);
      else if (op === '>') left = (left as number) > (right as number);
      else if (op === '<=') left = (left as number) <= (right as number);
      else left = (left as number) >= (right as number);
    }
    return left;
  }

  private parseAdditive(): unknown {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'operator' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume('operator').value;
      const right = this.parseMultiplicative();
      if (op === '+') {
        if (typeof left === 'string' || typeof right === 'string') {
          left = String(left ?? '') + String(right ?? '');
        } else {
          left = Number(left) + Number(right);
        }
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  }

  private parseMultiplicative(): unknown {
    let left = this.parseUnary();
    while (this.peek().type === 'operator' && ['*', '/', '%'].includes(this.peek().value)) {
      const op = this.consume('operator').value;
      const right = this.parseUnary();
      if (op === '*') left = Number(left) * Number(right);
      else if (op === '/') {
        if (Number(right) === 0) throw new Error('Division by zero');
        left = Number(left) / Number(right);
      } else {
        left = Number(left) % Number(right);
      }
    }
    return left;
  }

  private parseUnary(): unknown {
    if (this.peek().type === 'operator') {
      const op = this.peek().value;
      if (op === '!') {
        this.consume('operator', '!');
        return !this.parseUnary();
      }
      if (op === '-') {
        this.consume('operator', '-');
        return -Number(this.parseUnary());
      }
      if (op === '+') {
        this.consume('operator', '+');
        return +Number(this.parseUnary());
      }
    }
    return this.parsePostfix();
  }

  private parsePostfix(): unknown {
    let value = this.parsePrimary();
    while (true) {
      if (this.peek().type === 'dot') {
        this.consume('dot');
        const key = this.consume('identifier').value;
        value = safeGet(value, key);
      } else if (this.peek().type === 'lbracket') {
        this.consume('lbracket');
        const index = this.parseTernary();
        this.consume('rbracket');
        value = safeGet(value, index as string | number);
      } else {
        break;
      }
    }
    return value;
  }

  private parsePrimary(): unknown {
    const tok = this.peek();

    if (tok.type === 'number') {
      this.consume('number');
      return Number(tok.value);
    }
    if (tok.type === 'string') {
      this.consume('string');
      return tok.value;
    }
    if (tok.type === 'boolean') {
      this.consume('boolean');
      return tok.value === 'true';
    }
    if (tok.type === 'null') {
      this.consume('null');
      return tok.value === 'null' ? null : undefined;
    }
    if (tok.type === 'lparen') {
      this.consume('lparen');
      const val = this.parseTernary();
      this.consume('rparen');
      return val;
    }
    if (tok.type === 'lbracket') {
      this.consume('lbracket');
      const arr: unknown[] = [];
      if (this.peek().type !== 'rbracket') {
        arr.push(this.parseTernary());
        while (this.peek().type === 'comma') {
          this.consume('comma');
          arr.push(this.parseTernary());
        }
      }
      this.consume('rbracket');
      return arr;
    }
    if (tok.type === 'identifier') {
      const name = this.consume('identifier').value;
      if (BLOCKED_KEYS.has(name)) {
        throw new Error(`Identifier '${name}' is disallowed`);
      }
      if (this.peek().type === 'lparen') {
        const fn = SAFE_FUNCTIONS[name];
        if (!fn) {
          throw new Error(`Unknown or disallowed function: ${name}`);
        }
        this.consume('lparen');
        const args: unknown[] = [];
        if (this.peek().type !== 'rparen') {
          args.push(this.parseTernary());
          while (this.peek().type === 'comma') {
            this.consume('comma');
            args.push(this.parseTernary());
          }
        }
        this.consume('rparen');
        return fn(...args);
      }
      return safeGet(this.context, name);
    }

    throw new Error(`Unexpected token '${tok.value}' (${tok.type})`);
  }
}

export function evaluateExpression(expression: string, context: Record<string, unknown>): unknown {
  const trimmed = expression.trim();
  if (!trimmed) return undefined;
  const tokens = tokenize(trimmed);
  const parser = new Parser(tokens, context);
  return parser.parse();
}

/**
 * Replaces {{ expression }} templates inside strings with evaluated values.
 */
export function interpolateTemplate(template: string, context: Record<string, unknown>): string {
  return template.replace(/\{\{([^}]+)\}\}/g, (_, expr: string) => {
    const val = evaluateExpression(expr, context);
    if (val === null || val === undefined) return '';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  });
}

/**
 * Evaluates a structured condition operator against two operands.
 */
export function evaluateCondition(
  left: unknown,
  operator: string,
  right: unknown
): boolean {
  switch (operator) {
    case 'equals':
      return left === right || String(left) === String(right);
    case 'not_equals':
      return !(left === right || String(left) === String(right));
    case 'greater_than':
      return Number(left) > Number(right);
    case 'less_than':
      return Number(left) < Number(right);
    case 'greater_or_equal':
      return Number(left) >= Number(right);
    case 'less_or_equal':
      return Number(left) <= Number(right);
    case 'contains':
      if (Array.isArray(left)) return left.includes(right);
      return String(left ?? '').includes(String(right ?? ''));
    case 'not_contains':
      if (Array.isArray(left)) return !left.includes(right);
      return !String(left ?? '').includes(String(right ?? ''));
    case 'starts_with':
      return String(left ?? '').startsWith(String(right ?? ''));
    case 'ends_with':
      return String(left ?? '').endsWith(String(right ?? ''));
    case 'is_empty':
      if (left === null || left === undefined || left === '') return true;
      if (Array.isArray(left)) return left.length === 0;
      if (typeof left === 'object') return Object.keys(left).length === 0;
      return false;
    case 'is_not_empty':
      return !evaluateCondition(left, 'is_empty', right);
    default:
      throw new Error(`Unsupported condition operator: ${operator}`);
  }
}

export const SAFE_EXPRESSION_FUNCTIONS = Object.keys(SAFE_FUNCTIONS);
